//! Full-library backup and merge-restore.
//!
//! A backup is a ZIP with a consistent SQLite snapshot and a small manifest.
//! Restoring never replaces the live database: conversations and messages are
//! merged through the same idempotent import path as HAR files.

use std::{
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use chrono::Utc;
use instanal_core::store::{ImportResult, SCHEMA_VERSION, Store};
use serde_json::json;
use zip::{CompressionMethod, ZipArchive, ZipWriter, write::SimpleFileOptions};

const SNAPSHOT: &str = "instanal.sqlite";
const MANIFEST: &str = "manifest.json";

fn temporary_directory() -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_nanos())
        .unwrap_or_default();
    std::env::temp_dir().join(format!("instanal-backup-{}-{nanos}", std::process::id()))
}

pub fn create(database: &Path, destination: &Path) -> Result<(), String> {
    let directory = temporary_directory();
    fs::create_dir_all(&directory).map_err(|_| "backup_write_failed".to_owned())?;
    let result = write_archive(database, destination, &directory);
    let _ = fs::remove_dir_all(&directory);
    result
}

fn write_archive(database: &Path, destination: &Path, directory: &Path) -> Result<(), String> {
    let snapshot = directory.join(SNAPSHOT);
    let store = Store::open(database).map_err(|_| "backup_database_failed".to_owned())?;
    store
        .backup_to(&snapshot)
        .map_err(|_| "backup_snapshot_failed".to_owned())?;
    let stats = store
        .stats()
        .map_err(|_| "backup_database_failed".to_owned())?;
    let manifest = json!({
        "format": "instanal-backup",
        "schema_version": SCHEMA_VERSION,
        "app_version": env!("CARGO_PKG_VERSION"),
        "created_at": Utc::now().to_rfc3339(),
        "stats": stats,
    });
    let file = File::create(destination).map_err(|_| "backup_write_failed".to_owned())?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    zip.start_file(SNAPSHOT, options)
        .map_err(|_| "backup_write_failed".to_owned())?;
    let mut snapshot_file = File::open(&snapshot).map_err(|_| "backup_write_failed".to_owned())?;
    io::copy(&mut snapshot_file, &mut zip).map_err(|_| "backup_write_failed".to_owned())?;
    zip.start_file(MANIFEST, options)
        .map_err(|_| "backup_write_failed".to_owned())?;
    let manifest =
        serde_json::to_vec_pretty(&manifest).map_err(|_| "backup_write_failed".to_owned())?;
    zip.write_all(&manifest)
        .map_err(|_| "backup_write_failed".to_owned())?;
    zip.finish().map_err(|_| "backup_write_failed".to_owned())?;
    Ok(())
}

pub fn restore(source: &Path, database: &Path) -> Result<ImportResult, String> {
    let directory = temporary_directory();
    fs::create_dir_all(&directory).map_err(|_| "backup_read_failed".to_owned())?;
    let result = merge_archive(source, database, &directory);
    let _ = fs::remove_dir_all(&directory);
    result
}

fn merge_archive(source: &Path, database: &Path, directory: &Path) -> Result<ImportResult, String> {
    let snapshot = directory.join(SNAPSHOT);
    extract_snapshot(source, &snapshot)?;
    let source_store = Store::open(&snapshot).map_err(|_| "backup_incompatible".to_owned())?;
    let mut target = Store::open(database).map_err(|_| "backup_database_failed".to_owned())?;
    target
        .merge_from(&source_store)
        .map_err(|_| "backup_restore_failed".to_owned())
}

fn extract_snapshot(source: &Path, destination: &Path) -> Result<(), String> {
    let is_zip = source
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| value.eq_ignore_ascii_case("zip"));
    if !is_zip {
        fs::copy(source, destination).map_err(|_| "backup_read_failed".to_owned())?;
        return Ok(());
    }
    let file = File::open(source).map_err(|_| "backup_read_failed".to_owned())?;
    let mut archive = ZipArchive::new(file).map_err(|_| "backup_invalid".to_owned())?;
    let mut entry = archive
        .by_name(SNAPSHOT)
        .map_err(|_| "backup_invalid".to_owned())?;
    let mut output = File::create(destination).map_err(|_| "backup_read_failed".to_owned())?;
    io::copy(&mut entry, &mut output).map_err(|_| "backup_read_failed".to_owned())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use instanal_core::archive::{Conversation, ConversationInfo, Message, MessageKind};
    use instanal_core::store::NewAnalysis;
    use std::collections::BTreeMap;

    fn database(directory: &Path) -> (PathBuf, String) {
        let path = directory.join("source.sqlite");
        let mut store = Store::open(&path).unwrap();
        let id = "chat-1".to_owned();
        let info = ConversationInfo {
            id: id.clone(),
            name: "Nick".into(),
            username: Some("nick".into()),
            owner_id: Some("me".into()),
            is_group: Some(false),
            participants: BTreeMap::new(),
        };
        let message = Message {
            id: "m1".into(),
            sender_id: "me".into(),
            sender_name: None,
            timestamp_ms: 1_700_000_000_000,
            text: Some("hello".into()),
            kind: MessageKind::Text,
            shared_url: None,
            reactions: vec![],
        };
        let mut messages = BTreeMap::new();
        messages.insert(message.id.clone(), message);
        let archive = instanal_core::archive::Archive {
            conversations: BTreeMap::from([(id.clone(), Conversation { info, messages })]),
            rejected_records: 0,
            rejected_responses: 0,
            duplicate_records: 0,
        };
        store.import(&archive, std::slice::from_ref(&id)).unwrap();
        store
            .save_analysis(NewAnalysis {
                kind: "conversation",
                conversation_id: Some(&id),
                targets: std::slice::from_ref(&id),
                mode: "brief",
                period: r#""all""#,
                timezone: "UTC",
                granularity: r#""month""#,
                provider: "p",
                model: "m",
                body: "saved analysis",
            })
            .unwrap();
        (path, id)
    }

    #[test]
    #[ignore = "requires INSTANAL_TEST_DB and INSTANAL_TEST_BACKUP"]
    fn writes_a_backup_for_the_configured_database() {
        let database = PathBuf::from(std::env::var("INSTANAL_TEST_DB").expect("database"));
        let destination =
            PathBuf::from(std::env::var("INSTANAL_TEST_BACKUP").expect("backup path"));
        create(&database, &destination).unwrap();
        assert!(fs::metadata(&destination).unwrap().len() > 1000);
        println!("{}", destination.display());
    }

    #[test]
    #[ignore = "requires INSTANAL_TEST_BACKUP and INSTANAL_TEST_RESTORE"]
    fn restores_a_configured_backup() {
        let source = PathBuf::from(std::env::var("INSTANAL_TEST_BACKUP").expect("backup"));
        let target = PathBuf::from(std::env::var("INSTANAL_TEST_RESTORE").expect("target"));
        let result = restore(&source, &target).unwrap();
        println!("{result:?}");
        assert!(Store::open(&target).unwrap().stats().unwrap().messages > 0);
    }

    #[test]
    fn creates_and_merges_a_backup() {
        let directory = temporary_directory();
        fs::create_dir_all(&directory).unwrap();
        let (source, _) = database(&directory);
        let archive = directory.join("backup.zip");
        create(&source, &archive).unwrap();
        assert!(fs::metadata(&archive).unwrap().len() > 1000);

        let target = directory.join("target.sqlite");
        let result = restore(&archive, &target).unwrap();
        assert_eq!(result.added, 1);
        let store = Store::open(&target).unwrap();
        assert_eq!(store.stats().unwrap().messages, 1);
        assert_eq!(store.stats().unwrap().analyses, 1);

        // Restoring the same backup again is idempotent.
        let result = restore(&archive, &target).unwrap();
        assert_eq!(result.added, 0);
        assert_eq!(result.unchanged, 1);
        assert_eq!(Store::open(&target).unwrap().stats().unwrap().analyses, 1);
        let _ = fs::remove_dir_all(directory);
    }
}
