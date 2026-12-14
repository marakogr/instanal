#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ai;
mod capture_progress;

use std::{
    fs::File,
    io::BufReader,
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
};

use capture_progress::{CaptureProgress, forward_progress};
use instanal_core::{
    archive::{Archive, ConversationPreview, parse_har},
    metrics::{DashboardData, Granularity, Period},
    store::{
        AnalysisRecord, AnalysisSummary, ComparisonEntry, ConversationSummary, ImportResult,
        MessagePage, NewAnalysis, Store,
    },
};
use serde::{Deserialize, Serialize};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

mod backup;
mod export;
mod report;
mod updates;

struct AppState {
    database: PathBuf,
    data_dir: PathBuf,
    pending: Arc<Mutex<Option<Archive>>>,
    collect_stop: Arc<Mutex<Option<PathBuf>>>,
    browser: Arc<Mutex<Option<BrowserSession>>>,
}

/// One browser window shared by every capture run in this app session. The
/// collector attaches to it over the DevTools protocol instead of launching a
/// new browser, so login, 2FA and tabs survive between chat loads.
struct BrowserSession {
    child: std::process::Child,
    endpoint: String,
}

#[derive(Serialize)]
struct Preview {
    conversations: Vec<ConversationPreview>,
    rejected_records: usize,
    rejected_responses: usize,
    duplicate_records: usize,
}

#[derive(Serialize, Deserialize)]
struct BrowserChat {
    route: Option<String>,
    name: String,
    source_id: Option<String>,
    username: Option<String>,
}

impl BrowserChat {
    fn key(&self) -> String {
        if let Some(id) = &self.source_id {
            format!("source:{id}")
        } else {
            self.route.clone().unwrap_or_default()
        }
    }
}

#[derive(Serialize, Deserialize)]
struct LoadOutcome {
    target_key: String,
    source_id: Option<String>,
    reason: String,
    messages: usize,
}

#[derive(Serialize, Deserialize)]
struct HistorySelection {
    targets: Vec<BrowserChat>,
    from_ms: i64,
    until_ms: i64,
}

#[derive(Deserialize)]
struct CaptureFile {
    har: serde_json::Value,
    chats: Vec<BrowserChat>,
    outcomes: Vec<LoadOutcome>,
}

#[derive(Serialize)]
struct BrowserCapture {
    preview: Option<Preview>,
    chats: Vec<BrowserChat>,
    outcomes: Vec<LoadOutcome>,
    messages: usize,
    first_ms: Option<i64>,
    last_ms: Option<i64>,
}

fn valid_selection(selection: &HistorySelection) -> bool {
    selection.targets.len() == 1
        && selection.from_ms >= 0
        && selection.until_ms > selection.from_ms
        && selection.until_ms <= 4_133_980_800_000
        && selection.targets.iter().all(|target| {
            let valid_route = target.route.as_ref().is_none_or(|route| {
                route
                    .strip_prefix("/direct/t/")
                    .and_then(|value| value.strip_suffix('/'))
                    .is_some_and(|id| {
                        !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_digit())
                    })
            });
            let valid_id = target
                .source_id
                .as_ref()
                .is_some_and(|id| !id.is_empty() && id.len() <= 512);
            valid_route
                && (target.route.is_some() || valid_id)
                && !target.name.trim().is_empty()
                && target.name.len() <= 1024
        })
        && selection
            .targets
            .iter()
            .map(BrowserChat::key)
            .collect::<std::collections::BTreeSet<_>>()
            .len()
            == selection.targets.len()
}

fn restrict_capture(archive: &mut Archive, selection: &HistorySelection, outcomes: &[LoadOutcome]) {
    archive.conversations.retain(|id, conversation| {
        if !outcomes.iter().any(|outcome| {
            selection.targets.iter().any(|target| {
                target.key() == outcome.target_key
                    && target
                        .source_id
                        .as_ref()
                        .is_none_or(|expected| expected == id)
            }) && outcome.source_id.as_ref() == Some(id)
        }) {
            return false;
        }
        conversation.messages.retain(|_, message| {
            message.timestamp_ms >= selection.from_ms && message.timestamp_ms < selection.until_ms
        });
        !conversation.messages.is_empty()
    });
}

#[cfg(test)]
mod capture_tests {
    use super::*;
    use instanal_core::archive::{Conversation, ConversationInfo, Message, MessageKind};
    use std::collections::BTreeMap;

    #[test]
    fn pause_resume_and_stop_only_write_control_and_preserve_the_pending_archive() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "instanal-control-test-{}-{unique}.flag",
            std::process::id()
        ));
        let state = AppState {
            database: PathBuf::new(),
            data_dir: PathBuf::new(),
            pending: Arc::new(Mutex::new(Some(Archive::default()))),
            collect_stop: Arc::new(Mutex::new(Some(path.clone()))),
            browser: Arc::new(Mutex::new(None)),
        };
        for command in [
            b"pause".as_slice(),
            b"resume".as_slice(),
            b"stop".as_slice(),
        ] {
            write_collect_control(&state, command).unwrap();
            assert_eq!(std::fs::read(&path).unwrap(), command);
            assert!(state.pending.lock().unwrap().is_some());
        }
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn rejects_non_thread_targets_and_invalid_periods() {
        let mut selection = HistorySelection {
            targets: vec![BrowserChat {
                route: Some("/direct/t/123/".into()),
                name: "Friend".into(),
                source_id: None,
                username: None,
            }],
            from_ms: 100,
            until_ms: 200,
        };
        assert!(valid_selection(&selection));
        selection.targets[0].route = Some("https://evil.test/direct/t/123/".into());
        assert!(!valid_selection(&selection));
        selection.targets[0].route = Some("/direct/t/123/".into());
        selection.until_ms = 100;
        assert!(!valid_selection(&selection));
        selection.until_ms = 200;
        selection.targets.push(BrowserChat {
            route: Some("/direct/t/456/".into()),
            name: "Other".into(),
            source_id: None,
            username: None,
        });
        assert!(!valid_selection(&selection));
    }

    #[test]
    fn restricts_exact_source_ids_and_inclusive_start_exclusive_end() {
        let mut archive = Archive::default();
        for id in ["selected", "unrelated"] {
            let info = ConversationInfo {
                id: id.into(),
                name: id.into(),
                username: None,
                owner_id: Some("owner".into()),
                is_group: Some(false),
                participants: BTreeMap::new(),
            };
            let messages = [99, 100, 199, 200]
                .into_iter()
                .map(|time| {
                    let id = time.to_string();
                    (
                        id.clone(),
                        Message {
                            id,
                            sender_id: "owner".into(),
                            sender_name: None,
                            timestamp_ms: time,
                            text: None,
                            kind: MessageKind::Text,
                            shared_url: None,
                            reactions: vec![],
                        },
                    )
                })
                .collect();
            archive
                .conversations
                .insert(id.into(), Conversation { info, messages });
        }
        let selection = HistorySelection {
            targets: vec![BrowserChat {
                route: None,
                source_id: Some("selected".into()),
                name: "Friend".into(),
                username: None,
            }],
            from_ms: 100,
            until_ms: 200,
        };
        let outcomes = vec![
            LoadOutcome {
                target_key: "source:selected".into(),
                source_id: Some("selected".into()),
                reason: "cancelled".into(),
                messages: 4,
            },
            LoadOutcome {
                target_key: "source:selected".into(),
                source_id: Some("unrelated".into()),
                reason: "identity_mismatch".into(),
                messages: 4,
            },
        ];
        restrict_capture(&mut archive, &selection, &outcomes);
        assert_eq!(archive.conversations.len(), 1);
        let messages = &archive.conversations["selected"].messages;
        assert_eq!(messages.keys().cloned().collect::<Vec<_>>(), ["100", "199"]);
    }
}

fn finish_preview(
    pending: &Arc<Mutex<Option<Archive>>>,
    archive: Archive,
) -> Result<Preview, String> {
    let conversations = archive.previews();
    if conversations.iter().all(|item| item.records == 0) {
        return Err("no_message_events".to_owned());
    }
    let preview = Preview {
        conversations,
        rejected_records: archive.rejected_records,
        rejected_responses: archive.rejected_responses,
        duplicate_records: archive.duplicate_records,
    };
    *pending.lock().map_err(|_| "internal_error")? = Some(archive);
    Ok(preview)
}

fn find_collector(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(value) = std::env::var_os("INSTANAL_COLLECTOR") {
        let candidate = PathBuf::from(value);
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    if let Ok(resource) = app.path().resource_dir() {
        for base in [resource.clone(), resource.join("resources")] {
            let candidate = base.join("collector").join("collect.mjs");
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
    }
    let mut directory = std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf));
    for _ in 0..6 {
        let Some(current) = directory else { break };
        let candidate = current.join("collector").join("collect.mjs");
        if candidate.is_file() {
            return Ok(candidate);
        }
        directory = current.parent().map(Path::to_path_buf);
    }
    if let Ok(current) = std::env::current_dir() {
        let candidate = current.join("collector").join("collect.mjs");
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    Err("collector_unavailable".to_owned())
}

fn node_binary(app: &tauri::AppHandle) -> PathBuf {
    if let Some(value) = std::env::var_os("INSTANAL_NODE") {
        let candidate = PathBuf::from(value);
        if candidate.is_file() {
            return candidate;
        }
    }
    if let Ok(resource) = app.path().resource_dir() {
        let name = if cfg!(windows) { "node.exe" } else { "node" };
        for base in [resource.clone(), resource.join("resources")] {
            let candidate = base.join("node").join(name);
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    PathBuf::from("node")
}

fn browser_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(path) = std::env::var_os("INSTANAL_BROWSER_PATH") {
        candidates.push(PathBuf::from(path));
    }
    #[cfg(target_os = "macos")]
    {
        candidates.push(PathBuf::from(
            "/Applications/Yandex.app/Contents/MacOS/Yandex",
        ));
        candidates.push(PathBuf::from(
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        ));
    }
    #[cfg(windows)]
    {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let base = PathBuf::from(local);
            for browser in [
                ["Yandex", "YandexBrowser", "Application", "browser.exe"],
                ["Google", "Chrome", "Application", "chrome.exe"],
            ] {
                candidates.push(
                    browser
                        .iter()
                        .fold(base.clone(), |path, part| path.join(part)),
                );
            }
        }
        for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Some(dir) = std::env::var_os(variable) {
                let base = PathBuf::from(dir);
                for browser in [
                    ["Yandex", "YandexBrowser", "Application", "browser.exe"],
                    ["Google", "Chrome", "Application", "chrome.exe"],
                ] {
                    candidates.push(
                        browser
                            .iter()
                            .fold(base.clone(), |path, part| path.join(part)),
                    );
                }
            }
        }
    }
    candidates
}

fn read_devtools_endpoint(port_file: &Path) -> Option<String> {
    let text = std::fs::read_to_string(port_file).ok()?;
    let mut lines = text.lines();
    let port: u16 = lines.next()?.trim().parse().ok()?;
    let path = lines.next().map(str::trim).unwrap_or("");
    if path.starts_with("/devtools/") {
        Some(format!("ws://127.0.0.1:{port}{path}"))
    } else {
        Some(format!("http://127.0.0.1:{port}"))
    }
}

fn ensure_browser(
    profile: &Path,
    slot: &Arc<Mutex<Option<BrowserSession>>>,
) -> Result<String, String> {
    let mut guard = slot.lock().map_err(|_| "internal_error")?;
    if let Some(session) = guard.as_mut()
        && matches!(session.child.try_wait(), Ok(None))
    {
        return Ok(session.endpoint.clone());
    }
    *guard = None;
    let executable = browser_candidates()
        .into_iter()
        .find(|candidate| candidate.is_file())
        .ok_or_else(|| "browser_unavailable".to_owned())?;
    std::fs::create_dir_all(profile).map_err(|_| "browser_unavailable".to_owned())?;
    let port_file = profile.join("DevToolsActivePort");
    let _ = std::fs::remove_file(&port_file);
    let mut command = Command::new(&executable);
    command
        .arg(format!("--user-data-dir={}", profile.display()))
        .args([
            "--remote-debugging-port=0",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-session-crashed-bubble",
            "--hide-crash-restore-bubble",
            "--start-maximized",
            "--disable-background-mode",
            "--disable-backgrounding-occluded-windows",
            "about:blank",
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let mut child = command
        .spawn()
        .map_err(|_| "browser_unavailable".to_owned())?;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
    let endpoint = loop {
        if let Some(endpoint) = read_devtools_endpoint(&port_file) {
            break endpoint;
        }
        if !matches!(child.try_wait(), Ok(None)) || std::time::Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err("browser_unavailable".to_owned());
        }
        std::thread::sleep(std::time::Duration::from_millis(150));
    };
    *guard = Some(BrowserSession {
        child,
        endpoint: endpoint.clone(),
    });
    Ok(endpoint)
}

fn stop_browser(slot: &Arc<Mutex<Option<BrowserSession>>>) {
    let session = slot.lock().ok().and_then(|mut guard| guard.take());
    if let Some(mut session) = session {
        let _ = session.child.kill();
        let _ = session.child.wait();
    }
}

/// Asks the shared browser to close gracefully so Chromium flushes cookies and
/// the profile; falls back to a hard kill if it does not exit in time.
fn close_browser(slot: &Arc<Mutex<Option<BrowserSession>>>) {
    let session = slot.lock().ok().and_then(|mut guard| guard.take());
    let Some(mut session) = session else {
        return;
    };
    #[cfg(unix)]
    {
        let _ = Command::new("kill")
            .arg("-TERM")
            .arg(session.child.id().to_string())
            .status();
    }
    #[cfg(windows)]
    {
        let _ = Command::new("taskkill")
            .arg("/PID")
            .arg(session.child.id().to_string())
            .status();
    }
    for _ in 0..30 {
        if matches!(session.child.try_wait(), Ok(Some(_))) {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let _ = session.child.kill();
    let _ = session.child.wait();
}

#[tauri::command]
async fn collect_history(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    selection: Option<HistorySelection>,
    on_progress: tauri::ipc::Channel<CaptureProgress>,
) -> Result<BrowserCapture, String> {
    if selection
        .as_ref()
        .is_some_and(|value| !valid_selection(value))
    {
        return Err("invalid_selection".to_owned());
    }
    let pending = state.pending.clone();
    let stop_slot = state.collect_stop.clone();
    let browser_slot = state.browser.clone();
    let script = find_collector(&app)?;
    let node = node_binary(&app);
    let profile = app
        .path()
        .app_data_dir()
        .map_err(|_| "internal_error".to_owned())?
        .join("browser-profile");
    let output = std::env::temp_dir().join(format!("instanal-collect-{}.har", std::process::id()));
    let stop_path = std::env::temp_dir().join(format!("instanal-stop-{}.flag", std::process::id()));
    {
        let mut slot = stop_slot.lock().map_err(|_| "internal_error")?;
        if slot.is_some() {
            return Err("collector_busy".to_owned());
        }
        let _ = std::fs::remove_file(&stop_path);
        *slot = Some(stop_path.clone());
    }
    tauri::async_runtime::spawn_blocking(move || {
        // Always clean up private capture files, including parse / launch failures.
        struct CaptureCleanup(Vec<PathBuf>);
        impl Drop for CaptureCleanup {
            fn drop(&mut self) {
                for path in &self.0 {
                    let _ = std::fs::remove_file(path);
                }
            }
        }
        let selection_path = output.with_extension("selection.json");
        let _cleanup = CaptureCleanup(vec![
            output.clone(),
            selection_path.clone(),
            stop_path.clone(),
        ]);
        let run = || -> Result<BrowserCapture, String> {
            *pending.lock().map_err(|_| "internal_error")? = None;
            if let Some(selection) = &selection {
                let bytes = serde_json::to_vec(selection).map_err(|_| "invalid_selection")?;
                std::fs::write(&selection_path, bytes).map_err(|_| "collector_failed")?;
            }
            let mut relaunched = false;
            loop {
                let endpoint = ensure_browser(&profile, &browser_slot)?;
                let mut command = Command::new(&node);
                command
                    .arg(&script)
                    .arg("--out")
                    .arg(&output)
                    .arg("--profile")
                    .arg(&profile)
                    .arg("--stop-file")
                    .arg(&stop_path)
                    .arg("--cdp")
                    .arg(&endpoint)
                    .stdout(std::process::Stdio::piped())
                    .stderr(std::process::Stdio::null());
                if selection.is_some() {
                    command.arg("--selection").arg(&selection_path);
                }
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    command.creation_flags(0x0800_0000);
                }
                let mut child = command
                    .spawn()
                    .map_err(|_| "collector_unavailable".to_owned())?;
                let Some(stdout) = child.stdout.take() else {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("collector_failed".to_owned());
                };
                let progress_result = forward_progress(BufReader::new(stdout), |event| {
                    let _ = on_progress.send(event);
                });
                if progress_result.is_err() {
                    let _ = child.kill();
                }
                let result = child.wait();
                let _ = std::fs::remove_file(&stop_path);
                progress_result.map_err(|_| "collector_failed".to_owned())?;
                let result = result.map_err(|_| "collector_unavailable".to_owned())?;
                if !result.success() {
                    let _ = std::fs::remove_file(&output);
                    if result.code() == Some(6) && !relaunched {
                        // The shared window was closed by the user; start it again once.
                        relaunched = true;
                        stop_browser(&browser_slot);
                        continue;
                    }
                    return Err(match result.code() {
                        Some(3) => "browser_network_error".to_owned(),
                        Some(4) | Some(6) => "browser_unavailable".to_owned(),
                        Some(5) => "recording_empty".to_owned(),
                        _ => "collector_failed".to_owned(),
                    });
                }
                let file = File::open(&output).map_err(|_| "collector_failed".to_owned())?;
                let captured: CaptureFile =
                    serde_json::from_reader(BufReader::new(file)).map_err(|_| "collector_failed")?;
                let har = serde_json::to_vec(&captured.har).map_err(|_| "collector_failed")?;
                let mut archive =
                    parse_har(har.as_slice()).map_err(|_| "collector_failed".to_owned())?;
                if let Some(selection) = &selection {
                    restrict_capture(&mut archive, selection, &captured.outcomes);
                }
                let messages: Vec<_> = archive
                    .conversations
                    .values()
                    .flat_map(|conversation| conversation.messages.values())
                    .filter(|message| message.kind != instanal_core::archive::MessageKind::System)
                    .collect();
                let first_ms = messages.iter().map(|message| message.timestamp_ms).min();
                let last_ms = messages.iter().map(|message| message.timestamp_ms).max();
                let messages = messages.len();
                let preview = if archive
                    .conversations
                    .values()
                    .any(|item| !item.messages.is_empty())
                {
                    Some(finish_preview(&pending, archive)?)
                } else {
                    None
                };
                return Ok(BrowserCapture {
                    preview,
                    chats: captured.chats,
                    outcomes: captured.outcomes,
                    messages,
                    first_ms,
                    last_ms,
                });
            }
        };
        let result = run();
        if let Ok(mut slot) = stop_slot.lock() {
            *slot = None;
        }
        result
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn stop_collect(state: State<'_, AppState>) -> Result<(), String> {
    write_collect_control(&state, b"stop")
}

fn write_collect_control(state: &AppState, control: &[u8]) -> Result<(), String> {
    if let Some(path) = state
        .collect_stop
        .lock()
        .map_err(|_| "internal_error")?
        .clone()
    {
        std::fs::write(path, control).map_err(|_| "internal_error".to_owned())?;
    }
    Ok(())
}

#[tauri::command]
async fn pause_collect(state: State<'_, AppState>) -> Result<(), String> {
    write_collect_control(&state, b"pause")
}

#[tauri::command]
async fn resume_collect(state: State<'_, AppState>) -> Result<(), String> {
    write_collect_control(&state, b"resume")
}

#[tauri::command]
async fn discard_preview(state: State<'_, AppState>) -> Result<(), String> {
    *state.pending.lock().map_err(|_| "internal_error")? = None;
    Ok(())
}

#[tauri::command]
async fn import_selected(
    ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<ImportResult, String> {
    let pending = state.pending.clone();
    let database = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut pending = pending.lock().map_err(|_| "internal_error")?;
        let archive = pending.as_ref().ok_or("no_preview")?;
        let result = Store::open(&database)
            .and_then(|mut store| store.import(archive, &ids))
            .map_err(|error| error.to_string())?;
        *pending = None;
        Ok(result)
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn list_conversations(
    state: State<'_, AppState>,
) -> Result<Vec<ConversationSummary>, String> {
    let path = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&path)
            .and_then(|store| store.conversations())
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn get_dashboard(
    id: String,
    period: Period,
    timezone: String,
    granularity: Granularity,
    state: State<'_, AppState>,
) -> Result<DashboardData, String> {
    let path = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&path)
            .and_then(|store| store.dashboard(&id, period, &timezone, granularity))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn get_message_page(
    id: String,
    page: usize,
    page_size: usize,
    state: State<'_, AppState>,
) -> Result<MessagePage, String> {
    let path = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&path)
            .and_then(|store| store.message_page(&id, page, page_size))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn compare_conversations(
    ids: Vec<String>,
    period: Period,
    timezone: String,
    granularity: Granularity,
    state: State<'_, AppState>,
) -> Result<Vec<ComparisonEntry>, String> {
    let path = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&path)
            .and_then(|store| store.comparison(&ids, period, &timezone, granularity))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn delete_conversation(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let path = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&path)
            .and_then(|mut store| store.delete_conversation(&id))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn ai_settings(state: State<'_, AppState>) -> Result<ai::AiSettingsView, String> {
    let dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || ai::view(&dir))
        .await
        .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn save_ai_settings(
    input: ai::AiSettingsInput,
    state: State<'_, AppState>,
) -> Result<ai::AiSettingsView, String> {
    let dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || ai::save(&dir, &input))
        .await
        .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn clear_ai_settings(state: State<'_, AppState>) -> Result<(), String> {
    let dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || ai::clear(&dir))
        .await
        .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn analyze_conversation(
    id: String,
    period: Period,
    timezone: String,
    granularity: Granularity,
    mode: ai::AnalysisMode,
    language: String,
    state: State<'_, AppState>,
) -> Result<AnalysisRecord, String> {
    if !ai::valid_request(period, granularity) {
        return Err("invalid_selection".to_owned());
    }
    let database = state.database.clone();
    let dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let period_json = serde_json::to_string(&period).map_err(|_| "invalid_selection")?;
        let granularity_json =
            serde_json::to_string(&granularity).map_err(|_| "invalid_selection")?;
        let mut store = Store::open(&database).map_err(|error| error.to_string())?;
        let data = store
            .dashboard(&id, period, &timezone, granularity)
            .map_err(|error| error.to_string())?;
        let analysis = ai::analyze_conversation_for(&dir, &data, &timezone, mode, &language)?;
        let subject = store
            .conversation_subject_localized(&id, &language)
            .map_err(|error| error.to_string())?;
        let label = if language == "en" { "Chat" } else { "Чат" };
        let body = format!("**{label}:** {subject}\n\n{}", analysis.text);
        store
            .save_analysis(NewAnalysis {
                kind: "conversation",
                conversation_id: Some(&id),
                targets: std::slice::from_ref(&id),
                mode: mode.id(),
                period: &period_json,
                timezone: &timezone,
                granularity: &granularity_json,
                provider: &analysis.provider,
                model: &analysis.model,
                body: &body,
            })
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn analyze_comparison(
    ids: Vec<String>,
    period: Period,
    timezone: String,
    granularity: Granularity,
    mode: ai::AnalysisMode,
    language: String,
    state: State<'_, AppState>,
) -> Result<AnalysisRecord, String> {
    if !(2..=4).contains(&ids.len()) || !ai::valid_request(period, granularity) {
        return Err("invalid_selection".to_owned());
    }
    let database = state.database.clone();
    let dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let period_json = serde_json::to_string(&period).map_err(|_| "invalid_selection")?;
        let granularity_json =
            serde_json::to_string(&granularity).map_err(|_| "invalid_selection")?;
        let mut store = Store::open(&database).map_err(|error| error.to_string())?;
        let mut dashboards = Vec::with_capacity(ids.len());
        for id in &ids {
            dashboards.push(
                store
                    .dashboard(id, period, &timezone, granularity)
                    .map_err(|error| error.to_string())?,
            );
        }
        let analysis = ai::analyze_comparison_for(&dir, &dashboards, &timezone, mode, &language)?;
        let subject = store
            .comparison_subject(&ids)
            .map_err(|error| error.to_string())?;
        let label = if language == "en" { "Comparison" } else { "Сравнение" };
        let body = format!("**{label}:** {subject}\n\n{}", analysis.text);
        store
            .save_analysis(NewAnalysis {
                kind: "comparison",
                conversation_id: None,
                targets: &ids,
                mode: mode.id(),
                period: &period_json,
                timezone: &timezone,
                granularity: &granularity_json,
                provider: &analysis.provider,
                model: &analysis.model,
                body: &body,
            })
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn list_analyses(
    conversation_id: Option<String>,
    kind: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<AnalysisSummary>, String> {
    let database = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&database)
            .and_then(|store| store.analyses(conversation_id.as_deref(), kind.as_deref()))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn get_analysis(id: i64, state: State<'_, AppState>) -> Result<AnalysisRecord, String> {
    let database = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&database)
            .and_then(|store| store.analysis(id))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn export_analysis(
    app: tauri::AppHandle,
    id: i64,
    format: export::ExportFormat,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let database = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let store = Store::open(&database).map_err(|error| error.to_string())?;
        let record = store.analysis(id).map_err(|error| error.to_string())?;
        let name = export::default_name(&record, format);
        let Some(file) = app
            .dialog()
            .file()
            .set_file_name(&name)
            .add_filter(format.label(), &[format.extension()])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = file
            .into_path()
            .map_err(|_| "cannot_save_file".to_owned())?;
        export::export(&record, format, &path)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn create_backup(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let database = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let name = format!(
            "instanal-backup-{}.zip",
            chrono::Utc::now().format("%Y-%m-%d")
        );
        let Some(file) = app
            .dialog()
            .file()
            .set_file_name(&name)
            .add_filter("Instanal backup", &["zip"])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = file
            .into_path()
            .map_err(|_| "cannot_save_file".to_owned())?;
        backup::create(&database, &path)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn restore_backup(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<ImportResult>, String> {
    let database = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app
            .dialog()
            .file()
            .add_filter("Instanal backup", &["zip", "sqlite", "db"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = file
            .into_path()
            .map_err(|_| "cannot_open_file".to_owned())?;
        backup::restore(&path, &database).map(Some)
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn save_report(
    app: tauri::AppHandle,
    name: String,
    html: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let suggested = report::suggested_name(&name);
        let Some(file) = app
            .dialog()
            .file()
            .set_file_name(&suggested)
            .add_filter("HTML report", &["html"])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = file
            .into_path()
            .map_err(|_| "cannot_save_file".to_owned())?;
        report::save(&html, &path)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn delete_analysis(id: i64, state: State<'_, AppState>) -> Result<(), String> {
    let database = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&database)
            .and_then(|mut store| store.delete_analysis(id))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[cfg(test)]
mod real_analysis_tests {
    use super::*;
    use chrono::NaiveDate;

    /// Opt-in smoke test for a real database and a configured provider:
    /// INSTANAL_TEST_DB=... INSTANAL_TEST_CONVERSATION=... cargo test -- --ignored
    #[test]
    #[ignore = "requires a real database and a configured AI provider"]
    fn runs_brief_and_detailed_analyses_for_a_conversation() {
        let database = std::env::var("INSTANAL_TEST_DB").expect("INSTANAL_TEST_DB");
        let conversation =
            std::env::var("INSTANAL_TEST_CONVERSATION").expect("INSTANAL_TEST_CONVERSATION");
        let timezone =
            std::env::var("INSTANAL_TEST_TIMEZONE").unwrap_or_else(|_| "Europe/Moscow".into());
        let from: NaiveDate = std::env::var("INSTANAL_TEST_FROM")
            .unwrap_or_else(|_| "2026-01-01".into())
            .parse()
            .expect("INSTANAL_TEST_FROM");
        let through: NaiveDate = std::env::var("INSTANAL_TEST_THROUGH")
            .map(|value| value.parse().expect("INSTANAL_TEST_THROUGH"))
            .unwrap_or_else(|_| chrono::Utc::now().date_naive());
        let path = PathBuf::from(&database);
        let data_dir = std::env::var("INSTANAL_TEST_DATA_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| path.parent().expect("database parent").to_path_buf());
        let period = Period::Custom { from, through };
        let period_json = serde_json::to_string(&period).expect("period json");
        let mut store = Store::open(&path).expect("store");
        let data = store
            .dashboard(&conversation, period, &timezone, Granularity::Month)
            .expect("dashboard");
        println!(
            "period {from}..{through}, reels {}, active days {}",
            data.totals.total, data.totals.active_days
        );
        for mode in [ai::AnalysisMode::Brief, ai::AnalysisMode::Detailed] {
            let analysis =
                ai::analyze_conversation(&data_dir, &data, &timezone, mode).expect("analysis");
            let subject = store.conversation_subject(&conversation).expect("subject");
            let body = format!("**Чат:** {subject}\n\n{}", analysis.text);
            let record = store
                .save_analysis(NewAnalysis {
                    kind: "conversation",
                    conversation_id: Some(&conversation),
                    targets: std::slice::from_ref(&conversation),
                    mode: mode.id(),
                    period: &period_json,
                    timezone: &timezone,
                    granularity: "\"month\"",
                    provider: &analysis.provider,
                    model: &analysis.model,
                    body: &body,
                })
                .expect("save analysis");
            println!(
                "\n===== {} (id {}) =====\n{}\n",
                mode.id(),
                record.id,
                record.body
            );
        }
    }
}

fn demo_data_dir() -> Option<PathBuf> {
    // Debug builds can run against an isolated synthetic library for the README
    // recording. Release builds always use the real application data folder.
    if cfg!(debug_assertions) {
        std::env::var_os("INSTANAL_DEMO_DATA_DIR").map(PathBuf::from)
    } else {
        None
    }
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let directory = match demo_data_dir() {
                Some(path) => path,
                None => app.path().app_data_dir()?,
            };
            std::fs::create_dir_all(&directory)?;
            let database = directory.join("instanal.sqlite");
            Store::open(&database)?;
            app.manage(updates::UpdateState::load(&directory));
            app.manage(AppState {
                database,
                data_dir: directory,
                pending: Arc::new(Mutex::new(None)),
                collect_stop: Arc::new(Mutex::new(None)),
                browser: Arc::new(Mutex::new(None)),
            });
            // macOS opens the app in native full screen by default; other
            // platforms keep the configured maximized window.
            #[cfg(target_os = "macos")]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_fullscreen(true);
            }
            updates::spawn_auto_check(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            collect_history,
            stop_collect,
            pause_collect,
            resume_collect,
            discard_preview,
            import_selected,
            list_conversations,
            get_dashboard,
            compare_conversations,
            get_message_page,
            delete_conversation,
            ai_settings,
            save_ai_settings,
            clear_ai_settings,
            analyze_conversation,
            analyze_comparison,
            list_analyses,
            get_analysis,
            export_analysis,
            create_backup,
            restore_backup,
            save_report,
            delete_analysis,
            updates::update_status,
            updates::update_check,
            updates::update_install,
            updates::set_update_auto_check
        ])
        .build(tauri::generate_context!())
        .expect("Instanal could not start");
    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            let state = handle.state::<AppState>();
            close_browser(&state.browser);
        }
    });
}

#[cfg(test)]
mod browser_session_tests {
    use super::*;

    #[test]
    fn reads_devtools_endpoint_from_active_port_file() {
        let dir = std::env::temp_dir().join(format!(
            "instanal-cdp-port-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("DevToolsActivePort");
        std::fs::write(&file, "50831\n/devtools/browser/abc-123").unwrap();
        assert_eq!(
            read_devtools_endpoint(&file).as_deref(),
            Some("ws://127.0.0.1:50831/devtools/browser/abc-123")
        );
        std::fs::write(&file, "9222\n").unwrap();
        assert_eq!(
            read_devtools_endpoint(&file).as_deref(),
            Some("http://127.0.0.1:9222")
        );
        assert_eq!(read_devtools_endpoint(&dir.join("missing")), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
