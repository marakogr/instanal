//! Reel classification: prompt, payload, answer validation, cost and retries.
//!
//! Network access is behind the `Transport` trait so contract tests cover every
//! provider reply without a socket. The real transport is a blocking reqwest
//! call, the same client the conversation analysis uses.

use std::{path::Path, time::Duration};

use base64::Engine;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::ai;

/// Bumped whenever the prompt or the taxonomy changes, so a stored result can
/// explain which instructions produced it.
pub const PROMPT_VERSION: i64 = 1;

/// Closed vocabulary. A model may only answer with one of these or with null.
pub const TAXONOMY: &[&str] = &[
    "юмор_скетч",
    "мем",
    "животные",
    "еда",
    "отношения_знакомства",
    "путешествия",
    "музыка",
    "спорт",
    "авто",
    "IT_технологии",
    "игры",
    "кино_сериалы",
    "красота_стиль",
    "здоровье",
    "деньги_финансы",
    "работа_карьера",
    "обучение",
    "новости_политика",
    "эзотерика",
    "дом_ремонт",
    "дети",
    "реклама_товара",
    "другое",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Schema {
    Full,
    /// Kept for the low-cost text-only mode.
    #[allow(dead_code)]
    Minimal,
}

fn language_name(language: &str) -> &'static str {
    match language {
        "en" => "английском",
        _ => "русском",
    }
}

/// Prompt rules that the pilot proved necessary: hashtags are not content, the
/// answer language is pinned, and a cover counts as material.
pub fn system_prompt(schema: Schema, language: &str) -> String {
    let rules = format!(
        "Правила:
- Опирайся только на то, что есть: подпись, расшифровка звука и, если приложены, кадры видео.
- Хештеги не считай содержимым: это часто набор для охвата. Бренд упоминай только если он есть в речи, подписи или на кадрах.
- Наблюдение отделяй от гипотезы: «зачем переслали» — это гипотеза, а не факт.
- Не суди о личности отправителя, не ставь диагнозы, не оценивай отношения.
- Если речи нет, но есть кадры — классифицируй по кадрам и подписи, status остаётся \"ok\".
- status = \"insufficient\" только если ни подпись, ни речь, ни кадры не дают материала.
- Отвечай на {} языке.
- Отвечай строго JSON без markdown и пояснений.",
        language_name(language)
    );
    let topics = TAXONOMY.join(", ");
    match schema {
        Schema::Full => format!(
            "Ты аналитик пересланных Reels. На вход приходит JSON с подписью автора, хештегами, метриками и расшифровкой звука.
{rules}

Схема:
{{
  \"status\": \"ok\" | \"insufficient\",
  \"summary\": \"1-2 предложения: что происходит\",
  \"format\": \"скетч | пранк | интервью | мем | нарезка | обучающее | влог | реклама | другое\",
  \"topic\": \"одна категория из списка или null\",
  \"topics_secondary\": [\"0-2 категории из списка\"],
  \"hook\": \"что цепляет в первые секунды\",
  \"tone\": \"юмор | сарказм | агрессия | милота | нейтрально | драма\",
  \"punchline\": \"в чём соль или финал\",
  \"hypothesis\": \"почему такое могли переслать\",
  \"confidence\": 0.0
}}

Категории: {topics}."
        ),
        Schema::Minimal => format!(
            "Ты классификатор Reels. На вход приходит JSON с подписью, хештегами и расшифровкой звука.
{rules}

Схема:
{{
  \"status\": \"ok\" | \"insufficient\",
  \"summary\": \"1-2 предложения по факту\",
  \"format\": \"скетч | пранк | интервью | мем | нарезка | обучающее | влог | реклама | другое\",
  \"topic\": \"одна категория из списка или null\",
  \"tone\": \"юмор | сарказм | агрессия | милота | нейтрально | драма\",
  \"confidence\": 0.0
}}

Категории: {topics}."
        ),
    }
}

/// Public reel fields only. Sender, reactions, message and conversation ids are
/// deliberately absent: this payload is the whole privacy boundary.
pub struct PublicReel<'a> {
    pub url: &'a str,
    pub author: Option<&'a str>,
    pub caption: Option<&'a str>,
    pub hashtags: &'a [String],
    pub likes: Option<i64>,
    pub comments: Option<i64>,
    pub duration_ms: Option<i64>,
    pub transcript: Option<&'a str>,
}

pub fn payload(reel: &PublicReel<'_>, frames: usize) -> Value {
    json!({
        "source": "instagram_reel",
        "url": reel.url,
        "author": reel.author,
        "likes": reel.likes,
        "comments": reel.comments,
        "caption": reel.caption,
        "hashtags": reel.hashtags,
        "duration_sec": reel.duration_ms.map(|value| value as f64 / 1000.0),
        "frames": frames,
        "transcript_asr": reel.transcript,
    })
}

pub fn image_part(path: &Path) -> Result<String, ClassifyError> {
    let bytes = std::fs::read(path).map_err(|_| ClassifyError::Network)?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:image/jpeg;base64,{encoded}"))
}

/// Chat request body. Without images the user turn stays a plain string.
pub fn request_body(
    model: &str,
    schema: Schema,
    language: &str,
    payload: &Value,
    images: &[String],
    max_tokens: u32,
) -> Value {
    let text = payload.to_string();
    let content = if images.is_empty() {
        Value::String(text)
    } else {
        let mut parts = vec![json!({ "type": "text", "text": text })];
        for image in images {
            parts.push(json!({ "type": "image_url", "image_url": { "url": image } }));
        }
        Value::Array(parts)
    };
    json!({
        "model": model,
        "messages": [
            { "role": "system", "content": system_prompt(schema, language) },
            { "role": "user", "content": content },
        ],
        // Reasoning doubles the output bill and did not change the topic in the
        // pilot, so it stays off unless a caller opts in.
        "thinking": { "type": "disabled" },
        "temperature": 0.2,
        "max_tokens": max_tokens,
    })
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Classification {
    pub status: String,
    pub summary: Option<String>,
    pub format: Option<String>,
    pub topic: Option<String>,
    pub topics_secondary: Vec<String>,
    pub hook: Option<String>,
    pub tone: Option<String>,
    pub punchline: Option<String>,
    pub hypothesis: Option<String>,
    pub confidence: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClassifyError {
    Disabled,
    NotConfigured,
    Unauthorized,
    Forbidden,
    RateLimited,
    Unavailable,
    Timeout,
    Network,
    InvalidAnswer,
}

impl ClassifyError {
    #[allow(dead_code)] // stable codes are part of the error contract
    pub fn code(self) -> &'static str {
        match self {
            Self::Disabled => "ai_disabled",
            Self::NotConfigured => "ai_not_configured",
            Self::Unauthorized => "ai_unauthorized",
            Self::Forbidden => "ai_forbidden",
            Self::RateLimited => "ai_rate_limited",
            Self::Unavailable => "ai_provider_unavailable",
            Self::Timeout => "ai_timeout",
            Self::Network => "ai_network",
            Self::InvalidAnswer => "ai_invalid_answer",
        }
    }
}

#[derive(Deserialize)]
struct Answer {
    status: Option<String>,
    summary: Option<String>,
    format: Option<String>,
    topic: Option<String>,
    #[serde(default)]
    topics_secondary: Vec<String>,
    hook: Option<String>,
    tone: Option<String>,
    punchline: Option<String>,
    hypothesis: Option<String>,
    confidence: Option<f64>,
}

fn short(value: &Option<String>, limit: usize) -> Result<(), ClassifyError> {
    match value {
        Some(text) if text.len() > limit => Err(ClassifyError::InvalidAnswer),
        _ => Ok(()),
    }
}

fn known_topic(topic: &str) -> bool {
    TAXONOMY.contains(&topic)
}

/// Validates the answer against the closed taxonomy and the agreed schema.
/// A bad answer is rejected instead of being written into storage.
pub fn parse_classification(raw: &str) -> Result<Classification, ClassifyError> {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```"))
        .unwrap_or(trimmed)
        .trim_end_matches("```")
        .trim();
    let answer: Answer =
        serde_json::from_str(stripped).map_err(|_| ClassifyError::InvalidAnswer)?;

    let status = answer.status.unwrap_or_default();
    if status != "ok" && status != "insufficient" {
        return Err(ClassifyError::InvalidAnswer);
    }
    if answer
        .topic
        .as_deref()
        .is_some_and(|topic| !known_topic(topic))
    {
        return Err(ClassifyError::InvalidAnswer);
    }
    let mut secondary: Vec<String> = Vec::new();
    for topic in answer.topics_secondary {
        if !known_topic(&topic) || answer.topic.as_deref() == Some(topic.as_str()) {
            return Err(ClassifyError::InvalidAnswer);
        }
        if !secondary.contains(&topic) {
            secondary.push(topic);
        }
    }
    if secondary.len() > 3 {
        return Err(ClassifyError::InvalidAnswer);
    }
    if answer
        .confidence
        .is_some_and(|value| !(0.0..=1.0).contains(&value))
    {
        return Err(ClassifyError::InvalidAnswer);
    }
    for field in [
        &answer.summary,
        &answer.hook,
        &answer.punchline,
        &answer.hypothesis,
    ] {
        short(field, 2_000)?;
    }
    for field in [&answer.format, &answer.tone] {
        short(field, 40)?;
    }

    Ok(Classification {
        status,
        summary: answer.summary,
        format: answer.format,
        topic: answer.topic,
        topics_secondary: secondary,
        hook: answer.hook,
        tone: answer.tone,
        punchline: answer.punchline,
        hypothesis: answer.hypothesis,
        confidence: answer.confidence,
    })
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Usage {
    pub prompt: i64,
    pub completion: i64,
    pub cache_hit: i64,
    pub cache_miss: i64,
    pub reasoning: i64,
}

pub fn parse_usage(body: &Value) -> Usage {
    let usage = &body["usage"];
    let prompt = usage["prompt_tokens"].as_i64().unwrap_or_default();
    let hit = usage["prompt_cache_hit_tokens"]
        .as_i64()
        .unwrap_or_default();
    let miss = usage["prompt_cache_miss_tokens"]
        .as_i64()
        .unwrap_or_else(|| (prompt - hit).max(0));
    Usage {
        prompt,
        completion: usage["completion_tokens"].as_i64().unwrap_or_default(),
        cache_hit: hit,
        cache_miss: miss,
        reasoning: usage["completion_tokens_details"]["reasoning_tokens"]
            .as_i64()
            .unwrap_or_default(),
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Rates {
    pub input_miss: f64,
    pub input_hit: f64,
    pub output: f64,
}

/// USD per million tokens. Off-peak is half price; the weekday peak windows are
/// 01:00-04:00 and 06:00-10:00 UTC according to the provider's price list.
pub fn rates(model: &str, peak: bool) -> Option<Rates> {
    let (off, on) = match model {
        "deepseek-flash" | "deepseek-v4.1-flash" | "deepseek-v4-flash" => (
            Rates {
                input_miss: 0.15,
                input_hit: 0.003,
                output: 0.60,
            },
            Rates {
                input_miss: 0.30,
                input_hit: 0.006,
                output: 1.20,
            },
        ),
        "deepseek-v4-pro" => (
            Rates {
                input_miss: 0.66,
                input_hit: 0.022,
                output: 1.98,
            },
            Rates {
                input_miss: 1.32,
                input_hit: 0.044,
                output: 3.96,
            },
        ),
        "gpt-4o-mini" => (
            Rates {
                input_miss: 0.15,
                input_hit: 0.075,
                output: 0.60,
            },
            Rates {
                input_miss: 0.15,
                input_hit: 0.075,
                output: 0.60,
            },
        ),
        _ => return None,
    };
    Some(if peak { on } else { off })
}

pub fn is_peak(hour_utc: u32, weekday: bool) -> bool {
    weekday && ((1..4).contains(&hour_utc) || (6..10).contains(&hour_utc))
}

pub fn peak_at(moment: chrono::DateTime<chrono::Utc>) -> bool {
    use chrono::{Datelike, Timelike};
    let weekend = matches!(
        moment.weekday(),
        chrono::Weekday::Sat | chrono::Weekday::Sun
    );
    is_peak(moment.hour(), !weekend)
}

/// `None` means the model's price is unknown; the caller must not pretend the
/// classification was free, so the run reports it as unpriced.
pub fn cost_usd(model: &str, usage: &Usage, peak: bool) -> Option<f64> {
    let rates = rates(model, peak)?;
    Some(
        (usage.cache_miss as f64 * rates.input_miss
            + usage.cache_hit as f64 * rates.input_hit
            + usage.completion as f64 * rates.output)
            / 1_000_000.0,
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Retry(Duration),
    Stop(ClassifyError),
}

fn backoff(attempt: u32) -> Duration {
    let seconds = 2u64.pow(attempt.saturating_sub(1)).min(30);
    Duration::from_secs(seconds)
}

/// One 429 is a hiccup; three in a row mean the run must pause. Auth errors and
/// a broken answer are not worth a long retry loop.
pub fn decide(error: ClassifyError, attempt: u32) -> Decision {
    match error {
        ClassifyError::RateLimited => {
            if attempt < 3 {
                Decision::Retry(backoff(attempt))
            } else {
                Decision::Stop(error)
            }
        }
        ClassifyError::Unavailable | ClassifyError::Timeout | ClassifyError::Network => {
            if attempt < 4 {
                Decision::Retry(backoff(attempt))
            } else {
                Decision::Stop(error)
            }
        }
        ClassifyError::InvalidAnswer => {
            if attempt < 2 {
                Decision::Retry(Duration::from_secs(1))
            } else {
                Decision::Stop(error)
            }
        }
        ClassifyError::Disabled
        | ClassifyError::NotConfigured
        | ClassifyError::Unauthorized
        | ClassifyError::Forbidden => Decision::Stop(error),
    }
}

pub struct ChatRequest {
    pub url: String,
    pub bearer: String,
    pub body: Value,
}

pub struct ChatResponse {
    pub status: u16,
    pub body: String,
}

pub trait Transport {
    fn post(&self, request: &ChatRequest) -> Result<ChatResponse, ClassifyError>;
}

pub struct HttpTransport;

impl Transport for HttpTransport {
    fn post(&self, request: &ChatRequest) -> Result<ChatResponse, ClassifyError> {
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(180))
            .user_agent("Instanal desktop")
            .build()
            .map_err(|_| ClassifyError::Network)?;
        let response = client
            .post(&request.url)
            .header("Authorization", format!("Bearer {}", request.bearer))
            .json(&request.body)
            .send()
            .map_err(|error| {
                if error.is_timeout() {
                    ClassifyError::Timeout
                } else {
                    ClassifyError::Network
                }
            })?;
        Ok(ChatResponse {
            status: response.status().as_u16(),
            body: response.text().unwrap_or_default(),
        })
    }
}

fn status_error(status: u16) -> ClassifyError {
    match status {
        401 => ClassifyError::Unauthorized,
        403 => ClassifyError::Forbidden,
        429 => ClassifyError::RateLimited,
        500..=599 => ClassifyError::Unavailable,
        _ => ClassifyError::Network,
    }
}

#[derive(Debug)]
pub struct Outcome {
    pub classification: Classification,
    pub usage: Usage,
    pub cost_usd: Option<f64>,
    /// Number of provider attempts; useful in diagnostics.
    #[allow(dead_code)]
    pub attempts: u32,
}

/// Sends the request, honours the retry policy and returns a validated answer.
/// Nothing is returned for a broken reply, so no garbage reaches storage.
pub fn classify(
    transport: &dyn Transport,
    request: &ChatRequest,
    model: &str,
    peak: bool,
) -> Result<Outcome, ClassifyError> {
    let mut attempt = 1;
    loop {
        let response = transport.post(request);
        let failure = match response {
            Ok(response) if (200..300).contains(&response.status) => {
                let body: Value = serde_json::from_str(&response.body)
                    .map_err(|_| ClassifyError::InvalidAnswer)?;
                let content = body["choices"][0]["message"]["content"]
                    .as_str()
                    .unwrap_or_default();
                match parse_classification(content) {
                    Ok(classification) => {
                        let usage = parse_usage(&body);
                        return Ok(Outcome {
                            classification,
                            usage,
                            cost_usd: cost_usd(model, &usage, peak),
                            attempts: attempt,
                        });
                    }
                    Err(error) => error,
                }
            }
            Ok(response) => status_error(response.status),
            Err(error) => error,
        };
        match decide(failure, attempt) {
            Decision::Retry(delay) => {
                std::thread::sleep(delay);
                attempt += 1;
            }
            Decision::Stop(error) => return Err(error),
        }
    }
}

/// Keyring-backed provider for reels. Only OpenAI-compatible wires can carry the
/// JSON plus image payload, so Yandex and GigaChat are rejected explicitly.
pub struct Provider {
    pub base: String,
    pub model: String,
    pub key: String,
}

pub fn provider(dir: &Path) -> Result<Provider, ClassifyError> {
    let provider = ai::reel_provider(dir).map_err(|code| match code.as_str() {
        "ai_disabled" => ClassifyError::Disabled,
        "ai_provider_not_supported_for_reels" => ClassifyError::NotConfigured,
        _ => ClassifyError::NotConfigured,
    })?;
    Ok(Provider {
        base: provider.base,
        model: provider.model,
        key: provider.key,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FakeTransport {
        responses:
            std::cell::RefCell<std::collections::VecDeque<Result<ChatResponse, ClassifyError>>>,
    }

    impl FakeTransport {
        fn new(responses: Vec<Result<ChatResponse, ClassifyError>>) -> Self {
            Self {
                responses: std::cell::RefCell::new(responses.into()),
            }
        }
    }

    impl Transport for FakeTransport {
        fn post(&self, _request: &ChatRequest) -> Result<ChatResponse, ClassifyError> {
            self.responses
                .borrow_mut()
                .pop_front()
                .unwrap_or(Err(ClassifyError::Network))
        }
    }

    fn answer(topic: &str) -> String {
        format!(
            r#"{{"status":"ok","summary":"кратко","format":"скетч","topic":"{topic}",
                "topics_secondary":["юмор_скетч"],"hook":"х","tone":"юмор","punchline":"п",
                "hypothesis":"г","confidence":0.8}}"#
        )
    }

    fn reply(content: &str) -> ChatResponse {
        ChatResponse {
            status: 200,
            body: json!({
                "choices": [{"message": {"content": content}}],
                "usage": {"prompt_tokens": 1000, "completion_tokens": 200,
                          "prompt_cache_hit_tokens": 400, "prompt_cache_miss_tokens": 600}
            })
            .to_string(),
        }
    }

    fn request() -> ChatRequest {
        ChatRequest {
            url: "https://example.test/chat/completions".into(),
            bearer: "secret".into(),
            body: json!({}),
        }
    }

    #[test]
    fn payload_contains_only_public_reel_fields() {
        let hashtags = vec!["#мем".to_owned()];
        let value = payload(
            &PublicReel {
                url: "https://www.instagram.com/reel/AAA/",
                author: Some("author"),
                caption: Some("подпись"),
                hashtags: &hashtags,
                likes: Some(10),
                comments: Some(2),
                duration_ms: Some(45_000),
                transcript: Some("речь"),
            },
            11,
        );
        let keys: Vec<&str> = value
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        for key in keys {
            assert!(
                !key.contains("sender")
                    && !key.contains("reaction")
                    && !key.contains("conversation")
                    && key != "message_id",
                "{key} must not be sent"
            );
        }
        assert_eq!(value["frames"], 11);
        assert_eq!(value["duration_sec"], 45.0);
    }

    #[test]
    fn prompt_pins_language_and_taxonomy() {
        let ru = system_prompt(Schema::Full, "ru");
        assert!(ru.contains("русском"));
        assert!(ru.contains("отношения_знакомства"));
        assert!(ru.contains("Хештеги не считай содержимым"));
        let en = system_prompt(Schema::Minimal, "en");
        assert!(en.contains("английском"));
        assert!(!en.contains("hypothesis"));
    }

    #[test]
    fn images_turn_the_user_turn_into_content_parts() {
        let body = request_body(
            "deepseek-flash",
            Schema::Full,
            "ru",
            &json!({"a": 1}),
            &["data:image/jpeg;base64,QQ==".to_owned()],
            900,
        );
        let content = &body["messages"][1]["content"];
        assert_eq!(content.as_array().unwrap().len(), 2);
        assert_eq!(content[0]["type"], "text");
        assert_eq!(content[1]["type"], "image_url");

        let text_only = request_body("m", Schema::Full, "ru", &json!({"a": 1}), &[], 900);
        assert!(text_only["messages"][1]["content"].is_string());
        assert_eq!(text_only["thinking"]["type"], "disabled");
    }

    #[test]
    fn image_part_reads_a_frame_and_reports_a_data_url() {
        let path = std::env::temp_dir().join(format!("instanal-frame-{}.jpg", std::process::id()));
        std::fs::write(&path, b"jpeg").unwrap();
        let part = image_part(&path).unwrap();
        assert!(part.starts_with("data:image/jpeg;base64,"));
        let _ = std::fs::remove_file(&path);
        assert!(image_part(Path::new("missing-frame.jpg")).is_err());
    }

    #[test]
    fn answer_is_validated_against_the_taxonomy() {
        let ok = parse_classification(&answer("мем")).unwrap();
        assert_eq!(ok.topic.as_deref(), Some("мем"));
        assert_eq!(ok.topics_secondary, vec!["юмор_скетч".to_owned()]);

        assert_eq!(
            parse_classification(&answer("нет_такой_темы")).unwrap_err(),
            ClassifyError::InvalidAnswer
        );
        let bad_confidence = r#"{"status":"ok","confidence":1.5}"#;
        assert_eq!(
            parse_classification(bad_confidence).unwrap_err(),
            ClassifyError::InvalidAnswer
        );
        let bad_status = r#"{"status":"error"}"#;
        assert_eq!(
            parse_classification(bad_status).unwrap_err(),
            ClassifyError::InvalidAnswer
        );
        let fenced = format!("```json\n{}\n```", answer("спорт"));
        assert_eq!(
            parse_classification(&fenced).unwrap().topic.as_deref(),
            Some("спорт")
        );
    }

    #[test]
    fn usage_and_cost_follow_the_price_list() {
        let body: Value = serde_json::from_str(
            r#"{"usage":{"prompt_tokens":1000,"completion_tokens":200,
                "prompt_cache_hit_tokens":400,"prompt_cache_miss_tokens":600,
                "completion_tokens_details":{"reasoning_tokens":0}}}"#,
        )
        .unwrap();
        let usage = parse_usage(&body);
        assert_eq!(usage.cache_miss, 600);
        assert_eq!(usage.cache_hit, 400);

        let off = cost_usd("deepseek-flash", &usage, false).unwrap();
        let expected = (600.0 * 0.15 + 400.0 * 0.003 + 200.0 * 0.60) / 1_000_000.0;
        assert!((off - expected).abs() < 1e-12);

        let on = cost_usd("deepseek-flash", &usage, true).unwrap();
        assert!(on > off);
        assert!(cost_usd("some-unknown-model", &usage, false).is_none());
    }

    #[test]
    fn peak_windows_match_the_provider_calendar() {
        use chrono::TimeZone;
        assert!(is_peak(2, true));
        assert!(is_peak(7, true));
        assert!(!is_peak(2, false));
        assert!(!is_peak(4, true));
        assert!(!is_peak(12, true));
        // 2026-12-12 is a Saturday, 2026-12-14 is a Monday.
        assert!(!peak_at(
            chrono::Utc.with_ymd_and_hms(2026, 12, 12, 2, 0, 0).unwrap()
        ));
        assert!(peak_at(
            chrono::Utc.with_ymd_and_hms(2026, 12, 14, 2, 0, 0).unwrap()
        ));
    }

    #[test]
    fn retry_policy_stops_at_three_rate_limits_and_one_bad_answer() {
        assert!(matches!(
            decide(ClassifyError::RateLimited, 1),
            Decision::Retry(_)
        ));
        assert!(matches!(
            decide(ClassifyError::RateLimited, 2),
            Decision::Retry(_)
        ));
        assert_eq!(
            decide(ClassifyError::RateLimited, 3),
            Decision::Stop(ClassifyError::RateLimited)
        );
        assert_eq!(
            decide(ClassifyError::Unauthorized, 1),
            Decision::Stop(ClassifyError::Unauthorized)
        );
        assert!(matches!(
            decide(ClassifyError::InvalidAnswer, 1),
            Decision::Retry(_)
        ));
        assert_eq!(
            decide(ClassifyError::InvalidAnswer, 2),
            Decision::Stop(ClassifyError::InvalidAnswer)
        );
        assert!(matches!(
            decide(ClassifyError::Unavailable, 3),
            Decision::Retry(_)
        ));
        assert_eq!(
            decide(ClassifyError::Unavailable, 4),
            Decision::Stop(ClassifyError::Unavailable)
        );
    }

    #[test]
    fn classify_returns_a_validated_answer_with_usage() {
        let transport = FakeTransport::new(vec![Ok(reply(&answer("мем")))]);
        let outcome = classify(&transport, &request(), "deepseek-flash", false).unwrap();
        assert_eq!(outcome.classification.topic.as_deref(), Some("мем"));
        assert_eq!(outcome.usage.prompt, 1000);
        assert_eq!(outcome.attempts, 1);
        assert!(outcome.cost_usd.unwrap() > 0.0);
    }

    #[test]
    fn classify_retries_a_broken_answer_once() {
        let transport = FakeTransport::new(vec![Ok(reply("не json")), Ok(reply(&answer("спорт")))]);
        let outcome = classify(&transport, &request(), "deepseek-flash", false).unwrap();
        assert_eq!(outcome.classification.topic.as_deref(), Some("спорт"));
        assert_eq!(outcome.attempts, 2);
    }

    #[test]
    fn classify_stops_on_auth_errors() {
        let transport = FakeTransport::new(vec![Ok(ChatResponse {
            status: 401,
            body: String::new(),
        })]);
        assert_eq!(
            classify(&transport, &request(), "deepseek-flash", false).unwrap_err(),
            ClassifyError::Unauthorized
        );
    }
}
