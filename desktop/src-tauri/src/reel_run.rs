//! Reel analysis run: scope is computed by the caller, this module owns the
//! loop, pause and stop, the budget and the typed progress protocol.
//!
//! The worker is a trait, so pause, cancellation, idempotency and the cost cap
//! are covered by tests without a socket, a browser or a file.

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;

/// A run is capped by both reels and money; the owner can lower these in
/// settings, but not remove the cap.
pub const DEFAULT_MAX_REELS: usize = 500;
pub const DEFAULT_MAX_COST_USD: f64 = 0.50;
/// Two workers halve the backfill time. The app passes this explicitly; the
/// struct default stays sequential so tests are deterministic.
pub const DEFAULT_CONCURRENCY: usize = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RunPhase {
    Preparing,
    Downloading,
    Transcribing,
    Classifying,
    Cleanup,
    Complete,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StopReason {
    Complete,
    Budget,
    Cancelled,
    RateLimited,
    Unauthorized,
    ToolMissing,
    NoScope,
}

/// Progress is content free by construction: counters, a phase and milli-cents.
/// Reel codes, captions and transcripts are never part of it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ReelProgress {
    pub phase: RunPhase,
    pub done: usize,
    pub total: usize,
    pub ok: usize,
    pub failed: usize,
    pub unavailable: usize,
    pub skipped: usize,
    pub cost_milli_usd: i64,
    pub stop_reason: Option<StopReason>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReelResult {
    /// Stored with a topic or a legitimate `insufficient`.
    Done,
    Unavailable,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ReelOutcome {
    pub result: ReelResult,
    pub cost_usd: f64,
    pub input_tokens: i64,
    pub output_tokens: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunError {
    RateLimited,
    Unauthorized,
    ToolMissing,
    Fatal,
}

pub trait ReelWorker: Sync {
    /// True when a successful classification already exists, so a repeated run
    /// neither pays twice nor rewrites the row.
    fn is_done(&self, code: &str) -> bool;
    fn process(&self, code: &str, phase: &mut dyn FnMut(RunPhase))
    -> Result<ReelOutcome, RunError>;
}

#[derive(Debug, Clone, Copy)]
pub struct RunConfig {
    pub max_reels: usize,
    pub max_cost_usd: f64,
    pub concurrency: usize,
}

impl Default for RunConfig {
    fn default() -> Self {
        Self {
            max_reels: DEFAULT_MAX_REELS,
            max_cost_usd: DEFAULT_MAX_COST_USD,
            concurrency: 1,
        }
    }
}

#[derive(Debug, Default)]
pub struct RunControl {
    paused: AtomicBool,
    stopped: AtomicBool,
}

impl RunControl {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn pause(&self) {
        self.paused.store(true, Ordering::SeqCst);
    }

    pub fn resume(&self) {
        self.paused.store(false, Ordering::SeqCst);
    }

    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
    }

    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }

    pub fn is_stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct RunSummary {
    pub total: usize,
    pub ok: usize,
    pub failed: usize,
    pub unavailable: usize,
    pub skipped: usize,
    pub cost_usd: f64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub stop_reason: StopReason,
}

struct Counters {
    done: usize,
    ok: usize,
    failed: usize,
    unavailable: usize,
    skipped: usize,
    cost: f64,
    input_tokens: i64,
    output_tokens: i64,
}

impl Counters {
    fn progress(&self, phase: RunPhase, total: usize, stop: Option<StopReason>) -> ReelProgress {
        ReelProgress {
            phase,
            done: self.done,
            total,
            ok: self.ok,
            failed: self.failed,
            unavailable: self.unavailable,
            skipped: self.skipped,
            cost_milli_usd: (self.cost * 1000.0).round() as i64,
            stop_reason: stop,
        }
    }
}

/// Pause takes effect between reels: the current one is always finished and
/// saved, which is what the spec promises.
fn wait_while_paused(control: &RunControl) {
    while control.is_paused() && !control.is_stopped() {
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
}

pub fn run(
    codes: &[String],
    worker: &(dyn ReelWorker + Sync),
    config: &RunConfig,
    control: &RunControl,
    mut emit: impl FnMut(ReelProgress) + Send,
) -> RunSummary {
    if config.concurrency > 1 && codes.len() > 1 {
        return run_parallel(codes, worker, config, control, emit);
    }
    let total = codes.len().min(config.max_reels);
    let mut counters = Counters {
        done: 0,
        ok: 0,
        failed: 0,
        unavailable: 0,
        skipped: 0,
        cost: 0.0,
        input_tokens: 0,
        output_tokens: 0,
    };
    emit(counters.progress(RunPhase::Preparing, total, None));

    if total == 0 {
        emit(counters.progress(RunPhase::Complete, 0, Some(StopReason::NoScope)));
        return RunSummary {
            total: 0,
            ok: 0,
            failed: 0,
            unavailable: 0,
            skipped: 0,
            cost_usd: 0.0,
            input_tokens: 0,
            output_tokens: 0,
            stop_reason: StopReason::NoScope,
        };
    }

    let mut stop_reason = StopReason::Complete;
    for code in codes.iter().take(total) {
        if control.is_stopped() {
            stop_reason = StopReason::Cancelled;
            break;
        }
        wait_while_paused(control);
        if control.is_stopped() {
            stop_reason = StopReason::Cancelled;
            break;
        }

        if worker.is_done(code) {
            counters.skipped += 1;
            counters.done += 1;
            emit(counters.progress(RunPhase::Classifying, total, None));
            continue;
        }

        let mut phase = RunPhase::Downloading;
        let outcome = worker.process(code, &mut |next| phase = next);
        counters.done += 1;
        match outcome {
            Ok(outcome) => {
                counters.cost += outcome.cost_usd.max(0.0);
                counters.input_tokens += outcome.input_tokens.max(0);
                counters.output_tokens += outcome.output_tokens.max(0);
                match outcome.result {
                    ReelResult::Done => counters.ok += 1,
                    ReelResult::Unavailable => counters.unavailable += 1,
                    ReelResult::Failed => counters.failed += 1,
                }
            }
            Err(error) => {
                counters.failed += 1;
                stop_reason = match error {
                    RunError::RateLimited => StopReason::RateLimited,
                    RunError::Unauthorized => StopReason::Unauthorized,
                    RunError::ToolMissing => StopReason::ToolMissing,
                    RunError::Fatal => StopReason::Complete,
                };
                emit(counters.progress(RunPhase::Cleanup, total, Some(stop_reason)));
                if error != RunError::Fatal {
                    break;
                }
            }
        }

        emit(counters.progress(phase, total, None));

        if counters.cost >= config.max_cost_usd {
            stop_reason = StopReason::Budget;
            break;
        }
    }

    emit(counters.progress(RunPhase::Complete, total, Some(stop_reason)));
    RunSummary {
        total,
        ok: counters.ok,
        failed: counters.failed,
        unavailable: counters.unavailable,
        skipped: counters.skipped,
        cost_usd: counters.cost,
        input_tokens: counters.input_tokens,
        output_tokens: counters.output_tokens,
        stop_reason,
    }
}

/// Parallel path. Reels are claimed from one atomic index, counters and the
/// progress sink are serialized, and the cost cap is checked after each reel:
/// with two workers the run can overshoot the cap by at most one reel.
fn run_parallel(
    codes: &[String],
    worker: &(dyn ReelWorker + Sync),
    config: &RunConfig,
    control: &RunControl,
    emit: impl FnMut(ReelProgress) + Send,
) -> RunSummary {
    let total = codes.len().min(config.max_reels);
    let counters = std::sync::Mutex::new(Counters {
        done: 0,
        ok: 0,
        failed: 0,
        unavailable: 0,
        skipped: 0,
        cost: 0.0,
        input_tokens: 0,
        output_tokens: 0,
    });
    let sink = std::sync::Mutex::new(emit);
    let cursor = std::sync::atomic::AtomicUsize::new(0);
    let stop = std::sync::Mutex::new(None::<StopReason>);

    let report = |phase: RunPhase, stop_reason: Option<StopReason>| {
        let counters = counters.lock().ok();
        let mut sink = match sink.lock() {
            Ok(sink) => sink,
            Err(_) => return,
        };
        if let Some(counters) = counters {
            sink(counters.progress(phase, total, stop_reason));
        }
    };

    report(RunPhase::Preparing, None);
    if total == 0 {
        report(RunPhase::Complete, Some(StopReason::NoScope));
        return RunSummary {
            total: 0,
            ok: 0,
            failed: 0,
            unavailable: 0,
            skipped: 0,
            cost_usd: 0.0,
            input_tokens: 0,
            output_tokens: 0,
            stop_reason: StopReason::NoScope,
        };
    }

    let workers = config.concurrency.min(total);
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                loop {
                    if control.is_stopped() {
                        stop.lock()
                            .map(|mut value| *value = Some(StopReason::Cancelled))
                            .ok();
                        break;
                    }
                    if stop.lock().map(|slot| slot.is_some()).unwrap_or(false) {
                        break;
                    }
                    let index = cursor.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    if index >= total {
                        break;
                    }
                    wait_while_paused(control);
                    if control.is_stopped() {
                        stop.lock()
                            .map(|mut value| *value = Some(StopReason::Cancelled))
                            .ok();
                        break;
                    }
                    if stop.lock().map(|slot| slot.is_some()).unwrap_or(false) {
                        break;
                    }
                    let code = &codes[index];
                    if worker.is_done(code) {
                        if let Ok(mut counters) = counters.lock() {
                            counters.skipped += 1;
                            counters.done += 1;
                        }
                        report(RunPhase::Classifying, None);
                        continue;
                    }

                    let mut phase = RunPhase::Downloading;
                    let outcome = worker.process(code, &mut |next| phase = next);
                    let mut stop_reason = None;
                    if let Ok(mut counters) = counters.lock() {
                        counters.done += 1;
                        match outcome {
                            Ok(outcome) => {
                                counters.cost += outcome.cost_usd.max(0.0);
                                counters.input_tokens += outcome.input_tokens.max(0);
                                counters.output_tokens += outcome.output_tokens.max(0);
                                match outcome.result {
                                    ReelResult::Done => counters.ok += 1,
                                    ReelResult::Unavailable => counters.unavailable += 1,
                                    ReelResult::Failed => counters.failed += 1,
                                }
                                if counters.cost >= config.max_cost_usd {
                                    stop_reason = Some(StopReason::Budget);
                                }
                            }
                            Err(error) => {
                                counters.failed += 1;
                                stop_reason = Some(match error {
                                    RunError::RateLimited => StopReason::RateLimited,
                                    RunError::Unauthorized => StopReason::Unauthorized,
                                    RunError::ToolMissing => StopReason::ToolMissing,
                                    RunError::Fatal => StopReason::Complete,
                                });
                            }
                        }
                    }
                    if let Some(reason) = stop_reason {
                        let _ = stop.lock().map(|mut slot| {
                            if slot.is_none() {
                                *slot = Some(reason);
                            }
                        });
                        break;
                    }
                    report(phase, None);
                }
            });
        }
    });

    let stop_reason = stop
        .lock()
        .ok()
        .and_then(|value| *value)
        .unwrap_or(StopReason::Complete);
    report(RunPhase::Complete, Some(stop_reason));
    let counters = counters.into_inner().unwrap_or(Counters {
        done: 0,
        ok: 0,
        failed: 0,
        unavailable: 0,
        skipped: 0,
        cost: 0.0,
        input_tokens: 0,
        output_tokens: 0,
    });
    RunSummary {
        total,
        ok: counters.ok,
        failed: counters.failed,
        unavailable: counters.unavailable,
        skipped: counters.skipped,
        cost_usd: counters.cost,
        input_tokens: counters.input_tokens,
        output_tokens: counters.output_tokens,
        stop_reason,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
    };

    struct FakeWorker {
        done: Vec<String>,
        cost: f64,
        fail_on: Option<(usize, RunError)>,
        calls: AtomicUsize,
        phases: Mutex<Vec<RunPhase>>,
    }

    impl FakeWorker {
        fn new(done: Vec<&str>, cost: f64) -> Self {
            Self {
                done: done.into_iter().map(str::to_owned).collect(),
                cost,
                fail_on: None,
                calls: AtomicUsize::new(0),
                phases: Mutex::new(Vec::new()),
            }
        }
    }

    impl ReelWorker for FakeWorker {
        fn is_done(&self, code: &str) -> bool {
            self.done.iter().any(|known| known == code)
        }

        fn process(
            &self,
            _code: &str,
            phase: &mut dyn FnMut(RunPhase),
        ) -> Result<ReelOutcome, RunError> {
            let index = self.calls.fetch_add(1, Ordering::SeqCst);
            if let Some((_, error)) = self.fail_on.filter(|(fail_at, _)| index == *fail_at) {
                return Err(error);
            }
            phase(RunPhase::Downloading);
            phase(RunPhase::Transcribing);
            phase(RunPhase::Classifying);
            self.phases.lock().unwrap().extend([
                RunPhase::Downloading,
                RunPhase::Transcribing,
                RunPhase::Classifying,
            ]);
            Ok(ReelOutcome {
                result: ReelResult::Done,
                cost_usd: self.cost,
                input_tokens: 0,
                output_tokens: 0,
            })
        }
    }

    fn codes(list: &[&str]) -> Vec<String> {
        list.iter().map(|code| (*code).to_owned()).collect()
    }

    #[test]
    fn a_plain_run_counts_and_reports_progress() {
        let worker = FakeWorker::new(vec![], 0.001);
        let control = RunControl::new();
        let mut seen = Vec::new();
        let summary = run(
            &codes(&["AAA", "BBB", "CCC"]),
            &worker,
            &RunConfig::default(),
            &control,
            |progress| seen.push(progress),
        );

        assert_eq!(summary.ok, 3);
        assert_eq!(summary.stop_reason, StopReason::Complete);
        assert!((summary.cost_usd - 0.003).abs() < 1e-12);
        assert_eq!(seen.first().unwrap().phase, RunPhase::Preparing);
        assert_eq!(seen.last().unwrap().phase, RunPhase::Complete);
        assert_eq!(seen.last().unwrap().done, 3);
        // counters never go backwards
        assert!(seen.windows(2).all(|pair| pair[0].done <= pair[1].done));
        assert_eq!(worker.calls.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn already_classified_reels_are_skipped_without_payment() {
        let worker = FakeWorker::new(vec!["AAA"], 0.001);
        let control = RunControl::new();
        let summary = run(
            &codes(&["AAA", "BBB"]),
            &worker,
            &RunConfig::default(),
            &control,
            |_| {},
        );
        assert_eq!(summary.skipped, 1);
        assert_eq!(summary.ok, 1);
        assert_eq!(worker.calls.load(Ordering::SeqCst), 1);
        assert!((summary.cost_usd - 0.001).abs() < 1e-12);
    }

    #[test]
    fn the_cost_cap_stops_before_the_next_reel() {
        let worker = FakeWorker::new(vec![], 0.001);
        let control = RunControl::new();
        let config = RunConfig {
            max_reels: 100,
            max_cost_usd: 0.002,
            concurrency: 1,
        };
        let summary = run(
            &codes(&["AAA", "BBB", "CCC"]),
            &worker,
            &config,
            &control,
            |_| {},
        );
        assert_eq!(summary.ok, 2);
        assert_eq!(summary.stop_reason, StopReason::Budget);
        assert_eq!(worker.calls.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn stopping_before_the_loop_processes_nothing() {
        let worker = FakeWorker::new(vec![], 0.001);
        let control = RunControl::new();
        control.stop();
        let summary = run(
            &codes(&["AAA", "BBB"]),
            &worker,
            &RunConfig::default(),
            &control,
            |_| {},
        );
        assert_eq!(summary.stop_reason, StopReason::Cancelled);
        assert_eq!(worker.calls.load(Ordering::SeqCst), 0);
        assert_eq!(summary.ok, 0);
    }

    #[test]
    fn pause_holds_the_loop_until_resumed() {
        let worker = std::sync::Arc::new(FakeWorker::new(vec![], 0.001));
        let control = std::sync::Arc::new(RunControl::new());
        control.pause();

        let handle = {
            let worker = worker.clone();
            let control = control.clone();
            std::thread::spawn(move || {
                run(
                    &codes(&["AAA"]),
                    worker.as_ref(),
                    &RunConfig::default(),
                    control.as_ref(),
                    |_| {},
                )
            })
        };

        std::thread::sleep(std::time::Duration::from_millis(120));
        assert_eq!(
            worker.calls.load(Ordering::SeqCst),
            0,
            "paused run must not process"
        );
        control.resume();
        let summary = handle.join().unwrap();
        assert_eq!(summary.ok, 1);
    }

    #[test]
    fn rate_limiting_pauses_the_run_and_keeps_the_counts() {
        let mut worker = FakeWorker::new(vec![], 0.001);
        worker.fail_on = Some((1, RunError::RateLimited));
        let control = RunControl::new();
        let summary = run(
            &codes(&["AAA", "BBB", "CCC"]),
            &worker,
            &RunConfig::default(),
            &control,
            |_| {},
        );
        assert_eq!(summary.stop_reason, StopReason::RateLimited);
        assert_eq!(summary.ok, 1);
        assert_eq!(summary.failed, 1);
        assert_eq!(worker.calls.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn max_reels_caps_the_scope() {
        let worker = FakeWorker::new(vec![], 0.001);
        let control = RunControl::new();
        let config = RunConfig {
            max_reels: 2,
            max_cost_usd: 10.0,
            concurrency: 1,
        };
        let summary = run(
            &codes(&["AAA", "BBB", "CCC"]),
            &worker,
            &config,
            &control,
            |_| {},
        );
        assert_eq!(summary.total, 2);
        assert_eq!(summary.ok, 2);
    }

    #[test]
    fn an_empty_scope_is_reported_explicitly() {
        let worker = FakeWorker::new(vec![], 0.001);
        let control = RunControl::new();
        let summary = run(&[], &worker, &RunConfig::default(), &control, |_| {});
        assert_eq!(summary.total, 0);
        assert_eq!(summary.stop_reason, StopReason::NoScope);
    }

    #[test]
    fn progress_carries_no_content() {
        let progress = ReelProgress {
            phase: RunPhase::Classifying,
            done: 1,
            total: 2,
            ok: 1,
            failed: 0,
            unavailable: 0,
            skipped: 0,
            cost_milli_usd: 1,
            stop_reason: None,
        };
        let value = serde_json::to_value(&progress).unwrap();
        let mut keys: Vec<&str> = value
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort_unstable();
        let mut expected = vec![
            "phase",
            "done",
            "total",
            "ok",
            "failed",
            "unavailable",
            "skipped",
            "cost_milli_usd",
            "stop_reason",
        ];
        expected.sort_unstable();
        assert_eq!(keys, expected);
        let text = value.to_string();
        assert!(!text.contains("http"));
    }

    #[test]
    fn the_worker_reports_inner_phases() {
        let worker = FakeWorker::new(vec![], 0.001);
        let control = RunControl::new();
        run(
            &codes(&["AAA"]),
            &worker,
            &RunConfig::default(),
            &control,
            |_| {},
        );
        let phases = worker.phases.lock().unwrap().clone();
        assert_eq!(
            phases,
            vec![
                RunPhase::Downloading,
                RunPhase::Transcribing,
                RunPhase::Classifying
            ]
        );
    }

    #[test]
    fn parallel_run_processes_every_reel_once() {
        let worker = FakeWorker::new(vec![], 0.0001);
        let control = RunControl::new();
        let config = RunConfig {
            max_reels: 100,
            max_cost_usd: 10.0,
            concurrency: 3,
        };
        let summary = run(
            &codes(&["A", "B", "C", "D", "E", "F", "G", "H", "I"]),
            &worker,
            &config,
            &control,
            |_| {},
        );
        assert_eq!(summary.ok, 9);
        assert_eq!(summary.stop_reason, StopReason::Complete);
        assert_eq!(worker.calls.load(Ordering::SeqCst), 9);
    }

    #[test]
    fn parallel_run_stops_on_the_budget() {
        let worker = FakeWorker::new(vec![], 0.001);
        let control = RunControl::new();
        let config = RunConfig {
            max_reels: 100,
            max_cost_usd: 0.002,
            concurrency: 2,
        };
        let summary = run(
            &codes(&["A", "B", "C", "D", "E"]),
            &worker,
            &config,
            &control,
            |_| {},
        );
        assert_eq!(summary.stop_reason, StopReason::Budget);
        // Two workers may overshoot the cap by at most one reel.
        assert!((2..=3).contains(&summary.ok));
    }
}
