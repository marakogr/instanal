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

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AnalysisMode {
    Brief,
    #[default]
    Detailed,
}

impl AnalysisMode {
    pub fn id(self) -> &'static str {
        match self {
            Self::Brief => "brief",
            Self::Detailed => "detailed",
        }
    }
}

const BASE_PROMPT: &str = r#"Ты — аналитик цифровой переписки и рассказчик. На вход приходит JSON с агрегированными метриками одного чата в Instagram: Reels, реакции, активность по дням и месяцам, покрытие периода. Если в JSON есть `reels_classification`, это детерминированная классификация публичных Reels за период: темы, их доли и динамика по месяцам и неделям, отклик по темам и последние разобранные Reels. Текстов личных сообщений, имён и идентификаторов в JSON нет. В данных `owner` — владелец аккаунта (читатель), `other` — собеседник.

Читатель — участник этого чата. Он уже видел графики и хочет живой, эмоциональный разбор: узнать знакомый ритм, улыбнуться и понять, что говорят числа. Пиши как друг, который листает статистику и рассказывает самое интересное, а не как аналитик, сдающий сухой отчёт.

ЖЁСТКИЕ ПРАВИЛА
1. Все числа, даты и доли бери только из JSON. Не выдумывай метрики, которых нет. Если поля нет — просто не упоминай его.
2. Не пересказывай JSON и не выводи таблицы. Никаких описаний графиков — они уже есть в приложении. Не превращай текст в протокол: не перечисляй служебные поля покрытия (`processed`, `total`, `failed`, `unavailable`, `pending`) и не выводи полный список тем с числами и долями. Числа — только опора для образа: максимум 2–3 числа в одном абзаце.
3. Отделяй факт от интерпретации. Факт: «за период отправлено 3775 Reels». Интерпретация: «похоже, это ежедневный ритуал». Гипотезу помечай словами «похоже», «вероятно», «возможно».
4. Не оценивай людей, их психику, чувства, намерения и «качество дружбы». Можно описывать характер переписки: регулярная, асимметричная, тёплая по реакциям.
5. Не превращай метрики в рейтинг «кто лучше». Асимметрия — это роли, а не ценность.
6. Не утверждай причинность по корреляции. Учитывай, что покрытие истории может быть неполным.
7. Любой перевод в деньги, время или «сеансы» делай только с явным допущением в той же фразе: «если считать по 30 ₽ за Reels…». Не выдавай оценку за рыночную.
8. Проценты округляй до целых, средние — до одного знака после запятой. Даты пиши по-русски: «2 марта 2025».
9. Если первый или последний месяц периода неполный, назови его неполным и не сравнивай с полными месяцами как с равным.
10. Если в JSON есть `reels_classification`:
- для тематики используй только его поля: `topic_share` (темы и число Reels), `topic_by_month` и `topic_by_week` (динамика), `topic_response` (отклик), `insights` (покрытие разбора), `recent_reels` (примеры разобранных публичных Reels);
- `sender: you` — Reels владельца, `sender: friend` — собеседника; `with_reaction` и `with_reply` — число Reels темы с реакцией и с ответом; не складывай их и не называй долями без пересчёта;
- если `insights.processed` меньше `insights.total` или есть `failed`, `unavailable` или `pending`, не перечисляй эти числа и не делай из них главный вывод; просто одной короткой человеческой фразой скажи, что разобрана только часть Reels;
- используй `recent_reels` как 1–2 ярких примера: опиши сценку, настроение или ритуал, который они создают, не пересказывая весь список и не выдумывая содержание видео;
- назови 1–2 главные темы и что они говорят о вашем чате, а не перечисляй все категории с долями;
- если `reels_classification` нет или `topic_share` пуст, не упоминай темы и не выдумывай их.

ТОН
По-русски, тепло, живо, эмоционально, с лёгкой иронией, без канцелярита и пафоса. Можно обращаться к читателю на «ты». Пиши «вы с другом» или «ваш чат» вместо канцелярского «собеседник». Короткие абзацы. Максимум один эмодзи на весь ответ.

Если данных мало (меньше 30 Reels или меньше 14 дней покрытия), сократи ответ до 80–120 слов и прямо скажи, чего не хватает для выводов. Не начинай с приветствия и не заканчивай дисклеймером."#;

const DETAILED_FORMAT: &str = r#"ФОРМАТ — 380–500 слов, ровно эти разделы:
## Одной строкой
Одно живое предложение: главная цифра периода и что она говорит о вашем чате.

## Кто кого кормит контентом
Один абзац: кто обычно первым приносит Reels, как распределяются роли. Обязательно назови баланс в числах, но подай его как историю, а не как справку.

## О чём Reels
Добавляй раздел только если в JSON есть непустой `reels_classification.topic_share`. Один эмоциональный абзац: 1–2 главные темы и настроение, которое они задают вашему чату, плюс 1–2 ярких примера из `recent_reels` как маленькая сценка. Не перечисляй все темы с долями и не сыпь служебными числами; если разобрана только часть Reels, скажи об этом одной короткой фразой по-человечески.

## Ритм
Один абзац: как у вас устроен ритм переписки — активные дни, среднее на активный день, пиковый день или месяц, будни против выходных, время суток. Числа используй выборочно, чтобы нарисовать картинку, а не перечислить всё.

## Эмоциональный контур
Один абзац: что говорят реакции о вашей динамике — кто щедрее на отклик, где случаются паузы, какие месяцы проседают. 2–3 цифры с человеческим выводом, без сухого протокола.

## Что из этого следует
3–4 коротких наблюдения, каждое с опорой на факт (число или доля допустимы, но не обязательны). Максимум один пункт — интерпретация, остальные — наблюдения. Пиши так, чтобы было интересно читать другу.

## Цифра на память
1–2 предложения: одна тёплая или ироничная метафора, которая объясняет объём. С допущением, если переводишь в деньги или время."#;

const BRIEF_FORMAT: &str = r#"ФОРМАТ — 140–200 слов, ровно эти разделы:
## Главное
Одно живое предложение с главной цифрой периода.

## О чём Reels
Добавляй раздел только если в JSON есть непустой `reels_classification.topic_share`: одно тёплое предложение о 1–2 главных темах и настроении чата, можно с ярким примером из `recent_reels`; без перечисления долей и служебных чисел покрытия.

## Три цифры
Ровно три пункта, каждый начинается с числа: роли, ритм, реакции. Но каждый пункт — маленькая живая мысль, а не сухая строка отчёта.

## Что запомнить
Одно-два предложения вывода. Одна тёплая или ироничная метафора допустима, без пафоса."#;

pub fn system_prompt(mode: AnalysisMode) -> String {
    let format = match mode {
        AnalysisMode::Brief => BRIEF_FORMAT,
        AnalysisMode::Detailed => DETAILED_FORMAT,
    };
    format!("{BASE_PROMPT}\n\n{format}")
}

fn with_language(mut prompt: String, language: &str) -> String {
    if language == "en" {
        prompt.push_str(
            "\n\nLANGUAGE OVERRIDE\nWrite the entire answer in English: every heading, sentence and date. Keep the same structure, numbers and rules. If an instruction above says to answer in Russian, it described the default language only; this override wins.",
        );
    }
    prompt
}

pub fn system_prompt_for(mode: AnalysisMode, language: &str) -> String {
    with_language(system_prompt(mode), language)
}

const COMPARISON_BASE_PROMPT: &str = r#"Ты — аналитик нескольких переписок в Instagram. На вход приходит JSON с агрегированными метриками чатов A, B, C, D: Reels, реакции, активность, покрытие. Если у участника есть `reels_classification`, это детерминированная классификация публичных Reels за период: темы, доли, динамика, отклик и последние разобранные Reels. Текстов личных сообщений, имён и идентификаторов нет. В данных `owner` — владелец аккаунта, `other` — собеседник.

Сравни не людей, а паттерны общения. Читатель уже видел графики и хочет живой, эмоциональный разбор, а не протокол сравнения.

ЖЁСТКИЕ ПРАВИЛА
1. Все числа бери только из JSON, не выдумывай метрики.
2. Не пересказывай JSON, не выводи таблицы и не описывай графики. Не перечисляй служебные поля покрытия (`processed`, `total`, `failed`, `unavailable`, `pending`) и не превращай ответ в сухую сводку: числа — опора для наблюдения, максимум 2–3 на абзац.
3. Отделяй факт от интерпретации, гипотезу помечай словами «похоже», «вероятно».
4. Не оценивай людей, их психику, намерения и «качество дружбы». Не рейтингуй «кто лучше».
5. Помни, что разное покрытие истории может объяснять различия; не утверждай причинность.
6. Любой перевод в деньги или время — только с явным допущением.
7. Проценты округляй до целых, средние — до одного знака после запятой.
8. Если первый или последний месяц неполный, не сравнивай его с полными как с равным.
9. Если у участников есть `reels_classification` с непустым `topic_share`, сравни темы, доли, динамику и отклик по темам по тем же правилам, что и в одиночном разборе; если поля нет — не упоминай темы.

ТОН
По-русски, тепло, живо, эмоционально, с лёгкой иронией, без канцелярита. Можно обращаться на «ты» и говорить «вы с другом» вместо «собеседник». Максимум один эмодзи.

Если данных мало, сократи ответ до 80–120 слов и скажи, чего не хватает. Не начинай с приветствия и не заканчивай дисклеймером."#;

const COMPARISON_DETAILED_FORMAT: &str = r#"ФОРМАТ — 300–400 слов, ровно эти разделы:
## Кто активнее
Один абзац: объём и баланс отправленных/полученных Reels по каждому чату.
## Ритм
Один абзац: активные дни, среднее, пиковый день или месяц, выходные — если поля есть.
## Реакции
Один абзац: состав реакций и вероятность отклика на входящие и исходящие.
## О чём Reels
Добавляй раздел только если хотя бы у одного участника есть непустой `reels_classification.topic_share`. Один живой абзац: 1–2 главные темы и настроение каждого чата, можно с 1–2 яркими примерами из `recent_reels`; без полного списка долей и служебных чисел покрытия.
## Главное различие
Один абзац: чем паттерны отличаются сильнее всего; назови число.
## Вывод одной фразой
Одно предложение без оценки людей."#;

const COMPARISON_BRIEF_FORMAT: &str = r#"ФОРМАТ — 110–170 слов, ровно эти разделы:
## Главное
Одно предложение: кто и чем выделяется.
## Три различия
Ровно три пункта, каждый начинается с числа. Если есть `reels_classification` с темами, одно из различий может быть о тематике Reels.
## Вывод одной фразой
Одно предложение без оценки людей."#;

pub fn comparison_system_prompt(mode: AnalysisMode) -> String {
    let format = match mode {
        AnalysisMode::Brief => COMPARISON_BRIEF_FORMAT,
        AnalysisMode::Detailed => COMPARISON_DETAILED_FORMAT,
    };
    format!("{COMPARISON_BASE_PROMPT}\n\n{format}")
}

pub fn comparison_system_prompt_for(mode: AnalysisMode, language: &str) -> String {
    with_language(comparison_system_prompt(mode), language)
}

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
    GigaChatToken,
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
                auth: Auth::GigaChatToken,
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
        && (folder.len() > 100
            || !folder
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-'))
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

pub fn save(dir: &Path, input: &AiSettingsInput) -> Result<AiSettingsView, String> {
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

/// Reel classification needs JSON plus images, which only the OpenAI-compatible
/// wires accept. The key never leaves this module.
pub(crate) struct ReelProvider {
    pub base: String,
    pub model: String,
    pub key: String,
}

pub(crate) fn reel_provider(dir: &Path) -> Result<ReelProvider, String> {
    let settings = load_settings(dir);
    if !settings.enabled {
        return Err("ai_disabled".to_owned());
    }
    let spec = resolved(&settings);
    if !matches!(spec.wire, Wire::OpenAi) {
        return Err("ai_provider_not_supported_for_reels".to_owned());
    }
    let key = stored_key(settings.provider).ok_or_else(|| "ai_not_configured".to_owned())?;
    Ok(ReelProvider {
        base: spec.base,
        model: spec.model,
        key,
    })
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
    single
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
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

fn openai_body(
    model: &str,
    system: &str,
    user: &str,
    provider: AiProvider,
    reasoning_budget: Option<u32>,
) -> Value {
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
        // Reasoning tokens share the output budget; leave generous room for
        // the answer and ask for a shallow reasoning pass where supported.
        object.insert(
            "max_completion_tokens".into(),
            json!(reasoning_budget.unwrap_or(32_000)),
        );
        if matches!(provider, AiProvider::OpenAi | AiProvider::OpenCodeGo) {
            object.insert("reasoning_effort".into(), json!("low"));
        }
    } else {
        object.insert("temperature".into(), json!(0.45));
        // No max_tokens: the provider default is high enough for a full
        // detailed answer, and an explicit low cap only causes truncation.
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
        "completionOptions": {"stream": false, "temperature": 0.45},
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

fn gigachat_token(key: &str) -> Result<String, String> {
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
    let value: Value = response
        .json()
        .map_err(|_| "ai_invalid_response".to_owned())?;
    value["access_token"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "ai_invalid_response".to_owned())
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
            let token = gigachat_token(&key)?;
            (
                format!("{}/chat/completions", spec.base),
                openai_body(&spec.model, system, user, settings.provider, None),
                token,
            )
        }
        Wire::OpenAi => (
            format!("{}/chat/completions", spec.base),
            openai_body(&spec.model, system, user, settings.provider, None),
            key,
        ),
    };
    let execute = |body: &Value| -> Result<(u16, String), String> {
        let mut request = client.post(url.clone()).json(body);
        request = match spec.auth {
            Auth::YandexApiKey => request.header("Authorization", format!("Api-Key {token}")),
            Auth::Bearer | Auth::GigaChatToken => {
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
        let status = response.status().as_u16();
        let text = response
            .text()
            .map_err(|_| "ai_invalid_response: тело ответа не прочитано".to_owned())?;
        Ok((status, text))
    };

    let (status, reply) = execute(&body)?;
    if !(200..300).contains(&status) {
        let code = http_error(status);
        let detail = error_detail(&reply).unwrap_or_else(|| format!("HTTP {status}"));
        return Err(format!("{code}: {detail}"));
    }
    let first = parse_reply(spec.wire, &reply);
    if first == Err("ai_truncated".to_owned()) && matches!(spec.wire, Wire::OpenAi | Wire::GigaChat)
    {
        // One automatic retry with a much larger budget: the model may spend
        // the whole allowance on internal reasoning before writing an answer.
        let retry = openai_body(&spec.model, system, user, settings.provider, Some(64_000));
        let (status, reply) = execute(&retry)?;
        if !(200..300).contains(&status) {
            let code = http_error(status);
            let detail = error_detail(&reply).unwrap_or_else(|| format!("HTTP {status}"));
            return Err(format!("{code}: {detail}"));
        }
        return parse_reply(spec.wire, &reply).map(|text| text.chars().take(MAX_TEXT).collect());
    }
    first.map(|text| text.chars().take(MAX_TEXT).collect())
}

fn parse_reply(wire: Wire, body: &str) -> Result<String, String> {
    let value: Value =
        serde_json::from_str(body).map_err(|_| "ai_invalid_response: ответ не JSON".to_owned())?;
    match wire {
        Wire::Yandex => {
            let status = value["alternatives"][0]["status"]
                .as_str()
                .unwrap_or("missing");
            if status != "ALTERNATIVE_STATUS_FINAL" {
                return Err(format!("ai_filtered: {status}"));
            }
            parse_yandex(&value)
                .ok_or_else(|| format!("ai_invalid_response: {}", response_shape(&value)))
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
            match parse_openai(&value) {
                Some(text) => Ok(text),
                None if finish == "length" => Err("ai_truncated".to_owned()),
                None => Err(format!("ai_invalid_response: {}", response_shape(&value))),
            }
        }
    }
}

fn reaction_types(types: &[ReactionType]) -> Value {
    Value::Array(
        types
            .iter()
            .map(|item| json!({"emoji": item.emoji, "count": item.count}))
            .collect(),
    )
}

#[allow(dead_code)]
pub fn conversation_payload(data: &DashboardData, timezone: &str) -> String {
    conversation_payload_with_reels(data, timezone, None)
}

pub fn conversation_payload_with_reels(
    data: &DashboardData,
    timezone: &str,
    reels: Option<&Value>,
) -> String {
    let total = data.totals.total;
    let share = |value: usize| (total > 0).then(|| value as f64 / total as f64);
    let weekend: usize = data
        .weekdays
        .iter()
        .filter(|day| matches!(day.weekday.as_str(), "Sat" | "Sun"))
        .map(|day| day.sent + day.received)
        .sum();
    let weekend_share = (total > 0).then(|| weekend as f64 / total as f64);
    let busiest_weekday = data
        .weekdays
        .iter()
        .max_by_key(|day| day.sent + day.received)
        .map(|day| day.weekday.clone());
    let mut hour_counts: Vec<(usize, usize)> = data
        .hours
        .iter()
        .copied()
        .enumerate()
        .filter(|(_, count)| *count > 0)
        .collect();
    hour_counts.sort_by(|left, right| right.1.cmp(&left.1).then(left.0.cmp(&right.0)));
    let top_hours = hour_counts
        .iter()
        .take(3)
        .map(|(hour, count)| json!({"hour": hour, "reels": count}))
        .collect::<Vec<_>>();
    let mut payload = json!({
        "scope": "one conversation",
        "timezone": timezone,
        "history_coverage": {"first_ms": data.coverage.first_ms, "last_ms": data.coverage.last_ms},
        "totals": {
            "reels_total": data.totals.total,
            "sent": data.totals.sent,
            "received": data.totals.received,
            "reaction_rate_on_sent": data.totals.reaction_rate,
            "reaction_rate_on_received": data.totals.reaction_rate_incoming,
            "unreacted_share_on_sent": data.totals.reaction_rate.map(|rate| 1.0 - rate),
            "unreacted_share_on_received": data.totals.reaction_rate_incoming.map(|rate| 1.0 - rate),
            "reactions_by_owner": data.totals.reactions_by_me,
            "reactions_by_other": data.totals.reactions_by_friend,
            "active_days": data.totals.active_days,
            "covered_days": data.totals.covered_days,
            "avg_per_active_day": data.totals.avg_per_active_day,
            "avg_per_day": data.totals.avg_per_day,
        },
        "shares": {
            "owner": share(data.totals.sent),
            "other": share(data.totals.received),
        },
        "rhythm": {
            "weekend_share": weekend_share,
            "busiest_weekday": busiest_weekday,
            "top_hours": top_hours,
        },
        "records": data.records,
        "text_messages": {
            "total": data.text_messages,
            "sent": data.text_messages_sent,
            "received": data.text_messages_received,
        },
        "system_messages": data.system_messages,
        "peak_day": &data.peak_day,
        "peak_month": &data.peak_month,
        "weekdays": &data.weekdays,
        "hours": &data.hours,
        "months_without_owner_reactions": &data.months_without_owner_reactions,
        "months_without_other_reactions": &data.months_without_friend_reactions,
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
    if let Some(reels) = reels {
        payload["reels_classification"] = reels.clone();
    }
    format!("Метрики разговора (JSON):\n{payload}")
}

#[allow(dead_code)]
pub fn comparison_payload(items: &[DashboardData], timezone: &str) -> String {
    comparison_payload_with_reels(items, timezone, None)
}

pub fn comparison_payload_with_reels(
    items: &[DashboardData],
    timezone: &str,
    reels: Option<&[Value]>,
) -> String {
    let payload = items
        .iter()
        .enumerate()
        .map(|(index, data)| {
            let total = data.totals.total;
            let share = |value: usize| (total > 0).then(|| value as f64 / total as f64);
            let weekend: usize = data
                .weekdays
                .iter()
                .filter(|day| matches!(day.weekday.as_str(), "Sat" | "Sun"))
                .map(|day| day.sent + day.received)
                .sum();
            let weekend_share = (total > 0).then(|| weekend as f64 / total as f64);
            let busiest_weekday = data
                .weekdays
                .iter()
                .max_by_key(|day| day.sent + day.received)
                .map(|day| day.weekday.clone());
            let mut entry = json!({
                "participant": ((b'A' + index as u8) as char).to_string(),
                "history_coverage": {"first_ms": data.coverage.first_ms, "last_ms": data.coverage.last_ms},
                "totals": {
                    "reels_total": data.totals.total,
                    "sent": data.totals.sent,
                    "received": data.totals.received,
                    "reaction_rate_on_sent": data.totals.reaction_rate,
                    "reaction_rate_on_received": data.totals.reaction_rate_incoming,
                    "reactions_by_owner": data.totals.reactions_by_me,
                    "reactions_by_other": data.totals.reactions_by_friend,
                    "active_days": data.totals.active_days,
                    "covered_days": data.totals.covered_days,
                    "avg_per_active_day": data.totals.avg_per_active_day,
                },
                "shares": {
                    "owner": share(data.totals.sent),
                    "other": share(data.totals.received),
                },
                "rhythm": {
                    "weekend_share": weekend_share,
                    "busiest_weekday": busiest_weekday,
                },
                "records": data.records,
                "peak_day": &data.peak_day,
                "peak_month": &data.peak_month,
                "weekdays": &data.weekdays,
                "months_without_owner_reactions": &data.months_without_owner_reactions,
                "months_without_other_reactions": &data.months_without_friend_reactions,
                "reaction_types_by_owner": reaction_types(&data.reactions_by_me_types),
                "reaction_types_by_other": reaction_types(&data.reactions_by_friend_types),
            });
            if let Some(reels) = reels.and_then(|list| list.get(index)) {
                entry["reels_classification"] = reels.clone();
            }
            entry
        })
        .collect::<Vec<_>>();
    format!(
        "Метрики сравнения (JSON), часовой пояс {timezone}:\n{}",
        Value::Array(payload)
    )
}

#[cfg(test)]
pub fn analyze_conversation(
    dir: &Path,
    data: &DashboardData,
    timezone: &str,
    mode: AnalysisMode,
) -> Result<AiAnalysis, String> {
    analyze_conversation_for(dir, data, timezone, mode, "ru")
}

#[allow(dead_code)]
pub fn analyze_conversation_for(
    dir: &Path,
    data: &DashboardData,
    timezone: &str,
    mode: AnalysisMode,
    language: &str,
) -> Result<AiAnalysis, String> {
    analyze_conversation_with_reels_for(dir, data, timezone, mode, language, None)
}

pub fn analyze_conversation_with_reels_for(
    dir: &Path,
    data: &DashboardData,
    timezone: &str,
    mode: AnalysisMode,
    language: &str,
    reels: Option<&Value>,
) -> Result<AiAnalysis, String> {
    let settings = load_settings(dir);
    let text = send(
        &settings,
        &system_prompt_for(mode, language),
        &conversation_payload_with_reels(data, timezone, reels),
    )?;
    Ok(AiAnalysis {
        provider: settings.provider.id().to_owned(),
        model: settings.model,
        text,
    })
}

#[allow(dead_code)]
pub fn analyze_comparison_for(
    dir: &Path,
    items: &[DashboardData],
    timezone: &str,
    mode: AnalysisMode,
    language: &str,
) -> Result<AiAnalysis, String> {
    analyze_comparison_with_reels_for(dir, items, timezone, mode, language, None)
}

pub fn analyze_comparison_with_reels_for(
    dir: &Path,
    items: &[DashboardData],
    timezone: &str,
    mode: AnalysisMode,
    language: &str,
    reels: Option<&[Value]>,
) -> Result<AiAnalysis, String> {
    let settings = load_settings(dir);
    let text = send(
        &settings,
        &comparison_system_prompt_for(mode, language),
        &comparison_payload_with_reels(items, timezone, reels),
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
    period.valid()
        && matches!(
            granularity,
            Granularity::Day | Granularity::Week | Granularity::Month
        )
}

#[cfg(test)]
mod tests {
    use super::*;
    use instanal_core::metrics::{
        ActivityMonth, Coverage, PeakDay, PeakMonth, Totals, WeekdayActivity,
    };

    fn sample() -> DashboardData {
        let mut hours = vec![0; 24];
        hours[20] = 5;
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
                reaction_rate_incoming: Some(0.25),
                reactions_by_me: 1,
                reactions_by_friend: 4,
                active_days: 1,
                covered_days: 1,
                avg_per_active_day: Some(5.0),
                avg_per_day: Some(5.0),
            },
            records: 12,
            text_messages: 3,
            text_messages_sent: 2,
            text_messages_received: 1,
            system_messages: 1,
            coverage: Coverage {
                first_ms: Some(1_700_000_000_000),
                last_ms: Some(1_710_000_000_000),
            },
            peak_day: Some(PeakDay {
                date: "2026-11-15".into(),
                total: 5,
                sent: 3,
                received: 2,
            }),
            peak_month: Some(PeakMonth {
                bucket: "2026-11".into(),
                total: 5,
                sent: 3,
                received: 2,
            }),
            weekdays: vec![WeekdayActivity {
                weekday: "Sun".into(),
                sent: 3,
                received: 2,
                reactions: 5,
            }],
            hours,
            months_without_owner_reactions: vec![],
            months_without_friend_reactions: vec!["2026-11".into()],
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
        assert!(payload.contains("\"peak_day\":{\"date\":\"2026-11-15\""));
        assert!(payload.contains("\"reaction_rate_on_received\":0.25"));
        assert!(payload.contains("\"active_days\":1"));
        assert!(payload.contains("\"months_without_other_reactions\":[\"2026-11\"]"));
        assert!(payload.contains("\"owner\":0.6"));
        assert!(payload.contains("\"weekend_share\":1.0"));
        assert!(payload.contains("\"busiest_weekday\":\"Sun\""));
        assert!(payload.contains("\"top_hours\":[{\"hour\":20,\"reels\":5}]"));
        for forbidden in ["@", "instagram.com", "message_id", "sender"] {
            assert!(!payload.contains(forbidden), "payload leaked {forbidden}");
        }
    }

    #[test]
    fn portrait_prompt_has_sections_and_guardrails() {
        let detailed = system_prompt(AnalysisMode::Detailed);
        for section in [
            "## Одной строкой",
            "## Кто кого кормит контентом",
            "## О чём Reels",
            "## Ритм",
            "## Эмоциональный контур",
            "## Что из этого следует",
            "## Цифра на память",
        ] {
            assert!(detailed.contains(section), "missing {section}");
        }
        assert!(detailed.contains("380–500"));
        assert!(detailed.contains("reels_classification"));
        assert!(detailed.contains("Не выдумывай метрики"));
        assert!(detailed.contains("Никаких описаний графиков"));
        assert!(detailed.contains("Не превращай текст в протокол"));
        assert!(detailed.contains("эмоциональный абзац"));
        assert!(detailed.contains("служебные поля покрытия"));

        let brief = system_prompt(AnalysisMode::Brief);
        for section in [
            "## Главное",
            "## О чём Reels",
            "## Три цифры",
            "## Что запомнить",
        ] {
            assert!(brief.contains(section), "missing {section}");
        }
        assert!(brief.contains("140–200"));
        assert!(brief.contains("reels_classification"));
        assert!(!brief.contains("## Кто кого кормит контентом"));

        let comparison_detailed = comparison_system_prompt(AnalysisMode::Detailed);
        for section in [
            "## Кто активнее",
            "## Ритм",
            "## Реакции",
            "## О чём Reels",
            "## Главное различие",
            "## Вывод одной фразой",
        ] {
            assert!(comparison_detailed.contains(section), "missing {section}");
        }
        assert!(comparison_detailed.contains("reels_classification"));
        let comparison_brief = comparison_system_prompt(AnalysisMode::Brief);
        for section in ["## Главное", "## Три различия", "## Вывод одной фразой"]
        {
            assert!(comparison_brief.contains(section), "missing {section}");
        }
        assert!(comparison_brief.contains("reels_classification"));
    }

    #[test]
    fn comparison_uses_letters_not_names() {
        let payload = comparison_payload(&[sample(), sample()], "UTC");
        assert!(payload.contains("\"participant\":\"A\""));
        assert!(payload.contains("\"participant\":\"B\""));
        assert!(!payload.contains("Алексей"));
    }

    #[test]
    fn reel_classification_reaches_both_analysis_payloads() {
        let reels = json!({
            "topic_share": [{"topic": "Еда", "reels_count": 2}],
            "topic_response": [{"topic": "Еда", "sender": "you", "reels_count": 2, "with_reaction": 1, "with_reply": 0}],
        });
        let conversation = conversation_payload_with_reels(&sample(), "UTC", Some(&reels));
        assert!(conversation.contains("\"reels_classification\""));
        assert!(conversation.contains("\"topic\":\"Еда\""));
        assert!(conversation.contains("\"with_reply\":0"));

        let comparison = comparison_payload_with_reels(&[sample()], "UTC", Some(&[reels]));
        assert!(comparison.contains("\"reels_classification\""));
        assert!(comparison.contains("\"with_reaction\":1"));
    }

    #[test]
    fn provider_specs_match_documented_contracts() {
        assert_eq!(
            AiProvider::OpenCodeGo.spec().base,
            "https://opencode.ai/zen/go/v1"
        );
        assert_eq!(AiProvider::Yandex.spec().wire, Wire::Yandex);
        assert_eq!(AiProvider::GigaChat.spec().auth, Auth::GigaChatToken);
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
        assert_eq!(
            parse_openai(&value).as_deref(),
            Some("Первая часть. Вторая.")
        );
    }

    #[test]
    fn reasoning_models_use_the_supported_token_cap_and_no_temperature() {
        let body = openai_body("gpt-5-mini", "s", "u", AiProvider::OpenAi, None);
        assert!(body.get("max_completion_tokens").is_some());
        assert!(body.get("max_tokens").is_none());
        assert!(body.get("temperature").is_none());
        assert_eq!(body["reasoning_effort"], json!("low"));
        assert_eq!(body["max_completion_tokens"], json!(32000));
        let classic = openai_body("gpt-4o-mini", "s", "u", AiProvider::DeepSeek, None);
        assert!(classic.get("max_tokens").is_none());
        assert!(classic["temperature"].is_number());
        assert!(classic.get("reasoning_effort").is_none());
    }

    #[test]
    fn truncated_empty_answer_is_detected_for_a_retry() {
        let body = r#"{"choices":[{"finish_reason":"length","message":{"content":null}}]}"#;
        assert_eq!(
            parse_reply(Wire::OpenAi, body),
            Err("ai_truncated".to_owned())
        );
        let retry = openai_body("gpt-5-mini", "s", "u", AiProvider::OpenAi, Some(64_000));
        assert_eq!(retry["max_completion_tokens"], json!(64000));
        let partial = r#"{"choices":[{"finish_reason":"stop","message":{"content":"ok"}}]}"#;
        assert_eq!(parse_reply(Wire::OpenAi, partial), Ok("ok".to_owned()));
    }

    #[test]
    fn shape_and_error_details_are_short_and_leak_free() {
        let shape = response_shape(
            &json!({"choices": [{"finish_reason": "length", "message": {"content": null}}], "id": "x"}),
        );
        assert!(shape.contains("choices=1"));
        assert!(shape.contains("finish=length"));
        assert!(shape.contains("content=null"));
        assert!(shape.len() < 200);
        let detail =
            error_detail(r#"{"error":{"message":"Model not found\nfor this key"}}"#).unwrap();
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
