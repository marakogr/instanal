use std::{
    collections::BTreeSet,
    fmt,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use chrono_tz::Tz;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::{
    archive::{Archive, ConversationInfo, Message},
    metrics::{self, DashboardData, Period},
};

#[derive(Debug, PartialEq, Eq)]
pub enum StoreError {
    Database,
    InvalidSelection,
    InvalidPage,
    InvalidTimezone,
    InvalidPeriod,
    CorruptData,
    UnsupportedSchema,
}
impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Database => "database_error",
            Self::InvalidSelection => "invalid_selection",
            Self::InvalidPage => "invalid_page",
            Self::InvalidTimezone => "invalid_timezone",
            Self::InvalidPeriod => "invalid_period",
            Self::CorruptData => "corrupt_data",
            Self::UnsupportedSchema => "unsupported_schema",
        })
    }
}
impl std::error::Error for StoreError {}
type Result<T> = std::result::Result<T, StoreError>;

#[derive(Debug, Default, Serialize)]
pub struct ImportResult {
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
    pub conversations: usize,
}

#[derive(Debug, Serialize)]
pub struct ComparisonEntry {
    pub id: String,
    pub name: String,
    pub username: Option<String>,
    pub is_group: Option<bool>,
    pub dashboard: DashboardData,
}

#[derive(Debug, Serialize)]
pub struct ImportEvent {
    pub id: i64,
    pub imported_at: i64,
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
}

#[derive(Debug, Serialize)]
pub struct ConversationSummary {
    #[serde(flatten)]
    pub info: ConversationInfo,
    pub records: usize,
}

#[derive(Debug, Serialize)]
pub struct MessagePage {
    pub rows: Vec<Message>,
    pub total: usize,
    pub page: usize,
    pub page_size: usize,
}

#[derive(Debug, Serialize)]
pub struct AnalysisSummary {
    pub id: i64,
    pub kind: String,
    pub conversation_id: Option<String>,
    pub created_at: i64,
    pub provider: String,
    pub model: String,
    pub period: String,
    pub granularity: String,
    pub characters: usize,
}

#[derive(Debug, Serialize)]
pub struct AnalysisRecord {
    pub id: i64,
    pub kind: String,
    pub conversation_id: Option<String>,
    pub targets: Vec<String>,
    pub period: String,
    pub timezone: String,
    pub granularity: String,
    pub provider: String,
    pub model: String,
    pub body: String,
    pub created_at: i64,
}

pub struct NewAnalysis<'a> {
    pub kind: &'a str,
    pub conversation_id: Option<&'a str>,
    pub targets: &'a [String],
    pub period: &'a str,
    pub timezone: &'a str,
    pub granularity: &'a str,
    pub provider: &'a str,
    pub model: &'a str,
    pub body: &'a str,
}

pub struct Store {
    connection: Connection,
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        Self::initialize(Connection::open(path).map_err(|_| StoreError::Database)?)
    }
    pub fn in_memory() -> Result<Self> {
        Self::initialize(Connection::open_in_memory().map_err(|_| StoreError::Database)?)
    }
    fn initialize(connection: Connection) -> Result<Self> {
        let version: i64 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(|_| StoreError::Database)?;
        if version > 3 {
            return Err(StoreError::UnsupportedSchema);
        }
        connection.execute_batch("PRAGMA foreign_keys=ON;
            CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS messages (conversation_id TEXT NOT NULL REFERENCES conversations(id), id TEXT NOT NULL,
                timestamp_ms INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(conversation_id,id));
            CREATE INDEX IF NOT EXISTS messages_time ON messages(conversation_id,timestamp_ms,id);
            CREATE TABLE IF NOT EXISTS imports (id INTEGER PRIMARY KEY AUTOINCREMENT,
                conversation_id TEXT NOT NULL, imported_at INTEGER NOT NULL,
                added INTEGER NOT NULL, updated INTEGER NOT NULL, unchanged INTEGER NOT NULL);
            CREATE INDEX IF NOT EXISTS imports_conversation ON imports(conversation_id,imported_at);
            CREATE TABLE IF NOT EXISTS analyses (id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL, conversation_id TEXT, targets TEXT NOT NULL,
                period TEXT NOT NULL, timezone TEXT NOT NULL, granularity TEXT NOT NULL,
                provider TEXT NOT NULL, model TEXT NOT NULL, body TEXT NOT NULL,
                created_at INTEGER NOT NULL);
            CREATE INDEX IF NOT EXISTS analyses_conversation ON analyses(conversation_id,created_at);
            CREATE INDEX IF NOT EXISTS analyses_kind ON analyses(kind,created_at);
            PRAGMA user_version=3;").map_err(|_| StoreError::Database)?;
        Ok(Self { connection })
    }

    pub fn import(&mut self, archive: &Archive, ids: &[String]) -> Result<ImportResult> {
        let selected: BTreeSet<_> = ids.iter().collect();
        if selected.is_empty()
            || selected.iter().any(|id| {
                !archive
                    .conversations
                    .get(*id)
                    .is_some_and(|c| c.info.owner_id.is_some() && !c.messages.is_empty())
            })
        {
            return Err(StoreError::InvalidSelection);
        }
        let tx = self
            .connection
            .transaction()
            .map_err(|_| StoreError::Database)?;
        let mut result = ImportResult {
            conversations: selected.len(),
            ..ImportResult::default()
        };
        let imported_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|value| value.as_millis() as i64)
            .unwrap_or_default();
        for id in selected {
            let conversation = &archive.conversations[id];
            let mut added = 0_usize;
            let mut updated = 0_usize;
            let mut unchanged = 0_usize;
            let existing: Option<String> = tx
                .query_row(
                    "SELECT payload FROM conversations WHERE id=?1",
                    [id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|_| StoreError::Database)?;
            let mut info = if let Some(payload) = existing {
                decode::<ConversationInfo>(&payload)?
            } else {
                conversation.info.clone()
            };
            if info.owner_id.is_some()
                && conversation.info.owner_id.is_some()
                && info.owner_id != conversation.info.owner_id
            {
                return Err(StoreError::InvalidSelection);
            }
            info.merge(&conversation.info);
            tx.execute("INSERT INTO conversations(id,payload) VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload", params![id, encode(&info)?]).map_err(|_| StoreError::Database)?;
            for message in conversation.messages.values() {
                let existing: Option<String> = tx
                    .query_row(
                        "SELECT payload FROM messages WHERE conversation_id=?1 AND id=?2",
                        params![id, message.id],
                        |row| row.get(0),
                    )
                    .optional()
                    .map_err(|_| StoreError::Database)?;
                let mut merged = message.clone();
                if let Some(payload) = &existing {
                    merged = decode::<Message>(payload)?;
                    merged.merge(message);
                }
                let payload = encode(&merged)?;
                match existing {
                    None => {
                        added += 1;
                        result.added += 1;
                    }
                    Some(old) if old == payload => {
                        unchanged += 1;
                        result.unchanged += 1;
                    }
                    Some(_) => {
                        updated += 1;
                        result.updated += 1;
                    }
                }
                tx.execute("INSERT INTO messages(conversation_id,id,timestamp_ms,payload) VALUES(?1,?2,?3,?4)
                    ON CONFLICT(conversation_id,id) DO UPDATE SET timestamp_ms=excluded.timestamp_ms,payload=excluded.payload",
                    params![id,message.id,merged.timestamp_ms,payload]).map_err(|_| StoreError::Database)?;
            }
            tx.execute(
                "INSERT INTO imports(conversation_id,imported_at,added,updated,unchanged) VALUES(?1,?2,?3,?4,?5)",
                params![id, imported_at, added, updated, unchanged],
            )
            .map_err(|_| StoreError::Database)?;
        }
        tx.commit().map_err(|_| StoreError::Database)?;
        Ok(result)
    }

    pub fn conversations(&self) -> Result<Vec<ConversationSummary>> {
        let mut stmt = self.connection.prepare("SELECT c.payload,COUNT(m.id) FROM conversations c LEFT JOIN messages m ON m.conversation_id=c.id GROUP BY c.id ORDER BY MAX(m.timestamp_ms) DESC,c.id").map_err(|_| StoreError::Database)?;
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, usize>(1)?))
            })
            .map_err(|_| StoreError::Database)?;
        rows.map(|row| {
            let (payload, records) = row.map_err(|_| StoreError::Database)?;
            Ok(ConversationSummary {
                info: decode(&payload)?,
                records,
            })
        })
        .collect()
    }

    pub fn dashboard(
        &self,
        id: &str,
        period: Period,
        timezone: &str,
        granularity: metrics::Granularity,
    ) -> Result<DashboardData> {
        if !period.valid() {
            return Err(StoreError::InvalidPeriod);
        }
        let timezone = timezone
            .parse::<Tz>()
            .map_err(|_| StoreError::InvalidTimezone)?;
        let info = self.info(id)?;
        let owner = info.owner_id.as_deref().ok_or(StoreError::CorruptData)?;
        let mut stmt = self
            .connection
            .prepare(
                "SELECT payload FROM messages WHERE conversation_id=?1 ORDER BY timestamp_ms,id",
            )
            .map_err(|_| StoreError::Database)?;
        let rows = stmt
            .query_map([id], |row| row.get::<_, String>(0))
            .map_err(|_| StoreError::Database)?;
        let messages: Result<Vec<Message>> = rows
            .map(|row| decode(&row.map_err(|_| StoreError::Database)?))
            .collect();
        Ok(metrics::calculate(
            &messages?,
            owner,
            period,
            timezone,
            granularity,
        ))
    }

    pub fn comparison(
        &self,
        ids: &[String],
        period: Period,
        timezone: &str,
        granularity: metrics::Granularity,
    ) -> Result<Vec<ComparisonEntry>> {
        if !period.valid() {
            return Err(StoreError::InvalidPeriod);
        }
        if ids.len() > 8 {
            return Err(StoreError::InvalidSelection);
        }
        let mut result = Vec::with_capacity(ids.len());
        for id in ids {
            let info = self.info(id)?;
            let dashboard = self.dashboard(id, period, timezone, granularity)?;
            result.push(ComparisonEntry {
                id: info.id,
                name: info.name,
                username: info.username,
                is_group: info.is_group,
                dashboard,
            });
        }
        Ok(result)
    }

    pub fn message_page(&self, id: &str, page: usize, page_size: usize) -> Result<MessagePage> {
        if page == 0 || !(1..=100).contains(&page_size) {
            return Err(StoreError::InvalidPage);
        }
        self.info(id)?;
        let total: usize = self
            .connection
            .query_row(
                "SELECT COUNT(*) FROM messages WHERE conversation_id=?1",
                [id],
                |row| row.get(0),
            )
            .map_err(|_| StoreError::Database)?;
        let page = page.min(total.div_ceil(page_size).max(1));
        let offset = (page - 1) * page_size;
        let mut stmt = self.connection.prepare("SELECT payload FROM messages WHERE conversation_id=?1 ORDER BY timestamp_ms DESC,id LIMIT ?2 OFFSET ?3").map_err(|_| StoreError::Database)?;
        let rows = stmt
            .query_map(params![id, page_size, offset], |row| {
                row.get::<_, String>(0)
            })
            .map_err(|_| StoreError::Database)?;
        let rows: Result<Vec<Message>> = rows
            .map(|row| decode(&row.map_err(|_| StoreError::Database)?))
            .collect();
        Ok(MessagePage {
            rows: rows?,
            total,
            page,
            page_size,
        })
    }

    pub fn delete_conversation(&mut self, id: &str) -> Result<()> {
        let tx = self
            .connection
            .transaction()
            .map_err(|_| StoreError::Database)?;
        tx.execute("DELETE FROM messages WHERE conversation_id=?1", [id])
            .map_err(|_| StoreError::Database)?;
        let removed = tx
            .execute("DELETE FROM conversations WHERE id=?1", [id])
            .map_err(|_| StoreError::Database)?;
        if removed == 0 {
            return Err(StoreError::InvalidSelection);
        }
        tx.commit().map_err(|_| StoreError::Database)?;
        Ok(())
    }

    pub fn import_history(&self, id: &str) -> Result<Vec<ImportEvent>> {
        self.info(id)?;
        let mut stmt = self
            .connection
            .prepare(
                "SELECT id,imported_at,added,updated,unchanged FROM imports
                 WHERE conversation_id=?1 ORDER BY imported_at DESC,id DESC",
            )
            .map_err(|_| StoreError::Database)?;
        let rows = stmt
            .query_map([id], |row| {
                Ok(ImportEvent {
                    id: row.get(0)?,
                    imported_at: row.get(1)?,
                    added: row.get(2)?,
                    updated: row.get(3)?,
                    unchanged: row.get(4)?,
                })
            })
            .map_err(|_| StoreError::Database)?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|_| StoreError::Database)
    }

    fn info(&self, id: &str) -> Result<ConversationInfo> {
        let payload: Option<String> = self
            .connection
            .query_row(
                "SELECT payload FROM conversations WHERE id=?1",
                [id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| StoreError::Database)?;
        decode(&payload.ok_or(StoreError::InvalidSelection)?)
    }

    pub fn save_analysis(&mut self, analysis: NewAnalysis<'_>) -> Result<AnalysisRecord> {
        if analysis.body.trim().is_empty() || analysis.body.len() > 40_000 {
            return Err(StoreError::InvalidSelection);
        }
        if !matches!(analysis.kind, "conversation" | "comparison") {
            return Err(StoreError::InvalidSelection);
        }
        let targets = serde_json::to_string(analysis.targets).map_err(|_| StoreError::Database)?;
        let created_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|value| value.as_millis() as i64)
            .unwrap_or_default();
        self.connection
            .execute(
                "INSERT INTO analyses (kind, conversation_id, targets, period, timezone, granularity, provider, model, body, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    analysis.kind,
                    analysis.conversation_id,
                    targets,
                    analysis.period,
                    analysis.timezone,
                    analysis.granularity,
                    analysis.provider,
                    analysis.model,
                    analysis.body,
                    created_at
                ],
            )
            .map_err(|_| StoreError::Database)?;
        self.analysis(self.connection.last_insert_rowid())
    }

    pub fn analyses(
        &self,
        conversation_id: Option<&str>,
        kind: Option<&str>,
    ) -> Result<Vec<AnalysisSummary>> {
        let mut statement = self
            .connection
            .prepare(
                "SELECT id, kind, conversation_id, created_at, provider, model, period, granularity, body
                 FROM analyses
                 WHERE (?1 IS NULL OR conversation_id = ?1) AND (?2 IS NULL OR kind = ?2)
                 ORDER BY created_at DESC, id DESC",
            )
            .map_err(|_| StoreError::Database)?;
        let rows = statement
            .query_map(params![conversation_id, kind], |row| {
                let body: String = row.get(8)?;
                Ok(AnalysisSummary {
                    id: row.get(0)?,
                    kind: row.get(1)?,
                    conversation_id: row.get(2)?,
                    created_at: row.get(3)?,
                    provider: row.get(4)?,
                    model: row.get(5)?,
                    period: row.get(6)?,
                    granularity: row.get(7)?,
                    characters: body.chars().count(),
                })
            })
            .map_err(|_| StoreError::Database)?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|_| StoreError::Database)
    }

    pub fn analysis(&self, id: i64) -> Result<AnalysisRecord> {
        self.connection
            .query_row(
                "SELECT id, kind, conversation_id, targets, period, timezone, granularity, provider, model, body, created_at
                 FROM analyses WHERE id=?1",
                [id],
                |row| {
                    let targets: String = row.get(3)?;
                    Ok(AnalysisRecord {
                        id: row.get(0)?,
                        kind: row.get(1)?,
                        conversation_id: row.get(2)?,
                        targets: serde_json::from_str(&targets).unwrap_or_default(),
                        period: row.get(4)?,
                        timezone: row.get(5)?,
                        granularity: row.get(6)?,
                        provider: row.get(7)?,
                        model: row.get(8)?,
                        body: row.get(9)?,
                        created_at: row.get(10)?,
                    })
                },
            )
            .optional()
            .map_err(|_| StoreError::Database)?
            .ok_or(StoreError::InvalidSelection)
    }

    pub fn delete_analysis(&mut self, id: i64) -> Result<()> {
        self.connection
            .execute("DELETE FROM analyses WHERE id=?1", [id])
            .map_err(|_| StoreError::Database)?;
        Ok(())
    }
}

fn encode(value: &impl Serialize) -> Result<String> {
    serde_json::to_string(value).map_err(|_| StoreError::CorruptData)
}
fn decode<T: for<'de> Deserialize<'de>>(value: &str) -> Result<T> {
    serde_json::from_str(value).map_err(|_| StoreError::CorruptData)
}
