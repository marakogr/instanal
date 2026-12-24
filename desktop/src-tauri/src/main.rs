#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ai;
mod capture_progress;

use std::{
    fs::File,
    io::{BufReader, Read},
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
        MessagePage, NewAnalysis, NewReelRun, ReelDashboard, ReelEntry, ReelEstimate, ReelInsights,
        ReelRunUpdate, ReelSemanticQuery, ReelTopicCount, Store,
    },
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::ipc::Channel;
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

mod backup;
mod export;
mod reel_classify;
mod reel_embed;
mod reel_fetch;
mod reel_job;
mod reel_model;
mod reel_run;
mod reel_settings;
mod report;
mod updates;

struct AppState {
    database: PathBuf,
    data_dir: PathBuf,
    pending: Arc<Mutex<Option<Archive>>>,
    collect_stop: Arc<Mutex<Option<PathBuf>>>,
    browser: Arc<Mutex<Option<BrowserSession>>>,
    reel: Arc<Mutex<Option<ActiveReel>>>,
    embedder: Arc<Mutex<Option<reel_embed::Embedder>>>,
}

/// One browser window shared by every capture run in this app session. The
/// collector attaches to it over the DevTools protocol instead of launching a
/// new browser, so login, 2FA and tabs survive between chat loads.
struct BrowserSession {
    child: std::process::Child,
    endpoint: String,
}

/// The single reel run that can be alive at a time: one control handle and the
/// last progress, so closing and reopening the window shows the same state.
struct ActiveReel {
    conversation_id: String,
    control: Arc<reel_run::RunControl>,
    progress: reel_run::ReelProgress,
}

impl ActiveReel {
    fn starting(total: usize, conversation_id: String) -> Self {
        Self {
            conversation_id,
            control: Arc::new(reel_run::RunControl::new()),
            progress: reel_run::ReelProgress {
                phase: reel_run::RunPhase::Preparing,
                done: 0,
                total,
                ok: 0,
                failed: 0,
                unavailable: 0,
                skipped: 0,
                cost_milli_usd: 0,
                stop_reason: None,
            },
        }
    }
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
    fn windows_verbatim_paths_are_converted_for_child_processes() {
        assert_eq!(
            plain_path(Path::new(r"\\?\C:\app\resources\collector\collect.mjs")),
            PathBuf::from(r"C:\app\resources\collector\collect.mjs")
        );
        assert_eq!(
            plain_path(Path::new(r"\\?\UNC\server\share\collect.mjs")),
            PathBuf::from(r"\\server\share\collect.mjs")
        );
        assert_eq!(
            plain_path(Path::new(r"C:\app\resources\collector\collect.mjs")),
            PathBuf::from(r"C:\app\resources\collector\collect.mjs")
        );
    }

    #[test]
    fn classifies_collector_errors_without_exposing_stderr() {
        assert_eq!(
            collector_error_code(b"COLLECTOR_ERROR: invalid_selection"),
            "invalid_selection"
        );
        assert_eq!(
            collector_error_code(b"COLLECTOR_ERROR: browser_startup: Error"),
            "browser_unavailable"
        );
        assert_eq!(
            collector_error_code(b"Cannot find module 'playwright'"),
            "collector_unavailable"
        );
        assert_eq!(
            collector_error_code(b"some private detail ignored"),
            "collector_failed"
        );
    }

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
            reel: Arc::new(Mutex::new(None)),
            embedder: Arc::new(Mutex::new(None)),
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
                            reply_to_id: None,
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

/// Windows resource paths may arrive as `\\?\C:\...`; Node's module loader
/// does not understand verbatim paths, so pass ordinary paths to child tools.
fn plain_path(path: &Path) -> PathBuf {
    let Some(text) = path.to_str() else {
        return path.to_path_buf();
    };
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    if let Some(rest) = text.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    path.to_path_buf()
}

fn find_bundled_tools(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Some(value) = std::env::var_os("INSTANAL_TOOLS_DIR") {
        let candidate = plain_path(&PathBuf::from(value));
        if candidate.is_dir() {
            return Some(candidate);
        }
    }
    if let Ok(resource) = app.path().resource_dir() {
        for base in [resource.clone(), resource.join("resources")] {
            let candidate = plain_path(&base.join("tools"));
            if candidate.is_dir() {
                return Some(candidate);
            }
        }
    }
    let mut directory = std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf));
    for _ in 0..6 {
        let Some(current) = directory else { break };
        for candidate in [
            current.join("tools"),
            current.join("resources").join("tools"),
        ] {
            let candidate = plain_path(&candidate);
            if candidate.is_dir() {
                return Some(candidate);
            }
        }
        directory = current.parent().map(Path::to_path_buf);
    }
    if let Ok(current) = std::env::current_dir() {
        let candidate = plain_path(&current.join("resources").join("tools"));
        if candidate.is_dir() {
            return Some(candidate);
        }
    }
    None
}

fn find_collector(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(value) = std::env::var_os("INSTANAL_COLLECTOR") {
        let candidate = plain_path(&PathBuf::from(value));
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    if let Ok(resource) = app.path().resource_dir() {
        for base in [resource.clone(), resource.join("resources")] {
            let candidate = plain_path(&base.join("collector").join("collect.mjs"));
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
        let candidate = plain_path(&current.join("collector").join("collect.mjs"));
        if candidate.is_file() {
            return Ok(candidate);
        }
        directory = current.parent().map(Path::to_path_buf);
    }
    if let Ok(current) = std::env::current_dir() {
        let candidate = plain_path(&current.join("collector").join("collect.mjs"));
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    Err("collector_unavailable".to_owned())
}

fn node_binary(app: &tauri::AppHandle) -> PathBuf {
    if let Some(value) = std::env::var_os("INSTANAL_NODE") {
        let candidate = plain_path(&PathBuf::from(value));
        if candidate.is_file() {
            return candidate;
        }
    }
    if let Ok(resource) = app.path().resource_dir() {
        let name = if cfg!(windows) { "node.exe" } else { "node" };
        for base in [resource.clone(), resource.join("resources")] {
            let candidate = plain_path(&base.join("node").join(name));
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

fn collector_error_code(stderr: &[u8]) -> &'static str {
    let text = String::from_utf8_lossy(stderr).to_ascii_lowercase();
    if text.contains("invalid_selection") || text.contains("invalid history selection") {
        "invalid_selection"
    } else if text.contains("cannot find module") || text.contains("err_module_not_found") {
        "collector_unavailable"
    } else if text.contains("browser_startup")
        || text.contains("connectovercdp")
        || text.contains("browser has been closed")
        || text.contains("target page, context or browser has been closed")
    {
        "browser_unavailable"
    } else {
        "collector_failed"
    }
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
    let profile = plain_path(
        &app.path()
            .app_data_dir()
            .map_err(|_| "internal_error".to_owned())?
            .join("browser-profile"),
    );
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
                    .stderr(std::process::Stdio::piped());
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
                let (Some(stdout), Some(stderr)) = (child.stdout.take(), child.stderr.take())
                else {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("collector_failed".to_owned());
                };
                let stderr_reader = std::thread::spawn(move || {
                    let mut reader = stderr;
                    let mut collected = Vec::new();
                    let mut chunk = [0u8; 2048];
                    loop {
                        match reader.read(&mut chunk) {
                            Ok(0) | Err(_) => break,
                            Ok(read) => {
                                if collected.len() < 8192 {
                                    let take = read.min(8192 - collected.len());
                                    collected.extend_from_slice(&chunk[..take]);
                                }
                            }
                        }
                    }
                    collected
                });
                let progress_result = forward_progress(BufReader::new(stdout), |event| {
                    let _ = on_progress.send(event);
                });
                if progress_result.is_err() {
                    let _ = child.kill();
                }
                let result = child.wait();
                let stderr_bytes = stderr_reader.join().unwrap_or_default();
                let _ = std::fs::remove_file(&stop_path);
                progress_result.map_err(|_| "collector_failed".to_owned())?;
                let result = result.map_err(|_| "collector_unavailable".to_owned())?;
                if !result.success() {
                    let _ = std::fs::remove_file(&output);
                    let code = result.code();
                    if matches!(code, Some(1) | Some(6) | Some(10)) && !relaunched {
                        // A startup or runtime hiccup: restart the shared window once.
                        relaunched = true;
                        stop_browser(&browser_slot);
                        continue;
                    }
                    return Err(match code {
                        Some(3) => "browser_network_error".to_owned(),
                        Some(4) | Some(6) => "browser_unavailable".to_owned(),
                        Some(5) => "recording_empty".to_owned(),
                        Some(7) => "invalid_selection".to_owned(),
                        Some(1) | Some(10) => collector_error_code(&stderr_bytes).to_owned(),
                        _ => "collector_failed".to_owned(),
                    });
                }
                let file = File::open(&output).map_err(|_| "collector_failed".to_owned())?;
                let captured: CaptureFile = serde_json::from_reader(BufReader::new(file))
                    .map_err(|_| "collector_failed")?;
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
        let reels = reel_analysis_context(&store, &id, period, &timezone)?;
        let analysis = ai::analyze_conversation_with_reels_for(
            &dir,
            &data,
            &timezone,
            mode,
            &language,
            Some(&reels),
        )?;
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
        let mut reels_contexts = Vec::with_capacity(ids.len());
        for id in &ids {
            dashboards.push(
                store
                    .dashboard(id, period, &timezone, granularity)
                    .map_err(|error| error.to_string())?,
            );
            reels_contexts.push(reel_analysis_context(&store, id, period, &timezone)?);
        }
        let analysis = ai::analyze_comparison_with_reels_for(
            &dir,
            &dashboards,
            &timezone,
            mode,
            &language,
            Some(&reels_contexts),
        )?;
        let subject = store
            .comparison_subject(&ids)
            .map_err(|error| error.to_string())?;
        let label = if language == "en" {
            "Comparison"
        } else {
            "Сравнение"
        };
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

fn stop_reason_code(reason: reel_run::StopReason) -> &'static str {
    match reason {
        reel_run::StopReason::Complete => "complete",
        reel_run::StopReason::Budget => "budget",
        reel_run::StopReason::Cancelled => "cancelled",
        reel_run::StopReason::RateLimited => "rate_limited",
        reel_run::StopReason::Unauthorized => "unauthorized",
        reel_run::StopReason::ToolMissing => "tool_missing",
        reel_run::StopReason::NoScope => "no_scope",
    }
}

fn reel_analysis_context(
    store: &Store,
    conversation_id: &str,
    period: Period,
    timezone: &str,
) -> Result<Value, String> {
    let (from_ms, to_ms) = store
        .reel_bounds_for_period(conversation_id, period, timezone)
        .map_err(|error| error.to_string())?;
    let dashboard = store
        .reel_dashboard(conversation_id, from_ms, to_ms, timezone)
        .map_err(|error| error.to_string())?;
    let entries = store
        .reel_entries(conversation_id, from_ms, to_ms, None, 200)
        .map_err(|error| error.to_string())?;
    let humanize = instanal_core::store::humanize_topic;
    let recent: Vec<Value> = entries
        .into_iter()
        .filter(|entry| entry.status == "ok" && entry.topic.is_some())
        .take(20)
        .map(|entry| {
            json!({
                "topic": entry.topic.as_deref().map(humanize),
                "topics_secondary": entry.topics_secondary.iter().map(|topic| humanize(topic)).collect::<Vec<_>>(),
                "format": entry.format,
                "tone": entry.tone,
                "summary": entry.summary,
                "hypothesis": entry.hypothesis,
                "confidence": entry.confidence,
            })
        })
        .collect();
    let topic_share: Vec<Value> = dashboard
        .topic_share
        .iter()
        .map(|item| {
            json!({
                "topic": humanize(&item.topic),
                "reels_count": item.reels_count,
            })
        })
        .collect();
    let topic_by_month: Vec<Value> = dashboard
        .topic_by_month
        .iter()
        .map(|item| {
            json!({
                "topic": humanize(&item.topic),
                "month": item.month,
                "reels_count": item.reels_count,
            })
        })
        .collect();
    let topic_by_week: Vec<Value> = dashboard
        .topic_by_week
        .iter()
        .map(|item| {
            json!({
                "topic": humanize(&item.topic),
                "week": item.week,
                "reels_count": item.reels_count,
            })
        })
        .collect();
    let topic_response: Vec<Value> = dashboard
        .topic_response
        .iter()
        .map(|item| {
            json!({
                "topic": humanize(&item.topic),
                "sender": item.sender,
                "reels_count": item.reels_count,
                "with_reaction": item.with_reaction,
                "with_reply": item.with_reply,
            })
        })
        .collect();
    Ok(json!({
        "note": "Детерминированная классификация публичных Reels за выбранный период. sender=you — Reels, отправленные владельцем, sender=friend — собеседником. reaction — непустой эмодзи на Reel от другого участника; reply — сообщение-ответ на конкретный Reel (reply_to_id), а не следующее подряд сообщение.",
        "insights": dashboard.insights,
        "topic_share": topic_share,
        "topic_by_month": topic_by_month,
        "topic_by_week": topic_by_week,
        "topic_response": topic_response,
        "recent_reels": recent,
    }))
}

#[tauri::command]
async fn reel_settings(state: State<'_, AppState>) -> Result<reel_settings::ReelSettings, String> {
    Ok(reel_settings::load(&state.data_dir))
}

#[tauri::command]
async fn save_reel_settings(
    settings: reel_settings::ReelSettings,
    state: State<'_, AppState>,
) -> Result<(), String> {
    reel_settings::save(&state.data_dir, settings)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn reel_estimate(
    conversation_id: String,
    scope: String,
    from_ms: i64,
    to_ms: i64,
    limit: Option<usize>,
    max_reels: Option<usize>,
    max_cost_usd: Option<f64>,
    state: State<'_, AppState>,
) -> Result<ReelEstimate, String> {
    if !reel_settings::load(&state.data_dir).enabled {
        return Err("reel_disabled".to_owned());
    }
    let database = state.database.clone();
    let max_reels = max_reels
        .unwrap_or(reel_run::DEFAULT_MAX_REELS)
        .clamp(1, 10_000);
    let max_cost_usd = max_cost_usd
        .unwrap_or(reel_run::DEFAULT_MAX_COST_USD)
        .clamp(0.0, 50.0);
    tauri::async_runtime::spawn_blocking(move || {
        let store = Store::open(&database).map_err(|error| error.to_string())?;
        let plan = store
            .reel_scope_plan(&conversation_id, from_ms, to_ms, &scope, limit)
            .map_err(|error| error.to_string())?;
        store
            .reel_estimate_plan(&conversation_id, &plan, max_reels, max_cost_usd)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn reel_analyze(
    conversation_id: String,
    scope: String,
    from_ms: i64,
    to_ms: i64,
    limit: Option<usize>,
    max_reels: Option<usize>,
    max_cost_usd: Option<f64>,
    language: String,
    channel: Channel<reel_run::ReelProgress>,
    state: State<'_, AppState>,
) -> Result<reel_run::RunSummary, String> {
    reel_settings::allow_run(reel_settings::load(&state.data_dir)).map_err(str::to_owned)?;
    {
        let slot = state.reel.lock().map_err(|_| "internal_error".to_owned())?;
        if slot
            .as_ref()
            .is_some_and(|active| active.progress.stop_reason.is_none())
        {
            return Err("reel_run_active".to_owned());
        }
    }

    let database = state.database.clone();
    let dir = state.data_dir.clone();
    let slot = state.reel.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let max_reels = max_reels
            .unwrap_or(reel_run::DEFAULT_MAX_REELS)
            .clamp(1, 10_000);
        let max_cost_usd = max_cost_usd
            .unwrap_or(reel_run::DEFAULT_MAX_COST_USD)
            .clamp(0.0, 50.0);
        let (codes, already_processed) = {
            let store = Store::open(&database).map_err(|error| error.to_string())?;
            let plan = store
                .reel_scope_plan(&conversation_id, from_ms, to_ms, &scope, limit)
                .map_err(|error| error.to_string())?;
            (plan.codes, plan.counts.already_processed)
        };
        let run_id = {
            let mut store = Store::open(&database).map_err(|error| error.to_string())?;
            store
                .start_reel_run(NewReelRun {
                    conversation_id: &conversation_id,
                    scope: &scope,
                    from_ms: Some(from_ms),
                    to_ms: Some(to_ms),
                    limit_n: limit.map(|value| value as i64),
                })
                .map_err(|error| error.to_string())?
        };

        let finish = |stop_reason: &str, summary: Option<&reel_run::RunSummary>| {
            if let Ok(mut store) = Store::open(&database) {
                let update = match summary {
                    Some(summary) => ReelRunUpdate {
                        ok: summary.ok as i64,
                        failed: summary.failed as i64,
                        unavailable: summary.unavailable as i64,
                        skipped: summary.skipped as i64,
                        input_tokens: summary.input_tokens,
                        output_tokens: summary.output_tokens,
                        cost_usd: summary.cost_usd,
                        stop_reason: Some(stop_reason),
                    },
                    None => ReelRunUpdate {
                        stop_reason: Some(stop_reason),
                        ..ReelRunUpdate::default()
                    },
                };
                let _ = store.finish_reel_run(run_id, update);
            }
        };

        let run_dir = dir.join("reel-tmp").join(run_id.to_string());
        std::fs::create_dir_all(&run_dir).ok();
        let worker = match reel_job::SystemWorker::new(
            Store::open(&database).map_err(|error| error.to_string())?,
            &dir,
            &run_dir,
            &language,
        ) {
            Ok(worker) => worker,
            Err(error) => {
                let _ = std::fs::remove_dir_all(&run_dir);
                let code = match error {
                    reel_run::RunError::ToolMissing => "tool_missing",
                    reel_run::RunError::Unauthorized => "unauthorized",
                    _ => "error",
                };
                finish(code, None);
                return Err(match error {
                    reel_run::RunError::ToolMissing => "reel_tool_missing".to_owned(),
                    reel_run::RunError::Unauthorized => "ai_not_configured".to_owned(),
                    _ => "internal_error".to_owned(),
                });
            }
        };

        let config = reel_run::RunConfig {
            max_reels,
            max_cost_usd,
            concurrency: reel_run::DEFAULT_CONCURRENCY,
        };
        let progress_total = codes.len().min(config.max_reels);
        let active = ActiveReel::starting(progress_total, conversation_id.clone());
        let control = active.control.clone();
        {
            let mut slot = slot.lock().map_err(|_| "internal_error".to_owned())?;
            *slot = Some(active);
        }

        let mut summary = reel_run::run(&codes, &worker, &config, &control, |progress| {
            let _ = slot.lock().map(|mut slot| {
                if let Some(active) = slot.as_mut() {
                    active.progress = progress.clone();
                }
            });
            let _ = channel.send(progress);
        });
        summary.skipped = summary.skipped.saturating_add(already_processed);
        drop(worker);

        finish(stop_reason_code(summary.stop_reason), Some(&summary));
        let _ = std::fs::remove_dir_all(&run_dir);
        Ok(summary)
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn reel_pause(state: State<'_, AppState>) -> Result<(), String> {
    let slot = state.reel.lock().map_err(|_| "internal_error".to_owned())?;
    if let Some(active) = slot.as_ref() {
        active.control.pause();
    }
    Ok(())
}

#[tauri::command]
async fn reel_resume(state: State<'_, AppState>) -> Result<(), String> {
    let slot = state.reel.lock().map_err(|_| "internal_error".to_owned())?;
    if let Some(active) = slot.as_ref() {
        active.control.resume();
    }
    Ok(())
}

#[tauri::command]
async fn reel_stop(state: State<'_, AppState>) -> Result<(), String> {
    let slot = state.reel.lock().map_err(|_| "internal_error".to_owned())?;
    if let Some(active) = slot.as_ref() {
        active.control.stop();
    }
    Ok(())
}

#[tauri::command]
async fn reel_state(state: State<'_, AppState>) -> Result<Option<reel_run::ReelProgress>, String> {
    let slot = state.reel.lock().map_err(|_| "internal_error".to_owned())?;
    Ok(slot.as_ref().map(|active| active.progress.clone()))
}

#[derive(Serialize)]
struct ReelRunState {
    active: bool,
    progress: Option<reel_run::ReelProgress>,
}

/// Scoped run state: a chat sees progress only for its own run, while any
/// active run anywhere blocks a second start.
#[tauri::command]
async fn reel_run_state(
    conversation_id: String,
    state: State<'_, AppState>,
) -> Result<ReelRunState, String> {
    let slot = state.reel.lock().map_err(|_| "internal_error".to_owned())?;
    let active = slot
        .as_ref()
        .is_some_and(|active| active.progress.stop_reason.is_none());
    let progress = slot
        .as_ref()
        .filter(|active| active.conversation_id == conversation_id)
        .map(|active| active.progress.clone());
    Ok(ReelRunState { active, progress })
}

#[tauri::command]
async fn reel_topics(
    conversation_id: String,
    from_ms: i64,
    to_ms: i64,
    state: State<'_, AppState>,
) -> Result<Vec<ReelTopicCount>, String> {
    let database = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&database)
            .and_then(|store| store.reel_topic_counts(&conversation_id, from_ms, to_ms))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn reel_entries(
    conversation_id: String,
    from_ms: i64,
    to_ms: i64,
    topic: Option<String>,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<ReelEntry>, String> {
    let database = state.database.clone();
    let limit = limit.unwrap_or(100);
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&database)
            .and_then(|store| {
                store.reel_entries(&conversation_id, from_ms, to_ms, topic.as_deref(), limit)
            })
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn reel_insights(
    conversation_id: String,
    from_ms: i64,
    to_ms: i64,
    state: State<'_, AppState>,
) -> Result<ReelInsights, String> {
    let database = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&database)
            .and_then(|store| store.reel_insights(&conversation_id, from_ms, to_ms))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn reel_search(
    conversation_id: String,
    from_ms: i64,
    to_ms: i64,
    query: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<ReelEntry>, String> {
    if query.trim().is_empty() {
        return Ok(Vec::new());
    }
    let database = state.database.clone();
    let limit = limit.unwrap_or(100);
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&database)
            .and_then(|store| store.reel_search(&conversation_id, from_ms, to_ms, &query, limit))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn reel_dashboard(
    conversation_id: String,
    from_ms: i64,
    to_ms: i64,
    timezone: String,
    state: State<'_, AppState>,
) -> Result<ReelDashboard, String> {
    let database = state.database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        Store::open(&database)
            .and_then(|store| store.reel_dashboard(&conversation_id, from_ms, to_ms, &timezone))
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn reel_download(
    app: tauri::AppHandle,
    code: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    if !reel_settings::load(&state.data_dir).enabled {
        return Err("reel_disabled".to_owned());
    }
    let url = format!("https://www.instagram.com/reel/{code}/");
    if instanal_core::store::reel_code(&url).as_deref() != Some(code.as_str()) {
        return Err("reel_unavailable".to_owned());
    }
    let data_dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let suggested = format!("reel-{code}.mp4");
        let Some(file) = app
            .dialog()
            .file()
            .set_file_name(&suggested)
            .add_filter("MP4 video", &["mp4"])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = file
            .into_path()
            .map_err(|_| "cannot_save_file".to_owned())?;
        let run_dir = data_dir
            .join("reel-tmp")
            .join(format!("download-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&run_dir).map_err(|_| "cannot_save_file".to_owned())?;
        let result = (|| -> Result<Option<String>, String> {
            let runner = reel_fetch::SystemRunner;
            let ytdlp =
                reel_fetch::resolve_ytdlp(&runner).map_err(|error| error.code().to_owned())?;
            let ytdlp = reel_fetch::with_browser_cookies(ytdlp, &data_dir);
            let media_base = run_dir.join("media");
            let mut attempt = 0;
            let downloaded = loop {
                match reel_fetch::download_media(&runner, &ytdlp, &url, &media_base) {
                    Ok(downloaded) => break downloaded,
                    Err(reel_fetch::FetchError::RateLimited) if attempt < 2 => {
                        let seconds = if attempt == 0 { 8 } else { 20 };
                        std::thread::sleep(std::time::Duration::from_secs(seconds));
                        attempt += 1;
                    }
                    Err(error) => return Err(error.code().to_owned()),
                }
            };
            std::fs::copy(&downloaded.path, &path).map_err(|_| "cannot_save_file".to_owned())?;
            Ok(Some(path.to_string_lossy().into_owned()))
        })();
        reel_fetch::cleanup(std::slice::from_ref(&run_dir));
        result
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn reel_tools(state: State<'_, AppState>) -> Result<reel_model::ToolStatus, String> {
    let dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || Ok(reel_model::tools_status(&dir)))
        .await
        .map_err(|_| "internal_error".to_owned())?
}

fn ensure_embedder(
    data_dir: &Path,
    slot: &Arc<Mutex<Option<reel_embed::Embedder>>>,
) -> Result<(), String> {
    let mut guard = slot.lock().map_err(|_| "internal_error".to_owned())?;
    if guard.is_none() {
        *guard = Some(reel_embed::Embedder::load(data_dir)?);
    }
    Ok(())
}

#[derive(Serialize)]
struct ReelEmbedStatus {
    model_present: bool,
    indexed: usize,
    total: usize,
    built: bool,
}

#[tauri::command]
async fn reel_embed_status(
    conversation_id: String,
    state: State<'_, AppState>,
) -> Result<ReelEmbedStatus, String> {
    let database = state.database.clone();
    let data_dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let model_present = reel_embed::model_present(&data_dir);
        let (indexed, total) = Store::open(&database)
            .and_then(|store| {
                store.reel_conversation_vector_status(&conversation_id, reel_embed::EMBED_MODEL_ID)
            })
            .map_err(|error| error.to_string())?;
        let built =
            reel_embed::chat_index_built(&data_dir, &conversation_id, reel_embed::EMBED_MODEL_ID);
        Ok(ReelEmbedStatus {
            model_present,
            indexed,
            total,
            built,
        })
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn reel_download_embed_model(
    channel: Channel<reel_embed::EmbedDownloadProgress>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if !reel_settings::load(&state.data_dir).enabled {
        return Err("reel_disabled".to_owned());
    }
    let data_dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        reel_embed::download_model(&data_dir, |progress| {
            let _ = channel.send(progress);
        })
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[derive(Clone, Serialize)]
struct ReelEmbedIndexProgress {
    indexed: usize,
    total: usize,
    done: bool,
}

#[tauri::command]
async fn reel_build_embed_index(
    conversation_id: String,
    channel: Channel<ReelEmbedIndexProgress>,
    state: State<'_, AppState>,
) -> Result<ReelEmbedIndexProgress, String> {
    if !reel_settings::load(&state.data_dir).enabled {
        return Err("reel_disabled".to_owned());
    }
    let database = state.database.clone();
    let data_dir = state.data_dir.clone();
    let slot = state.embedder.clone();
    tauri::async_runtime::spawn_blocking(move || {
        ensure_embedder(&data_dir, &slot)?;
        let guard = slot.lock().map_err(|_| "internal_error".to_owned())?;
        let embedder = guard
            .as_ref()
            .ok_or_else(|| "embed_model_missing".to_owned())?;
        let mut store = Store::open(&database).map_err(|error| error.to_string())?;
        let (initial_indexed, initial_total) = store
            .reel_conversation_vector_status(&conversation_id, reel_embed::EMBED_MODEL_ID)
            .map_err(|error| error.to_string())?;
        let total = initial_total.max(initial_indexed);
        let mut indexed = initial_indexed;
        let _ = channel.send(ReelEmbedIndexProgress {
            indexed,
            total,
            done: indexed >= total,
        });
        loop {
            let batch = store
                .reel_index_texts_for_conversation(&conversation_id, reel_embed::EMBED_MODEL_ID, 16)
                .map_err(|error| error.to_string())?;
            if batch.is_empty() {
                break;
            }
            let texts: Vec<String> = batch.iter().map(|(_, text)| text.clone()).collect();
            let vectors = embedder.embed_passages(&texts)?;
            for ((code, _), vector) in batch.into_iter().zip(vectors) {
                store
                    .save_reel_vector(&code, reel_embed::EMBED_MODEL_ID, &vector)
                    .map_err(|error| error.to_string())?;
                indexed = (indexed + 1).min(total);
                let _ = channel.send(ReelEmbedIndexProgress {
                    indexed,
                    total,
                    done: false,
                });
            }
        }
        let (final_indexed, final_total) = store
            .reel_conversation_vector_status(&conversation_id, reel_embed::EMBED_MODEL_ID)
            .map_err(|error| error.to_string())?;
        reel_embed::mark_chat_indexed(
            &data_dir,
            &conversation_id,
            reel_embed::EMBED_MODEL_ID,
            final_total,
        )?;
        let progress = ReelEmbedIndexProgress {
            indexed: final_indexed,
            total: final_total.max(final_indexed),
            done: true,
        };
        let _ = channel.send(progress.clone());
        Ok(progress)
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn reel_semantic_search(
    conversation_id: String,
    from_ms: i64,
    to_ms: i64,
    query: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<ReelEntry>, String> {
    if !reel_settings::load(&state.data_dir).enabled {
        return Err("reel_disabled".to_owned());
    }
    let query = query.trim().to_owned();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let database = state.database.clone();
    let data_dir = state.data_dir.clone();
    let slot = state.embedder.clone();
    let limit = limit.unwrap_or(30);
    tauri::async_runtime::spawn_blocking(move || {
        ensure_embedder(&data_dir, &slot)?;
        let vector = {
            let guard = slot.lock().map_err(|_| "internal_error".to_owned())?;
            let embedder = guard
                .as_ref()
                .ok_or_else(|| "embed_model_missing".to_owned())?;
            embedder.embed_query(&query)?
        };
        Store::open(&database)
            .and_then(|store| {
                store.reel_search_semantic(
                    &conversation_id,
                    from_ms,
                    to_ms,
                    ReelSemanticQuery {
                        model: reel_embed::EMBED_MODEL_ID,
                        vector: &vector,
                        limit,
                        min_score: 0.0,
                    },
                )
            })
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

#[tauri::command]
async fn reel_download_model(
    channel: Channel<reel_model::ModelProgress>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if !reel_settings::load(&state.data_dir).enabled {
        return Err("reel_disabled".to_owned());
    }
    let dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        reel_model::download(&dir, |progress| {
            let _ = channel.send(progress);
        })
    })
    .await
    .map_err(|_| "internal_error".to_owned())?
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            if let Some(tools) = find_bundled_tools(app.handle()) {
                reel_fetch::configure_bundled_tools(&tools);
            }
            let directory = match demo_data_dir() {
                Some(path) => path,
                None => app.path().app_data_dir()?,
            };
            std::fs::create_dir_all(&directory)?;
            let database = directory.join("instanal.sqlite");
            Store::open(&database)?;
            app.manage(updates::UpdateState::load(&directory));
            // A crash must not leave downloaded video behind.
            reel_fetch::sweep(&directory.join("reel-tmp"));
            app.manage(AppState {
                database,
                data_dir: directory,
                pending: Arc::new(Mutex::new(None)),
                collect_stop: Arc::new(Mutex::new(None)),
                browser: Arc::new(Mutex::new(None)),
                reel: Arc::new(Mutex::new(None)),
                embedder: Arc::new(Mutex::new(None)),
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
            updates::set_update_auto_check,
            reel_settings,
            save_reel_settings,
            reel_estimate,
            reel_analyze,
            reel_pause,
            reel_resume,
            reel_stop,
            reel_state,
            reel_run_state,
            reel_topics,
            reel_entries,
            reel_insights,
            reel_dashboard,
            reel_search,
            reel_semantic_search,
            reel_embed_status,
            reel_download_embed_model,
            reel_build_embed_index,
            reel_download,
            reel_tools,
            reel_download_model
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
