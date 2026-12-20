//! Seed an isolated, entirely synthetic library for screenshots and the README
//! recording. Never point this at a real application data folder.
//!
//! ```powershell
//! cargo run --manifest-path desktop/Cargo.toml -p instanal-core --example seed_demo -- `
//!   "$env:APPDATA\com.marakogr.instanal-demo\instanal.sqlite"
//! ```

use std::collections::BTreeMap;

use chrono::{NaiveDate, TimeZone, Utc};
use instanal_core::archive::{
    Archive, Conversation, ConversationInfo, Message, MessageKind, Reaction,
};
use instanal_core::store::{NewReelAnalysis, NewReelContent, ReelStatus, Store};

struct Person {
    id: &'static str,
    name: &'static str,
}

const DEMO_REELS: [(&str, &str); 6] = [
    ("demo-humor", "юмор_скетч"),
    ("demo-animals", "животные"),
    ("demo-food", "еда"),
    ("demo-travel", "путешествия"),
    ("demo-sport", "спорт"),
    ("demo-music", "музыка"),
];

fn topic_pattern(conversation_id: &str) -> &'static [usize] {
    match conversation_id {
        "demo-alex" => &[0, 0, 0, 0, 0, 1, 1, 1, 2, 2, 3, 4],
        "demo-maria" => &[2, 2, 2, 2, 3, 3, 3, 3, 1, 1, 0, 5],
        _ => &[4, 4, 4, 4, 3, 3, 3, 2, 2, 0, 1, 5],
    }
}

fn stamp(year: i32, month: u32, day: u32, hour: u32) -> i64 {
    Utc.from_utc_datetime(
        &NaiveDate::from_ymd_opt(year, month, day)
            .expect("valid demo date")
            .and_hms_opt(hour, 0, 0)
            .expect("valid demo time"),
    )
    .timestamp_millis()
}

fn message(
    id: String,
    sender: &Person,
    timestamp_ms: i64,
    kind: MessageKind,
    text: Option<&str>,
    shared_url: Option<&str>,
    reactions: Vec<Reaction>,
) -> Message {
    Message {
        id,
        sender_id: sender.id.to_owned(),
        sender_name: Some(sender.name.to_owned()),
        timestamp_ms,
        text: text.map(str::to_owned),
        kind,
        shared_url: shared_url.map(str::to_owned),
        reactions,
        reply_to_id: None,
    }
}

fn conversation(
    id: &str,
    name: &str,
    is_group: bool,
    owner: &Person,
    others: &[&Person],
    year: i32,
) -> Conversation {
    let mut messages = BTreeMap::new();
    let mut participants = BTreeMap::new();
    let now = Utc::now().timestamp_millis();
    participants.insert(owner.id.to_owned(), owner.name.to_owned());
    for person in others {
        participants.insert(person.id.to_owned(), person.name.to_owned());
    }
    for month in 1..=12 {
        for index in 0..12 {
            let day = 3 + index * 2;
            let timestamp = stamp(year, month, day, 9 + index);
            if timestamp > now {
                continue;
            }
            let sender = if index % 2 == 0 { owner } else { others[0] };
            let key = format!("{id}-{month}-reel-{index}");
            let pattern = topic_pattern(id);
            let topic_index = pattern[((month + index) as usize) % pattern.len()];
            let reel_code = DEMO_REELS[topic_index].0;
            let shared_url = format!("https://www.instagram.com/reel/{reel_code}");
            let reactions = if index % 3 == 0 {
                vec![Reaction {
                    sender_id: if sender.id == owner.id {
                        others[0].id
                    } else {
                        owner.id
                    }
                    .to_owned(),
                    emoji: if index % 2 == 0 { "❤" } else { "😂" }.to_owned(),
                    timestamp_ms: None,
                }]
            } else {
                Vec::new()
            };
            messages.insert(
                key.clone(),
                message(
                    key,
                    sender,
                    timestamp,
                    MessageKind::Reel,
                    None,
                    Some(&shared_url),
                    reactions,
                ),
            );
        }
        for index in 0..4 {
            let timestamp = stamp(year, month, 6 + index * 5, 18 + index);
            if timestamp > now {
                continue;
            }
            let sender = if index % 2 == 0 { owner } else { others[0] };
            let key = format!("{id}-{month}-text-{index}");
            messages.insert(
                key.clone(),
                message(
                    key,
                    sender,
                    timestamp,
                    MessageKind::Text,
                    Some("Synthetic demo message"),
                    None,
                    Vec::new(),
                ),
            );
        }
    }
    Conversation {
        info: ConversationInfo {
            id: id.to_owned(),
            name: name.to_owned(),
            username: Some(format!("{id}.demo")),
            owner_id: Some(owner.id.to_owned()),
            is_group: Some(is_group),
            participants,
        },
        messages,
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args()
        .nth(1)
        .ok_or("usage: seed_demo <demo-db-path>")?;
    let year = Utc::now().format("%Y").to_string().parse::<i32>()?;
    let owner = Person {
        id: "demo-me",
        name: "You",
    };
    let alex = Person {
        id: "demo-friend",
        name: "Alex",
    };
    let maria = Person {
        id: "demo-third",
        name: "Maria",
    };

    let conversations = [
        conversation("demo-alex", "Alex", false, &owner, &[&alex], year),
        conversation("demo-maria", "Maria", false, &owner, &[&maria], year),
        conversation(
            "demo-trip",
            "Trip to Kazan",
            true,
            &owner,
            &[&alex, &maria],
            year,
        ),
    ];
    let ids: Vec<String> = conversations
        .iter()
        .map(|item| item.info.id.clone())
        .collect();
    let archive = Archive {
        conversations: conversations
            .into_iter()
            .map(|item| (item.info.id.clone(), item))
            .collect(),
        ..Archive::default()
    };
    let message_count: usize = archive
        .conversations
        .values()
        .map(|item| item.messages.len())
        .sum();

    let mut store = Store::open(std::path::Path::new(&path))?;
    let report = store.import(&archive, &ids)?;
    for (code, topic) in DEMO_REELS {
        store.save_reel_content(NewReelContent {
            code,
            author: Some("Synthetic demo"),
            caption: Some("Synthetic demo reel for the README recording."),
            hashtags: &[],
            likes: Some(120),
            comments: Some(8),
            posted_at_ms: None,
            duration_ms: Some(30_000),
            has_audio: true,
            transcript: Some("Synthetic demo transcript."),
            transcript_lang: Some("ru"),
            asr_seconds: Some(30.0),
            status: ReelStatus::Ok,
        })?;
        store.save_reel_analysis(NewReelAnalysis {
            code,
            topic: Some(topic),
            topics_secondary: &[],
            format: Some("скетч"),
            tone: Some("юмор"),
            summary: Some("Вымышленный демо-ролик для витрины приложения."),
            hypothesis: Some("Синтетический пример для демонстрации."),
            confidence: Some(0.9),
            flags: &[],
            status: "ok",
            provider: Some("demo"),
            model: Some("synthetic"),
            prompt_version: Some(1),
            frames_used: Some(6),
            input_tokens: 0,
            output_tokens: 0,
            cost_usd: 0.0,
        })?;
    }
    println!(
        "seeded {} conversations, {} messages into the synthetic demo library",
        report.conversations, message_count
    );
    Ok(())
}
