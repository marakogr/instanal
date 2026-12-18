//! Reel analysis consent. The feature is off by default: nothing is downloaded
//! and no reel text leaves the machine until the owner enables the screen.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

const FILE: &str = "reel-settings.json";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ReelSettings {
    /// Enables the Reels screen, media egress and AI classification. Sending
    /// public reel text is part of this opt-in; there is no second switch.
    pub enabled: bool,
}

/// Checked before any run, estimate or media download.
pub fn allow_run(settings: ReelSettings) -> Result<(), &'static str> {
    if !settings.enabled {
        return Err("reel_disabled");
    }
    Ok(())
}

pub fn path(dir: &Path) -> PathBuf {
    dir.join(FILE)
}

pub fn load(dir: &Path) -> ReelSettings {
    fs::read_to_string(path(dir))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

pub fn save(dir: &Path, settings: ReelSettings) -> Result<(), String> {
    let text = serde_json::to_string_pretty(&settings).map_err(|_| "internal_error")?;
    fs::write(path(dir), text).map_err(|_| "reel_settings_write_failed".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "instanal-reel-settings-{}-{}",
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
    fn a_run_needs_the_enable_switch() {
        assert_eq!(allow_run(ReelSettings::default()), Err("reel_disabled"));
        assert!(allow_run(ReelSettings { enabled: true }).is_ok());
    }

    #[test]
    fn the_switch_defaults_to_off() {
        let dir = temp_dir();
        let settings = load(&dir);
        assert!(!settings.enabled);
    }

    #[test]
    fn settings_roundtrip_and_a_broken_file_falls_back_to_off() {
        let dir = temp_dir();
        save(&dir, ReelSettings { enabled: true }).unwrap();
        assert_eq!(load(&dir), ReelSettings { enabled: true });

        // Older files may still contain the removed send_text field.
        fs::write(path(&dir), r#"{"enabled":true,"send_text":false}"#).unwrap();
        assert_eq!(load(&dir), ReelSettings { enabled: true });

        fs::write(path(&dir), "{broken").unwrap();
        assert_eq!(load(&dir), ReelSettings::default());
        let _ = fs::remove_dir_all(&dir);
    }
}
