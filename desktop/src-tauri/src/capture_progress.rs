use std::io::{self, BufRead, Read};

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Opening,
    Loading,
    Login,
    Manual,
    Paused,
    Complete,
    Partial,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StopReason {
    DateReached,
    HistoryStart,
    Stalled,
    Cancelled,
    RateLimited,
    LoginRequired,
    NavigationChanged,
    SizeLimit,
    BrowserError,
    ServerError,
    ChatUnavailable,
    IdentityMismatch,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CaptureProgress {
    pub chat_index: usize,
    pub chat_total: usize,
    pub phase: Phase,
    pub start_ms: Option<i64>,
    pub oldest_ms: Option<i64>,
    pub from_ms: i64,
    pub percent: Option<u8>,
    pub reason: Option<StopReason>,
    #[serde(default)]
    pub messages: usize,
}

impl CaptureProgress {
    fn valid(&self) -> bool {
        let valid_time = |value: i64| (0..=4_133_980_800_000).contains(&value);
        let confirmed = matches!(
            self.reason,
            Some(StopReason::DateReached | StopReason::HistoryStart)
        );
        self.chat_index == 1
            && self.chat_total == 1
            && self.messages <= 10_000_000
            && valid_time(self.from_ms)
            && self.start_ms.is_none_or(valid_time)
            && self.oldest_ms.is_none_or(valid_time)
            && self.percent.is_none_or(|percent| percent <= 100)
            && (self.percent != Some(100) || (self.phase == Phase::Complete && confirmed))
            && (self.phase != Phase::Complete || (self.percent == Some(100) && confirmed))
    }
}

/// Only this typed, bounded protocol reaches the UI. Raw stdout/stderr, request
/// bodies, credentials and message text are never forwarded as progress.
pub fn forward_progress(
    mut reader: impl BufRead,
    mut send: impl FnMut(CaptureProgress),
) -> io::Result<()> {
    const MAX_LINE: u64 = 4096;
    loop {
        let mut line = Vec::new();
        let bytes = reader
            .by_ref()
            .take(MAX_LINE + 1)
            .read_until(b'\n', &mut line)?;
        if bytes == 0 {
            return Ok(());
        }
        if bytes as u64 > MAX_LINE {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "progress_line_too_large",
            ));
        }
        if let Ok(event) = serde_json::from_slice::<CaptureProgress>(&line)
            && event.valid()
        {
            send(event);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn event() -> serde_json::Value {
        json!({"chat_index":1,"chat_total":1,"phase":"loading","start_ms":1000,
            "oldest_ms":500,"from_ms":0,"percent":50,"reason":null,"messages":124})
    }

    #[test]
    fn forwards_valid_progress_and_not_raw_logs_or_extra_private_fields() {
        let mut private = event();
        private["message_text"] = json!("must not reach UI");
        let input = format!("raw log\n{}\n{}\n", private, event());
        let mut events = Vec::new();
        forward_progress(input.as_bytes(), |event| events.push(event)).unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].percent, Some(50));
        assert_eq!(events[0].chat_index, 1);
        assert_eq!(events[0].messages, 124);
    }

    #[test]
    fn refuses_unconfirmed_completion_or_unknown_reasons() {
        for (phase, reason) in [
            ("loading", json!(null)),
            ("partial", json!("cancelled")),
            ("complete", json!("private arbitrary text")),
        ] {
            let mut input = event();
            input["percent"] = json!(100);
            input["phase"] = json!(phase);
            input["reason"] = reason;
            let mut count = 0;
            forward_progress(input.to_string().as_bytes(), |_| count += 1).unwrap();
            assert_eq!(count, 0);
        }
        let mut input = event();
        input["phase"] = json!("complete");
        input["percent"] = json!(100);
        input["reason"] = json!("history_start");
        let mut count = 0;
        forward_progress(input.to_string().as_bytes(), |_| count += 1).unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn bounds_line_size_and_indices() {
        assert!(forward_progress(vec![b'x'; 4097].as_slice(), |_| {}).is_err());
        let mut input = event();
        input["chat_index"] = json!(5);
        let mut count = 0;
        forward_progress(input.to_string().as_bytes(), |_| count += 1).unwrap();
        assert_eq!(count, 0);
    }

    #[test]
    fn accepts_paused_progress_without_calling_it_complete() {
        let mut input = event();
        input["phase"] = json!("paused");
        let mut events = Vec::new();
        forward_progress(input.to_string().as_bytes(), |event| events.push(event)).unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].phase, Phase::Paused);
        assert_eq!(events[0].messages, 124);
    }

    #[test]
    fn accepts_login_and_manual_chat_wait_without_calling_them_complete() {
        for (wire, expected) in [("login", Phase::Login), ("manual", Phase::Manual)] {
            let mut input = event();
            input["phase"] = json!(wire);
            input["percent"] = json!(null);
            input["start_ms"] = json!(null);
            input["oldest_ms"] = json!(null);
            let mut events = Vec::new();
            forward_progress(input.to_string().as_bytes(), |event| events.push(event)).unwrap();
            assert_eq!(events.len(), 1);
            assert_eq!(events[0].phase, expected);
            assert_eq!(events[0].percent, None);
        }
    }
}
