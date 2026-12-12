//! In-app update checks on top of `tauri-plugin-updater`.
//!
//! Contract: `update_status` is pure. It reports the current version, whether
//! the build has a real release feed and the last automatic result, and makes
//! no request. `update_check` and `update_install` are the only commands that
//! touch the network, and both refuse a build whose endpoint or public key is
//! still a placeholder. The startup check runs only when `auto_check` is on.
//!
//! The endpoint and the public key live in `tauri.conf.json`
//! (`plugins.updater`), never in user settings: a settings file must not be
//! able to point updates at another host. Both values are public; the signing
//! private key stays in CI secrets (see `docs/desktop/RELEASING.md`).
//!
//! Update settings are only the opt-in flag. It is stored in `updates.json` in
//! the application data directory so the startup check can read it before the
//! window exists.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_updater::UpdaterExt;

/// Plugin id in `tauri.conf.json`: `plugins.updater`.
const PLUGIN_NAME: &str = "updater";
/// Marker used by config placeholders.
const PLACEHOLDER: &str = "REPLACE_WITH";
/// Update preferences, relative to the application data directory.
const PREFS_FILE: &str = "updates.json";

/// Why the build cannot check for updates. Detailed reasons stay local; the UI
/// only shows the localized `update_not_configured` message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Readiness {
    Ready,
    MissingEndpoint,
    PlaceholderEndpoint,
    InsecureEndpoint,
    MissingPublicKey,
    PlaceholderPublicKey,
}

impl Readiness {
    fn is_ready(self) -> bool {
        self == Self::Ready
    }

    /// Stable machine-readable reason; never contains a URL or a key.
    fn reason(self) -> &'static str {
        match self {
            Self::Ready => "ready",
            Self::MissingEndpoint => "missingEndpoint",
            Self::PlaceholderEndpoint => "placeholderEndpoint",
            Self::InsecureEndpoint => "insecureEndpoint",
            Self::MissingPublicKey => "missingPublicKey",
            Self::PlaceholderPublicKey => "placeholderPublicKey",
        }
    }
}

/// The release-side part of the updater config, read from `tauri.conf.json`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct UpdaterConfig {
    pub endpoints: Vec<String>,
    pub pubkey: String,
}

impl UpdaterConfig {
    /// Reads `plugins.updater` without validating or touching the network.
    pub fn from_plugin_config(config: Option<&Value>) -> Self {
        let endpoints = config
            .and_then(|value| value.get("endpoints"))
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(|value| value.trim().to_owned())
                    .filter(|value| !value.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        let pubkey = config
            .and_then(|value| value.get("pubkey"))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_owned();
        Self { endpoints, pubkey }
    }

    /// Placeholders are refused before the plugin builds a client, so a build
    /// that ships without release keys never contacts a release host.
    pub fn readiness(&self) -> Readiness {
        let Some(endpoint) = self.endpoints.first() else {
            return Readiness::MissingEndpoint;
        };
        if self
            .endpoints
            .iter()
            .any(|value| value.contains(PLACEHOLDER))
        {
            return Readiness::PlaceholderEndpoint;
        }
        if !endpoint.starts_with("https://") {
            return Readiness::InsecureEndpoint;
        }
        if self.pubkey.is_empty() {
            return Readiness::MissingPublicKey;
        }
        if self.pubkey.contains(PLACEHOLDER) {
            return Readiness::PlaceholderPublicKey;
        }
        Readiness::Ready
    }
}

/// The guard every network command calls first. It returns before an updater
/// (and therefore an HTTP client) exists, so it cannot make a request.
pub fn ensure_ready(config: &UpdaterConfig) -> Result<(), String> {
    if config.readiness().is_ready() {
        return Ok(());
    }
    // The reason is stable and contains neither a URL nor a key.
    Err(format!(
        "update_not_configured:{}",
        config.readiness().reason()
    ))
}

/// One automatic check, kept for the settings screen. A manual check reports
/// its result directly and also updates this record.
#[derive(Debug, Clone, Serialize)]
pub struct AutoCheckOutcome {
    pub available_version: Option<String>,
    pub notes: Option<String>,
    pub error_code: Option<String>,
}

/// Facts shown by the settings screen. No request is made to build it.
#[derive(Debug, Clone, Serialize)]
pub struct UpdateStatus {
    pub current_version: String,
    pub configured: bool,
    pub auto_check: bool,
    /// Version announced by the last check, if any.
    pub available_version: Option<String>,
    pub notes: Option<String>,
    pub last_error: Option<String>,
}

/// Update preferences, persisted in the application data directory.
#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
struct Prefs {
    #[serde(default = "auto_check_default")]
    auto_check: bool,
}

fn auto_check_default() -> bool {
    true
}

impl Default for Prefs {
    fn default() -> Self {
        Self { auto_check: true }
    }
}

impl Prefs {
    fn load(directory: &Path) -> Self {
        fs::read_to_string(directory.join(PREFS_FILE))
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    fn save(self, directory: &Path) -> Result<(), String> {
        let text = serde_json::to_string_pretty(&self).map_err(|_| "update_prefs_failed")?;
        // Write then rename so a crash never leaves half a preferences file.
        let temporary = directory.join(format!("{PREFS_FILE}.tmp"));
        fs::write(&temporary, text).map_err(|_| "update_prefs_failed")?;
        fs::rename(&temporary, directory.join(PREFS_FILE))
            .map_err(|_| "update_prefs_failed".to_owned())
    }
}

/// State shared by the update commands and the startup check.
pub struct UpdateState {
    data_dir: PathBuf,
    auto_check: AtomicBool,
    last_check: Mutex<Option<AutoCheckOutcome>>,
}

impl UpdateState {
    pub fn load(data_dir: &Path) -> Self {
        Self {
            data_dir: data_dir.to_owned(),
            auto_check: AtomicBool::new(Prefs::load(data_dir).auto_check),
            last_check: Mutex::new(None),
        }
    }

    fn auto_check(&self) -> bool {
        self.auto_check.load(Ordering::Relaxed)
    }

    fn set_auto_check(&self, enabled: bool) {
        self.auto_check.store(enabled, Ordering::Relaxed);
    }

    fn record(&self, outcome: AutoCheckOutcome) {
        if let Ok(mut slot) = self.last_check.lock() {
            *slot = Some(outcome);
        }
    }

    fn last(&self) -> Option<AutoCheckOutcome> {
        self.last_check.lock().ok().and_then(|slot| slot.clone())
    }
}

fn updater_config(app: &AppHandle) -> UpdaterConfig {
    UpdaterConfig::from_plugin_config(app.config().plugins.0.get(PLUGIN_NAME))
}

fn status(app: &AppHandle, state: &UpdateState, configured: bool) -> UpdateStatus {
    let last = state.last();
    UpdateStatus {
        current_version: app.package_info().version.to_string(),
        configured,
        auto_check: state.auto_check(),
        available_version: last
            .as_ref()
            .and_then(|item| item.available_version.clone()),
        notes: last.as_ref().and_then(|item| item.notes.clone()),
        last_error: last.and_then(|item| item.error_code),
    }
}

fn current_status(app: &AppHandle, state: &UpdateState) -> UpdateStatus {
    let configured = updater_config(app).readiness().is_ready();
    status(app, state, configured)
}

/// `update_status`: current version and configuration facts, no network.
#[tauri::command]
pub fn update_status(app: AppHandle, state: State<'_, UpdateState>) -> UpdateStatus {
    current_status(&app, &state)
}

/// `update_check`: the only manual network command besides install.
#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<UpdateStatus, String> {
    ensure_ready(&updater_config(&app))?;
    let updater = app.updater().map_err(|_| "update_check_failed")?;
    let update = updater.check().await.map_err(|_| "update_check_failed")?;
    let outcome = match update {
        Some(update) => AutoCheckOutcome {
            available_version: Some(update.version),
            notes: update.body,
            error_code: None,
        },
        None => AutoCheckOutcome {
            available_version: None,
            notes: None,
            error_code: None,
        },
    };
    state.record(outcome);
    Ok(current_status(&app, &state))
}

/// `update_install`: downloads the announced release, verifies its signature
/// and installs it. The plugin exits the app on Windows; other platforms need a
/// manual restart, so the UI says so.
#[tauri::command]
pub async fn update_install(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<UpdateStatus, String> {
    ensure_ready(&updater_config(&app))?;
    let updater = app.updater().map_err(|_| "update_check_failed")?;
    let update = updater.check().await.map_err(|_| "update_check_failed")?;
    let Some(update) = update else {
        // The release disappeared or is no longer newer; report "up to date".
        state.record(AutoCheckOutcome {
            available_version: None,
            notes: None,
            error_code: None,
        });
        return Ok(current_status(&app, &state));
    };
    let version = update.version.clone();
    let notes = update.body.clone();
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|_| "update_install_failed")?;
    // The startup result described the previous version; it is stale now.
    state.record(AutoCheckOutcome {
        available_version: Some(version),
        notes,
        error_code: None,
    });
    Ok(current_status(&app, &state))
}

/// `set_update_auto_check`: persists the opt-in flag read by the startup check.
#[tauri::command]
pub fn set_update_auto_check(
    app: AppHandle,
    state: State<'_, UpdateState>,
    enabled: bool,
) -> Result<UpdateStatus, String> {
    Prefs {
        auto_check: enabled,
    }
    .save(&state.data_dir)?;
    state.set_auto_check(enabled);
    Ok(current_status(&app, &state))
}

/// Runs the startup check once, and only when the user opted in. Called from
/// `setup`; a build that is not configured returns before any task is spawned.
pub fn spawn_auto_check(app: AppHandle) {
    let Some(state) = app.try_state::<UpdateState>() else {
        return;
    };
    if !state.auto_check() {
        return;
    }
    if !updater_config(&app).readiness().is_ready() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let outcome = match app.updater() {
            Ok(updater) => match updater.check().await {
                Ok(Some(update)) => AutoCheckOutcome {
                    available_version: Some(update.version),
                    notes: update.body,
                    error_code: None,
                },
                Ok(None) => AutoCheckOutcome {
                    available_version: None,
                    notes: None,
                    error_code: None,
                },
                Err(_) => AutoCheckOutcome {
                    available_version: None,
                    notes: None,
                    error_code: Some("update_check_failed".to_owned()),
                },
            },
            Err(_) => AutoCheckOutcome {
                available_version: None,
                notes: None,
                error_code: Some("update_not_configured".to_owned()),
            },
        };
        if let Some(state) = app.try_state::<UpdateState>() {
            state.record(outcome);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn configured_endpoint() -> &'static str {
        "https://updates.invalid/instanal/latest.json"
    }

    #[test]
    fn an_empty_plugin_config_is_refused_without_a_request() {
        let config = UpdaterConfig::from_plugin_config(None);

        assert_eq!(config.readiness(), Readiness::MissingEndpoint);
        let error = ensure_ready(&config).expect_err("must refuse");
        assert_eq!(error, "update_not_configured:missingEndpoint");
    }

    #[test]
    fn placeholder_configs_are_refused_and_never_echoed() {
        let value = json!({
            "endpoints": [
                "https://updates.invalid/REPLACE_WITH_RELEASES_HOST/instanal/latest.json"
            ],
            "pubkey": "REPLACE_WITH_TAURI_UPDATER_PUBLIC_KEY"
        });
        let config = UpdaterConfig::from_plugin_config(Some(&value));

        assert_eq!(config.readiness(), Readiness::PlaceholderEndpoint);
        let error = ensure_ready(&config).expect_err("must refuse");
        assert!(!error.contains("updates.invalid"), "{error}");
        assert!(!error.contains(PLACEHOLDER), "{error}");
    }

    #[test]
    fn insecure_and_incomplete_configs_are_refused() {
        let insecure = UpdaterConfig {
            endpoints: vec!["http://updates.invalid/latest.json".to_owned()],
            pubkey: "a-public-key".to_owned(),
        };
        assert_eq!(insecure.readiness(), Readiness::InsecureEndpoint);

        let no_key = UpdaterConfig {
            endpoints: vec![configured_endpoint().to_owned()],
            pubkey: String::new(),
        };
        assert_eq!(no_key.readiness(), Readiness::MissingPublicKey);

        let placeholder_key = UpdaterConfig {
            endpoints: vec![configured_endpoint().to_owned()],
            pubkey: "REPLACE_WITH_TAURI_UPDATER_PUBLIC_KEY".to_owned(),
        };
        assert_eq!(placeholder_key.readiness(), Readiness::PlaceholderPublicKey);
    }

    #[test]
    fn a_release_configured_https_endpoint_is_ready() {
        let config = UpdaterConfig {
            endpoints: vec![configured_endpoint().to_owned()],
            pubkey: "RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3".to_owned(),
        };

        assert_eq!(config.readiness(), Readiness::Ready);
        ensure_ready(&config).expect("configured build may check");
    }

    #[test]
    fn empty_entries_do_not_count_as_an_endpoint() {
        let config = UpdaterConfig::from_plugin_config(Some(&json!({
            "endpoints": ["", "   "],
            "pubkey": "a-public-key"
        })));

        assert!(config.endpoints.is_empty());
        assert_eq!(config.readiness(), Readiness::MissingEndpoint);
    }

    #[test]
    fn auto_check_defaults_to_on_and_round_trips() {
        assert!(Prefs::default().auto_check);

        let directory = std::env::temp_dir().join(format!(
            "instanal-updates-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("clock")
                .as_nanos()
        ));
        fs::create_dir_all(&directory).expect("temp dir");
        // A missing file means "opted in".
        assert!(Prefs::load(&directory).auto_check);
        Prefs { auto_check: false }.save(&directory).expect("save");
        assert!(!Prefs::load(&directory).auto_check);
        let _ = fs::remove_dir_all(&directory);
    }

    /// The shipped config is the only build users receive, so a regression to a
    /// placeholder must fail in CI rather than silently disable updates.
    #[test]
    fn the_shipped_config_enables_the_update_channel() {
        let value: Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json");
        let plugin = value
            .get("plugins")
            .and_then(|plugins| plugins.get(PLUGIN_NAME));
        let config = UpdaterConfig::from_plugin_config(plugin);

        assert_eq!(config.readiness(), Readiness::Ready);
        assert!(
            config.endpoints.first().is_some_and(|endpoint| endpoint
                .ends_with("/marakogr/instanal/releases/latest/download/latest.json")),
            "{:?}",
            config.endpoints
        );
    }
}
