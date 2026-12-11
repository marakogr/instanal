use std::collections::BTreeMap;

use chrono::{DateTime, Datelike, Days, Months, NaiveDate, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};

use crate::archive::{Message, MessageKind};

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Period {
    #[default]
    All,
    Last3,
    Month,
    Year,
    Custom {
        from: NaiveDate,
        through: NaiveDate,
    },
}

impl Period {
    pub fn valid(self) -> bool {
        match self {
            Self::Custom { from, through } => {
                from <= through && from.year() >= 1970 && through.year() <= 2100
            }
            _ => true,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Granularity {
    Day,
    #[default]
    Week,
    Month,
}

impl Granularity {
    fn start(self, date: NaiveDate) -> NaiveDate {
        match self {
            Self::Day => date,
            Self::Week => date
                .checked_sub_days(Days::new(date.weekday().num_days_from_monday() as u64))
                .unwrap_or(date),
            Self::Month => NaiveDate::from_ymd_opt(date.year(), date.month(), 1).unwrap_or(date),
        }
    }

    fn key(self, start: NaiveDate) -> String {
        match self {
            Self::Month => start.format("%Y-%m").to_string(),
            _ => start.format("%Y-%m-%d").to_string(),
        }
    }

    fn next(self, start: NaiveDate) -> Option<NaiveDate> {
        match self {
            Self::Day => start.checked_add_days(Days::new(1)),
            Self::Week => start.checked_add_days(Days::new(7)),
            Self::Month => start.checked_add_months(Months::new(1)),
        }
    }
}

#[derive(Debug, Default, Serialize)]
pub struct ActivityMonth {
    /// Day (`YYYY-MM-DD`), week start Monday (`YYYY-MM-DD`) or month (`YYYY-MM`).
    pub bucket: String,
    pub sent: usize,
    pub received: usize,
    pub reactions_by_me: usize,
    pub reactions_by_friend: usize,
    pub messages: usize,
}

#[derive(Debug, Default, Serialize)]
pub struct Totals {
    pub total: usize,
    pub sent: usize,
    pub received: usize,
    pub reaction_rate: Option<f64>,
    pub reactions_by_me: usize,
    pub reactions_by_friend: usize,
}

#[derive(Debug, Default, Serialize)]
pub struct Coverage {
    pub first_ms: Option<i64>,
    pub last_ms: Option<i64>,
}

#[derive(Debug, Default, Serialize, PartialEq, Eq)]
pub struct ReactionType {
    pub emoji: String,
    pub count: usize,
}

#[derive(Debug, Default, Serialize)]
pub struct DashboardData {
    pub activity: Vec<ActivityMonth>,
    pub totals: Totals,
    pub records: usize,
    pub text_messages: usize,
    pub system_messages: usize,
    pub coverage: Coverage,
    /// Reels-only reaction distribution, like the original Superset charts.
    pub reactions_by_me_types: Vec<ReactionType>,
    pub reactions_by_friend_types: Vec<ReactionType>,
}

pub fn calculate(
    messages: &[Message],
    owner_id: &str,
    period: Period,
    timezone: Tz,
    granularity: Granularity,
) -> DashboardData {
    if !period.valid() {
        return DashboardData::default();
    }
    let dates: Vec<_> = messages
        .iter()
        .filter_map(|message| DateTime::from_timestamp_millis(message.timestamp_ms))
        .collect();
    let Some(last) = dates.iter().max() else {
        return DashboardData::default();
    };
    let last_local = last.with_timezone(&timezone);
    let Some(last_month) = NaiveDate::from_ymd_opt(last_local.year(), last_local.month(), 1) else {
        return DashboardData::default();
    };
    let today = Utc::now().with_timezone(&timezone).date_naive();
    let (cutoff, through) = match period {
        Period::All => (None, None),
        Period::Last3 => (last_month.checked_sub_months(Months::new(2)), None),
        Period::Month => (
            NaiveDate::from_ymd_opt(today.year(), today.month(), 1),
            Some(today),
        ),
        Period::Year => (NaiveDate::from_ymd_opt(today.year(), 1, 1), Some(today)),
        Period::Custom { from, through } => (Some(from), Some(through)),
    };
    let mut buckets = BTreeMap::new();
    let mut result = DashboardData::default();
    result.coverage.first_ms = messages.iter().map(|message| message.timestamp_ms).min();
    result.coverage.last_ms = messages.iter().map(|message| message.timestamp_ms).max();
    let mut reacted_sent = 0;
    let mut earliest: Option<NaiveDate> = None;
    let mut me_types: BTreeMap<String, usize> = BTreeMap::new();
    let mut friend_types: BTreeMap<String, usize> = BTreeMap::new();
    for message in messages {
        let Some(date) = DateTime::from_timestamp_millis(message.timestamp_ms) else {
            continue;
        };
        let local = date.with_timezone(&timezone);
        let day = local.date_naive();
        if cutoff.is_some_and(|cutoff| day < cutoff) || through.is_some_and(|end| day > end) {
            continue;
        }
        earliest = Some(earliest.map_or(day, |current| current.min(day)));
        result.records += 1;
        result.text_messages += usize::from(message.kind == MessageKind::Text);
        result.system_messages += usize::from(message.kind == MessageKind::System);
        let start = granularity.start(day);
        let key = granularity.key(start);
        let bucket = buckets.entry(key.clone()).or_insert_with(|| ActivityMonth {
            bucket: key,
            ..ActivityMonth::default()
        });
        if message.kind != MessageKind::Reel {
            bucket.messages += 1;
            continue;
        }
        bucket.messages += 1;
        if message.sender_id == owner_id {
            bucket.sent += 1;
            result.totals.sent += 1;
            reacted_sent += usize::from(message.reactions.iter().any(|r| r.sender_id != owner_id));
        } else {
            bucket.received += 1;
            result.totals.received += 1;
        }
        for reaction in &message.reactions {
            if reaction.emoji.trim().is_empty() {
                continue;
            }
            if reaction.sender_id == owner_id {
                bucket.reactions_by_me += 1;
                result.totals.reactions_by_me += 1;
                *me_types.entry(reaction.emoji.clone()).or_default() += 1;
            } else {
                bucket.reactions_by_friend += 1;
                result.totals.reactions_by_friend += 1;
                *friend_types.entry(reaction.emoji.clone()).or_default() += 1;
            }
        }
    }
    // Include empty intervals instead of drawing across omitted gaps. The grid
    // stops at the selected period end, never past the newest known message.
    if let Some(first) = earliest {
        let mut cursor = granularity.start(first);
        let end_day = through.map_or(last_local.date_naive(), |end| {
            end.min(last_local.date_naive())
        });
        let end = granularity.start(end_day);
        while cursor <= end {
            let key = granularity.key(cursor);
            buckets.entry(key.clone()).or_insert_with(|| ActivityMonth {
                bucket: key,
                ..ActivityMonth::default()
            });
            let Some(next) = granularity.next(cursor) else {
                break;
            };
            cursor = next;
        }
    }
    result.totals.total = result.totals.sent + result.totals.received;
    result.totals.reaction_rate = if result.totals.sent == 0 {
        None
    } else {
        Some(reacted_sent as f64 / result.totals.sent as f64)
    };
    result.activity = buckets.into_values().collect();
    result.reactions_by_me_types = sorted_types(me_types);
    result.reactions_by_friend_types = sorted_types(friend_types);
    result
}

fn sorted_types(counts: BTreeMap<String, usize>) -> Vec<ReactionType> {
    let mut types: Vec<_> = counts
        .into_iter()
        .map(|(emoji, count)| ReactionType { emoji, count })
        .collect();
    types.sort_by(|left, right| {
        right
            .count
            .cmp(&left.count)
            .then(left.emoji.cmp(&right.emoji))
    });
    types
}

#[cfg(test)]
mod period_tests {
    use super::*;
    use crate::archive::MessageKind;

    fn message(timestamp: &str, sender: &str) -> Message {
        Message {
            id: timestamp.into(),
            sender_id: sender.into(),
            sender_name: None,
            timestamp_ms: DateTime::parse_from_rfc3339(timestamp)
                .unwrap()
                .timestamp_millis(),
            text: None,
            kind: MessageKind::Reel,
            shared_url: None,
            reactions: vec![],
        }
    }

    fn reacted(
        timestamp: &str,
        sender: &str,
        kind: MessageKind,
        reactions: &[(&str, &str)],
    ) -> Message {
        let mut message = message(timestamp, sender);
        message.kind = kind;
        message.reactions = reactions
            .iter()
            .map(|(sender, emoji)| crate::archive::Reaction {
                sender_id: (*sender).into(),
                emoji: (*emoji).into(),
                timestamp_ms: None,
            })
            .collect();
        message
    }

    #[test]
    fn reaction_types_are_split_by_sender_and_only_count_reels() {
        let messages = vec![
            reacted(
                "2026-05-01T12:00:00Z",
                "friend",
                MessageKind::Reel,
                &[("me", "❤"), ("me", "🔥"), ("friend", "😂")],
            ),
            reacted(
                "2026-05-02T12:00:00Z",
                "me",
                MessageKind::Reel,
                &[("friend", "❤"), ("friend", "❤"), ("me", "😮")],
            ),
            reacted(
                "2026-05-03T12:00:00Z",
                "friend",
                MessageKind::Text,
                &[("me", "😢")],
            ),
        ];
        let data = calculate(
            &messages,
            "me",
            Period::All,
            chrono_tz::UTC,
            Granularity::Week,
        );
        assert_eq!(
            data.reactions_by_me_types,
            vec![
                ReactionType {
                    emoji: "❤".into(),
                    count: 1
                },
                ReactionType {
                    emoji: "🔥".into(),
                    count: 1
                },
                ReactionType {
                    emoji: "😮".into(),
                    count: 1
                },
            ]
        );
        assert_eq!(
            data.reactions_by_friend_types,
            vec![
                ReactionType {
                    emoji: "❤".into(),
                    count: 2
                },
                ReactionType {
                    emoji: "😂".into(),
                    count: 1
                },
            ]
        );
        assert_eq!(data.totals.reactions_by_me, 3);
        assert_eq!(data.totals.reactions_by_friend, 3);
    }

    #[test]
    fn reaction_type_distribution_respects_the_selected_period() {
        let messages = vec![
            reacted(
                "2026-01-10T12:00:00Z",
                "me",
                MessageKind::Reel,
                &[("friend", "❤")],
            ),
            reacted(
                "2026-06-10T12:00:00Z",
                "me",
                MessageKind::Reel,
                &[("friend", "🔥")],
            ),
        ];
        let period = Period::Custom {
            from: NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(),
            through: NaiveDate::from_ymd_opt(2026, 6, 30).unwrap(),
        };
        let data = calculate(&messages, "me", period, chrono_tz::UTC, Granularity::Month);
        assert_eq!(
            data.reactions_by_friend_types,
            vec![ReactionType {
                emoji: "🔥".into(),
                count: 1
            }]
        );
    }

    #[test]
    fn blank_emoji_is_not_counted_as_a_reaction_type() {
        let messages = vec![reacted(
            "2026-05-01T12:00:00Z",
            "me",
            MessageKind::Reel,
            &[("friend", "  ")],
        )];
        let data = calculate(
            &messages,
            "me",
            Period::All,
            chrono_tz::UTC,
            Granularity::Month,
        );
        assert!(data.reactions_by_friend_types.is_empty());
        assert_eq!(data.totals.reactions_by_friend, 0);
    }

    #[test]
    fn custom_period_is_inclusive_in_the_selected_timezone_across_dst() {
        let messages = vec![
            message("2026-03-08T04:30:00Z", "friend"),
            message("2026-03-08T05:00:00Z", "me"),
            message("2026-03-09T03:59:59Z", "me"),
            message("2026-03-09T04:00:00Z", "friend"),
        ];
        let period = Period::Custom {
            from: NaiveDate::from_ymd_opt(2026, 3, 8).unwrap(),
            through: NaiveDate::from_ymd_opt(2026, 3, 8).unwrap(),
        };
        let data = calculate(
            &messages,
            "me",
            period,
            chrono_tz::America::New_York,
            Granularity::Day,
        );
        assert_eq!(data.records, 2);
        assert_eq!(data.totals.sent, 2);
        assert_eq!(data.totals.received, 0);
    }

    #[test]
    fn calendar_gaps_stop_at_the_custom_period_end() {
        let messages = vec![
            message("2026-01-01T12:00:00Z", "me"),
            message("2026-02-01T12:00:00Z", "me"),
            message("2026-05-01T12:00:00Z", "me"),
        ];
        let period = Period::Custom {
            from: NaiveDate::from_ymd_opt(2026, 2, 1).unwrap(),
            through: NaiveDate::from_ymd_opt(2026, 3, 31).unwrap(),
        };
        let data = calculate(&messages, "me", period, chrono_tz::UTC, Granularity::Month);
        assert_eq!(data.records, 1);
        assert_eq!(
            data.activity
                .iter()
                .map(|bucket| bucket.bucket.as_str())
                .collect::<Vec<_>>(),
            ["2026-02", "2026-03"]
        );
        assert_eq!(data.activity[1].sent, 0);
    }

    #[test]
    fn day_and_week_buckets_start_on_local_days_and_mondays() {
        let messages = vec![
            message("2026-03-08T23:30:00Z", "me"), // Monday 8 March in UTC
            message("2026-03-09T00:30:00Z", "friend"),
            message("2026-03-16T10:00:00Z", "me"),
        ];
        let days = calculate(
            &messages,
            "me",
            Period::All,
            chrono_tz::UTC,
            Granularity::Day,
        );
        assert_eq!(
            days.activity
                .iter()
                .map(|bucket| bucket.bucket.as_str())
                .collect::<Vec<_>>(),
            [
                "2026-03-08",
                "2026-03-09",
                "2026-03-10",
                "2026-03-11",
                "2026-03-12",
                "2026-03-13",
                "2026-03-14",
                "2026-03-15",
                "2026-03-16"
            ]
        );
        assert_eq!(days.totals.total, 3);

        let weeks = calculate(
            &messages,
            "me",
            Period::All,
            chrono_tz::UTC,
            Granularity::Week,
        );
        assert_eq!(
            weeks
                .activity
                .iter()
                .map(|bucket| bucket.bucket.as_str())
                .collect::<Vec<_>>(),
            ["2026-03-02", "2026-03-09", "2026-03-16"]
        );
        assert_eq!(weeks.activity[0].sent, 1);
        assert_eq!(weeks.activity[1].received, 1);
        assert_eq!(weeks.activity[2].sent, 1);
    }

    #[test]
    fn granularity_changes_the_time_grid_but_not_totals() {
        let messages = vec![
            message("2026-01-01T12:00:00Z", "me"),
            message("2026-01-20T12:00:00Z", "friend"),
            message("2026-03-01T12:00:00Z", "me"),
        ];
        let month = calculate(
            &messages,
            "me",
            Period::All,
            chrono_tz::UTC,
            Granularity::Month,
        );
        let week = calculate(
            &messages,
            "me",
            Period::All,
            chrono_tz::UTC,
            Granularity::Week,
        );
        let day = calculate(
            &messages,
            "me",
            Period::All,
            chrono_tz::UTC,
            Granularity::Day,
        );
        assert_eq!(month.totals.total, week.totals.total);
        assert_eq!(week.totals.total, day.totals.total);
        assert_eq!(month.activity.len(), 3);
        assert!(week.activity.len() > month.activity.len());
        assert!(day.activity.len() > week.activity.len());
        assert_eq!(
            week.activity
                .iter()
                .map(|bucket| bucket.sent + bucket.received)
                .sum::<usize>(),
            week.totals.total
        );
    }

    #[test]
    fn month_and_year_use_the_current_calendar_and_exclude_future_dates() {
        let today = Utc::now().date_naive();
        let current = format!("{today}T12:00:00Z");
        let future = format!("{}T12:00:00Z", today.succ_opt().unwrap());
        let old = format!("{}-01-01T12:00:00Z", today.year() - 1);
        let messages = vec![
            message(&current, "me"),
            message(&future, "me"),
            message(&old, "me"),
        ];
        assert_eq!(
            calculate(
                &messages,
                "me",
                Period::Month,
                chrono_tz::UTC,
                Granularity::Week
            )
            .totals
            .total,
            1
        );
        assert_eq!(
            calculate(
                &messages,
                "me",
                Period::Year,
                chrono_tz::UTC,
                Granularity::Week
            )
            .totals
            .total,
            1
        );
    }

    #[test]
    fn custom_contract_rejects_bad_dates_and_reversed_ranges() {
        assert!(
            serde_json::from_str::<Period>(
                r#"{"custom":{"from":"2026-02-30","through":"2026-03-01"}}"#
            )
            .is_err()
        );
        let reversed: Period =
            serde_json::from_str(r#"{"custom":{"from":"2026-03-02","through":"2026-03-01"}}"#)
                .unwrap();
        assert!(!reversed.valid());
        let store = crate::store::Store::in_memory().unwrap();
        assert!(matches!(
            store.dashboard(
                "missing",
                reversed,
                "UTC",
                crate::metrics::Granularity::Week
            ),
            Err(crate::store::StoreError::InvalidPeriod)
        ));
    }
}
