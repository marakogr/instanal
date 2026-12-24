//! Speech model provisioning and sidecar availability.
//!
//! The model is not shipped in the installer: it is downloaded on demand with
//! progress, checked by size and moved into place atomically.

use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};

use serde::Serialize;

use crate::reel_fetch::{self, Runner, SystemRunner};

pub const MODEL_FILE: &str = "ggml-small.bin";
pub const MODEL_URL: &str =
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin";
/// Anything smaller than this is a truncated download or an error page.
const MIN_BYTES: u64 = 100_000_000;

pub fn model_path(dir: &Path) -> PathBuf {
    dir.join(MODEL_FILE)
}

fn is_complete(path: &Path, minimum: u64) -> bool {
    fs::metadata(path)
        .map(|meta| meta.len() >= minimum)
        .unwrap_or(false)
}

pub fn model_present(dir: &Path) -> bool {
    is_complete(&model_path(dir), MIN_BYTES)
}

#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct ModelProgress {
    pub received: u64,
    pub total: u64,
}

/// Streams to `<model>.part` and renames only after the full length arrived, so
/// an interrupted download never looks like a working model.
pub fn download(dir: &Path, mut on_progress: impl FnMut(ModelProgress)) -> Result<(), String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(3_600))
        .user_agent("Instanal desktop")
        .build()
        .map_err(|_| "model_download_failed".to_owned())?;
    let mut response = client
        .get(MODEL_URL)
        .send()
        .map_err(|_| "model_download_failed".to_owned())?;
    if !response.status().is_success() {
        return Err("model_download_failed".to_owned());
    }
    let total = response.content_length().unwrap_or_default();
    let target = model_path(dir);
    let part = target.with_extension("part");
    let mut file = fs::File::create(&part).map_err(|_| "model_download_failed".to_owned())?;
    let mut received = 0u64;
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let read = response
            .read(&mut buffer)
            .map_err(|_| "model_download_failed".to_owned())?;
        if read == 0 {
            break;
        }
        file.write_all(&buffer[..read])
            .map_err(|_| "model_download_failed".to_owned())?;
        received += read as u64;
        on_progress(ModelProgress { received, total });
    }
    drop(file);
    if total > 0 && received != total {
        let _ = fs::remove_file(&part);
        return Err("model_download_failed".to_owned());
    }
    fs::rename(&part, &target).map_err(|_| "model_download_failed".to_owned())
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct ToolStatus {
    pub ytdlp: bool,
    pub ffmpeg: bool,
    pub whisper: bool,
    pub model: bool,
}

fn tool_available(runner: &dyn Runner, program: &str, probe: &str) -> bool {
    matches!(
        runner.run(program, &[probe.to_owned()], Duration::from_secs(10)),
        Ok(reel_fetch::RunOutput { ok: true, .. })
    )
}

/// What the UI needs to explain a missing tool instead of failing mid-run.
pub fn tools_status(dir: &Path) -> ToolStatus {
    let runner = SystemRunner;
    let whisper_binary = reel_fetch::resolve_whisper();
    let whisper_path = Path::new(&whisper_binary);
    let whisper = if whisper_path.is_absolute() {
        whisper_path.is_file()
            && tool_available(&runner, &whisper_binary, "--help")
    } else {
        tool_available(&runner, &whisper_binary, "--help")
    };
    let ffmpeg_binary = reel_fetch::resolve_ffmpeg();
    ToolStatus {
        ytdlp: reel_fetch::resolve_ytdlp(&runner).is_ok(),
        ffmpeg: tool_available(&runner, &ffmpeg_binary, "-version"),
        whisper,
        model: model_present(dir),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "instanal-model-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_truncated_file_is_not_a_model() {
        let dir = temp_dir();
        let path = model_path(&dir);
        fs::write(&path, b"partial").unwrap();
        assert!(!model_present(&dir));
        assert!(!is_complete(&path, 100));
        assert!(is_complete(&path, 2));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_model_lives_in_the_data_folder() {
        assert_eq!(
            model_path(Path::new("data")),
            PathBuf::from("data").join("ggml-small.bin")
        );
        assert!(MODEL_URL.ends_with("ggml-small.bin"));
        assert_eq!(MODEL_FILE, "ggml-small.bin");
    }
}
