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
use instanal_core::store::Store;

struct Person {
    id: &'static str,
    name: &'static str,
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
    reactions: Vec<Reaction>,
) -> Message {
    Message {
        id,
        sender_id: sender.id.to_owned(),
        sender_name: Some(sender.name.to_owned()),
        timestamp_ms,
        text: text.map(str::to_owned),
        kind,
        shared_url: (kind == MessageKind::Reel)
            .then(|| "https://www.instagram.com/reel/demo".to_owned()),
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
                message(key, sender, timestamp, MessageKind::Reel, None, reactions),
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
    println!(
        "seeded {} conversations, {} messages into the synthetic demo library",
        report.conversations, message_count
    );
    Ok(())
}
