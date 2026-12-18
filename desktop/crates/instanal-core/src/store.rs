use std::{
    collections::{BTreeMap, BTreeSet},
    fmt,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use chrono::{DateTime, Datelike, NaiveDate, TimeZone};
use chrono_tz::Tz;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};

use crate::{
    archive::{Archive, Conversation, ConversationInfo, Message, MessageKind},
    metrics::{self, DashboardData, Period},
};

pub const SCHEMA_VERSION: i64 = 7;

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

#[derive(Debug, Default, Serialize)]
pub struct StoreStats {
    pub conversations: usize,
    pub messages: usize,
    pub analyses: usize,
}

#[derive(Debug, Serialize)]
pub struct AnalysisSummary {
    pub id: i64,
    pub kind: String,
    pub conversation_id: Option<String>,
    pub mode: String,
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
    pub mode: String,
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
    pub mode: &'a str,
    pub period: &'a str,
    pub timezone: &'a str,
    pub granularity: &'a str,
    pub provider: &'a str,
    pub model: &'a str,
    pub body: &'a str,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReelStatus {
    Ok,
    NoAudio,
    Unavailable,
    Error,
}

impl ReelStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::NoAudio => "no_audio",
            Self::Unavailable => "unavailable",
            Self::Error => "error",
        }
    }

    fn parse(raw: &str) -> Result<Self> {
        match raw {
            "ok" => Ok(Self::Ok),
            "no_audio" => Ok(Self::NoAudio),
            "unavailable" => Ok(Self::Unavailable),
            "error" => Ok(Self::Error),
            _ => Err(StoreError::CorruptData),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct ReelContent {
    pub code: String,
    pub author: Option<String>,
    pub caption: Option<String>,
    pub hashtags: Vec<String>,
    pub likes: Option<i64>,
    pub comments: Option<i64>,
    pub posted_at_ms: Option<i64>,
    pub duration_ms: Option<i64>,
    pub has_audio: bool,
    pub transcript: Option<String>,
    pub transcript_lang: Option<String>,
    pub asr_seconds: Option<f64>,
    pub status: ReelStatus,
    pub updated_at_ms: i64,
}

pub struct NewReelContent<'a> {
    pub code: &'a str,
    pub author: Option<&'a str>,
    pub caption: Option<&'a str>,
    pub hashtags: &'a [String],
    pub likes: Option<i64>,
    pub comments: Option<i64>,
    pub posted_at_ms: Option<i64>,
    pub duration_ms: Option<i64>,
    pub has_audio: bool,
    pub transcript: Option<&'a str>,
    pub transcript_lang: Option<&'a str>,
    pub asr_seconds: Option<f64>,
    pub status: ReelStatus,
}

#[derive(Clone, Debug, Serialize)]
pub struct ReelAnalysis {
    pub code: String,
    pub topic: Option<String>,
    pub topics_secondary: Vec<String>,
    pub format: Option<String>,
    pub tone: Option<String>,
    pub summary: Option<String>,
    pub hypothesis: Option<String>,
    pub confidence: Option<f64>,
    pub flags: Vec<String>,
    pub status: String,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub prompt_version: Option<i64>,
    pub frames_used: Option<i64>,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cost_usd: f64,
    pub analyzed_at_ms: i64,
}

pub struct NewReelAnalysis<'a> {
    pub code: &'a str,
    pub topic: Option<&'a str>,
    pub topics_secondary: &'a [String],
    pub format: Option<&'a str>,
    pub tone: Option<&'a str>,
    pub summary: Option<&'a str>,
    pub hypothesis: Option<&'a str>,
    pub confidence: Option<f64>,
    pub flags: &'a [String],
    pub status: &'a str,
    pub provider: Option<&'a str>,
    pub model: Option<&'a str>,
    pub prompt_version: Option<i64>,
    pub frames_used: Option<i64>,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cost_usd: f64,
}

pub struct NewReelRun<'a> {
    pub conversation_id: &'a str,
    pub scope: &'a str,
    pub from_ms: Option<i64>,
    pub to_ms: Option<i64>,
    pub limit_n: Option<i64>,
}

#[derive(Clone, Debug, Default)]
pub struct ReelRunUpdate<'a> {
    pub ok: i64,
    pub failed: i64,
    pub unavailable: i64,
    pub skipped: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cost_usd: f64,
    pub stop_reason: Option<&'a str>,
}

#[derive(Clone, Debug, Serialize)]
pub struct ReelRun {
    pub id: i64,
    pub conversation_id: String,
    pub scope: String,
    pub from_ms: Option<i64>,
    pub to_ms: Option<i64>,
    pub limit_n: Option<i64>,
    pub started_at_ms: i64,
    pub finished_at_ms: Option<i64>,
    pub ok: i64,
    pub failed: i64,
    pub unavailable: i64,
    pub skipped: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cost_usd: f64,
    pub stop_reason: Option<String>,
}

/// status, topic, summary of one stored classification.
type ReelAnalysisRow = (String, Option<String>, Option<String>);

#[derive(Clone, Debug, Serialize)]
pub struct ReelEntry {
    pub code: String,
    pub topic: Option<String>,
    pub topics_secondary: Vec<String>,
    pub format: Option<String>,
    pub tone: Option<String>,
    pub summary: Option<String>,
    pub hypothesis: Option<String>,
    pub confidence: Option<f64>,
    pub author: Option<String>,
    pub status: String,
    pub shared_at_ms: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct ReelInsights {
    pub total: usize,
    pub processed: usize,
    pub with_topic: usize,
    pub insufficient: usize,
    pub failed: usize,
    pub unavailable: usize,
    pub pending: usize,
    pub cost_usd: f64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ReelShareCount {
    pub topic: String,
    pub reels_count: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ReelTopicMonth {
    pub topic: String,
    pub month: String,
    pub reels_count: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ReelTopicWeek {
    pub topic: String,
    pub week: String,
    pub reels_count: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ReelTopicResponse {
    pub topic: String,
    pub sender: String,
    pub reels_count: i64,
    pub with_reaction: i64,
    pub with_reply: i64,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct ReelDashboard {
    pub insights: ReelInsights,
    pub topic_share: Vec<ReelShareCount>,
    pub topic_by_month: Vec<ReelTopicMonth>,
    pub topic_by_week: Vec<ReelTopicWeek>,
    pub topic_response: Vec<ReelTopicResponse>,
}

/// Turns a taxonomy key such as `юмор_скетч` into a human label.
pub fn humanize_topic(raw: &str) -> String {
    let spaced = raw.replace('_', " ");
    let mut chars = spaced.trim().chars();
    let mut result = String::new();
    if let Some(first) = chars.next() {
        result.extend(first.to_uppercase());
        result.extend(chars);
    }
    result
}

struct ReelRow {
    author: Option<String>,
    caption: Option<String>,
    hashtags: Vec<String>,
    transcript: Option<String>,
    content_status: ReelStatus,
    analysis_status: Option<String>,
    topic: Option<String>,
    topics_secondary: Vec<String>,
    format: Option<String>,
    tone: Option<String>,
    summary: Option<String>,
    hypothesis: Option<String>,
    confidence: Option<f64>,
    flags: Vec<String>,
    cost_usd: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ReelTopicCount {
    pub topic: String,
    pub reels: i64,
}

/// Fallback numbers come from the measured pilot: $0.0003 per reel, 37 seconds
/// including download and ASR, about 8 MB of temporary media.
pub const DEFAULT_COST_PER_REEL: f64 = 0.0003;
pub const DEFAULT_SECONDS_PER_REEL: f64 = 37.0;
pub const DEFAULT_BYTES_PER_REEL: i64 = 8_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct RunAverage {
    pub cost_usd: f64,
    pub seconds_per_reel: f64,
}

pub struct ReelSemanticQuery<'a> {
    pub model: &'a str,
    pub vector: &'a [f32],
    pub limit: usize,
    pub min_score: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ReelEstimate {
    /// Reels that will be sent to the pipeline in this run, after limits.
    pub reels: usize,
    /// Unique reels selected by the period or scope.
    pub total_reels: usize,
    /// Reels already classified or known to be unavailable; skipped for free.
    pub already_processed: usize,
    /// All reels that still need work before run limits.
    pub pending_reels: usize,
    /// Pending reels whose previous classification failed and will be retried.
    pub retry_reels: usize,
    /// True when the run limit processes fewer reels than pending.
    pub limited: bool,
    pub cost_per_reel_usd: f64,
    pub expected_cost_usd: f64,
    pub expected_seconds: f64,
    pub expected_bytes: i64,
    pub from_history: bool,
}

#[derive(Clone, Debug, Copy, Default, PartialEq, Eq)]
pub struct ReelScopeCounts {
    pub total: usize,
    pub already_processed: usize,
    pub retry: usize,
}

impl ReelScopeCounts {
    pub fn pending(self) -> usize {
        self.total.saturating_sub(self.already_processed)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReelScopePlan {
    /// Codes that still need work, in scope order.
    pub codes: Vec<String>,
    pub counts: ReelScopeCounts,
}

/// Estimate before a run. History wins when it exists; otherwise the measured
/// pilot defaults are used and the answer is marked as a default.
pub fn estimate_for(reels: usize, average: Option<RunAverage>) -> ReelEstimate {
    let (cost, seconds, from_history) = match average {
        Some(average) => (average.cost_usd, average.seconds_per_reel, true),
        None => (DEFAULT_COST_PER_REEL, DEFAULT_SECONDS_PER_REEL, false),
    };
    ReelEstimate {
        reels,
        total_reels: reels,
        already_processed: 0,
        pending_reels: reels,
        retry_reels: 0,
        limited: false,
        cost_per_reel_usd: cost,
        expected_cost_usd: cost * reels as f64,
        expected_seconds: seconds * reels as f64,
        expected_bytes: DEFAULT_BYTES_PER_REEL * reels as i64,
        from_history,
    }
}

fn estimate_for_plan(
    counts: ReelScopeCounts,
    max_reels: usize,
    max_cost_usd: f64,
    average: Option<RunAverage>,
) -> ReelEstimate {
    let (cost, seconds, from_history) = match average {
        Some(average) => (average.cost_usd, average.seconds_per_reel, true),
        None => (DEFAULT_COST_PER_REEL, DEFAULT_SECONDS_PER_REEL, false),
    };
    let pending = counts.pending();
    let affordable = if cost > 0.0 && max_cost_usd.is_finite() {
        (max_cost_usd.max(0.0) / cost).floor() as usize
    } else {
        pending
    };
    let planned = if pending == 0 {
        0
    } else {
        // The run loop checks the cost cap after a reel, so a positive cap
        // always allows the first one.
        pending.min(max_reels.max(1)).min(affordable.max(1))
    };
    ReelEstimate {
        reels: planned,
        total_reels: counts.total,
        already_processed: counts.already_processed,
        pending_reels: pending,
        retry_reels: counts.retry.min(pending),
        limited: planned < pending,
        cost_per_reel_usd: cost,
        expected_cost_usd: cost * planned as f64,
        expected_seconds: seconds * planned as f64,
        expected_bytes: DEFAULT_BYTES_PER_REEL * planned as i64,
        from_history,
    }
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
        connection
            .busy_timeout(std::time::Duration::from_secs(30))
            .map_err(|_| StoreError::Database)?;
        let version: i64 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(|_| StoreError::Database)?;
        if version > SCHEMA_VERSION {
            return Err(StoreError::UnsupportedSchema);
        }
        connection
            .execute_batch("PRAGMA foreign_keys=ON;")
            .map_err(|_| StoreError::Database)?;
        if version == SCHEMA_VERSION {
            return Ok(Self { connection });
        }
        let schema = format!(
            "BEGIN IMMEDIATE;
            CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS messages (conversation_id TEXT NOT NULL REFERENCES conversations(id), id TEXT NOT NULL,
                timestamp_ms INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(conversation_id,id));
            CREATE INDEX IF NOT EXISTS messages_time ON messages(conversation_id,timestamp_ms,id);
            CREATE TABLE IF NOT EXISTS analyses (id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL, conversation_id TEXT, targets TEXT NOT NULL,
                mode TEXT NOT NULL DEFAULT 'detailed',
                period TEXT NOT NULL, timezone TEXT NOT NULL, granularity TEXT NOT NULL,
                provider TEXT NOT NULL, model TEXT NOT NULL, body TEXT NOT NULL,
                created_at INTEGER NOT NULL);
            CREATE INDEX IF NOT EXISTS analyses_conversation ON analyses(conversation_id,created_at);
            CREATE INDEX IF NOT EXISTS analyses_kind ON analyses(kind,created_at);
            CREATE TABLE IF NOT EXISTS reel_content (
                code TEXT PRIMARY KEY,
                author TEXT, caption TEXT,
                hashtags TEXT NOT NULL DEFAULT '[]',
                likes INTEGER, comments INTEGER,
                posted_at_ms INTEGER, duration_ms INTEGER,
                has_audio INTEGER NOT NULL DEFAULT 1,
                transcript TEXT, transcript_lang TEXT, asr_seconds REAL,
                status TEXT NOT NULL,
                updated_at_ms INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS reel_analysis (
                code TEXT PRIMARY KEY REFERENCES reel_content(code),
                topic TEXT,
                topics_secondary TEXT NOT NULL DEFAULT '[]',
                format TEXT, tone TEXT, summary TEXT, hypothesis TEXT,
                confidence REAL,
                flags TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL,
                provider TEXT, model TEXT, prompt_version INTEGER, frames_used INTEGER,
                input_tokens INTEGER NOT NULL DEFAULT 0,
                output_tokens INTEGER NOT NULL DEFAULT 0,
                cost_usd REAL NOT NULL DEFAULT 0,
                analyzed_at_ms INTEGER NOT NULL);
            CREATE INDEX IF NOT EXISTS reel_analysis_topic ON reel_analysis(topic,status);
            CREATE TABLE IF NOT EXISTS reel_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                conversation_id TEXT NOT NULL,
                scope TEXT NOT NULL,
                from_ms INTEGER, to_ms INTEGER, limit_n INTEGER,
                started_at_ms INTEGER NOT NULL, finished_at_ms INTEGER,
                ok INTEGER NOT NULL DEFAULT 0,
                failed INTEGER NOT NULL DEFAULT 0,
                unavailable INTEGER NOT NULL DEFAULT 0,
                skipped INTEGER NOT NULL DEFAULT 0,
                input_tokens INTEGER NOT NULL DEFAULT 0,
                output_tokens INTEGER NOT NULL DEFAULT 0,
                cost_usd REAL NOT NULL DEFAULT 0,
                stop_reason TEXT);
            CREATE INDEX IF NOT EXISTS reel_runs_conversation ON reel_runs(conversation_id,started_at_ms DESC);
            CREATE TABLE IF NOT EXISTS reel_vec (
                code TEXT PRIMARY KEY REFERENCES reel_content(code),
                model TEXT NOT NULL,
                dim INTEGER NOT NULL,
                vector BLOB NOT NULL,
                updated_at_ms INTEGER NOT NULL);
            CREATE INDEX IF NOT EXISTS reel_vec_model ON reel_vec(model);
            PRAGMA user_version={SCHEMA_VERSION};
            COMMIT;"
        );
        if connection.execute_batch(&schema).is_err() {
            let _ = connection.execute_batch("ROLLBACK;");
            return Err(StoreError::Database);
        }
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
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| StoreError::Database)?;
        let mut result = ImportResult {
            conversations: selected.len(),
            ..ImportResult::default()
        };
        for id in selected {
            let conversation = &archive.conversations[id];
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
                    None => result.added += 1,
                    Some(old) if old == payload => result.unchanged += 1,
                    Some(_) => result.updated += 1,
                }
                tx.execute("INSERT INTO messages(conversation_id,id,timestamp_ms,payload) VALUES(?1,?2,?3,?4)
                    ON CONFLICT(conversation_id,id) DO UPDATE SET timestamp_ms=excluded.timestamp_ms,payload=excluded.payload",
                    params![id,message.id,merged.timestamp_ms,payload]).map_err(|_| StoreError::Database)?;
            }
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

    pub fn stats(&self) -> Result<StoreStats> {
        let count = |table: &str| -> Result<usize> {
            self.connection
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .map_err(|_| StoreError::Database)
        };
        Ok(StoreStats {
            conversations: count("conversations")?,
            messages: count("messages")?,
            analyses: count("analyses")?,
        })
    }

    pub fn conversation_subject(&self, id: &str) -> Result<String> {
        Ok(subject_for(&self.info(id)?))
    }

    pub fn conversation_subject_localized(&self, id: &str, language: &str) -> Result<String> {
        Ok(subject_for_language(&self.info(id)?, language))
    }

    pub fn comparison_subject(&self, ids: &[String]) -> Result<String> {
        let mut labels = Vec::with_capacity(ids.len());
        for (index, id) in ids.iter().enumerate() {
            let letter = (b'A' + index as u8) as char;
            labels.push(format!("{letter} — {}", display_name(&self.info(id)?)));
        }
        Ok(labels.join(", "))
    }

    /// Consistent snapshot of the whole database, safe while the app is open.
    pub fn backup_to(&self, path: &Path) -> Result<()> {
        let escaped = path.to_string_lossy().replace('\'', "''");
        self.connection
            .execute_batch(&format!("VACUUM INTO '{escaped}'"))
            .map_err(|_| StoreError::Database)
    }

    /// Materialize the stored conversations in the same shape the HAR importer
    /// uses, so a backup can be merged through the idempotent import path.
    pub fn archive(&self) -> Result<Archive> {
        let mut statement = self
            .connection
            .prepare("SELECT id,payload FROM conversations")
            .map_err(|_| StoreError::Database)?;
        let rows = statement
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|_| StoreError::Database)?;
        let mut conversations = BTreeMap::new();
        for row in rows {
            let (id, payload) = row.map_err(|_| StoreError::Database)?;
            let info: ConversationInfo = decode(&payload)?;
            let mut message_statement = self
                .connection
                .prepare("SELECT payload FROM messages WHERE conversation_id=?1")
                .map_err(|_| StoreError::Database)?;
            let message_rows = message_statement
                .query_map([&id], |row| row.get::<_, String>(0))
                .map_err(|_| StoreError::Database)?;
            let mut messages = BTreeMap::new();
            for message in message_rows {
                let message: Message = decode(&message.map_err(|_| StoreError::Database)?)?;
                messages.insert(message.id.clone(), message);
            }
            conversations.insert(id, Conversation { info, messages });
        }
        Ok(Archive {
            conversations,
            rejected_records: 0,
            rejected_responses: 0,
            duplicate_records: 0,
        })
    }

    /// Merge another database into this one without deleting local data.
    pub fn merge_from(&mut self, source: &Store) -> Result<ImportResult> {
        let archive = source.archive()?;
        let ids: Vec<String> = archive
            .conversations
            .iter()
            .filter(|(_, conversation)| {
                conversation.info.owner_id.is_some() && !conversation.messages.is_empty()
            })
            .map(|(id, _)| id.clone())
            .collect();
        let result = if ids.is_empty() {
            ImportResult::default()
        } else {
            self.import(&archive, &ids)?
        };
        self.merge_analyses_from(source)?;
        self.merge_reels_from(source)?;
        Ok(result)
    }

    #[allow(clippy::type_complexity)]
    fn merge_reels_from(&mut self, source: &Store) -> Result<()> {
        let contents: Vec<(
            String,
            Option<String>,
            Option<String>,
            String,
            Option<i64>,
            Option<i64>,
            Option<i64>,
            Option<i64>,
            bool,
            Option<String>,
            Option<String>,
            Option<f64>,
            String,
        )> = {
            let mut statement = source
                .connection
                .prepare(
                    "SELECT code, author, caption, hashtags, likes, comments, posted_at_ms,
                            duration_ms, has_audio, transcript, transcript_lang, asr_seconds, status
                     FROM reel_content ORDER BY code",
                )
                .map_err(|_| StoreError::Database)?;
            let rows = statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, Option<i64>>(4)?,
                        row.get::<_, Option<i64>>(5)?,
                        row.get::<_, Option<i64>>(6)?,
                        row.get::<_, Option<i64>>(7)?,
                        row.get::<_, i64>(8)? != 0,
                        row.get::<_, Option<String>>(9)?,
                        row.get::<_, Option<String>>(10)?,
                        row.get::<_, Option<f64>>(11)?,
                        row.get::<_, String>(12)?,
                    ))
                })
                .map_err(|_| StoreError::Database)?;
            rows.collect::<std::result::Result<Vec<_>, _>>()
                .map_err(|_| StoreError::Database)?
        };
        for (
            code,
            author,
            caption,
            hashtags_raw,
            likes,
            comments,
            posted_at_ms,
            duration_ms,
            has_audio,
            transcript,
            transcript_lang,
            asr_seconds,
            status_raw,
        ) in contents
        {
            let hashtags: Vec<String> = decode(&hashtags_raw)?;
            let status = ReelStatus::parse(&status_raw)?;
            self.save_reel_content(NewReelContent {
                code: &code,
                author: author.as_deref(),
                caption: caption.as_deref(),
                hashtags: &hashtags,
                likes,
                comments,
                posted_at_ms,
                duration_ms,
                has_audio,
                transcript: transcript.as_deref(),
                transcript_lang: transcript_lang.as_deref(),
                asr_seconds,
                status,
            })?;
        }

        let analyses: Vec<(
            String,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<f64>,
            Option<String>,
            String,
            Option<String>,
            Option<String>,
            Option<i64>,
            Option<i64>,
            i64,
            i64,
            f64,
        )> = {
            let mut statement = source
                .connection
                .prepare(
                    "SELECT code, topic, topics_secondary, format, tone, summary, hypothesis,
                            confidence, flags, status, provider, model, prompt_version, frames_used,
                            input_tokens, output_tokens, cost_usd
                     FROM reel_analysis ORDER BY code",
                )
                .map_err(|_| StoreError::Database)?;
            let rows = statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, Option<String>>(3)?,
                        row.get::<_, Option<String>>(4)?,
                        row.get::<_, Option<String>>(5)?,
                        row.get::<_, Option<String>>(6)?,
                        row.get::<_, Option<f64>>(7)?,
                        row.get::<_, Option<String>>(8)?,
                        row.get::<_, String>(9)?,
                        row.get::<_, Option<String>>(10)?,
                        row.get::<_, Option<String>>(11)?,
                        row.get::<_, Option<i64>>(12)?,
                        row.get::<_, Option<i64>>(13)?,
                        row.get::<_, i64>(14)?,
                        row.get::<_, i64>(15)?,
                        row.get::<_, f64>(16)?,
                    ))
                })
                .map_err(|_| StoreError::Database)?;
            rows.collect::<std::result::Result<Vec<_>, _>>()
                .map_err(|_| StoreError::Database)?
        };
        for (
            code,
            topic,
            topics_secondary_raw,
            format,
            tone,
            summary,
            hypothesis,
            confidence,
            flags_raw,
            status,
            provider,
            model,
            prompt_version,
            frames_used,
            input_tokens,
            output_tokens,
            cost_usd,
        ) in analyses
        {
            let topics_secondary: Vec<String> = match topics_secondary_raw {
                Some(text) if !text.is_empty() => decode(&text)?,
                _ => Vec::new(),
            };
            let flags: Vec<String> = match flags_raw {
                Some(text) if !text.is_empty() => decode(&text)?,
                _ => Vec::new(),
            };
            self.save_reel_analysis(NewReelAnalysis {
                code: &code,
                topic: topic.as_deref(),
                topics_secondary: &topics_secondary,
                format: format.as_deref(),
                tone: tone.as_deref(),
                summary: summary.as_deref(),
                hypothesis: hypothesis.as_deref(),
                confidence,
                flags: &flags,
                status: &status,
                provider: provider.as_deref(),
                model: model.as_deref(),
                prompt_version,
                frames_used,
                input_tokens,
                output_tokens,
                cost_usd,
            })?;
        }

        let vectors: Vec<(String, String, Vec<u8>, i64)> = {
            let mut statement = source
                .connection
                .prepare(
                    "SELECT code, model, vector, updated_at_ms
                     FROM reel_vec ORDER BY code",
                )
                .map_err(|_| StoreError::Database)?;
            let rows = statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Vec<u8>>(2)?,
                        row.get::<_, i64>(3)?,
                    ))
                })
                .map_err(|_| StoreError::Database)?;
            rows.collect::<std::result::Result<Vec<_>, _>>()
                .map_err(|_| StoreError::Database)?
        };
        for (code, model, bytes, updated_at_ms) in vectors {
            if bytes.len() % 4 != 0 || bytes.is_empty() || bytes.len() > 4096 * 4 {
                continue;
            }
            self.connection
                .execute(
                    "INSERT INTO reel_vec (code, model, dim, vector, updated_at_ms)
                     VALUES (?1, ?2, ?3, ?4, ?5)
                     ON CONFLICT(code) DO UPDATE SET
                        model = excluded.model,
                        dim = excluded.dim,
                        vector = excluded.vector,
                        updated_at_ms = excluded.updated_at_ms",
                    params![code, model, (bytes.len() / 4) as i64, bytes, updated_at_ms],
                )
                .map_err(|_| StoreError::Database)?;
        }

        let runs: Vec<(
            String,
            String,
            Option<i64>,
            Option<i64>,
            Option<i64>,
            i64,
            Option<i64>,
            i64,
            i64,
            i64,
            i64,
            i64,
            i64,
            f64,
            Option<String>,
        )> = {
            let mut statement = source
                .connection
                .prepare(
                    "SELECT conversation_id, scope, from_ms, to_ms, limit_n, started_at_ms,
                            finished_at_ms, ok, failed, unavailable, skipped, input_tokens,
                            output_tokens, cost_usd, stop_reason
                     FROM reel_runs ORDER BY id",
                )
                .map_err(|_| StoreError::Database)?;
            let rows = statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<i64>>(2)?,
                        row.get::<_, Option<i64>>(3)?,
                        row.get::<_, Option<i64>>(4)?,
                        row.get::<_, i64>(5)?,
                        row.get::<_, Option<i64>>(6)?,
                        row.get::<_, i64>(7)?,
                        row.get::<_, i64>(8)?,
                        row.get::<_, i64>(9)?,
                        row.get::<_, i64>(10)?,
                        row.get::<_, i64>(11)?,
                        row.get::<_, i64>(12)?,
                        row.get::<_, f64>(13)?,
                        row.get::<_, Option<String>>(14)?,
                    ))
                })
                .map_err(|_| StoreError::Database)?;
            rows.collect::<std::result::Result<Vec<_>, _>>()
                .map_err(|_| StoreError::Database)?
        };
        for (
            conversation_id,
            scope,
            from_ms,
            to_ms,
            limit_n,
            started_at_ms,
            finished_at_ms,
            ok,
            failed,
            unavailable,
            skipped,
            input_tokens,
            output_tokens,
            cost_usd,
            stop_reason,
        ) in runs
        {
            let exists: i64 = self
                .connection
                .query_row(
                    "SELECT COUNT(*) FROM reel_runs
                     WHERE conversation_id=?1 AND scope=?2 AND started_at_ms=?3
                       AND finished_at_ms IS ?4",
                    params![conversation_id, scope, started_at_ms, finished_at_ms],
                    |row| row.get(0),
                )
                .map_err(|_| StoreError::Database)?;
            if exists > 0 {
                continue;
            }
            self.connection
                .execute(
                    "INSERT INTO reel_runs (conversation_id, scope, from_ms, to_ms, limit_n,
                        started_at_ms, finished_at_ms, ok, failed, unavailable, skipped,
                        input_tokens, output_tokens, cost_usd, stop_reason)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
                    params![
                        conversation_id,
                        scope,
                        from_ms,
                        to_ms,
                        limit_n,
                        started_at_ms,
                        finished_at_ms,
                        ok,
                        failed,
                        unavailable,
                        skipped,
                        input_tokens,
                        output_tokens,
                        cost_usd,
                        stop_reason
                    ],
                )
                .map_err(|_| StoreError::Database)?;
        }
        Ok(())
    }

    fn merge_analyses_from(&mut self, source: &Store) -> Result<()> {
        for summary in source.analyses(None, None)? {
            let record = source.analysis(summary.id)?;
            let exists: i64 = self
                .connection
                .query_row(
                    "SELECT COUNT(*) FROM analyses
                     WHERE kind=?1 AND conversation_id IS ?2 AND created_at=?3 AND body=?4",
                    params![
                        record.kind,
                        record.conversation_id,
                        record.created_at,
                        record.body
                    ],
                    |row| row.get(0),
                )
                .map_err(|_| StoreError::Database)?;
            if exists > 0 {
                continue;
            }
            let targets =
                serde_json::to_string(&record.targets).map_err(|_| StoreError::Database)?;
            self.connection
                .execute(
                    "INSERT INTO analyses
                        (kind, conversation_id, targets, mode, period, timezone, granularity, provider, model, body, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![
                        record.kind,
                        record.conversation_id,
                        targets,
                        record.mode,
                        record.period,
                        record.timezone,
                        record.granularity,
                        record.provider,
                        record.model,
                        record.body,
                        record.created_at
                    ],
                )
                .map_err(|_| StoreError::Database)?;
        }
        Ok(())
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

    /// Reels are public content: the content row is shared by every chat that
    /// forwarded them, while who forwarded it stays in `messages`.
    #[allow(clippy::too_many_arguments)]
    pub fn save_reel_content(&mut self, content: NewReelContent<'_>) -> Result<()> {
        if !valid_reel_code(content.code)
            || content.caption.is_some_and(|value| value.len() > 10_000)
            || content.transcript.is_some_and(|value| value.len() > 40_000)
            || content.hashtags.len() > 64
            || content
                .asr_seconds
                .is_some_and(|value| !value.is_finite() || value < 0.0)
        {
            return Err(StoreError::InvalidSelection);
        }
        let hashtags = encode(&content.hashtags)?;
        self.connection
            .execute(
                "INSERT INTO reel_content (code, author, caption, hashtags, likes, comments, posted_at_ms,
                    duration_ms, has_audio, transcript, transcript_lang, asr_seconds, status, updated_at_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
                 ON CONFLICT(code) DO UPDATE SET
                    author = COALESCE(excluded.author, reel_content.author),
                    caption = COALESCE(excluded.caption, reel_content.caption),
                    hashtags = excluded.hashtags,
                    likes = COALESCE(excluded.likes, reel_content.likes),
                    comments = COALESCE(excluded.comments, reel_content.comments),
                    posted_at_ms = COALESCE(excluded.posted_at_ms, reel_content.posted_at_ms),
                    duration_ms = COALESCE(excluded.duration_ms, reel_content.duration_ms),
                    has_audio = excluded.has_audio,
                    transcript = COALESCE(excluded.transcript, reel_content.transcript),
                    transcript_lang = COALESCE(excluded.transcript_lang, reel_content.transcript_lang),
                    asr_seconds = COALESCE(excluded.asr_seconds, reel_content.asr_seconds),
                    status = excluded.status,
                    updated_at_ms = excluded.updated_at_ms",
                params![
                    content.code,
                    content.author,
                    content.caption,
                    hashtags,
                    content.likes,
                    content.comments,
                    content.posted_at_ms,
                    content.duration_ms,
                    if content.has_audio { 1 } else { 0 },
                    content.transcript,
                    content.transcript_lang,
                    content.asr_seconds,
                    content.status.as_str(),
                    now_ms()
                ],
            )
            .map_err(|_| StoreError::Database)?;
        self.connection
            .execute(
                "DELETE FROM reel_vec WHERE code = ?1",
                params![content.code],
            )
            .map_err(|_| StoreError::Database)?;
        Ok(())
    }

    pub fn reel_content(&self, code: &str) -> Result<Option<ReelContent>> {
        let raw = self
            .connection
            .query_row(
                "SELECT code, author, caption, hashtags, likes, comments, posted_at_ms, duration_ms,
                        has_audio, transcript, transcript_lang, asr_seconds, status, updated_at_ms
                 FROM reel_content WHERE code = ?1",
                params![code],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, Option<i64>>(4)?,
                        row.get::<_, Option<i64>>(5)?,
                        row.get::<_, Option<i64>>(6)?,
                        row.get::<_, Option<i64>>(7)?,
                        row.get::<_, i64>(8)?,
                        row.get::<_, Option<String>>(9)?,
                        row.get::<_, Option<String>>(10)?,
                        row.get::<_, Option<f64>>(11)?,
                        row.get::<_, String>(12)?,
                        row.get::<_, i64>(13)?,
                    ))
                },
            )
            .optional()
            .map_err(|_| StoreError::Database)?;
        let Some((
            code,
            author,
            caption,
            hashtags,
            likes,
            comments,
            posted_at_ms,
            duration_ms,
            has_audio,
            transcript,
            transcript_lang,
            asr_seconds,
            status,
            updated_at_ms,
        )) = raw
        else {
            return Ok(None);
        };
        Ok(Some(ReelContent {
            code,
            author,
            caption,
            hashtags: decode(&hashtags)?,
            likes,
            comments,
            posted_at_ms,
            duration_ms,
            has_audio: has_audio != 0,
            transcript,
            transcript_lang,
            asr_seconds,
            status: ReelStatus::parse(&status)?,
            updated_at_ms,
        }))
    }

    /// Re-analysis replaces the classification and its cost, never the content.
    pub fn save_reel_analysis(&mut self, analysis: NewReelAnalysis<'_>) -> Result<()> {
        if !valid_reel_code(analysis.code)
            || !matches!(analysis.status, "ok" | "insufficient" | "error")
            || analysis
                .confidence
                .is_some_and(|value| !value.is_finite() || !(0.0..=1.0).contains(&value))
            || !analysis.cost_usd.is_finite()
            || analysis.cost_usd < 0.0
            || analysis.input_tokens < 0
            || analysis.output_tokens < 0
            || analysis
                .frames_used
                .is_some_and(|value| !(0..=64).contains(&value))
            || analysis.topics_secondary.len() > 4
            || analysis.flags.len() > 16
        {
            return Err(StoreError::InvalidSelection);
        }
        let topics = encode(&analysis.topics_secondary)?;
        let flags = encode(&analysis.flags)?;
        self.connection
            .execute(
                "INSERT INTO reel_analysis (code, topic, topics_secondary, format, tone, summary, hypothesis,
                    confidence, flags, status, provider, model, prompt_version, frames_used,
                    input_tokens, output_tokens, cost_usd, analyzed_at_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
                 ON CONFLICT(code) DO UPDATE SET
                    topic = excluded.topic,
                    topics_secondary = excluded.topics_secondary,
                    format = excluded.format,
                    tone = excluded.tone,
                    summary = excluded.summary,
                    hypothesis = excluded.hypothesis,
                    confidence = excluded.confidence,
                    flags = excluded.flags,
                    status = excluded.status,
                    provider = excluded.provider,
                    model = excluded.model,
                    prompt_version = excluded.prompt_version,
                    frames_used = excluded.frames_used,
                    input_tokens = excluded.input_tokens,
                    output_tokens = excluded.output_tokens,
                    cost_usd = excluded.cost_usd,
                    analyzed_at_ms = excluded.analyzed_at_ms",
                params![
                    analysis.code,
                    analysis.topic,
                    topics,
                    analysis.format,
                    analysis.tone,
                    analysis.summary,
                    analysis.hypothesis,
                    analysis.confidence,
                    flags,
                    analysis.status,
                    analysis.provider,
                    analysis.model,
                    analysis.prompt_version,
                    analysis.frames_used,
                    analysis.input_tokens,
                    analysis.output_tokens,
                    analysis.cost_usd,
                    now_ms()
                ],
            )
            .map_err(|_| StoreError::Database)?;
        self.connection
            .execute(
                "DELETE FROM reel_vec WHERE code = ?1",
                params![analysis.code],
            )
            .map_err(|_| StoreError::Database)?;
        Ok(())
    }

    pub fn reel_analysis(&self, code: &str) -> Result<Option<ReelAnalysis>> {
        let raw = self
            .connection
            .query_row(
                "SELECT code, topic, topics_secondary, format, tone, summary, hypothesis, confidence,
                        flags, status, provider, model, prompt_version, frames_used,
                        input_tokens, output_tokens, cost_usd, analyzed_at_ms
                 FROM reel_analysis WHERE code = ?1",
                params![code],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, Option<String>>(3)?,
                        row.get::<_, Option<String>>(4)?,
                        row.get::<_, Option<String>>(5)?,
                        row.get::<_, Option<String>>(6)?,
                        row.get::<_, Option<f64>>(7)?,
                        row.get::<_, String>(8)?,
                        row.get::<_, String>(9)?,
                        row.get::<_, Option<String>>(10)?,
                        row.get::<_, Option<String>>(11)?,
                        row.get::<_, Option<i64>>(12)?,
                        row.get::<_, Option<i64>>(13)?,
                        row.get::<_, i64>(14)?,
                        row.get::<_, i64>(15)?,
                        row.get::<_, f64>(16)?,
                        row.get::<_, i64>(17)?,
                    ))
                },
            )
            .optional()
            .map_err(|_| StoreError::Database)?;
        let Some((
            code,
            topic,
            topics,
            format,
            tone,
            summary,
            hypothesis,
            confidence,
            flags,
            status,
            provider,
            model,
            prompt_version,
            frames_used,
            input_tokens,
            output_tokens,
            cost_usd,
            analyzed_at_ms,
        )) = raw
        else {
            return Ok(None);
        };
        Ok(Some(ReelAnalysis {
            code,
            topic,
            topics_secondary: decode(&topics)?,
            format,
            tone,
            summary,
            hypothesis,
            confidence,
            flags: decode(&flags)?,
            status,
            provider,
            model,
            prompt_version,
            frames_used,
            input_tokens,
            output_tokens,
            cost_usd,
            analyzed_at_ms,
        }))
    }

    pub fn start_reel_run(&mut self, run: NewReelRun<'_>) -> Result<i64> {
        if run.conversation_id.trim().is_empty()
            || !matches!(run.scope, "last" | "period" | "new" | "unclassified")
            || run
                .limit_n
                .is_some_and(|value| !(1..=100_000).contains(&value))
            || match (run.from_ms, run.to_ms) {
                (Some(from), Some(to)) => from > to,
                _ => false,
            }
        {
            return Err(StoreError::InvalidSelection);
        }
        self.connection
            .execute(
                "INSERT INTO reel_runs (conversation_id, scope, from_ms, to_ms, limit_n, started_at_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    run.conversation_id,
                    run.scope,
                    run.from_ms,
                    run.to_ms,
                    run.limit_n,
                    now_ms()
                ],
            )
            .map_err(|_| StoreError::Database)?;
        Ok(self.connection.last_insert_rowid())
    }

    pub fn finish_reel_run(&mut self, id: i64, update: ReelRunUpdate<'_>) -> Result<()> {
        if update.ok < 0
            || update.failed < 0
            || update.unavailable < 0
            || update.skipped < 0
            || update.input_tokens < 0
            || update.output_tokens < 0
            || !update.cost_usd.is_finite()
            || update.cost_usd < 0.0
            || update.stop_reason.is_some_and(|value| value.len() > 32)
        {
            return Err(StoreError::InvalidSelection);
        }
        let changed = self
            .connection
            .execute(
                "UPDATE reel_runs SET ok = ?2, failed = ?3, unavailable = ?4, skipped = ?5,
                    input_tokens = ?6, output_tokens = ?7, cost_usd = ?8, stop_reason = ?9,
                    finished_at_ms = ?10
                 WHERE id = ?1",
                params![
                    id,
                    update.ok,
                    update.failed,
                    update.unavailable,
                    update.skipped,
                    update.input_tokens,
                    update.output_tokens,
                    update.cost_usd,
                    update.stop_reason,
                    now_ms()
                ],
            )
            .map_err(|_| StoreError::Database)?;
        if changed == 0 {
            return Err(StoreError::InvalidSelection);
        }
        Ok(())
    }

    pub fn reel_runs(&self, conversation_id: Option<&str>, limit: usize) -> Result<Vec<ReelRun>> {
        let limit = limit.clamp(1, 500) as i64;
        let mut statement = self
            .connection
            .prepare(
                "SELECT id, conversation_id, scope, from_ms, to_ms, limit_n, started_at_ms,
                        finished_at_ms, ok, failed, unavailable, skipped, input_tokens,
                        output_tokens, cost_usd, stop_reason
                 FROM reel_runs
                 WHERE (?1 IS NULL OR conversation_id = ?1)
                 ORDER BY started_at_ms DESC, id DESC
                 LIMIT ?2",
            )
            .map_err(|_| StoreError::Database)?;
        let rows = statement
            .query_map(params![conversation_id, limit], |row| {
                Ok(ReelRun {
                    id: row.get(0)?,
                    conversation_id: row.get(1)?,
                    scope: row.get(2)?,
                    from_ms: row.get(3)?,
                    to_ms: row.get(4)?,
                    limit_n: row.get(5)?,
                    started_at_ms: row.get(6)?,
                    finished_at_ms: row.get(7)?,
                    ok: row.get(8)?,
                    failed: row.get(9)?,
                    unavailable: row.get(10)?,
                    skipped: row.get(11)?,
                    input_tokens: row.get(12)?,
                    output_tokens: row.get(13)?,
                    cost_usd: row.get(14)?,
                    stop_reason: row.get(15)?,
                })
            })
            .map_err(|_| StoreError::Database)?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|_| StoreError::Database)
    }

    /// Codes that still need work. `new` keeps reels with no analysis row at
    /// all; `unclassified` also re-opens rows with a non-ok status or no topic.
    pub fn reel_scope_codes(
        &self,
        conversation_id: &str,
        from_ms: i64,
        to_ms: i64,
        scope: &str,
        limit: Option<usize>,
    ) -> Result<Vec<String>> {
        if !matches!(scope, "last" | "period" | "new" | "unclassified") {
            return Err(StoreError::InvalidSelection);
        }
        let mut codes = self.reel_codes_in_period(conversation_id, from_ms, to_ms)?;
        if matches!(scope, "new" | "unclassified") {
            let states = self.reel_analysis_rows(&codes)?;
            let unavailable = self.reel_unavailable_codes(&codes)?;
            codes.retain(|code| match states.get(code) {
                None => !unavailable.contains(code),
                Some((status, _, _)) => scope == "unclassified" && status == "error",
            });
        }
        if let Some(limit) = limit {
            codes.truncate(limit);
        }
        Ok(codes)
    }

    /// Splits a scope into work that still needs doing and reels skipped for
    /// free. A successful classification (including `insufficient`) and an
    /// unavailable reel are final; only failed rows are retried.
    pub fn reel_scope_plan(
        &self,
        conversation_id: &str,
        from_ms: i64,
        to_ms: i64,
        scope: &str,
        limit: Option<usize>,
    ) -> Result<ReelScopePlan> {
        let codes = self.reel_scope_codes(conversation_id, from_ms, to_ms, scope, limit)?;
        let rows = self.reel_rows(&codes)?;
        let mut fresh = Vec::new();
        let mut retries = Vec::new();
        let mut already_processed = 0;
        let mut retry = 0;
        for code in &codes {
            match rows.get(code) {
                Some(row)
                    if row
                        .analysis_status
                        .as_deref()
                        .is_some_and(|status| status != "error") =>
                {
                    already_processed += 1;
                }
                Some(row) if row.analysis_status.as_deref() == Some("error") => {
                    retry += 1;
                    retries.push(code.clone());
                }
                Some(row) if row.content_status == ReelStatus::Unavailable => {
                    already_processed += 1;
                }
                Some(row) if row.content_status == ReelStatus::Error => {
                    retry += 1;
                    retries.push(code.clone());
                }
                Some(_) => fresh.push(code.clone()),
                None => fresh.push(code.clone()),
            }
        }
        fresh.extend(retries);
        Ok(ReelScopePlan {
            codes: fresh,
            counts: ReelScopeCounts {
                total: codes.len(),
                already_processed,
                retry,
            },
        })
    }

    pub fn reel_estimate_plan(
        &self,
        conversation_id: &str,
        plan: &ReelScopePlan,
        max_reels: usize,
        max_cost_usd: f64,
    ) -> Result<ReelEstimate> {
        Ok(estimate_for_plan(
            plan.counts,
            max_reels,
            max_cost_usd,
            self.reel_run_average(conversation_id, 5)?,
        ))
    }

    /// Average cost and wall time per reel from finished runs of this chat.
    pub fn reel_run_average(
        &self,
        conversation_id: &str,
        runs: usize,
    ) -> Result<Option<RunAverage>> {
        let runs = runs.clamp(1, 50);
        let mut statement = self
            .connection
            .prepare(
                "SELECT ok, cost_usd, started_at_ms, finished_at_ms FROM reel_runs
                 WHERE conversation_id = ?1 AND finished_at_ms IS NOT NULL AND ok > 0
                 ORDER BY started_at_ms DESC LIMIT ?2",
            )
            .map_err(|_| StoreError::Database)?;
        let rows = statement
            .query_map(params![conversation_id, runs as i64], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, f64>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, Option<i64>>(3)?,
                ))
            })
            .map_err(|_| StoreError::Database)?;
        let mut total_reels = 0i64;
        let mut total_cost = 0.0;
        let mut total_seconds = 0.0;
        for row in rows {
            let (ok, cost, started, finished) = row.map_err(|_| StoreError::Database)?;
            let seconds = finished.unwrap_or(started).saturating_sub(started) as f64 / 1000.0;
            total_reels += ok;
            total_cost += cost;
            total_seconds += seconds;
        }
        if total_reels == 0 {
            return Ok(None);
        }
        Ok(Some(RunAverage {
            cost_usd: total_cost / total_reels as f64,
            seconds_per_reel: total_seconds / total_reels as f64,
        }))
    }

    /// Local estimate shown before a run starts: no network, no invented numbers.
    pub fn reel_estimate(&self, conversation_id: &str, reels: usize) -> Result<ReelEstimate> {
        Ok(estimate_for(
            reels,
            self.reel_run_average(conversation_id, 5)?,
        ))
    }

    /// Reel cards inside one chat and period, optionally limited to a topic.
    pub fn reel_entries(
        &self,
        conversation_id: &str,
        from_ms: i64,
        to_ms: i64,
        topic: Option<&str>,
        limit: usize,
    ) -> Result<Vec<ReelEntry>> {
        let mut seen = BTreeSet::new();
        let mut refs = Vec::new();
        for (code, timestamp_ms) in self.reel_scan(conversation_id, from_ms, to_ms)? {
            if seen.insert(code.clone()) {
                refs.push((code, timestamp_ms));
            }
        }
        if refs.is_empty() {
            return Ok(Vec::new());
        }
        let codes: Vec<String> = refs.iter().map(|(code, _)| code.clone()).collect();
        let rows = self.reel_rows(&codes)?;
        let mut entries: Vec<ReelEntry> = refs
            .into_iter()
            .map(|(code, shared_at_ms)| {
                let row = rows.get(&code);
                reel_entry(code, shared_at_ms, row)
            })
            .filter(|entry| topic.is_none_or(|wanted| entry.topic.as_deref() == Some(wanted)))
            .collect();
        entries.truncate(limit.clamp(1, 2_000));
        Ok(entries)
    }

    /// Counts and cost for the selected period, broken down by outcome so the
    /// UI can explain what remains unclassified.
    pub fn reel_insights(
        &self,
        conversation_id: &str,
        from_ms: i64,
        to_ms: i64,
    ) -> Result<ReelInsights> {
        let codes = self.reel_codes_in_period(conversation_id, from_ms, to_ms)?;
        let rows = self.reel_rows(&codes)?;
        let mut insights = ReelInsights {
            total: codes.len(),
            ..ReelInsights::default()
        };
        for code in &codes {
            let Some(row) = rows.get(code) else {
                insights.pending += 1;
                continue;
            };
            if let Some(status) = row.analysis_status.as_deref() {
                insights.cost_usd += row.cost_usd.unwrap_or(0.0).max(0.0);
                if status == "insufficient" {
                    insights.insufficient += 1;
                } else if status == "error" {
                    insights.failed += 1;
                } else if row.topic.is_some() {
                    insights.with_topic += 1;
                } else {
                    insights.insufficient += 1;
                }
            } else if row.content_status == ReelStatus::Unavailable {
                insights.unavailable += 1;
            } else if row.content_status == ReelStatus::Error {
                insights.failed += 1;
            } else {
                insights.pending += 1;
            }
        }
        insights.processed = insights.with_topic + insights.insufficient;
        Ok(insights)
    }

    /// Deterministic classification aggregates for the Reels screen and the
    /// conversation analysis prompt. One Reel message counts per occurrence;
    /// a reaction is a non-empty emoji on that Reel from another sender, and a
    /// reply is a message in the same chat/period whose `reply_to_id` points at
    /// that Reel's message id (from another sender). A plain next message or a
    /// duplicate Reel share does not count as a reply.
    pub fn reel_dashboard(
        &self,
        conversation_id: &str,
        from_ms: i64,
        to_ms: i64,
        timezone: &str,
    ) -> Result<ReelDashboard> {
        if from_ms > to_ms {
            return Err(StoreError::InvalidPeriod);
        }
        let timezone = timezone
            .parse::<Tz>()
            .map_err(|_| StoreError::InvalidTimezone)?;
        let info = self.info(conversation_id)?;
        let owner_id = info.owner_id.as_deref().unwrap_or_default();
        let messages = self.messages_in_period(conversation_id, from_ms, to_ms)?;
        let mut replies: BTreeMap<String, Vec<String>> = BTreeMap::new();
        let mut reel_messages: Vec<(&Message, String)> = Vec::new();
        let mut codes_seen = BTreeSet::new();
        for message in &messages {
            if let Some(target) = &message.reply_to_id {
                replies
                    .entry(target.clone())
                    .or_default()
                    .push(message.sender_id.clone());
            }
            if message.kind != MessageKind::Reel {
                continue;
            }
            let Some(code) = message.shared_url.as_deref().and_then(reel_code) else {
                continue;
            };
            codes_seen.insert(code.clone());
            reel_messages.push((message, code));
        }
        let codes: Vec<String> = codes_seen.into_iter().collect();
        let rows = self.reel_rows(&codes)?;
        let mut topic_counts: BTreeMap<String, i64> = BTreeMap::new();
        let mut month_counts: BTreeMap<(String, String), i64> = BTreeMap::new();
        let mut week_counts: BTreeMap<(String, String), i64> = BTreeMap::new();
        let mut response: BTreeMap<(String, String), (i64, i64, i64)> = BTreeMap::new();
        for (message, code) in reel_messages {
            let Some(row) = rows.get(&code) else {
                continue;
            };
            if row.analysis_status.as_deref() != Some("ok") {
                continue;
            }
            let Some(topic) = row.topic.as_deref() else {
                continue;
            };
            *topic_counts.entry(topic.to_owned()).or_default() += 1;
            if let Some(local) = DateTime::from_timestamp_millis(message.timestamp_ms)
                .map(|date| date.with_timezone(&timezone))
            {
                let month = local.format("%Y-%m").to_string();
                *month_counts.entry((month, topic.to_owned())).or_default() += 1;
                let date = local.date_naive();
                let week_start =
                    date - chrono::Duration::days(i64::from(date.weekday().num_days_from_monday()));
                let week = week_start.format("%Y-%m-%d").to_string();
                *week_counts.entry((week, topic.to_owned())).or_default() += 1;
            }
            let sender = if message.sender_id == owner_id {
                "you"
            } else {
                "friend"
            };
            let entry = response
                .entry((topic.to_owned(), sender.to_owned()))
                .or_default();
            entry.0 += 1;
            if message.reactions.iter().any(|reaction| {
                !reaction.emoji.trim().is_empty() && reaction.sender_id != message.sender_id
            }) {
                entry.1 += 1;
            }
            if replies
                .get(&message.id)
                .is_some_and(|senders| senders.iter().any(|sender| sender != &message.sender_id))
            {
                entry.2 += 1;
            }
        }
        let mut topic_share: Vec<ReelShareCount> = topic_counts
            .into_iter()
            .map(|(topic, reels_count)| ReelShareCount { topic, reels_count })
            .collect();
        topic_share.sort_by(|left, right| {
            right
                .reels_count
                .cmp(&left.reels_count)
                .then_with(|| left.topic.cmp(&right.topic))
        });
        let topic_by_month: Vec<ReelTopicMonth> = month_counts
            .into_iter()
            .map(|((month, topic), reels_count)| ReelTopicMonth {
                topic,
                month,
                reels_count,
            })
            .collect();
        let topic_by_week: Vec<ReelTopicWeek> = week_counts
            .into_iter()
            .map(|((week, topic), reels_count)| ReelTopicWeek {
                topic,
                week,
                reels_count,
            })
            .collect();
        let mut topic_response: Vec<ReelTopicResponse> = response
            .into_iter()
            .map(
                |((topic, sender), (reels_count, with_reaction, with_reply))| ReelTopicResponse {
                    topic,
                    sender,
                    reels_count,
                    with_reaction,
                    with_reply,
                },
            )
            .collect();
        topic_response.sort_by(|left, right| {
            left.topic.cmp(&right.topic).then_with(|| {
                let order = |sender: &str| usize::from(sender != "you");
                order(&left.sender).cmp(&order(&right.sender))
            })
        });
        Ok(ReelDashboard {
            insights: self.reel_insights(conversation_id, from_ms, to_ms)?,
            topic_share,
            topic_by_month,
            topic_by_week,
            topic_response,
        })
    }

    /// Converts a dashboard period into inclusive local-day millisecond bounds.
    pub fn reel_bounds_for_period(
        &self,
        conversation_id: &str,
        period: Period,
        timezone: &str,
    ) -> Result<(i64, i64)> {
        if !period.valid() {
            return Err(StoreError::InvalidPeriod);
        }
        let timezone = timezone
            .parse::<Tz>()
            .map_err(|_| StoreError::InvalidTimezone)?;
        let latest_ms: Option<i64> = self
            .connection
            .query_row(
                "SELECT MAX(timestamp_ms) FROM messages WHERE conversation_id=?1",
                [conversation_id],
                |row| row.get(0),
            )
            .map_err(|_| StoreError::Database)?;
        let latest_local = latest_ms
            .and_then(DateTime::from_timestamp_millis)
            .map(|date| date.with_timezone(&timezone).date_naive());
        let (from, through) = metrics::period_date_bounds(period, timezone, latest_local);
        Ok((
            from.map(|date| local_day_start_ms(timezone, date))
                .unwrap_or(0),
            through
                .map(|date| local_day_end_ms(timezone, date))
                .unwrap_or(i64::MAX),
        ))
    }

    fn messages_in_period(
        &self,
        conversation_id: &str,
        from_ms: i64,
        to_ms: i64,
    ) -> Result<Vec<Message>> {
        if from_ms > to_ms {
            return Err(StoreError::InvalidPeriod);
        }
        let mut statement = self
            .connection
            .prepare(
                "SELECT payload FROM messages
                 WHERE conversation_id = ?1 AND timestamp_ms >= ?2 AND timestamp_ms <= ?3
                 ORDER BY timestamp_ms DESC, id DESC",
            )
            .map_err(|_| StoreError::Database)?;
        let rows = statement
            .query_map(params![conversation_id, from_ms, to_ms], |row| {
                row.get::<_, String>(0)
            })
            .map_err(|_| StoreError::Database)?;
        rows.map(|row| decode(&row.map_err(|_| StoreError::Database)?))
            .collect()
    }

    /// Free-text search over public reel material and its classification,
    /// scoped to one chat and period. Every token must match; topic and summary
    /// matches rank above transcript-only hits.
    pub fn reel_search(
        &self,
        conversation_id: &str,
        from_ms: i64,
        to_ms: i64,
        query: &str,
        limit: usize,
    ) -> Result<Vec<ReelEntry>> {
        let phrase = normalize_search(query.trim());
        let tokens: Vec<String> = phrase
            .split_whitespace()
            .map(|word| {
                word.trim_matches(|ch: char| !ch.is_alphanumeric())
                    .to_owned()
            })
            .filter(|word| !word.is_empty())
            .collect();
        if tokens.is_empty() {
            return Ok(Vec::new());
        }
        let mut seen = BTreeSet::new();
        let mut refs = Vec::new();
        for (code, timestamp_ms) in self.reel_scan(conversation_id, from_ms, to_ms)? {
            if seen.insert(code.clone()) {
                refs.push((code, timestamp_ms));
            }
        }
        if refs.is_empty() {
            return Ok(Vec::new());
        }
        let codes: Vec<String> = refs.iter().map(|(code, _)| code.clone()).collect();
        let rows = self.reel_rows(&codes)?;
        let mut hits: Vec<(u8, ReelEntry)> = Vec::new();
        for (code, shared_at_ms) in refs {
            let Some(row) = rows.get(&code) else {
                continue;
            };
            let haystack = reel_haystack(row);
            if !tokens.iter().all(|token| haystack.contains(token)) {
                continue;
            }
            let topic = row
                .topic
                .as_deref()
                .map(normalize_search)
                .unwrap_or_default();
            let summary = row
                .summary
                .as_deref()
                .map(normalize_search)
                .unwrap_or_default();
            let score = if topic.contains(&phrase) || summary.contains(&phrase) {
                2
            } else {
                1
            };
            hits.push((score, reel_entry(code, shared_at_ms, Some(row))));
        }
        hits.sort_by(|left, right| {
            right
                .0
                .cmp(&left.0)
                .then_with(|| right.1.shared_at_ms.cmp(&left.1.shared_at_ms))
                .then_with(|| left.1.code.cmp(&right.1.code))
        });
        Ok(hits
            .into_iter()
            .take(limit.clamp(1, 500))
            .map(|(_, entry)| entry)
            .collect())
    }

    pub fn reel_search_semantic(
        &self,
        conversation_id: &str,
        from_ms: i64,
        to_ms: i64,
        query: ReelSemanticQuery<'_>,
    ) -> Result<Vec<ReelEntry>> {
        let ReelSemanticQuery {
            model,
            vector: query_vector,
            limit,
            min_score,
        } = query;
        if query_vector.is_empty() || query_vector.iter().any(|value| !value.is_finite()) {
            return Err(StoreError::InvalidSelection);
        }
        let mut seen = BTreeSet::new();
        let mut refs = Vec::new();
        for (code, timestamp_ms) in self.reel_scan(conversation_id, from_ms, to_ms)? {
            if seen.insert(code.clone()) {
                refs.push((code, timestamp_ms));
            }
        }
        if refs.is_empty() {
            return Ok(Vec::new());
        }
        let codes: Vec<String> = refs.iter().map(|(code, _)| code.clone()).collect();
        let rows = self.reel_rows(&codes)?;
        let vectors = self.reel_vectors(&codes, model)?;
        let mut hits: Vec<(f32, ReelEntry)> = Vec::new();
        for (code, shared_at_ms) in refs {
            let (Some(vector), Some(row)) = (vectors.get(&code), rows.get(&code)) else {
                continue;
            };
            let score = cosine_similarity(query_vector, vector);
            if score >= min_score {
                hits.push((score, reel_entry(code, shared_at_ms, Some(row))));
            }
        }
        hits.sort_by(|left, right| {
            right
                .0
                .partial_cmp(&left.0)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| right.1.shared_at_ms.cmp(&left.1.shared_at_ms))
                .then_with(|| left.1.code.cmp(&right.1.code))
        });
        Ok(hits
            .into_iter()
            .take(limit.clamp(1, 500))
            .map(|(_, entry)| entry)
            .collect())
    }

    pub fn save_reel_vector(&mut self, code: &str, model: &str, vector: &[f32]) -> Result<()> {
        if !valid_reel_code(code)
            || model.trim().is_empty()
            || model.len() > 128
            || vector.is_empty()
            || vector.len() > 4096
            || vector.iter().any(|value| !value.is_finite())
        {
            return Err(StoreError::InvalidSelection);
        }
        let mut bytes = Vec::with_capacity(vector.len() * 4);
        for value in vector {
            bytes.extend_from_slice(&value.to_le_bytes());
        }
        self.connection
            .execute(
                "INSERT INTO reel_vec (code, model, dim, vector, updated_at_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(code) DO UPDATE SET
                    model = excluded.model,
                    dim = excluded.dim,
                    vector = excluded.vector,
                    updated_at_ms = excluded.updated_at_ms",
                params![code, model, vector.len() as i64, bytes, now_ms()],
            )
            .map_err(|_| StoreError::Database)?;
        Ok(())
    }

    pub fn reel_vector(&self, code: &str, model: &str) -> Result<Option<Vec<f32>>> {
        let raw: Option<(i64, Vec<u8>)> = self
            .connection
            .query_row(
                "SELECT dim, vector FROM reel_vec WHERE code=?1 AND model=?2",
                params![code, model],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|_| StoreError::Database)?;
        raw.map(|(dim, bytes)| decode_vector(dim, &bytes))
            .transpose()
    }

    fn reel_vectors(&self, codes: &[String], model: &str) -> Result<BTreeMap<String, Vec<f32>>> {
        let mut vectors = BTreeMap::new();
        for chunk in codes.chunks(500) {
            if chunk.is_empty() {
                continue;
            }
            let placeholders = std::iter::repeat_n("?", chunk.len())
                .collect::<Vec<_>>()
                .join(",");
            let mut params_vec: Vec<&dyn rusqlite::ToSql> = vec![&model];
            for code in chunk {
                params_vec.push(code);
            }
            let mut statement = self
                .connection
                .prepare(&format!(
                    "SELECT code, dim, vector FROM reel_vec
                     WHERE model = ? AND code IN ({placeholders})"
                ))
                .map_err(|_| StoreError::Database)?;
            let rows = statement
                .query_map(rusqlite::params_from_iter(params_vec), |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, Vec<u8>>(2)?,
                    ))
                })
                .map_err(|_| StoreError::Database)?;
            for row in rows {
                let (code, dim, bytes) = row.map_err(|_| StoreError::Database)?;
                vectors.insert(code, decode_vector(dim, &bytes)?);
            }
        }
        Ok(vectors)
    }

    pub fn reel_index_texts(&self, model: &str, limit: usize) -> Result<Vec<(String, String)>> {
        let mut statement = self
            .connection
            .prepare(
                "SELECT c.code FROM reel_content c
                 LEFT JOIN reel_analysis a ON a.code = c.code
                 LEFT JOIN reel_vec v ON v.code = c.code AND v.model = ?1
                 WHERE v.code IS NULL
                   AND (
                     COALESCE(a.topic, '') <> ''
                     OR COALESCE(a.topics_secondary, '[]') <> '[]'
                     OR COALESCE(a.format, '') <> ''
                     OR COALESCE(a.tone, '') <> ''
                     OR COALESCE(a.summary, '') <> ''
                     OR COALESCE(a.hypothesis, '') <> ''
                     OR COALESCE(c.caption, '') <> ''
                     OR COALESCE(c.transcript, '') <> ''
                     OR COALESCE(c.hashtags, '[]') <> '[]'
                   )
                 ORDER BY c.code
                 LIMIT ?2",
            )
            .map_err(|_| StoreError::Database)?;
        let codes: Vec<String> = statement
            .query_map(params![model, limit.clamp(1, 500) as i64], |row| row.get(0))
            .map_err(|_| StoreError::Database)?
            .collect::<std::result::Result<_, _>>()
            .map_err(|_| StoreError::Database)?;
        let rows = self.reel_rows(&codes)?;
        let mut texts = Vec::new();
        for code in codes {
            let Some(row) = rows.get(&code) else {
                continue;
            };
            let text = reel_document_text(row);
            if !text.is_empty() {
                texts.push((code, text));
            }
        }
        Ok(texts)
    }

    fn reel_vector_codes(&self, codes: &[String], model: &str) -> Result<BTreeSet<String>> {
        let mut indexed = BTreeSet::new();
        for chunk in codes.chunks(500) {
            if chunk.is_empty() {
                continue;
            }
            let placeholders = std::iter::repeat_n("?", chunk.len())
                .collect::<Vec<_>>()
                .join(",");
            let mut params_vec: Vec<&dyn rusqlite::ToSql> = vec![&model];
            for code in chunk {
                params_vec.push(code);
            }
            let mut statement = self
                .connection
                .prepare(&format!(
                    "SELECT code FROM reel_vec
                     WHERE model = ? AND code IN ({placeholders})"
                ))
                .map_err(|_| StoreError::Database)?;
            let rows = statement
                .query_map(rusqlite::params_from_iter(params_vec), |row| {
                    row.get::<_, String>(0)
                })
                .map_err(|_| StoreError::Database)?;
            for row in rows {
                indexed.insert(row.map_err(|_| StoreError::Database)?);
            }
        }
        Ok(indexed)
    }

    fn reel_indexable_texts_for_conversation(
        &self,
        conversation_id: &str,
    ) -> Result<Vec<(String, String)>> {
        let mut seen = BTreeSet::new();
        let mut codes = Vec::new();
        for (code, _) in self.reel_scan(conversation_id, 0, i64::MAX)? {
            if seen.insert(code.clone()) {
                codes.push(code);
            }
        }
        if codes.is_empty() {
            return Ok(Vec::new());
        }
        let rows = self.reel_rows(&codes)?;
        let mut texts = Vec::new();
        for code in codes {
            let Some(row) = rows.get(&code) else {
                continue;
            };
            let text = reel_document_text(row);
            if !text.is_empty() {
                texts.push((code, text));
            }
        }
        Ok(texts)
    }

    pub fn reel_conversation_vector_status(
        &self,
        conversation_id: &str,
        model: &str,
    ) -> Result<(usize, usize)> {
        let texts = self.reel_indexable_texts_for_conversation(conversation_id)?;
        let total = texts.len();
        if total == 0 {
            return Ok((0, 0));
        }
        let codes: Vec<String> = texts.into_iter().map(|(code, _)| code).collect();
        let indexed = self.reel_vector_codes(&codes, model)?;
        Ok((indexed.len().min(total), total))
    }

    pub fn reel_index_texts_for_conversation(
        &self,
        conversation_id: &str,
        model: &str,
        limit: usize,
    ) -> Result<Vec<(String, String)>> {
        let texts = self.reel_indexable_texts_for_conversation(conversation_id)?;
        if texts.is_empty() {
            return Ok(Vec::new());
        }
        let codes: Vec<String> = texts.iter().map(|(code, _)| code.clone()).collect();
        let indexed = self.reel_vector_codes(&codes, model)?;
        Ok(texts
            .into_iter()
            .filter(|(code, _)| !indexed.contains(code))
            .take(limit.clamp(1, 500))
            .collect())
    }

    pub fn reel_vector_status(&self, model: &str) -> Result<(usize, usize)> {
        let indexed: i64 = self
            .connection
            .query_row(
                "SELECT COUNT(*) FROM reel_vec v
                 JOIN reel_content c ON c.code = v.code
                 WHERE v.model = ?1",
                params![model],
                |row| row.get(0),
            )
            .map_err(|_| StoreError::Database)?;
        let mut statement = self
            .connection
            .prepare("SELECT code FROM reel_content ORDER BY code")
            .map_err(|_| StoreError::Database)?;
        let codes: Vec<String> = statement
            .query_map([], |row| row.get(0))
            .map_err(|_| StoreError::Database)?
            .collect::<std::result::Result<_, _>>()
            .map_err(|_| StoreError::Database)?;
        let rows = self.reel_rows(&codes)?;
        let total = rows
            .values()
            .filter(|row| !reel_document_text(row).is_empty())
            .count();
        Ok(((indexed.max(0) as usize).min(total), total))
    }

    fn reel_rows(&self, codes: &[String]) -> Result<BTreeMap<String, ReelRow>> {
        let mut rows_map = BTreeMap::new();
        for chunk in codes.chunks(500) {
            if chunk.is_empty() {
                continue;
            }
            let placeholders = std::iter::repeat_n("?", chunk.len())
                .collect::<Vec<_>>()
                .join(",");
            let mut statement = self
                .connection
                .prepare(&format!(
                    "SELECT c.code, c.author, c.caption, c.hashtags, c.transcript, c.status,
                            a.status, a.topic, a.topics_secondary, a.format, a.tone,
                            a.summary, a.hypothesis, a.confidence, a.flags, a.cost_usd
                     FROM reel_content c
                     LEFT JOIN reel_analysis a ON a.code = c.code
                     WHERE c.code IN ({placeholders})"
                ))
                .map_err(|_| StoreError::Database)?;
            let rows = statement
                .query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, Option<String>>(4)?,
                        row.get::<_, String>(5)?,
                        row.get::<_, Option<String>>(6)?,
                        row.get::<_, Option<String>>(7)?,
                        row.get::<_, Option<String>>(8)?,
                        row.get::<_, Option<String>>(9)?,
                        row.get::<_, Option<String>>(10)?,
                        row.get::<_, Option<String>>(11)?,
                        row.get::<_, Option<String>>(12)?,
                        row.get::<_, Option<f64>>(13)?,
                        row.get::<_, Option<String>>(14)?,
                        row.get::<_, Option<f64>>(15)?,
                    ))
                })
                .map_err(|_| StoreError::Database)?;
            for row in rows {
                let (
                    code,
                    author,
                    caption,
                    hashtags,
                    transcript,
                    status,
                    analysis_status,
                    topic,
                    topics_secondary,
                    format,
                    tone,
                    summary,
                    hypothesis,
                    confidence,
                    flags,
                    cost_usd,
                ) = row.map_err(|_| StoreError::Database)?;
                let content_status = ReelStatus::parse(&status)?;
                let topics_secondary = match topics_secondary {
                    Some(text) if !text.is_empty() => decode(&text)?,
                    _ => Vec::new(),
                };
                let flags = match flags {
                    Some(text) if !text.is_empty() => decode(&text)?,
                    _ => Vec::new(),
                };
                rows_map.insert(
                    code,
                    ReelRow {
                        author,
                        caption,
                        hashtags: decode(&hashtags)?,
                        transcript,
                        content_status,
                        analysis_status,
                        topic,
                        topics_secondary,
                        format,
                        tone,
                        summary,
                        hypothesis,
                        confidence,
                        flags,
                        cost_usd,
                    },
                );
            }
        }
        Ok(rows_map)
    }

    fn reel_analysis_rows(&self, codes: &[String]) -> Result<BTreeMap<String, ReelAnalysisRow>> {
        let mut states = BTreeMap::new();
        for chunk in codes.chunks(500) {
            let placeholders = std::iter::repeat_n("?", chunk.len())
                .collect::<Vec<_>>()
                .join(",");
            let mut statement = self
                .connection
                .prepare(&format!(
                    "SELECT code, status, topic, summary FROM reel_analysis WHERE code IN ({placeholders})"
                ))
                .map_err(|_| StoreError::Database)?;
            let rows = statement
                .query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, Option<String>>(3)?,
                    ))
                })
                .map_err(|_| StoreError::Database)?;
            for row in rows {
                let (code, status, topic, summary) = row.map_err(|_| StoreError::Database)?;
                states.insert(code, (status, topic, summary));
            }
        }
        Ok(states)
    }

    fn reel_unavailable_codes(&self, codes: &[String]) -> Result<BTreeSet<String>> {
        let mut unavailable = BTreeSet::new();
        for chunk in codes.chunks(500) {
            let placeholders = std::iter::repeat_n("?", chunk.len())
                .collect::<Vec<_>>()
                .join(",");
            let mut statement = self
                .connection
                .prepare(&format!(
                    "SELECT code FROM reel_content WHERE status = 'unavailable' AND code IN ({placeholders})"
                ))
                .map_err(|_| StoreError::Database)?;
            let rows = statement
                .query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
                    row.get::<_, String>(0)
                })
                .map_err(|_| StoreError::Database)?;
            for row in rows {
                unavailable.insert(row.map_err(|_| StoreError::Database)?);
            }
        }
        Ok(unavailable)
    }

    /// Unique reel codes of one conversation inside a period, most recent first.
    pub fn reel_codes_in_period(
        &self,
        conversation_id: &str,
        from_ms: i64,
        to_ms: i64,
    ) -> Result<Vec<String>> {
        let mut seen = BTreeSet::new();
        let mut codes = Vec::new();
        for (code, _) in self.reel_scan(conversation_id, from_ms, to_ms)? {
            if seen.insert(code.clone()) {
                codes.push(code);
            }
        }
        Ok(codes)
    }

    /// Occurrences of each reel inside the period: a reel forwarded twice counts twice.
    pub fn reel_topic_counts(
        &self,
        conversation_id: &str,
        from_ms: i64,
        to_ms: i64,
    ) -> Result<Vec<ReelTopicCount>> {
        let mut occurrences: BTreeMap<String, i64> = BTreeMap::new();
        for (code, _) in self.reel_scan(conversation_id, from_ms, to_ms)? {
            *occurrences.entry(code).or_default() += 1;
        }
        if occurrences.is_empty() {
            return Ok(Vec::new());
        }
        let codes: Vec<&String> = occurrences.keys().collect();
        let placeholders = std::iter::repeat_n("?", codes.len())
            .collect::<Vec<_>>()
            .join(",");
        let mut statement = self
            .connection
            .prepare(&format!(
                "SELECT code, topic FROM reel_analysis WHERE topic IS NOT NULL AND code IN ({placeholders})"
            ))
            .map_err(|_| StoreError::Database)?;
        let rows = statement
            .query_map(rusqlite::params_from_iter(codes.iter()), |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|_| StoreError::Database)?;
        let mut totals: BTreeMap<String, i64> = BTreeMap::new();
        for row in rows {
            let (code, topic) = row.map_err(|_| StoreError::Database)?;
            let count = occurrences.get(&code).copied().unwrap_or(0);
            *totals.entry(topic).or_default() += count;
        }
        let mut counts: Vec<ReelTopicCount> = totals
            .into_iter()
            .map(|(topic, reels)| ReelTopicCount { topic, reels })
            .collect();
        counts.sort_by(|left, right| {
            right
                .reels
                .cmp(&left.reels)
                .then_with(|| left.topic.cmp(&right.topic))
        });
        Ok(counts)
    }

    fn reel_scan(
        &self,
        conversation_id: &str,
        from_ms: i64,
        to_ms: i64,
    ) -> Result<Vec<(String, i64)>> {
        if from_ms > to_ms {
            return Err(StoreError::InvalidPeriod);
        }
        let mut statement = self
            .connection
            .prepare(
                "SELECT timestamp_ms, payload FROM messages
                 WHERE conversation_id = ?1 AND timestamp_ms >= ?2 AND timestamp_ms <= ?3
                 ORDER BY timestamp_ms DESC",
            )
            .map_err(|_| StoreError::Database)?;
        let rows = statement
            .query_map(params![conversation_id, from_ms, to_ms], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|_| StoreError::Database)?;
        let mut reels = Vec::new();
        for row in rows {
            let (timestamp_ms, payload) = row.map_err(|_| StoreError::Database)?;
            let message: Message = decode(&payload)?;
            if message.kind != MessageKind::Reel {
                continue;
            }
            let Some(code) = message.shared_url.as_deref().and_then(reel_code) else {
                continue;
            };
            reels.push((code, timestamp_ms));
        }
        Ok(reels)
    }

    pub fn save_analysis(&mut self, analysis: NewAnalysis<'_>) -> Result<AnalysisRecord> {
        if analysis.body.trim().is_empty() || analysis.body.len() > 40_000 {
            return Err(StoreError::InvalidSelection);
        }
        if !matches!(analysis.kind, "conversation" | "comparison")
            || !matches!(analysis.mode, "brief" | "detailed")
        {
            return Err(StoreError::InvalidSelection);
        }
        let targets = serde_json::to_string(analysis.targets).map_err(|_| StoreError::Database)?;
        let created_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|value| value.as_millis() as i64)
            .unwrap_or_default();
        self.connection
            .execute(
                "INSERT INTO analyses (kind, conversation_id, targets, mode, period, timezone, granularity, provider, model, body, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    analysis.kind,
                    analysis.conversation_id,
                    targets,
                    analysis.mode,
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
                "SELECT id, kind, conversation_id, mode, created_at, provider, model, period, granularity, body
                 FROM analyses
                 WHERE (?1 IS NULL OR conversation_id = ?1) AND (?2 IS NULL OR kind = ?2)
                 ORDER BY created_at DESC, id DESC",
            )
            .map_err(|_| StoreError::Database)?;
        let rows = statement
            .query_map(params![conversation_id, kind], |row| {
                let body: String = row.get(9)?;
                Ok(AnalysisSummary {
                    id: row.get(0)?,
                    kind: row.get(1)?,
                    conversation_id: row.get(2)?,
                    mode: row.get(3)?,
                    created_at: row.get(4)?,
                    provider: row.get(5)?,
                    model: row.get(6)?,
                    period: row.get(7)?,
                    granularity: row.get(8)?,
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
                "SELECT id, kind, conversation_id, targets, mode, period, timezone, granularity, provider, model, body, created_at
                 FROM analyses WHERE id=?1",
                [id],
                |row| {
                    let targets: String = row.get(3)?;
                    Ok(AnalysisRecord {
                        id: row.get(0)?,
                        kind: row.get(1)?,
                        conversation_id: row.get(2)?,
                        targets: serde_json::from_str(&targets).unwrap_or_default(),
                        mode: row.get(4)?,
                        period: row.get(5)?,
                        timezone: row.get(6)?,
                        granularity: row.get(7)?,
                        provider: row.get(8)?,
                        model: row.get(9)?,
                        body: row.get(10)?,
                        created_at: row.get(11)?,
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

fn display_name(info: &ConversationInfo) -> String {
    match info
        .username
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(username) => format!("{} (@{username})", info.name),
        None => info.name.clone(),
    }
}

fn subject_for(info: &ConversationInfo) -> String {
    if info.is_group == Some(true) {
        return format!("Групповой чат «{}»", info.name);
    }
    let friend = display_name(info);
    let owner = info
        .owner_id
        .as_ref()
        .and_then(|id| info.participants.get(id))
        .map(|name| name.trim())
        .filter(|name| !name.is_empty() && *name != info.name);
    match owner {
        Some(owner) => format!("{owner} — {friend}"),
        None => format!("Вы — {friend}"),
    }
}

fn subject_for_language(info: &ConversationInfo, language: &str) -> String {
    if language != "en" {
        return subject_for(info);
    }
    if info.is_group == Some(true) {
        return format!("Group chat «{}»", info.name);
    }
    let friend = display_name(info);
    let owner = info
        .owner_id
        .as_ref()
        .and_then(|id| info.participants.get(id))
        .map(|name| name.trim())
        .filter(|name| !name.is_empty() && *name != info.name);
    match owner {
        Some(owner) => format!("{owner} — {friend}"),
        None => format!("You — {friend}"),
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_millis() as i64)
        .unwrap_or_default()
}

fn valid_reel_code(code: &str) -> bool {
    !code.is_empty()
        && code.len() <= 64
        && code
            .chars()
            .all(|value| value.is_ascii_alphanumeric() || value == '-' || value == '_')
}

/// Public reel code from an Instagram permalink. Non-Instagram hosts and empty
/// or malformed codes are rejected so a message cannot smuggle an arbitrary URL
/// into storage.
pub fn reel_code(url: &str) -> Option<String> {
    let parsed = url::Url::parse(url).ok()?;
    if parsed.scheme() != "https"
        || !matches!(
            parsed.host_str(),
            Some("instagram.com" | "www.instagram.com")
        )
    {
        return None;
    }
    let parts: Vec<&str> = parsed
        .path_segments()?
        .filter(|part| !part.is_empty())
        .collect();
    let index = parts
        .iter()
        .position(|part| matches!(*part, "reel" | "reels" | "p"))?;
    let code = *parts.get(index + 1)?;
    valid_reel_code(code).then(|| code.to_owned())
}

fn encode(value: &impl Serialize) -> Result<String> {
    serde_json::to_string(value).map_err(|_| StoreError::CorruptData)
}
fn decode<T: for<'de> Deserialize<'de>>(value: &str) -> Result<T> {
    serde_json::from_str(value).map_err(|_| StoreError::CorruptData)
}

fn local_day_start_ms(timezone: Tz, date: NaiveDate) -> i64 {
    let Some(naive) = date.and_hms_opt(0, 0, 0) else {
        return 0;
    };
    timezone
        .from_local_datetime(&naive)
        .earliest()
        .map(|value| value.timestamp_millis())
        .unwrap_or(0)
}

fn local_day_end_ms(timezone: Tz, date: NaiveDate) -> i64 {
    let next = date.succ_opt().unwrap_or(date);
    local_day_start_ms(timezone, next).saturating_sub(1)
}

fn reel_entry(code: String, shared_at_ms: i64, row: Option<&ReelRow>) -> ReelEntry {
    let status = match row {
        Some(row) if row.analysis_status.is_some() => row
            .analysis_status
            .clone()
            .unwrap_or_else(|| "error".to_owned()),
        Some(row) if row.content_status == ReelStatus::Unavailable => "unavailable".to_owned(),
        Some(row) if row.content_status == ReelStatus::Error => "error".to_owned(),
        _ => "pending".to_owned(),
    };
    ReelEntry {
        code,
        topic: row.and_then(|row| row.topic.clone()),
        topics_secondary: row
            .map(|row| row.topics_secondary.clone())
            .unwrap_or_default(),
        format: row.and_then(|row| row.format.clone()),
        tone: row.and_then(|row| row.tone.clone()),
        summary: row.and_then(|row| row.summary.clone()),
        hypothesis: row.and_then(|row| row.hypothesis.clone()),
        confidence: row.and_then(|row| row.confidence),
        author: row.and_then(|row| row.author.clone()),
        status,
        shared_at_ms,
    }
}

fn normalize_search(value: &str) -> String {
    value.to_lowercase().replace('ё', "е")
}

fn push_search_field(haystack: &mut String, value: &str) {
    haystack.push_str(&normalize_search(value));
    haystack.push('\n');
}

fn reel_haystack(row: &ReelRow) -> String {
    let mut haystack = String::new();
    for value in [
        row.author.as_deref(),
        row.caption.as_deref(),
        row.transcript.as_deref(),
        row.topic.as_deref(),
        row.format.as_deref(),
        row.tone.as_deref(),
        row.summary.as_deref(),
        row.hypothesis.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        push_search_field(&mut haystack, value);
    }
    for value in row
        .topics_secondary
        .iter()
        .chain(row.flags.iter())
        .chain(row.hashtags.iter())
    {
        push_search_field(&mut haystack, value);
    }
    haystack
}

fn reel_document_text(row: &ReelRow) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(topic) = &row.topic {
        parts.push(format!("Тема: {}", humanize_topic(topic)));
    }
    if !row.topics_secondary.is_empty() {
        let secondary: Vec<String> = row
            .topics_secondary
            .iter()
            .map(|topic| humanize_topic(topic))
            .collect();
        parts.push(format!("Дополнительные темы: {}", secondary.join(", ")));
    }
    if let Some(format) = &row.format {
        parts.push(format!("Формат: {format}"));
    }
    if let Some(tone) = &row.tone {
        parts.push(format!("Тон: {tone}"));
    }
    if let Some(summary) = &row.summary {
        parts.push(format!("Описание: {summary}"));
    }
    if let Some(hypothesis) = &row.hypothesis {
        parts.push(format!("Зачем переслали: {hypothesis}"));
    }
    if let Some(caption) = &row.caption {
        parts.push(format!("Подпись: {caption}"));
    }
    if !row.hashtags.is_empty() {
        parts.push(format!("Хештеги: {}", row.hashtags.join(" ")));
    }
    if let Some(transcript) = &row.transcript {
        parts.push(format!("Расшифровка: {transcript}"));
    }
    parts.join("\n")
}

fn cosine_similarity(left: &[f32], right: &[f32]) -> f32 {
    if left.is_empty() || left.len() != right.len() {
        return 0.0;
    }
    let mut dot = 0.0f32;
    let mut left_norm = 0.0f32;
    let mut right_norm = 0.0f32;
    for (a, b) in left.iter().zip(right) {
        dot += a * b;
        left_norm += a * a;
        right_norm += b * b;
    }
    let denominator = (left_norm * right_norm).sqrt();
    if denominator <= 0.0 {
        0.0
    } else {
        dot / denominator
    }
}

fn decode_vector(dim: i64, bytes: &[u8]) -> Result<Vec<f32>> {
    if !(1..=4096).contains(&dim) || bytes.len() != dim as usize * 4 {
        return Err(StoreError::CorruptData);
    }
    let mut vector = Vec::with_capacity(dim as usize);
    for chunk in bytes.chunks_exact(4) {
        vector.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
    }
    if vector.iter().any(|value| !value.is_finite()) {
        return Err(StoreError::CorruptData);
    }
    Ok(vector)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subjects_name_the_participants_deterministically() {
        let mut info = ConversationInfo {
            id: "chat".into(),
            name: "Nick".into(),
            username: Some("nickivanov8".into()),
            owner_id: Some("me".into()),
            is_group: Some(false),
            participants: BTreeMap::from([("me".into(), "Гриша".into())]),
        };
        assert_eq!(subject_for(&info), "Гриша — Nick (@nickivanov8)");
        info.participants.clear();
        assert_eq!(subject_for(&info), "Вы — Nick (@nickivanov8)");
        info.is_group = Some(true);
        assert_eq!(subject_for(&info), "Групповой чат «Nick»");
    }

    #[test]
    fn a_newer_schema_is_rejected() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(&format!("PRAGMA user_version={};", SCHEMA_VERSION + 1))
            .unwrap();
        assert_eq!(
            Store::initialize(connection).err(),
            Some(StoreError::UnsupportedSchema)
        );
    }

    #[test]
    fn import_waits_for_a_concurrent_writer_instead_of_failing() {
        let directory = std::env::temp_dir().join(format!(
            "instanal-import-lock-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("test.sqlite");
        let mut store = Store::open(&path).unwrap();
        let mut archive = Archive::default();
        let mut messages = BTreeMap::new();
        messages.insert(
            "m1".to_owned(),
            Message {
                id: "m1".into(),
                sender_id: "me".into(),
                sender_name: Some("Owner".into()),
                timestamp_ms: 2_000,
                text: Some("hello".into()),
                kind: MessageKind::Text,
                shared_url: None,
                reactions: Vec::new(),
                reply_to_id: None,
            },
        );
        archive.conversations.insert(
            "chat-1".into(),
            Conversation {
                info: ConversationInfo {
                    id: "chat-1".into(),
                    name: "Nick".into(),
                    username: None,
                    owner_id: Some("me".into()),
                    is_group: Some(false),
                    participants: BTreeMap::new(),
                },
                messages,
            },
        );
        let blocker = Connection::open(&path).unwrap();
        blocker
            .busy_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        blocker
            .execute_batch(
                "BEGIN IMMEDIATE;
                 INSERT INTO analyses(kind,targets,mode,period,timezone,granularity,provider,model,body,created_at)
                 VALUES ('conversation','[]','brief','{}','UTC','day','p','m','',1);",
            )
            .unwrap();
        let handle = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(300));
            blocker.execute_batch("COMMIT;").unwrap();
        });
        let result = store.import(&archive, &["chat-1".to_owned()]);
        handle.join().unwrap();
        assert!(result.is_ok(), "import failed: {:?}", result.err());
        assert_eq!(store.conversations().unwrap().len(), 1);
        drop(store);
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn a_version_five_database_is_migrated_without_losing_messages() {
        // The previous release created only these tables. Opening that file must
        // add the reel tables and keep every existing row.
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(
                "PRAGMA user_version=5;
                 CREATE TABLE conversations (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                 CREATE TABLE messages (conversation_id TEXT NOT NULL, id TEXT NOT NULL,
                     timestamp_ms INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(conversation_id,id));
                 CREATE TABLE analyses (id INTEGER PRIMARY KEY AUTOINCREMENT,
                     kind TEXT NOT NULL, conversation_id TEXT, targets TEXT NOT NULL,
                     mode TEXT NOT NULL DEFAULT 'detailed',
                     period TEXT NOT NULL, timezone TEXT NOT NULL, granularity TEXT NOT NULL,
                     provider TEXT NOT NULL, model TEXT NOT NULL, body TEXT NOT NULL,
                     created_at INTEGER NOT NULL);
                 INSERT INTO messages VALUES ('chat-1', 'm1', 1000, '{}');",
            )
            .unwrap();

        let store = Store::initialize(connection).unwrap();

        let version: i64 = store
            .connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);

        let messages: i64 = store
            .connection
            .query_row("SELECT COUNT(*) FROM messages", [], |row| row.get(0))
            .unwrap();
        assert_eq!(messages, 1);

        let tags: Vec<String> = Vec::new();
        store
            .connection
            .execute(
                "INSERT INTO reel_content (code, hashtags, status, updated_at_ms) VALUES ('AAA', ?1, 'ok', 1)",
                params![encode(&tags).unwrap()],
            )
            .unwrap();
        assert_eq!(
            store.reel_content("AAA").unwrap().unwrap().status,
            ReelStatus::Ok
        );
    }
}
