//! Optional AI analysis.
//!
//! Provider handling follows a registry + adapter model: every provider is a
//! small spec (base URL, default model, wire format, auth kind) and the
//! transport adapts it. OpenAI, DeepSeek and OpenCode Go share one
//! OpenAI-compatible adapter; GigaChat adds an OAuth token step; Yandex uses
//! its native `foundationModels` payload. Only aggregated metrics are sent:
//! no message texts, usernames, conversation ids or credentials.

use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

use instanal_core::metrics::{DashboardData, Granularity, Period, ReactionType};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

const SETTINGS_FILE: &str = "ai-settings.json";
const KEYRING_SERVICE: &str = "com.marakogr.instanal.ai";
const MAX_TEXT: usize = 20_000;

pub const SYSTEM_PROMPT: &str = "Ты аналитик переписки в Instagram. На вход приходят только \
агрегированные метрики: количество отправленных и полученных Reels, реакции, записи и \
покрытие периода. Текстов сообщений нет. Задача — дать аккуратный, полезный разбор.\n\
Правила: отделяй наблюдения (что прямо видно в числах) от гипотез; не делай выводов о \
психическом здоровье, намерениях, романтических чувствах или «качестве дружбы»; не \
превращай метрики в рейтинг людей; не утверждай причинность по корреляции; явно отмечай \
неполное покрытие истории и выбранный период; если данных мало, скажи об этом. Отвечай \
по-русски, структурой из 4–8 коротких пунктов и одним выводом. Без медицинских или \
диагностических формулировок.";

pub const COMPARISON_PROMPT: &str = "Ты аналитик нескольких переписок в Instagram. На вход \
приходят только агрегированные метрики по участникам A, B, C, D: Reels, реакции, записи, \
покрытие. Текстов нет. Сравни паттерны общения и назови различия.\n\
Правила: это не рейтинг людей и не оценка отношений; не делай выводов о личности, \
психическом здоровье, намерениях или чувствах; отделяй наблюдения от гипотез; отмечай \
разное покрытие истории, которое может объяснять различия; не утверждай причинность. \
Ответь по-русски: 4–8 пунктов и короткий вывод.";

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AiProvider {
    OpenAi,
    DeepSeek,
    OpenCodeGo,
    GigaChat,
    Yandex,
    Custom,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Wire {
    OpenAi,
    GigaChat,
    Yandex,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Auth {
    Bearer,
    YandexApiKey,
    GigaChatOAuth,
}

struct ProviderSpec {
    base: &'static str,
    model: &'static str,
    wire: Wire,
    auth: Auth,
}

struct Spec {
    base: String,
    model: String,
    wire: Wire,
    auth: Auth,
}

impl AiProvider {
    fn spec(self) -> ProviderSpec {
        match self {
            Self::OpenAi => ProviderSpec {
                base: "https://api.openai.com/v1",
                model: "gpt-4o-mini",
                wire: Wire::OpenAi,
                auth: Auth::Bearer,
            },
            Self::DeepSeek => ProviderSpec {
                base: "https://api.deepseek.com",
                model: "deepseek-chat",
                wire: Wire::OpenAi,
                auth: Auth::Bearer,
            },
            Self::OpenCodeGo => ProviderSpec {
                base: "https://opencode.ai/zen/go/v1",
                model: "deepseek-v4.1-flash",
                wire: Wire::OpenAi,
                auth: Auth::Bearer,
            },
            Self::GigaChat => ProviderSpec {
                base: "https://api.giga.chat/v1",
                model: "GigaChat",
                wire: Wire::GigaChat,
                auth: Auth::GigaChatOAuth,
            },
            Self::Yandex => ProviderSpec {
                base: "https://llm.api.cloud.yandex.net/foundationModels/v1",
                model: "yandexgpt-lite",
                wire: Wire::Yandex,
                auth: Auth::YandexApiKey,
            },
            Self::Custom => ProviderSpec {
                base: "",
                model: "",
                wire: Wire::OpenAi,
                auth: Auth::Bearer,
            },
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::OpenAi => "open_ai",
            Self::DeepSeek => "deep_seek",
            Self::OpenCodeGo => "open_code_go",
            Self::GigaChat => "giga_chat",
            Self::Yandex => "yandex",
            Self::Custom => "custom",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct AiSettings {
    pub provider: AiProvider,
    pub model: String,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub folder_id: Option<String>,
    #[serde(default)]
    pub enabled: bool,
}

impl Default for AiSettings {
    fn default() -> Self {
        Self {
            provider: AiProvider::OpenAi,
            model: AiProvider::OpenAi.spec().model.to_owned(),
            base_url: None,
            folder_id: None,
            enabled: false,
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct AiSettingsInput {
    pub provider: AiProvider,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub folder_id: Option<String>,
    #[serde(default)]
    pub enabled: bool,
    /// Only present when the user enters a new key; it is never returned.
    #[serde(default)]
    pub api_key: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct AiSettingsView {
    pub provider: AiProvider,
    pub model: String,
    pub base_url: String,
    pub folder_id: Option<String>,
    pub enabled: bool,
    pub configured: bool,
}

#[derive(Debug, Serialize)]
pub struct AiAnalysis {
    pub provider: String,
    pub model: String,
    pub text: String,
}

pub fn settings_path(dir: &Path) -> PathBuf {
    dir.join(SETTINGS_FILE)
}

pub fn load_settings(dir: &Path) -> AiSettings {
    fs::read(settings_path(dir))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn save_settings_file(dir: &Path, settings: &AiSettings) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(settings).map_err(|_| "ai_settings_failed")?;
    let path = settings_path(dir);
    let temporary = path.with_extension("json.tmp");
    fs::write(&temporary, bytes).map_err(|_| "ai_settings_failed".to_owned())?;
    fs::rename(temporary, path).map_err(|_| "ai_settings_failed".to_owned())
}

fn normalize(input: &AiSettingsInput) -> Result<AiSettings, String> {
    let spec = input.provider.spec();
    let model = input
        .model
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(spec.model);
    if model.len() > 200 || model.chars().any(char::is_whitespace) {
        return Err("invalid_model".to_owned());
    }
    let base = input
        .base_url
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(spec.base);
    if base.is_empty() {
        return Err("invalid_base_url".to_owned());
    }
    let parsed = url::Url::parse(base).map_err(|_| "invalid_base_url")?;
    let local_host = matches!(parsed.host_str(), Some("127.0.0.1" | "localhost"));
    if parsed.scheme() != "https" && !(parsed.scheme() == "http" && local_host) {
        return Err("invalid_base_url".to_owned());
    }
    let folder = input
        .folder_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if input.provider == AiProvider::Yandex && folder.is_none() {
        return Err("invalid_folder".to_owned());
    }
    if let Some(folder) = folder
        && (folder.len() > 100 || !folder.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
    {
        return Err("invalid_folder".to_owned());
    }
    if let Some(key) = input.api_key.as_deref() {
        let key = key.trim();
        if key.is_empty() || key.len() > 4096 || key.chars().any(char::is_control) {
            return Err("invalid_key".to_owned());
        }
    }
    Ok(AiSettings {
        provider: input.provider,
        model: model.to_owned(),
        base_url: Some(base.trim_end_matches('/').to_owned()),
        folder_id: folder.map(str::to_owned),
        enabled: input.enabled,
    })
}

fn keyring_entry(provider: AiProvider) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, provider.id())
        .map_err(|_| "secure_storage_unavailable".to_owned())
}

fn stored_key(provider: AiProvider) -> Option<String> {
    keyring_entry(provider)
        .ok()?
        .get_password()
        .ok()
        .filter(|value| !value.is_empty())
}

fn store_key(provider: AiProvider, key: &str) -> Result<(), String> {
    if keyring_entry(provider)?.set_password(key).is_err() {
        return Err("secure_storage_unavailable".to_owned());
    }
    Ok(())
}

fn drop_key(provider: AiProvider) -> Result<(), String> {
    let entry = keyring_entry(provider)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("secure_storage_unavailable".to_owned()),
    }
}

pub fn save(
    dir: &Path,
    input: &AiSettingsInput,
) -> Result<AiSettingsView, String> {
    let settings = normalize(input)?;
    if let Some(key) = input.api_key.as_deref().map(str::trim) {
        store_key(settings.provider, key)?;
    }
    save_settings_file(dir, &settings)?;
    view(dir)
}

pub fn view(dir: &Path) -> Result<AiSettingsView, String> {
    let settings = load_settings(dir);
    let spec = settings.provider.spec();
    Ok(AiSettingsView {
        provider: settings.provider,
        model: settings.model.clone(),
        base_url: settings
            .base_url
            .clone()
            .unwrap_or_else(|| spec.base.to_owned()),
        folder_id: settings.folder_id.clone(),
        enabled: settings.enabled,
        configured: stored_key(settings.provider).is_some(),
    })
}

pub fn clear(dir: &Path) -> Result<(), String> {
    let settings = load_settings(dir);
    drop_key(settings.provider)?;
    let _ = fs::remove_file(settings_path(dir));
    Ok(())
}

fn resolved(settings: &AiSettings) -> Spec {
    let spec = settings.provider.spec();
    Spec {
        base: settings
            .base_url
            .clone()
            .unwrap_or_else(|| spec.base.to_owned())
            .trim_end_matches('/')
            .to_owned(),
        model: settings.model.clone(),
        wire: spec.wire,
        auth: spec.auth,
    }
}

fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(60))
        .user_agent("Instanal desktop")
        .build()
        .map_err(|_| "ai_network".to_owned())
}

fn http_error(status: u16) -> String {
    match status {
        401 | 403 => "ai_unauthorized",
        429 => "ai_rate_limited",
        500..=599 => "ai_provider_unavailable",
        _ => "ai_provider_error",
    }
    .to_owned()
}

/// Provider messages may echo request details; keep the code, the status and a
/// short single-line message, never headers or the key.
fn sanitize_detail(raw: &str) -> String {
    let single = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>();
    single.split_whitespace().collect::<Vec<_>>().join(" ")
        .chars()
        .take(240)
        .collect()
}

fn error_detail(body: &str) -> Option<String> {
    let value: Value = serde_json::from_str(body).ok()?;
    let message = value["error"]["message"]
        .as_str()
        .or_else(|| value["message"].as_str())
        .or_else(|| value["detail"].as_str())?;
    let detail = sanitize_detail(message);
    (!detail.is_empty()).then_some(detail)
}

fn response_shape(value: &Value) -> String {
    let choices = value["choices"].as_array().map_or(0, Vec::len);
    let finish = value["choices"][0]["finish_reason"].as_str().unwrap_or("-");
    let content = &value["choices"][0]["message"]["content"];
    let content_kind = match content {
        Value::String(text) => format!("string({})", text.chars().count()),
        Value::Array(parts) => format!("array({})", parts.len()),
        Value::Null => "null".to_owned(),
        Value::Object(_) => "object".to_owned(),
        _ => "other".to_owned(),
    };
    let keys = value
        .as_object()
        .map(|map| map.keys().cloned().collect::<Vec<_>>().join(","))
        .unwrap_or_default();
    format!("choices={choices}; finish={finish}; content={content_kind}; keys={keys}")
}

fn is_reasoning_model(model: &str) -> bool {
    let model = model.to_ascii_lowercase();
    model.starts_with("o1")
        || model.starts_with("o3")
        || model.starts_with("o4")
        || model.starts_with("gpt-5")
        || model.starts_with("gpt5")
        || model.contains("reasoner")
        || model.contains("reasoning")
}

fn openai_body(model: &str, system: &str, user: &str, provider: AiProvider) -> Value {
    let reasoning = is_reasoning_model(model);
    let mut body = json!({
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "stream": false,
    });
    let object = body.as_object_mut().expect("json object");
    if reasoning {
        // Reasoning tokens share the output budget; leave room for the answer
        // and ask for a shallow reasoning pass on providers that support it.
        object.insert("max_completion_tokens".into(), json!(4096));
        if matches!(provider, AiProvider::OpenAi | AiProvider::OpenCodeGo) {
            object.insert("reasoning_effort".into(), json!("low"));
        }
    } else {
        object.insert("temperature".into(), json!(0.3));
        object.insert("max_tokens".into(), json!(2400));
    }
    body
}

fn yandex_body(model: &str, folder: &str, system: &str, user: &str) -> Value {
    let uri = if model.starts_with("gpt://") {
        model.to_owned()
    } else {
        format!("gpt://{folder}/{model}/latest")
    };
    json!({
        "modelUri": uri,
        "completionOptions": {"stream": false, "temperature": 0.3, "maxTokens": "2400"},
        "messages": [
            {"role": "system", "text": system},
            {"role": "user", "text": user},
        ],
    })
}

fn text_from_content(content: &Value) -> Option<String> {
    match content {
        Value::String(text) => Some(text.clone()),
        // Some providers return content as typed parts.
        Value::Array(parts) => {
            let joined = parts
                .iter()
                .filter_map(|part| {
                    part["text"]
                        .as_str()
                        .or_else(|| part["content"].as_str())
                        .map(str::to_owned)
                })
                .collect::<Vec<_>>()
                .join("");
            Some(joined)
        }
        _ => None,
    }
}

fn parse_openai(value: &Value) -> Option<String> {
    let message = &value["choices"][0]["message"];
    let text = text_from_content(&message["content"])
        .or_else(|| value["choices"][0]["text"].as_str().map(str::to_owned))
        .or_else(|| value["output_text"].as_str().map(str::to_owned));
    text.map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty())
}

fn parse_yandex(value: &Value) -> Option<String> {
    let alternative = &value["alternatives"][0];
    if alternative["status"].as_str() != Some("ALTERNATIVE_STATUS_FINAL") {
        return None;
    }
    alternative["message"]["text"]
        .as_str()
        .map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty())
}

fn gigachat_token(base: &str, key: &str) -> Result<String, String> {
    let oauth = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "ai_network".to_owned())?;
    let response = oauth
        .post("https://ngw.devices.sberbank.ru:9443/api/v2/oauth")
        .header("RqUID", uuid::Uuid::new_v4().to_string())
        .header("Authorization", format!("Basic {key}"))
        .header("Accept", "application/json")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body("scope=GIGACHAT_API_PERS")
        .send()
        .map_err(|_| "ai_network".to_owned())?;
    if !response.status().is_success() {
        return Err(http_error(response.status().as_u16()));
    }
    let value: Value = response.json().map_err(|_| "ai_invalid_response".to_owned())?;
    value["access_token"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "ai_invalid_response".to_owned())
        .map(|token| {
            let _ = base;
            token
        })
}

fn send(settings: &AiSettings, system: &str, user: &str) -> Result<String, String> {
    if !settings.enabled {
        return Err("ai_disabled".to_owned());
    }
    let key = stored_key(settings.provider).ok_or_else(|| "ai_not_configured".to_owned())?;
    let spec = resolved(settings);
    let client = client()?;
    let (url, body, token) = match spec.wire {
        Wire::Yandex => (
            format!("{}/completion", spec.base),
            yandex_body(
                &spec.model,
                settings.folder_id.as_deref().unwrap_or_default(),
                system,
                user,
            ),
            key,
        ),
        Wire::GigaChat => {
            let token = gigachat_token(&spec.base, &key)?;
            (
                format!("{}/chat/completions", spec.base),
                openai_body(&spec.model, system, user, settings.provider),
                token,
            )
        }
        Wire::OpenAi => (
            format!("{}/chat/completions", spec.base),
            openai_body(&spec.model, system, user, settings.provider),
            key,
        ),
    };
    let mut request = client.post(url).json(&body);
    request = match spec.auth {
        Auth::YandexApiKey => request.header("Authorization", format!("Api-Key {token}")),
        Auth::Bearer | Auth::GigaChatOAuth => {
            request.header("Authorization", format!("Bearer {token}"))
        }
    };
    let response = request.send().map_err(|error| {
        if error.is_timeout() {
            "ai_timeout".to_owned()
        } else {
            "ai_network".to_owned()
        }
    })?;
    let status = response.status();
    let body = response
        .text()
        .map_err(|_| "ai_invalid_response: тело ответа не прочитано".to_owned())?;
    if !status.is_success() {
        let code = http_error(status.as_u16());
        let detail = error_detail(&body)
            .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
        return Err(format!("{code}: {detail}"));
    }
    let value: Value = serde_json::from_str(&body)
        .map_err(|_| "ai_invalid_response: ответ не JSON".to_owned())?;
    let text = match spec.wire {
        Wire::Yandex => {
            let alternative_status = value["alternatives"][0]["status"]
                .as_str()
                .unwrap_or("missing");
            if alternative_status != "ALTERNATIVE_STATUS_FINAL" {
                return Err(format!("ai_filtered: {alternative_status}"));
            }
            parse_yandex(&value)
        }
        _ => {
            let finish = value["choices"][0]["finish_reason"].as_str().unwrap_or("");
            if let Some(refusal) = value["choices"][0]["message"]["refusal"].as_str()
                && !refusal.trim().is_empty()
            {
                return Err(format!("ai_refused: {}", sanitize_detail(refusal)));
            }
            if finish == "content_filter" {
                return Err("ai_filtered: content_filter".to_owned());
            }
            let parsed = parse_openai(&value);
            if parsed.is_none() && finish == "length" {
                return Err("ai_truncated: finish_reason=length".to_owned());
            }
            parsed
        }
    }
    .ok_or_else(|| format!("ai_invalid_response: {}", response_shape(&value)))?;
    Ok(text.chars().take(MAX_TEXT).collect())
}

fn reaction_types(types: &[ReactionType]) -> Value {
    Value::Array(
        types
            .iter()
            .map(|item| json!({"emoji": item.emoji, "count": item.count}))
            .collect(),
    )
}

pub fn conversation_payload(data: &DashboardData, timezone: &str) -> String {
    let payload = json!({
        "scope": "one conversation",
        "timezone": timezone,
        "coverage": {"first_ms": data.coverage.first_ms, "last_ms": data.coverage.last_ms},
        "totals": {
            "reels_total": data.totals.total,
            "sent": data.totals.sent,
            "received": data.totals.received,
            "reaction_rate": data.totals.reaction_rate,
            "reactions_by_owner": data.totals.reactions_by_me,
            "reactions_by_other": data.totals.reactions_by_friend,
        },
        "records": data.records,
        "text_messages": data.text_messages,
        "system_messages": data.system_messages,
        "activity": data.activity.iter().map(|item| json!({
            "bucket": item.bucket,
            "sent": item.sent,
            "received": item.received,
            "reactions_by_owner": item.reactions_by_me,
            "reactions_by_other": item.reactions_by_friend,
            "records": item.messages,
        })).collect::<Vec<_>>(),
        "reaction_types_by_owner": reaction_types(&data.reactions_by_me_types),
        "reaction_types_by_other": reaction_types(&data.reactions_by_friend_types),
    });
    format!("Метрики разговора (JSON):\n{payload}")
}

pub fn comparison_payload(items: &[DashboardData], timezone: &str) -> String {
    let payload = items
        .iter()
        .enumerate()
        .map(|(index, data)| {
            json!({
                "participant": ((b'A' + index as u8) as char).to_string(),
                "coverage": {"first_ms": data.coverage.first_ms, "last_ms": data.coverage.last_ms},
                "totals": {
                    "reels_total": data.totals.total,
                    "sent": data.totals.sent,
                    "received": data.totals.received,
                    "reaction_rate": data.totals.reaction_rate,
                    "reactions_by_owner": data.totals.reactions_by_me,
                    "reactions_by_other": data.totals.reactions_by_friend,
                },
                "records": data.records,
                "reaction_types_by_owner": reaction_types(&data.reactions_by_me_types),
                "reaction_types_by_other": reaction_types(&data.reactions_by_friend_types),
            })
        })
        .collect::<Vec<_>>();
    format!(
        "Метрики сравнения (JSON), часовой пояс {timezone}:\n{}",
        Value::Array(payload)
    )
}

pub fn analyze_conversation(
    dir: &Path,
    data: &DashboardData,
    timezone: &str,
) -> Result<AiAnalysis, String> {
    let settings = load_settings(dir);
    let text = send(
        &settings,
        SYSTEM_PROMPT,
        &conversation_payload(data, timezone),
    )?;
    Ok(AiAnalysis {
        provider: settings.provider.id().to_owned(),
        model: settings.model,
        text,
    })
}

pub fn analyze_comparison(
    dir: &Path,
    items: &[DashboardData],
    timezone: &str,
) -> Result<AiAnalysis, String> {
    let settings = load_settings(dir);
    let text = send(
        &settings,
        COMPARISON_PROMPT,
        &comparison_payload(items, timezone),
    )?;
    Ok(AiAnalysis {
        provider: settings.provider.id().to_owned(),
        model: settings.model,
        text,
    })
}

/// Keep `Period`/`Granularity` in the public surface for the commands module
/// without re-exporting the whole metrics types.
pub fn valid_request(period: Period, granularity: Granularity) -> bool {
    period.valid() && matches!(granularity, Granularity::Day | Granularity::Week | Granularity::Month)
}

#[cfg(test)]
mod tests {
    use super::*;
    use instanal_core::metrics::{ActivityMonth, Coverage, Totals};

    fn sample() -> DashboardData {
        DashboardData {
            activity: vec![ActivityMonth {
                bucket: "2026-11-01".into(),
                sent: 3,
                received: 2,
                reactions_by_me: 1,
                reactions_by_friend: 4,
                messages: 9,
            }],
            totals: Totals {
                total: 5,
                sent: 3,
                received: 2,
                reaction_rate: Some(0.5),
                reactions_by_me: 1,
                reactions_by_friend: 4,
            },
            records: 12,
            text_messages: 3,
            system_messages: 1,
            coverage: Coverage {
                first_ms: Some(1_700_000_000_000),
                last_ms: Some(1_710_000_000_000),
            },
            reactions_by_me_types: vec![ReactionType {
                emoji: "❤".into(),
                count: 1,
            }],
            reactions_by_friend_types: vec![ReactionType {
                emoji: "🔥".into(),
                count: 4,
            }],
        }
    }

    #[test]
    fn payload_contains_aggregates_only() {
        let payload = conversation_payload(&sample(), "Europe/Moscow");
        assert!(payload.contains("\"sent\":3"));
        assert!(payload.contains("\"emoji\":\"❤\""));
        assert!(payload.contains("Europe/Moscow"));
        for forbidden in ["@", "instagram.com", "message_id", "sender"] {
            assert!(!payload.contains(forbidden), "payload leaked {forbidden}");
        }
    }

    #[test]
    fn comparison_uses_letters_not_names() {
        let payload = comparison_payload(&[sample(), sample()], "UTC");
        assert!(payload.contains("\"participant\":\"A\""));
        assert!(payload.contains("\"participant\":\"B\""));
        assert!(!payload.contains("Алексей"));
    }

    #[test]
    fn provider_specs_match_documented_contracts() {
        assert_eq!(
            AiProvider::OpenCodeGo.spec().base,
            "https://opencode.ai/zen/go/v1"
        );
        assert_eq!(AiProvider::Yandex.spec().wire, Wire::Yandex);
        assert_eq!(AiProvider::GigaChat.spec().auth, Auth::GigaChatOAuth);
        assert_eq!(AiProvider::DeepSeek.spec().auth, Auth::Bearer);
    }

    #[test]
    fn yandex_requires_folder_and_https_base() {
        let input = AiSettingsInput {
            provider: AiProvider::Yandex,
            model: None,
            base_url: None,
            folder_id: None,
            enabled: true,
            api_key: Some("secret".into()),
        };
        assert_eq!(normalize(&input), Err("invalid_folder".to_owned()));
        let input = AiSettingsInput {
            provider: AiProvider::Custom,
            model: Some("custom-model".into()),
            base_url: Some("http://example.com/v1".into()),
            folder_id: None,
            enabled: true,
            api_key: None,
        };
        assert_eq!(normalize(&input), Err("invalid_base_url".to_owned()));
    }

    #[test]
    fn response_parsers_require_a_final_non_empty_answer() {
        let openai = json!({"choices": [{"message": {"content": "  ответ  "}}]});
        assert_eq!(parse_openai(&openai).as_deref(), Some("ответ"));
        assert_eq!(parse_openai(&json!({"choices": []})), None);
        let yandex = json!({"alternatives": [{"status": "ALTERNATIVE_STATUS_FINAL", "message": {"text": "ok"}}]});
        assert_eq!(parse_yandex(&yandex).as_deref(), Some("ok"));
        let partial = json!({"alternatives": [{"status": "ALTERNATIVE_STATUS_PARTIAL", "message": {"text": "ok"}}]});
        assert_eq!(parse_yandex(&partial), None);
    }

    #[test]
    fn typed_content_parts_are_joined() {
        let value = json!({"choices": [{"message": {"content": [
            {"type": "text", "text": "Первая часть. "},
            {"type": "text", "text": "Вторая."}
        ]}}]});
        assert_eq!(parse_openai(&value).as_deref(), Some("Первая часть. Вторая."));
    }

    #[test]
    fn reasoning_models_use_the_supported_token_cap_and_no_temperature() {
        let body = openai_body("gpt-5-mini", "s", "u", AiProvider::OpenAi);
        assert!(body.get("max_completion_tokens").is_some());
        assert!(body.get("max_tokens").is_none());
        assert!(body.get("temperature").is_none());
        assert_eq!(body["reasoning_effort"], json!("low"));
        let classic = openai_body("gpt-4o-mini", "s", "u", AiProvider::DeepSeek);
        assert_eq!(classic["max_tokens"], json!(2400));
        assert_eq!(classic["temperature"], json!(0.3));
        assert!(classic.get("reasoning_effort").is_none());
    }

    #[test]
    fn shape_and_error_details_are_short_and_leak_free() {
        let shape = response_shape(&json!({"choices": [{"finish_reason": "length", "message": {"content": null}}], "id": "x"}));
        assert!(shape.contains("choices=1"));
        assert!(shape.contains("finish=length"));
        assert!(shape.contains("content=null"));
        assert!(shape.len() < 200);
        let detail = error_detail(r#"{"error":{"message":"Model not found\nfor this key"}}"#).unwrap();
        assert_eq!(detail, "Model not found for this key");
        assert!(!detail.contains('\n'));
        assert_eq!(error_detail("not json"), None);
    }

    #[test]
    fn settings_round_trip_never_contains_the_key() {
        let dir = std::env::temp_dir().join(format!(
            "instanal-ai-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let input = AiSettingsInput {
            provider: AiProvider::DeepSeek,
            model: Some("deepseek-chat".into()),
            base_url: None,
            folder_id: None,
            enabled: true,
            api_key: None,
        };
        let stored = normalize(&input).unwrap();
        save_settings_file(&dir, &stored).unwrap();
        let raw = fs::read_to_string(settings_path(&dir)).unwrap();
        assert!(!raw.contains("api_key"));
        assert!(raw.contains("deep_seek"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn blank_or_unsafe_keys_are_rejected() {
        let base = AiSettingsInput {
            provider: AiProvider::OpenAi,
            model: None,
            base_url: None,
            folder_id: None,
            enabled: true,
            api_key: Some("   ".into()),
        };
        assert_eq!(normalize(&base), Err("invalid_key".to_owned()));
        let control = AiSettingsInput {
            api_key: Some("abc\nkey".into()),
            ..base
        };
        assert_eq!(normalize(&control), Err("invalid_key".to_owned()));
    }
}
