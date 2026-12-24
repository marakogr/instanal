//! Reel media acquisition with external tools.
//!
//! This is the only place that talks to Instagram outside the browser session:
//! `yt-dlp` for metadata and media, `ffmpeg`/`ffprobe` for audio and frames,
//! `whisper.cpp` for local speech recognition. Every call is explicit and short
//! lived; nothing here runs on startup.
//!
//! The task runner is injected so error mapping and parsing are covered by tests
//! without spawning processes or touching the network.

use std::{
    borrow::Cow,
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::OnceLock,
    time::{Duration, Instant},
};

use serde::Deserialize;

/// Longest frame batch we are willing to pay for. Twenty frames stayed linear
/// in the provider's pricing, more did not add meaning.
pub const FRAME_MAX: usize = 20;
/// Short reels still get a handful of frames so the model sees a sequence.
pub const FRAME_MIN: usize = 6;
/// Provider image pricing has the same bucket up to 384 px.
pub const FRAME_WIDTH: u32 = 384;

#[derive(Debug, Default)]
struct BundledTools {
    ffmpeg: Option<String>,
    ffprobe: Option<String>,
    ytdlp: Option<String>,
    whisper: Option<String>,
}

static BUNDLED_TOOLS: OnceLock<BundledTools> = OnceLock::new();

fn bundled_tool_path(root: &Path, relative: &str) -> Option<String> {
    let path = plain_path(&root.join(relative));
    path.is_file()
        .then(|| path.to_string_lossy().into_owned())
}

/// Registers tools shipped inside the app's resource directory. Called once
/// during desktop startup before any Reel command can run.
pub fn configure_bundled_tools(root: &Path) {
    let exe = if cfg!(windows) { ".exe" } else { "" };
    let tools = BundledTools {
        ffmpeg: bundled_tool_path(root, &format!("ffmpeg/ffmpeg{exe}")),
        ffprobe: bundled_tool_path(root, &format!("ffmpeg/ffprobe{exe}")),
        ytdlp: bundled_tool_path(root, &format!("yt-dlp/yt-dlp{exe}")),
        whisper: bundled_tool_path(root, &format!("whisper/whisper-cli{exe}")),
    };
    let _ = BUNDLED_TOOLS.set(tools);
}

pub fn resolve_ffmpeg() -> String {
    BUNDLED_TOOLS
        .get()
        .and_then(|tools| tools.ffmpeg.clone())
        .unwrap_or_else(|| "ffmpeg".to_owned())
}

pub fn resolve_ffprobe() -> String {
    BUNDLED_TOOLS
        .get()
        .and_then(|tools| tools.ffprobe.clone())
        .unwrap_or_else(|| "ffprobe".to_owned())
}

pub fn resolve_whisper() -> String {
    if let Ok(value) = std::env::var("WHISPER_BIN") {
        let trimmed = value.trim();
        if !trimmed.is_empty() && Path::new(trimmed).is_file() {
            return trimmed.to_owned();
        }
    }
    if let Some(path) = BUNDLED_TOOLS.get().and_then(|tools| tools.whisper.clone()) {
        return path;
    }
    std::env::var("WHISPER_BIN")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "whisper-cli".to_owned())
}

/// Frames per second of video is meaningless here: four seconds per frame is
/// enough to follow the scene and keeps the cost predictable.
pub fn frame_count(duration_ms: i64) -> usize {
    if duration_ms <= 0 {
        return FRAME_MIN;
    }
    let seconds = duration_ms as f64 / 1000.0;
    let estimate = (seconds / 4.0).round() as i64;
    estimate.clamp(FRAME_MIN as i64, FRAME_MAX as i64) as usize
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FetchError {
    Unavailable,
    RateLimited,
    Network,
    Timeout,
    ToolMissing,
    Decode,
    AsrFailed,
    AsrEncoding,
    Io,
}

impl FetchError {
    /// Stable code for logs, IPC replies and the run report.
    #[allow(dead_code)] // stable codes are part of the error contract
    pub fn code(self) -> &'static str {
        match self {
            Self::Unavailable => "reel_unavailable",
            Self::RateLimited => "reel_rate_limited",
            Self::Network => "reel_network",
            Self::Timeout => "reel_timeout",
            Self::ToolMissing => "reel_tool_missing",
            Self::Decode => "reel_decode",
            Self::AsrFailed => "reel_asr_failed",
            Self::AsrEncoding => "reel_asr_encoding",
            Self::Io => "reel_io",
        }
    }
}

pub struct RunOutput {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
}

/// Anything that can execute a tool. The real implementation spawns a process;
/// tests substitute canned output.
pub trait Runner {
    fn run(
        &self,
        program: &str,
        args: &[String],
        timeout: Duration,
    ) -> Result<RunOutput, FetchError>;
}

pub struct SystemRunner;

impl Runner for SystemRunner {
    fn run(
        &self,
        program: &str,
        args: &[String],
        timeout: Duration,
    ) -> Result<RunOutput, FetchError> {
        let mut command = Command::new(program);
        command
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        // The desktop app is a GUI process; hide console windows spawned for
        // tool probes (yt-dlp/ffmpeg/whisper) on Windows.
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        let mut child = command.spawn().map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                FetchError::ToolMissing
            } else {
                FetchError::Io
            }
        })?;

        // Read both pipes on separate threads so a chatty tool cannot deadlock
        // us by filling the pipe buffer while we wait for it to exit.
        let stdout_pipe = child.stdout.take();
        let stderr_pipe = child.stderr.take();
        let reader = |pipe: Option<std::process::ChildStdout>| {
            std::thread::spawn(move || {
                let mut buffer = Vec::new();
                if let Some(mut pipe) = pipe {
                    let _ = pipe.read_to_end(&mut buffer);
                }
                buffer
            })
        };
        let stdout_handle = reader(stdout_pipe);
        let stderr_handle = std::thread::spawn(move || {
            let mut buffer = Vec::new();
            if let Some(mut pipe) = stderr_pipe {
                let _ = pipe.read_to_end(&mut buffer);
            }
            buffer
        });

        let started = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {
                    if started.elapsed() > timeout {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err(FetchError::Timeout);
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
                Err(_) => return Err(FetchError::Io),
            }
        };

        let stdout = stdout_handle.join().unwrap_or_default();
        let stderr = stderr_handle.join().unwrap_or_default();
        Ok(RunOutput {
            ok: status.success(),
            stdout: String::from_utf8_lossy(&stdout).into_owned(),
            stderr: String::from_utf8_lossy(&stderr).into_owned(),
        })
    }
}

fn command_line(
    command: &[String],
    extra: &[Cow<'_, str>],
) -> Result<(String, Vec<String>), FetchError> {
    let (program, prefix) = command.split_first().ok_or(FetchError::ToolMissing)?;
    let mut args: Vec<String> = prefix.to_vec();
    args.extend(extra.iter().map(|value| value.to_string()));
    Ok((program.clone(), args))
}

fn run_command(
    runner: &dyn Runner,
    command: &[String],
    extra: &[Cow<'_, str>],
    timeout: Duration,
) -> Result<RunOutput, FetchError> {
    let (program, args) = command_line(command, extra)?;
    runner.run(&program, &args, timeout)
}

/// Uses the app's own logged-in browser profile when it has cookies, so
/// Instagram can return Reels that reject anonymous extraction.
pub fn with_browser_cookies(mut command: Vec<String>, data_dir: &Path) -> Vec<String> {
    let profile = plain_path(&data_dir.join("browser-profile"));
    let has_cookies = profile
        .join("Default")
        .join("Network")
        .join("Cookies")
        .is_file()
        || profile.join("Default").join("Cookies").is_file();
    if !has_cookies {
        return command;
    }
    command.push("--cookies-from-browser".to_owned());
    command.push(format!("chromium:{}", profile.display()));
    command
}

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

/// `yt-dlp` may be a standalone binary or a python module. The first working
/// candidate wins and is reused for the rest of the run.
pub fn resolve_ytdlp(runner: &dyn Runner) -> Result<Vec<String>, FetchError> {
    let mut candidates: Vec<Vec<String>> = Vec::new();
    if let Some(binary) = BUNDLED_TOOLS.get().and_then(|tools| tools.ytdlp.clone()) {
        candidates.push(vec![binary]);
    }
    candidates.extend([
        vec!["yt-dlp".into()],
        vec!["python".into(), "-m".into(), "yt_dlp".into()],
        vec!["py".into(), "-m".into(), "yt_dlp".into()],
    ]);
    for candidate in candidates {
        if let Ok(RunOutput { ok: true, .. }) = run_command(
            runner,
            &candidate,
            &[Cow::Borrowed("--version")],
            Duration::from_secs(30),
        ) {
            return Ok(candidate);
        }
    }
    Err(FetchError::ToolMissing)
}

/// Maps yt-dlp diagnostics onto our stable codes. An unavailable reel is a
/// normal outcome, not an error worth retrying.
pub fn classify_ytdlp(stderr: &str) -> FetchError {
    let text = stderr.to_ascii_lowercase();
    let rate_limited = [
        "http error 429",
        "too many requests",
        "rate-limit",
        "rate limit",
    ];
    if rate_limited.iter().any(|marker| text.contains(marker)) {
        return FetchError::RateLimited;
    }
    let unavailable = [
        "isn't available",
        "is not available",
        "not available",
        "login required",
        "http error 404",
        "private",
        "removed",
        "unsupported url",
    ];
    if unavailable.iter().any(|marker| text.contains(marker)) {
        return FetchError::Unavailable;
    }
    let network = [
        "timed out",
        "timeout",
        "temporary failure",
        "connection reset",
        "connection refused",
        "getaddrinfo",
        "ssl",
    ];
    if network.iter().any(|marker| text.contains(marker)) {
        return FetchError::Network;
    }
    FetchError::Decode
}

#[derive(Debug, Clone, PartialEq)]
pub struct ReelMetadata {
    pub author: Option<String>,
    pub caption: Option<String>,
    pub likes: Option<i64>,
    pub comments: Option<i64>,
    pub posted_at_ms: Option<i64>,
    pub duration_ms: Option<i64>,
    pub thumbnail: Option<String>,
}

#[derive(Deserialize)]
struct YtdlpJson {
    uploader: Option<String>,
    description: Option<String>,
    like_count: Option<i64>,
    comment_count: Option<i64>,
    timestamp: Option<i64>,
    duration: Option<f64>,
    thumbnail: Option<String>,
}

pub fn parse_metadata(stdout: &str) -> Result<ReelMetadata, FetchError> {
    let raw: YtdlpJson = serde_json::from_str(stdout).map_err(|_| FetchError::Decode)?;
    Ok(ReelMetadata {
        author: raw.uploader,
        caption: raw.description,
        likes: raw.like_count,
        comments: raw.comment_count,
        posted_at_ms: raw.timestamp.map(|seconds| seconds * 1000),
        duration_ms: raw
            .duration
            .map(|seconds| (seconds * 1000.0).round() as i64),
        thumbnail: raw.thumbnail,
    })
}

pub fn fetch_metadata(
    runner: &dyn Runner,
    ytdlp: &[String],
    url: &str,
) -> Result<ReelMetadata, FetchError> {
    let output = run_command(
        runner,
        ytdlp,
        &[
            Cow::Borrowed("--no-warnings"),
            Cow::Borrowed("--no-playlist"),
            Cow::Borrowed("--dump-single-json"),
            Cow::Owned(url.to_owned()),
        ],
        Duration::from_secs(120),
    )?;
    if !output.ok {
        return Err(classify_ytdlp(&output.stderr));
    }
    parse_metadata(&output.stdout)
}

pub struct Downloaded {
    pub path: PathBuf,
    /// Reported by the run for the traffic estimate.
    #[allow(dead_code)]
    pub bytes: u64,
}

/// Downloads the best format into `<base>.<ext>` and returns the real file path.
pub fn download_media(
    runner: &dyn Runner,
    ytdlp: &[String],
    url: &str,
    base: &Path,
) -> Result<Downloaded, FetchError> {
    let template = format!("{}.%(ext)s", base.display());
    let output = run_command(
        runner,
        ytdlp,
        &[
            Cow::Borrowed("--no-warnings"),
            Cow::Borrowed("--no-playlist"),
            Cow::Borrowed("-f"),
            Cow::Borrowed("best[ext=mp4]/best"),
            Cow::Borrowed("-o"),
            Cow::Owned(template),
            Cow::Owned(url.to_owned()),
        ],
        Duration::from_secs(300),
    )?;
    if !output.ok {
        return Err(classify_ytdlp(&output.stderr));
    }
    let directory = base.parent().ok_or(FetchError::Io)?;
    let stem = base
        .file_name()
        .ok_or(FetchError::Io)?
        .to_string_lossy()
        .into_owned();
    let mut found: Option<PathBuf> = None;
    for entry in fs::read_dir(directory).map_err(|_| FetchError::Io)? {
        let entry = entry.map_err(|_| FetchError::Io)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == stem || name.starts_with(&format!("{stem}.")) {
            found = Some(entry.path());
            break;
        }
    }
    let path = found.ok_or(FetchError::Decode)?;
    let bytes = fs::metadata(&path).map_err(|_| FetchError::Io)?.len();
    Ok(Downloaded { path, bytes })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MediaInfo {
    pub duration_ms: i64,
    pub has_audio: bool,
}

#[derive(Deserialize)]
struct ProbeJson {
    streams: Vec<ProbeStream>,
    format: Option<ProbeFormat>,
}

#[derive(Deserialize)]
struct ProbeStream {
    codec_type: Option<String>,
}

#[derive(Deserialize)]
struct ProbeFormat {
    duration: Option<String>,
}

pub fn parse_probe(stdout: &str) -> Result<MediaInfo, FetchError> {
    let raw: ProbeJson = serde_json::from_str(stdout).map_err(|_| FetchError::Decode)?;
    let seconds: f64 = raw
        .format
        .and_then(|format| format.duration)
        .and_then(|value| value.parse().ok())
        .ok_or(FetchError::Decode)?;
    Ok(MediaInfo {
        duration_ms: (seconds * 1000.0).round() as i64,
        has_audio: raw
            .streams
            .iter()
            .any(|stream| stream.codec_type.as_deref() == Some("audio")),
    })
}

pub fn probe_media(
    runner: &dyn Runner,
    ffprobe: &str,
    media: &Path,
) -> Result<MediaInfo, FetchError> {
    let command = vec![ffprobe.to_owned()];
    let output = run_command(
        runner,
        &command,
        &[
            Cow::Borrowed("-v"),
            Cow::Borrowed("error"),
            Cow::Borrowed("-show_entries"),
            Cow::Borrowed("format=duration"),
            Cow::Borrowed("-show_entries"),
            Cow::Borrowed("stream=codec_type"),
            Cow::Borrowed("-of"),
            Cow::Borrowed("json"),
            Cow::Owned(media.display().to_string()),
        ],
        Duration::from_secs(60),
    )?;
    if !output.ok {
        return Err(FetchError::Decode);
    }
    parse_probe(&output.stdout)
}

/// 16 kHz mono PCM, the shape whisper.cpp expects.
pub fn extract_audio(
    runner: &dyn Runner,
    ffmpeg: &str,
    media: &Path,
    wav: &Path,
) -> Result<(), FetchError> {
    let command = vec![ffmpeg.to_owned()];
    let output = run_command(
        runner,
        &command,
        &[
            Cow::Borrowed("-y"),
            Cow::Borrowed("-v"),
            Cow::Borrowed("error"),
            Cow::Borrowed("-i"),
            Cow::Owned(media.display().to_string()),
            Cow::Borrowed("-vn"),
            Cow::Borrowed("-ac"),
            Cow::Borrowed("1"),
            Cow::Borrowed("-ar"),
            Cow::Borrowed("16000"),
            Cow::Borrowed("-c:a"),
            Cow::Borrowed("pcm_s16le"),
            Cow::Owned(wav.display().to_string()),
        ],
        Duration::from_secs(300),
    )?;
    if output.ok {
        Ok(())
    } else {
        Err(FetchError::Decode)
    }
}

/// Even samples across the reel. The first frame doubles as the cover.
pub fn frame_timestamps(duration_ms: i64) -> Vec<i64> {
    let count = frame_count(duration_ms);
    let total = duration_ms.max(1);
    (0..count)
        .map(|index| {
            let position = (index as f64 + 0.5) / count as f64;
            (position * total as f64).round() as i64
        })
        .collect()
}

pub fn extract_frames(
    runner: &dyn Runner,
    ffmpeg: &str,
    media: &Path,
    directory: &Path,
    duration_ms: i64,
) -> Result<Vec<PathBuf>, FetchError> {
    fs::create_dir_all(directory).map_err(|_| FetchError::Io)?;
    let mut frames = Vec::new();
    for (index, timestamp_ms) in frame_timestamps(duration_ms).into_iter().enumerate() {
        let target = directory.join(format!("frame-{index:02}.jpg"));
        let command = vec![ffmpeg.to_owned()];
        let output = run_command(
            runner,
            &command,
            &[
                Cow::Borrowed("-y"),
                Cow::Borrowed("-v"),
                Cow::Borrowed("error"),
                Cow::Borrowed("-ss"),
                Cow::Owned(format!("{:.3}", timestamp_ms as f64 / 1000.0)),
                Cow::Borrowed("-i"),
                Cow::Owned(media.display().to_string()),
                Cow::Borrowed("-frames:v"),
                Cow::Borrowed("1"),
                Cow::Borrowed("-vf"),
                Cow::Owned(format!("scale={FRAME_WIDTH}:-2")),
                Cow::Borrowed("-q:v"),
                Cow::Borrowed("4"),
                Cow::Owned(target.display().to_string()),
            ],
            Duration::from_secs(60),
        )?;
        if !output.ok {
            return Err(FetchError::Decode);
        }
        frames.push(target);
    }
    Ok(frames)
}

#[derive(Debug, Clone, PartialEq)]
pub struct AsrResult {
    pub transcript: String,
    pub lang: String,
    pub audio_ms: i64,
    pub elapsed_ms: i64,
}

#[derive(Debug, Clone)]
pub struct WhisperConfig {
    pub binary: String,
    pub model: PathBuf,
    pub language: String,
    pub threads: u8,
}

/// Model sizes offered by the packaging decision: `tiny` ships offline, `small`
/// is downloaded on demand and is the default for quality.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WhisperModelSize {
    /// Ships in the offline pack for weak machines.
    #[allow(dead_code)]
    Tiny,
    Small,
}

impl WhisperModelSize {
    pub fn file_name(self) -> &'static str {
        match self {
            Self::Tiny => "ggml-tiny.bin",
            Self::Small => "ggml-small.bin",
        }
    }

    pub fn path(self, models_dir: &Path) -> PathBuf {
        models_dir.join(self.file_name())
    }
}

/// Locates the whisper.cpp JSON/text output next to the requested base name.
fn read_transcript(base: &Path) -> Result<String, FetchError> {
    let text = fs::read_to_string(base.with_extension("txt")).map_err(|_| FetchError::AsrFailed)?;
    Ok(text.trim().to_owned())
}

pub fn transcribe(
    runner: &dyn Runner,
    config: &WhisperConfig,
    wav: &Path,
    base: &Path,
    audio_ms: i64,
) -> Result<AsrResult, FetchError> {
    let command = vec![config.binary.clone()];
    let started = Instant::now();
    let output = run_command(
        runner,
        &command,
        &[
            Cow::Borrowed("-m"),
            Cow::Owned(config.model.display().to_string()),
            Cow::Borrowed("-f"),
            Cow::Owned(wav.display().to_string()),
            Cow::Borrowed("-l"),
            Cow::Owned(config.language.clone()),
            Cow::Owned("-t".into()),
            Cow::Owned(config.threads.to_string()),
            Cow::Borrowed("-otxt"),
            Cow::Borrowed("-of"),
            Cow::Owned(base.display().to_string()),
            Cow::Borrowed("-np"),
        ],
        Duration::from_secs(900),
    )?;
    if !output.ok {
        return Err(FetchError::AsrFailed);
    }
    let transcript = read_transcript(base)?;
    if transcript.contains('\u{FFFD}') {
        return Err(FetchError::AsrEncoding);
    }
    Ok(AsrResult {
        transcript,
        lang: config.language.clone(),
        audio_ms,
        elapsed_ms: started.elapsed().as_millis() as i64,
    })
}

/// Removes media, audio, frame folders and transcripts of one reel.
pub fn cleanup(paths: &[PathBuf]) {
    for path in paths {
        if path.is_dir() {
            let _ = fs::remove_dir_all(path);
        } else {
            let _ = fs::remove_file(path);
        }
    }
}

/// Clears the whole temporary media folder. Called on startup so a crash cannot
/// leave downloaded video behind.
pub fn sweep(directory: &Path) {
    let Ok(entries) = fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let _ = fs::remove_dir_all(&path);
        } else {
            let _ = fs::remove_file(&path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct FakeRunner {
        responses: RefCell<Vec<RunOutput>>,
        calls: RefCell<Vec<(String, Vec<String>)>>,
    }

    impl FakeRunner {
        fn new(responses: Vec<RunOutput>) -> Self {
            Self {
                responses: RefCell::new(responses),
                calls: RefCell::new(Vec::new()),
            }
        }
    }

    impl Runner for FakeRunner {
        fn run(
            &self,
            program: &str,
            args: &[String],
            _timeout: Duration,
        ) -> Result<RunOutput, FetchError> {
            self.calls
                .borrow_mut()
                .push((program.to_owned(), args.to_vec()));
            let mut responses = self.responses.borrow_mut();
            if responses.is_empty() {
                return Err(FetchError::Io);
            }
            Ok(responses.remove(0))
        }
    }

    fn ok(stdout: &str) -> RunOutput {
        RunOutput {
            ok: true,
            stdout: stdout.into(),
            stderr: String::new(),
        }
    }

    fn failed(stderr: &str) -> RunOutput {
        RunOutput {
            ok: false,
            stdout: String::new(),
            stderr: stderr.into(),
        }
    }

    #[test]
    fn frames_follow_duration_with_a_floor_and_a_ceiling() {
        assert_eq!(frame_count(6_000), 6);
        assert_eq!(frame_count(45_000), 11);
        assert_eq!(frame_count(98_000), 20);
        assert_eq!(frame_count(300_000), 20);
        assert_eq!(frame_count(0), 6);
        assert_eq!(frame_timestamps(8_000).len(), 6);
        assert_eq!(frame_timestamps(8_000)[0], 667);
    }

    #[test]
    fn ytdlp_diagnostics_map_to_stable_codes() {
        assert_eq!(
            classify_ytdlp("ERROR: This content isn't available to everyone"),
            FetchError::Unavailable
        );
        assert_eq!(
            classify_ytdlp("ERROR: HTTP Error 404"),
            FetchError::Unavailable
        );
        assert_eq!(
            classify_ytdlp("partial: Connection reset by peer"),
            FetchError::Network
        );
        assert_eq!(classify_ytdlp("something odd"), FetchError::Decode);
        assert_eq!(
            classify_ytdlp("ERROR: Unable to download webpage: HTTP Error 429: Too Many Requests"),
            FetchError::RateLimited
        );
        for error in [
            FetchError::Unavailable,
            FetchError::RateLimited,
            FetchError::Network,
            FetchError::Timeout,
            FetchError::ToolMissing,
            FetchError::Decode,
            FetchError::AsrFailed,
            FetchError::AsrEncoding,
            FetchError::Io,
        ] {
            assert!(error.code().starts_with("reel_"));
        }
        let runner = FakeRunner::new(vec![failed(
            "ERROR: Unable to download webpage: HTTP Error 429: Too Many Requests",
        )]);
        assert_eq!(
            fetch_metadata(&runner, &["yt-dlp".to_owned()], "https://example.test/reel")
                .unwrap_err(),
            FetchError::RateLimited
        );
    }

    #[test]
    fn browser_cookies_are_added_only_when_profile_cookies_exist() {
        let dir = std::env::temp_dir().join(format!(
            "instanal-cookies-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(dir.join("browser-profile").join("Default").join("Network"))
            .unwrap();
        let base = vec!["yt-dlp".to_owned()];
        assert_eq!(with_browser_cookies(base.clone(), &dir), base);
        std::fs::write(
            dir.join("browser-profile")
                .join("Default")
                .join("Network")
                .join("Cookies"),
            b"not read by this test",
        )
        .unwrap();
        let command = with_browser_cookies(base, &dir);
        assert_eq!(command[0], "yt-dlp");
        assert_eq!(command[1], "--cookies-from-browser");
        assert!(command[2].starts_with("chromium:"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ytdlp_resolves_to_the_standalone_binary_first() {
        let runner = FakeRunner::new(vec![ok("2026.12.06")]);
        assert_eq!(resolve_ytdlp(&runner).unwrap(), vec!["yt-dlp".to_owned()]);
    }

    #[test]
    fn ytdlp_falls_back_to_the_python_module() {
        let runner = FakeRunner::new(vec![failed("not found"), ok("2026.12.06")]);
        assert_eq!(
            resolve_ytdlp(&runner).unwrap(),
            vec!["python".to_owned(), "-m".to_owned(), "yt_dlp".to_owned()]
        );
    }

    #[test]
    fn ytdlp_is_missing_when_no_candidate_answers() {
        let runner = FakeRunner::new(vec![failed(""), failed(""), failed("")]);
        assert_eq!(resolve_ytdlp(&runner).unwrap_err(), FetchError::ToolMissing);
    }

    #[test]
    fn metadata_is_parsed_from_dump_single_json() {
        let stdout = r#"{"uploader":"someone","description":"подпись","like_count":10,
            "comment_count":2,"timestamp":1796941156,"duration":45.3,"thumbnail":"https://cdn/x.jpg"}"#;
        let meta = parse_metadata(stdout).unwrap();
        assert_eq!(meta.author.as_deref(), Some("someone"));
        assert_eq!(meta.caption.as_deref(), Some("подпись"));
        assert_eq!(meta.likes, Some(10));
        assert_eq!(meta.posted_at_ms, Some(1_796_941_156_000));
        assert_eq!(meta.duration_ms, Some(45_300));

        assert_eq!(parse_metadata("not json").unwrap_err(), FetchError::Decode);
    }

    #[test]
    fn probe_reports_duration_and_audio_presence() {
        let with_audio = r#"{"streams":[{"codec_type":"video"},{"codec_type":"audio"}],
            "format":{"duration":"45.276054"}}"#;
        assert_eq!(
            parse_probe(with_audio).unwrap(),
            MediaInfo {
                duration_ms: 45_276,
                has_audio: true
            }
        );
        let silent = r#"{"streams":[{"codec_type":"video"}],"format":{"duration":"6.5"}}"#;
        assert!(!parse_probe(silent).unwrap().has_audio);
        assert_eq!(parse_probe("{}").unwrap_err(), FetchError::Decode);
    }

    #[test]
    fn unavailable_metadata_does_not_hit_the_parser() {
        let runner = FakeRunner::new(vec![failed(
            "ERROR: [Instagram] AAA: This content isn't available to everyone",
        )]);
        let ytdlp = vec!["yt-dlp".to_owned()];
        assert_eq!(
            fetch_metadata(&runner, &ytdlp, "https://www.instagram.com/reel/AAA/").unwrap_err(),
            FetchError::Unavailable
        );
    }

    #[test]
    fn transcribe_reads_the_text_sidecar_and_rejects_broken_encoding() {
        let directory = std::env::temp_dir().join(format!(
            "instanal-asr-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&directory).unwrap();
        let wav = directory.join("audio.wav");
        let base = directory.join("transcript");
        fs::write(&wav, b"wav").unwrap();

        let config = WhisperConfig {
            binary: "whisper-cli".into(),
            model: directory.join("model.bin"),
            language: "ru".into(),
            threads: 4,
        };

        fs::write(base.with_extension("txt"), "привет мир\n").unwrap();
        let runner = FakeRunner::new(vec![ok("")]);
        let result = transcribe(&runner, &config, &wav, &base, 10_000).unwrap();
        assert_eq!(result.transcript, "привет мир");
        assert_eq!(result.lang, "ru");

        fs::write(base.with_extension("txt"), "\u{FFFD}\u{FFFD}").unwrap();
        let runner = FakeRunner::new(vec![ok("")]);
        assert_eq!(
            transcribe(&runner, &config, &wav, &base, 10_000).unwrap_err(),
            FetchError::AsrEncoding
        );

        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn download_audio_and_frames_build_the_expected_commands() {
        let directory = std::env::temp_dir().join(format!(
            "instanal-frames-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&directory).unwrap();
        let base = directory.join("media");
        fs::write(directory.join("media.mp4"), b"video").unwrap();
        let probe = r#"{"streams":[{"codec_type":"video"},{"codec_type":"audio"}],
            "format":{"duration":"8"}}"#;

        let runner = FakeRunner::new(vec![
            ok(""),
            ok(probe),
            ok(""),
            ok(""),
            ok(""),
            ok(""),
            ok(""),
            ok(""),
            ok(""),
        ]);

        let ytdlp = vec!["yt-dlp".to_owned()];
        let downloaded = download_media(
            &runner,
            &ytdlp,
            "https://www.instagram.com/reel/AAA/",
            &base,
        )
        .unwrap();
        assert_eq!(downloaded.bytes, 5);
        assert!(downloaded.path.ends_with("media.mp4"));

        let info = probe_media(&runner, "ffprobe", &downloaded.path).unwrap();
        assert_eq!(info.duration_ms, 8_000);
        assert!(info.has_audio);

        extract_audio(
            &runner,
            "ffmpeg",
            &downloaded.path,
            &directory.join("a.wav"),
        )
        .unwrap();
        let frames = extract_frames(
            &runner,
            "ffmpeg",
            &downloaded.path,
            &directory.join("frames"),
            info.duration_ms,
        )
        .unwrap();
        assert_eq!(frames.len(), 6);

        let calls = runner.calls.borrow();
        assert_eq!(calls[0].0, "yt-dlp");
        assert!(calls[0].1.iter().any(|arg| arg.contains("best[ext=mp4]")));
        assert!(
            calls
                .iter()
                .any(|(_, args)| args.iter().any(|arg| arg == "scale=384:-2"))
        );
        assert!(
            calls
                .iter()
                .any(|(_, args)| args.iter().any(|arg| arg == "16000"))
        );

        cleanup(&frames);
        assert!(frames.iter().all(|path| !path.exists()));
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn sweep_clears_stale_media_but_keeps_the_folder() {
        let directory = std::env::temp_dir().join(format!(
            "instanal-sweep-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(directory.join("run-1")).unwrap();
        fs::write(directory.join("AAA.mp4"), b"video").unwrap();
        fs::write(directory.join("run-1").join("frame-00.jpg"), b"jpg").unwrap();

        sweep(&directory);

        assert!(fs::read_dir(&directory).unwrap().next().is_none());
        assert!(directory.exists());
        let _ = fs::remove_dir_all(&directory);
    }
    #[test]
    fn bundled_tools_resolve_from_resource_subdirectories() {
        let root = std::env::temp_dir().join(format!(
            "instanal-tools-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        for relative in [
            "ffmpeg/ffmpeg.exe",
            "ffmpeg/ffprobe.exe",
            "yt-dlp/yt-dlp.exe",
            "whisper/whisper-cli.exe",
            "whisper/whisper.dll",
        ] {
            let file = root.join(relative);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, b"stub").unwrap();
        }
        assert!(bundled_tool_path(&root, "ffmpeg/ffmpeg.exe").is_some());
        assert!(bundled_tool_path(&root, "ffmpeg/ffprobe.exe").is_some());
        assert!(bundled_tool_path(&root, "yt-dlp/yt-dlp.exe").is_some());
        assert!(bundled_tool_path(&root, "whisper/whisper-cli.exe").is_some());
        assert!(bundled_tool_path(&root, "whisper/whisper.dll").is_some());
        assert!(bundled_tool_path(&root, "missing/tool.exe").is_none());
        let _ = fs::remove_dir_all(&root);
    }
}

#[cfg(test)]
mod model_tests {
    use super::*;

    #[test]
    fn model_sizes_map_to_files_under_the_models_folder() {
        let folder = Path::new("models");
        assert_eq!(WhisperModelSize::Small.file_name(), "ggml-small.bin");
        assert_eq!(WhisperModelSize::Tiny.file_name(), "ggml-tiny.bin");
        assert_eq!(
            WhisperModelSize::Small.path(folder),
            PathBuf::from("models").join("ggml-small.bin")
        );
    }
}
