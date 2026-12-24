//! Concrete reel worker: composes fetching, local ASR, frames, classification
//! and storage for one reel. The run loop lives in `reel_run`; this module knows
//! how a single reel is processed and cleaned up.

use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};

use instanal_core::store::{NewReelAnalysis, NewReelContent, ReelStatus, Store};

use crate::{
    reel_classify::{self, Schema},
    reel_fetch::{self, WhisperConfig, WhisperModelSize},
    reel_run::{ReelOutcome, ReelResult, ReelWorker, RunError, RunPhase},
};

const FETCH_SPACING: Duration = Duration::from_millis(3_000);
const FETCH_RETRIES: usize = 2;

fn retry_delay(attempt: usize) -> Duration {
    Duration::from_secs(if attempt == 0 { 8 } else { 20 })
}

/// A cover alone is enough when the transcript is short; otherwise the model
/// gets the text and no images.
pub fn needs_frames(has_audio: bool, transcript_chars: usize) -> bool {
    !has_audio || transcript_chars < 40
}

pub fn reel_url(code: &str) -> String {
    format!("https://www.instagram.com/reel/{code}/")
}

/// A stored classification is final unless it failed; `insufficient` is a
/// legitimate result and must not be paid for twice.
pub fn is_finished(status: &str) -> bool {
    status != "error"
}

pub struct SystemWorker {
    store: Mutex<Store>,
    run_dir: PathBuf,
    ytdlp: Vec<String>,
    whisper: WhisperConfig,
    language: String,
    provider: reel_classify::Provider,
    fetch_gate: Mutex<Option<Instant>>,
}

impl SystemWorker {
    pub fn new(
        store: Store,
        settings_dir: &Path,
        run_dir: &Path,
        language: &str,
    ) -> Result<Self, RunError> {
        let runner = reel_fetch::SystemRunner;
        let ytdlp = reel_fetch::resolve_ytdlp(&runner).map_err(|_| RunError::ToolMissing)?;
        let ytdlp = reel_fetch::with_browser_cookies(ytdlp, settings_dir);
        let provider = reel_classify::provider(settings_dir).map_err(|error| match error {
            reel_classify::ClassifyError::Disabled
            | reel_classify::ClassifyError::NotConfigured => RunError::Unauthorized,
            _ => RunError::Fatal,
        })?;
        let model = WhisperModelSize::Small.path(settings_dir);
        Ok(Self {
            store: Mutex::new(store),
            run_dir: run_dir.to_path_buf(),
            ytdlp,
            whisper: WhisperConfig {
                binary: reel_fetch::resolve_whisper(),
                model,
                language: language.to_owned(),
                threads: 8,
            },
            language: language.to_owned(),
            provider,
            fetch_gate: Mutex::new(None),
        })
    }

    /// Spaces Instagram requests even when two classification workers run in
    /// parallel, so a short run does not immediately trip HTTP 429.
    fn pace_fetch(&self) {
        let Ok(mut last) = self.fetch_gate.lock() else {
            return;
        };
        if let Some(at) = *last {
            let elapsed = at.elapsed();
            if elapsed < FETCH_SPACING {
                std::thread::sleep(FETCH_SPACING - elapsed);
            }
        }
        *last = Some(Instant::now());
    }

    fn fetch_with_retry<T>(
        &self,
        mut call: impl FnMut() -> Result<T, reel_fetch::FetchError>,
    ) -> Result<T, reel_fetch::FetchError> {
        let mut attempt = 0;
        loop {
            self.pace_fetch();
            match call() {
                Err(reel_fetch::FetchError::RateLimited) if attempt < FETCH_RETRIES => {
                    std::thread::sleep(retry_delay(attempt));
                    attempt += 1;
                }
                other => return other,
            }
        }
    }

    fn save_content(
        &self,
        code: &str,
        meta: Option<&reel_fetch::ReelMetadata>,
        info: Option<reel_fetch::MediaInfo>,
        transcript: Option<&str>,
        asr_ms: i64,
        status: ReelStatus,
    ) {
        let Ok(mut store) = self.store.lock() else {
            return;
        };
        let caption = meta.and_then(|meta| meta.caption.as_deref());
        let hashtags = reel_hashtags(caption);
        let _ = store.save_reel_content(NewReelContent {
            code,
            author: meta.and_then(|meta| meta.author.as_deref()),
            caption,
            hashtags: &hashtags,
            likes: meta.and_then(|meta| meta.likes),
            comments: meta.and_then(|meta| meta.comments),
            posted_at_ms: meta.and_then(|meta| meta.posted_at_ms),
            duration_ms: meta
                .and_then(|meta| meta.duration_ms)
                .or_else(|| info.map(|info| info.duration_ms)),
            has_audio: info.map(|info| info.has_audio).unwrap_or(false),
            transcript,
            transcript_lang: transcript.map(|_| self.language.as_str()),
            asr_seconds: (asr_ms > 0).then_some(asr_ms as f64 / 1000.0),
            status,
        });
    }

    fn save_analysis(
        &self,
        code: &str,
        classification: &reel_classify::Classification,
        usage: reel_classify::Usage,
        cost: Option<f64>,
        frames: usize,
    ) {
        let Ok(mut store) = self.store.lock() else {
            return;
        };
        let empty: Vec<String> = Vec::new();
        let _ = store.save_reel_analysis(NewReelAnalysis {
            code,
            topic: classification.topic.as_deref(),
            topics_secondary: &classification.topics_secondary,
            format: classification.format.as_deref(),
            tone: classification.tone.as_deref(),
            summary: classification.summary.as_deref(),
            hypothesis: classification.hypothesis.as_deref(),
            confidence: classification.confidence,
            flags: &empty,
            status: &classification.status,
            provider: Some("ai"),
            model: Some(self.provider.model.as_str()),
            prompt_version: Some(reel_classify::PROMPT_VERSION),
            frames_used: Some(frames as i64),
            input_tokens: usage.prompt,
            output_tokens: usage.completion,
            cost_usd: cost.unwrap_or(0.0),
        });
    }

    fn record_error(&self, code: &str) {
        let Ok(mut store) = self.store.lock() else {
            return;
        };
        let empty: Vec<String> = Vec::new();
        let _ = store.save_reel_content(NewReelContent {
            code,
            author: None,
            caption: None,
            hashtags: &empty,
            likes: None,
            comments: None,
            posted_at_ms: None,
            duration_ms: None,
            has_audio: false,
            transcript: None,
            transcript_lang: None,
            asr_seconds: None,
            status: ReelStatus::Error,
        });
    }

    fn attempt(
        &self,
        code: &str,
        phase: &mut dyn FnMut(RunPhase),
    ) -> Result<ReelOutcome, RunError> {
        use reel_fetch::FetchError;

        let runner = reel_fetch::SystemRunner;
        let reel_dir = self.run_dir.join(code);
        let media_base = reel_dir.join("media");

        phase(RunPhase::Downloading);
        let meta = match self
            .fetch_with_retry(|| reel_fetch::fetch_metadata(&runner, &self.ytdlp, &reel_url(code)))
        {
            Ok(meta) => meta,
            Err(FetchError::RateLimited) => return Err(RunError::RateLimited),
            Err(FetchError::Unavailable) => {
                self.save_content(code, None, None, None, 0, ReelStatus::Unavailable);
                return Ok(ReelOutcome {
                    result: ReelResult::Unavailable,
                    cost_usd: 0.0,
                    input_tokens: 0,
                    output_tokens: 0,
                });
            }
            Err(_) => {
                self.record_error(code);
                return Ok(ReelOutcome {
                    result: ReelResult::Failed,
                    cost_usd: 0.0,
                    input_tokens: 0,
                    output_tokens: 0,
                });
            }
        };

        let downloaded = match self.fetch_with_retry(|| {
            reel_fetch::download_media(&runner, &self.ytdlp, &reel_url(code), &media_base)
        }) {
            Ok(downloaded) => downloaded,
            Err(FetchError::RateLimited) => {
                reel_fetch::cleanup(std::slice::from_ref(&reel_dir));
                return Err(RunError::RateLimited);
            }
            Err(_) => {
                reel_fetch::cleanup(std::slice::from_ref(&reel_dir));
                self.save_content(code, Some(&meta), None, None, 0, ReelStatus::Error);
                return Ok(ReelOutcome {
                    result: ReelResult::Failed,
                    cost_usd: 0.0,
                    input_tokens: 0,
                    output_tokens: 0,
                });
            }
        };

        let ffprobe = reel_fetch::resolve_ffprobe();
        let ffmpeg = reel_fetch::resolve_ffmpeg();
        let info = match reel_fetch::probe_media(&runner, &ffprobe, &downloaded.path) {
            Ok(info) => info,
            Err(_) => {
                reel_fetch::cleanup(std::slice::from_ref(&reel_dir));
                self.save_content(code, Some(&meta), None, None, 0, ReelStatus::Error);
                return Ok(ReelOutcome {
                    result: ReelResult::Failed,
                    cost_usd: 0.0,
                    input_tokens: 0,
                    output_tokens: 0,
                });
            }
        };

        let mut transcript: Option<String> = None;
        let mut asr_ms = 0i64;
        if info.has_audio {
            phase(RunPhase::Transcribing);
            let wav = reel_dir.join("audio.wav");
            if reel_fetch::extract_audio(&runner, &ffmpeg, &downloaded.path, &wav).is_ok() {
                let base = reel_dir.join("transcript");
                match reel_fetch::transcribe(&runner, &self.whisper, &wav, &base, info.duration_ms)
                {
                    Ok(result) => {
                        asr_ms = result.elapsed_ms;
                        transcript = Some(result.transcript);
                    }
                    // Broken encoding or a missing model must not become empty
                    // text silently: the reel is classified from frames only.
                    Err(_) => transcript = None,
                }
            }
        }

        let frames = if needs_frames(info.has_audio, transcript.as_deref().map_or(0, str::len)) {
            let frames_dir = reel_dir.join("frames");
            reel_fetch::extract_frames(
                &runner,
                &ffmpeg,
                &downloaded.path,
                &frames_dir,
                info.duration_ms,
            )
            .unwrap_or_default()
        } else {
            Vec::new()
        };

        let images: Vec<String> = frames
            .iter()
            .filter_map(|path| reel_classify::image_part(path).ok())
            .collect();

        let hashtags = reel_hashtags(meta.caption.as_deref());
        let payload = reel_classify::payload(
            &reel_classify::PublicReel {
                url: &reel_url(code),
                author: meta.author.as_deref(),
                caption: meta.caption.as_deref(),
                hashtags: &hashtags,
                likes: meta.likes,
                comments: meta.comments,
                duration_ms: Some(info.duration_ms),
                transcript: transcript.as_deref(),
            },
            images.len(),
        );

        phase(RunPhase::Classifying);
        let body = reel_classify::request_body(
            &self.provider.model,
            Schema::Full,
            &self.language,
            &payload,
            &images,
            900,
        );
        let request = reel_classify::ChatRequest {
            url: format!(
                "{}/chat/completions",
                self.provider.base.trim_end_matches('/')
            ),
            bearer: self.provider.key.clone(),
            body,
        };
        let transport = reel_classify::HttpTransport;
        let peak = reel_classify::peak_at(chrono::Utc::now());

        let result = match reel_classify::classify(&transport, &request, &self.provider.model, peak)
        {
            Ok(outcome) => outcome,
            Err(error) => {
                let run_error = match error {
                    reel_classify::ClassifyError::RateLimited => RunError::RateLimited,
                    reel_classify::ClassifyError::Unauthorized
                    | reel_classify::ClassifyError::Forbidden => RunError::Unauthorized,
                    _ => RunError::Fatal,
                };
                if matches!(run_error, RunError::Fatal) {
                    self.save_content(
                        code,
                        Some(&meta),
                        Some(info),
                        transcript.as_deref(),
                        asr_ms,
                        ReelStatus::Error,
                    );
                }
                return Err(run_error);
            }
        };

        let status = if info.has_audio {
            ReelStatus::Ok
        } else {
            ReelStatus::NoAudio
        };
        self.save_content(
            code,
            Some(&meta),
            Some(info),
            transcript.as_deref(),
            asr_ms,
            status,
        );
        self.save_analysis(
            code,
            &result.classification,
            result.usage,
            result.cost_usd,
            images.len(),
        );

        reel_fetch::cleanup(std::slice::from_ref(&reel_dir));
        Ok(ReelOutcome {
            result: ReelResult::Done,
            cost_usd: result.cost_usd.unwrap_or(0.0),
            input_tokens: result.usage.prompt,
            output_tokens: result.usage.completion,
        })
    }
}

impl ReelWorker for SystemWorker {
    fn is_done(&self, code: &str) -> bool {
        let Ok(store) = self.store.lock() else {
            return false;
        };
        if let Ok(Some(analysis)) = store.reel_analysis(code)
            && is_finished(&analysis.status)
        {
            return true;
        }
        // An unavailable reel was already checked and must not be fetched
        // again on every repeated run.
        store
            .reel_content(code)
            .ok()
            .flatten()
            .is_some_and(|content| content.status == ReelStatus::Unavailable)
    }

    fn process(
        &self,
        code: &str,
        phase: &mut dyn FnMut(RunPhase),
    ) -> Result<ReelOutcome, RunError> {
        let reel_dir = self.run_dir.join(code);
        std::fs::create_dir_all(&reel_dir).ok();
        let result = self.attempt(code, phase);
        // Media never outlives the reel, even when the attempt failed.
        reel_fetch::cleanup(std::slice::from_ref(&reel_dir));
        result
    }
}

/// Hashtags are kept for storage and for the model, but they never count as
/// content on their own.
pub fn reel_hashtags(caption: Option<&str>) -> Vec<String> {
    let Some(caption) = caption else {
        return Vec::new();
    };
    let mut tags = Vec::new();
    for word in caption.split_whitespace() {
        if let Some(tag) = word.strip_prefix('#') {
            let cleaned: String = tag
                .chars()
                .take_while(|value| value.is_alphanumeric() || *value == '_')
                .collect();
            if !cleaned.is_empty() {
                let tag = format!("#{cleaned}");
                if !tags.contains(&tag) {
                    tags.push(tag);
                }
            }
        }
    }
    tags
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_are_needed_without_speech_or_with_a_short_transcript() {
        assert!(needs_frames(false, 0));
        assert!(needs_frames(true, 39));
        assert!(!needs_frames(true, 40));
        assert!(!needs_frames(true, 500));
    }

    #[test]
    fn hashtags_are_extracted_without_punctuation() {
        assert_eq!(
            reel_hashtags(Some("текст #мем, #политика! #мем")),
            vec!["#мем".to_owned(), "#политика".to_owned()]
        );
        assert!(reel_hashtags(None).is_empty());
    }

    #[test]
    fn failed_classifications_are_the_only_ones_retried() {
        assert!(is_finished("ok"));
        assert!(is_finished("insufficient"));
        assert!(!is_finished("error"));
    }

    #[test]
    fn urls_are_built_from_the_code_only() {
        assert_eq!(reel_url("AbC"), "https://www.instagram.com/reel/AbC/");
    }

    #[test]
    fn rate_limit_backoff_waits_longer_on_the_second_retry() {
        assert!(retry_delay(0) < retry_delay(1));
        assert_eq!(retry_delay(0), Duration::from_secs(8));
    }
}
