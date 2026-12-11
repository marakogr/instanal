use std::io::BufReader;

use instanal_core::{
    archive::{MessageKind, parse_har},
    metrics::{Granularity, Period},
    store::{Store, StoreError},
};
use serde_json::{Value, json};

fn millis(iso: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(iso)
        .unwrap()
        .timestamp_millis()
}

fn node(id: &str, sender: &str, iso: &str, content: Value, text: Option<&str>) -> Value {
    json!({
        "id": id, "sender_fbid": sender, "timestamp_ms": millis(iso).to_string(),
        "text_body": text, "content": content,
        "reactions": []
    })
}

fn reel(id: &str, sender: &str, iso: &str, url: &str) -> Value {
    node(
        id,
        sender,
        iso,
        json!({"__typename":"SlideMessageXMAContent","xma":{"target_url":url}}),
        None,
    )
}

fn text(id: &str, sender: &str, iso: &str, body: &str) -> Value {
    node(
        id,
        sender,
        iso,
        json!({"__typename":"SlideMessageText","text_body":body}),
        Some(body),
    )
}

fn thread(id: &str, name: &str, is_group: bool, nodes: Vec<Value>) -> Value {
    json!({"data":{"get_slide_thread_nullable":{"as_ig_direct_thread":{
        "id":id, "is_group":is_group, "thread_title":name,
        "users":[{"username":"friend.demo","full_name":name}],
        "viewer":{"id":"viewer-graphql","interop_messaging_user_fbid":"owner-demo"},
        "slide_messages":{"edges":nodes.into_iter().map(|node| json!({"node":node})).collect::<Vec<_>>()}
    }}}})
}

fn har(pages: Vec<Value>) -> Vec<u8> {
    let entries = pages
        .into_iter()
        .map(|body| {
            json!({
                "_resourceType":"xhr",
                "request":{"url":"https://www.instagram.com/api/graphql"},
                "response":{"content":{"text":body.to_string()}}
            })
        })
        .collect::<Vec<_>>();
    serde_json::to_vec(&json!({"log":{"entries":entries}})).unwrap()
}

fn parse(pages: Vec<Value>) -> instanal_core::archive::Archive {
    parse_har(BufReader::new(har(pages).as_slice())).unwrap()
}

#[test]
fn normalizes_threads_and_separates_message_kinds() {
    let archive = parse(vec![thread(
        "t1",
        "Друг",
        false,
        vec![
            reel(
                "m1",
                "friend",
                "2026-06-10T10:00:00Z",
                "https://www.instagram.com/reel/AAA/?igsh=x",
            ),
            reel(
                "m2",
                "owner-demo",
                "2026-10-10T10:00:00Z",
                "https://www.instagram.com/reels/BBB",
            ),
            reel(
                "m3",
                "friend",
                "2026-11-10T10:00:00Z",
                "https://www.instagram.com/p/POST",
            ),
            text("m4", "owner-demo", "2026-11-11T10:00:00Z", "привет"),
            node(
                "m5",
                "friend",
                "2026-11-12T10:00:00Z",
                json!({"__typename":"SlideMessageAdminText"}),
                None,
            ),
        ],
    )]);
    let conversation = &archive.conversations["t1"];
    assert_eq!(conversation.info.name, "Друг");
    assert_eq!(conversation.info.username.as_deref(), Some("friend.demo"));
    assert_eq!(conversation.info.owner_id.as_deref(), Some("owner-demo"));
    let kinds = conversation
        .messages
        .values()
        .map(|m| m.kind)
        .collect::<Vec<_>>();
    assert_eq!(
        kinds,
        vec![
            MessageKind::Reel,
            MessageKind::Reel,
            MessageKind::Share,
            MessageKind::Text,
            MessageKind::System
        ]
    );
    assert_eq!(
        conversation.messages["m1"].shared_url.as_deref(),
        Some("https://www.instagram.com/reel/AAA/")
    );
    assert_eq!(conversation.messages["m3"].kind, MessageKind::Share);
}

#[test]
fn overlapping_pages_merge_without_erasing_known_fields() {
    let archive = parse(vec![thread(
        "t1",
        "Друг",
        false,
        vec![
            reel(
                "m1",
                "friend",
                "2026-06-10T10:00:00Z",
                "https://www.instagram.com/reel/AAA",
            ),
            json!({"id":"m1","sender_fbid":"friend","timestamp_ms":"1781162400000","content":{"__typename":"SlideMessageXMAContent"}}),
        ],
    )]);
    let message = &archive.conversations["t1"].messages["m1"];
    assert_eq!(message.kind, MessageKind::Reel);
    assert_eq!(
        message.shared_url.as_deref(),
        Some("https://www.instagram.com/reel/AAA")
    );
    assert_eq!(archive.duplicate_records, 1);
}

#[test]
fn rejects_invalid_nodes_but_keeps_valid_ones() {
    let archive = parse(vec![thread(
        "t1",
        "Друг",
        false,
        vec![
            json!({"id":"","sender_fbid":"friend","timestamp_ms":"1"}),
            json!({"id":"bad-time","sender_fbid":"friend","timestamp_ms":"not-a-number"}),
            text("ok", "friend", "2026-06-10T10:00:00Z", "exists"),
        ],
    )]);
    assert_eq!(archive.rejected_records, 2);
    assert_eq!(archive.conversations["t1"].messages.len(), 1);
}

#[test]
fn metrics_use_only_reels_from_the_requested_period_and_conversation() {
    let archive = parse(vec![
        thread(
            "t1",
            "Друг",
            false,
            vec![
                reel(
                    "m1",
                    "friend",
                    "2026-06-10T10:00:00Z",
                    "https://www.instagram.com/reel/AAA",
                ),
                reel(
                    "m2",
                    "owner-demo",
                    "2026-10-10T10:00:00Z",
                    "https://www.instagram.com/reel/BBB",
                ),
                reel(
                    "m3",
                    "friend",
                    "2026-11-10T10:00:00Z",
                    "https://www.instagram.com/reel/CCC",
                ),
                text("m4", "owner-demo", "2026-11-11T10:00:00Z", "привет"),
            ],
        ),
        thread(
            "t2",
            "Другой",
            false,
            vec![reel(
                "x1",
                "owner-demo",
                "2026-11-12T10:00:00Z",
                "https://www.instagram.com/reel/DDD",
            )],
        ),
    ]);
    let mut store = Store::in_memory().unwrap();
    store
        .import(&archive, &["t1".to_owned(), "t2".to_owned()])
        .unwrap();
    let all = store
        .dashboard("t1", Period::All, "UTC", Granularity::Month)
        .unwrap();
    assert_eq!(all.totals.total, 3);
    assert_eq!(all.totals.sent, 1);
    assert_eq!(all.totals.received, 2);
    assert_eq!(all.records, 4);
    assert_eq!(all.text_messages, 1);
    let last3 = store
        .dashboard("t1", Period::Last3, "UTC", Granularity::Month)
        .unwrap();
    assert_eq!(last3.totals.total, 2);
    assert_eq!(last3.activity.len(), 2);
    assert_eq!(last3.activity[0].bucket, "2026-10");
    assert_eq!(
        store
            .dashboard("t2", Period::All, "UTC", Granularity::Month)
            .unwrap()
            .totals
            .total,
        1
    );
}

#[test]
fn stores_participant_aliases_for_group_messages() {
    let page = json!({"data":{"get_slide_thread_nullable":{"as_ig_direct_thread":{
        "id":"tg","is_group":true,"thread_title":"Группа",
        "viewer":{"interop_messaging_user_fbid":"owner-demo"},
        "users":[
            {"interop_messaging_user_fbid":"sender-1","id":"1","full_name":"Аня"},
            {"interop_messaging_user_fbid":"sender-2","id":"2","full_name":"Борис"}
        ],
        "slide_messages":{"edges":[{"node":{
            "id":"m1","sender_fbid":"sender-1","timestamp_ms":"1781162400000",
            "content":{"__typename":"SlideMessageText","text_body":"привет"}
        }}]}
    }}}});
    let archive = parse(vec![page]);
    let info = &archive.conversations["tg"].info;
    assert_eq!(
        info.participants.get("sender-1").map(String::as_str),
        Some("Аня")
    );
    assert_eq!(
        info.participants.get("sender-2").map(String::as_str),
        Some("Борис")
    );
    assert_eq!(
        info.participants.get("2").map(String::as_str),
        Some("Борис")
    );
}

#[test]
fn keeps_sender_display_name_for_group_chats() {
    let archive = parse(vec![thread(
        "t1",
        "Группа",
        true,
        vec![json!({
            "id":"m1","sender_fbid":"friend","timestamp_ms":"1781162400000",
            "content":{"__typename":"SlideMessageText","text_body":"привет"},
            "sender":{"name":"Отображаемое имя","user_dict":{"username":"friend.demo","full_name":"Полное имя"}}
        })],
    )]);
    assert_eq!(
        archive.conversations["t1"].messages["m1"]
            .sender_name
            .as_deref(),
        Some("Полное имя")
    );
}

#[test]
fn totals_include_reactions_from_each_side() {
    let with_reactions = json!({
        "id":"m2","sender_fbid":"owner-demo","timestamp_ms":millis("2026-10-10T10:00:00Z").to_string(),
        "content":{"__typename":"SlideMessageXMAContent","xma":{"target_url":"https://www.instagram.com/reel/BBB"}},
        "reactions":[
            {"sender_fbid":"friend","reaction":"❤","reaction_timestamp_ms":"1"},
            {"sender_fbid":"owner-demo","reaction":"🔥","reaction_timestamp_ms":"2"}
        ]
    });
    let archive = parse(vec![thread("t1", "Друг", false, vec![with_reactions])]);
    let mut store = Store::in_memory().unwrap();
    store.import(&archive, &["t1".to_owned()]).unwrap();
    let dashboard = store
        .dashboard("t1", Period::All, "UTC", Granularity::Month)
        .unwrap();
    assert_eq!(dashboard.totals.reactions_by_me, 1);
    assert_eq!(dashboard.totals.reactions_by_friend, 1);
    assert_eq!(dashboard.totals.reaction_rate, Some(1.0));
    assert_eq!(dashboard.activity[0].messages, 1);
}

#[test]
fn deletion_removes_only_the_selected_conversation() {
    let archive = parse(vec![
        thread(
            "t1",
            "Первый",
            false,
            vec![text("m1", "friend", "2026-06-10T10:00:00Z", "one")],
        ),
        thread(
            "t2",
            "Второй",
            false,
            vec![text("x1", "friend", "2026-06-10T10:00:00Z", "two")],
        ),
    ]);
    let mut store = Store::in_memory().unwrap();
    store
        .import(&archive, &["t1".to_owned(), "t2".to_owned()])
        .unwrap();
    store.delete_conversation("t1").unwrap();
    let conversations = store.conversations().unwrap();
    assert_eq!(conversations.len(), 1);
    assert_eq!(conversations[0].info.id, "t2");
    assert_eq!(store.message_page("t2", 1, 25).unwrap().total, 1);
    assert!(matches!(
        store.delete_conversation("t1"),
        Err(StoreError::InvalidSelection)
    ));
}

#[test]
fn month_buckets_follow_the_selected_timezone() {
    let archive = parse(vec![thread(
        "t1",
        "Друг",
        false,
        vec![text(
            "m1",
            "friend",
            "2026-09-30T23:30:00Z",
            "near midnight",
        )],
    )]);
    let mut store = Store::in_memory().unwrap();
    store.import(&archive, &["t1".to_owned()]).unwrap();
    let utc = store
        .dashboard("t1", Period::All, "UTC", Granularity::Month)
        .unwrap();
    assert_eq!(utc.activity[0].bucket, "2026-09");
    let moscow = store
        .dashboard("t1", Period::All, "Europe/Moscow", Granularity::Month)
        .unwrap();
    assert_eq!(moscow.activity[0].bucket, "2026-10");
    assert!(matches!(
        store.dashboard("t1", Period::All, "Not/AZone", Granularity::Month),
        Err(StoreError::InvalidTimezone)
    ));
}

#[test]
fn import_history_records_counts_per_import() {
    let archive = parse(vec![thread(
        "t1",
        "Друг",
        false,
        vec![text("m1", "friend", "2026-06-10T10:00:00Z", "one")],
    )]);
    let mut store = Store::in_memory().unwrap();
    store.import(&archive, &["t1".to_owned()]).unwrap();
    store.import(&archive, &["t1".to_owned()]).unwrap();
    let history = store.import_history("t1").unwrap();
    assert_eq!(history.len(), 2);
    assert_eq!(history[0].added, 0);
    assert_eq!(history[0].unchanged, 1);
    assert_eq!(history[1].added, 1);
}

#[test]
fn comparison_keeps_each_conversation_independent() {
    let archive = parse(vec![
        thread(
            "t1",
            "Первый",
            false,
            vec![
                reel(
                    "m1",
                    "friend",
                    "2026-06-10T10:00:00Z",
                    "https://www.instagram.com/reel/AAA",
                ),
                reel(
                    "m2",
                    "owner-demo",
                    "2026-06-11T10:00:00Z",
                    "https://www.instagram.com/reel/BBB",
                ),
            ],
        ),
        thread(
            "t2",
            "Второй",
            false,
            vec![reel(
                "x1",
                "friend",
                "2026-06-10T10:00:00Z",
                "https://www.instagram.com/reel/CCC",
            )],
        ),
    ]);
    let mut store = Store::in_memory().unwrap();
    store
        .import(&archive, &["t1".to_owned(), "t2".to_owned()])
        .unwrap();
    let entries = store
        .comparison(
            &["t1".to_owned(), "t2".to_owned()],
            Period::All,
            "UTC",
            Granularity::Month,
        )
        .unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].name, "Первый");
    assert_eq!(entries[0].dashboard.totals.total, 2);
    assert_eq!(entries[1].name, "Второй");
    assert_eq!(entries[1].dashboard.totals.total, 1);
    assert!(matches!(
        store.comparison(
            &["missing".to_owned()],
            Period::All,
            "UTC",
            Granularity::Month
        ),
        Err(StoreError::InvalidSelection)
    ));
}

#[test]
fn repeated_import_is_idempotent_and_does_not_delete_metadata() {
    let archive = parse(vec![thread(
        "t1",
        "Друг",
        false,
        vec![reel(
            "m1",
            "friend",
            "2026-06-10T10:00:00Z",
            "https://www.instagram.com/reel/AAA",
        )],
    )]);
    let mut store = Store::in_memory().unwrap();
    let first = store.import(&archive, &["t1".to_owned()]).unwrap();
    assert_eq!(first.added, 1);
    let second = store.import(&archive, &["t1".to_owned()]).unwrap();
    assert_eq!(second.unchanged, 1);
    assert_eq!(
        store
            .dashboard("t1", Period::All, "UTC", Granularity::Month)
            .unwrap()
            .records,
        1
    );
}

#[test]
fn refuses_unknown_or_empty_selection_without_writing() {
    let archive = parse(vec![thread("t1", "Друг", false, vec![])]);
    let mut store = Store::in_memory().unwrap();
    assert!(matches!(
        store.import(&archive, &["missing".to_owned()]),
        Err(StoreError::InvalidSelection)
    ));
    assert!(store.conversations().unwrap().is_empty());
}

#[test]
fn message_pagination_is_bounded_and_clamped() {
    let mut nodes = Vec::new();
    for index in 0..60 {
        nodes.push(text(
            &format!("m{index:02}"),
            "friend",
            "2026-06-10T10:00:00Z",
            &format!("row {index}"),
        ));
    }
    let archive = parse(vec![thread("t1", "Друг", false, nodes)]);
    let mut store = Store::in_memory().unwrap();
    store.import(&archive, &["t1".to_owned()]).unwrap();
    let first = store.message_page("t1", 1, 25).unwrap();
    assert_eq!(first.total, 60);
    assert_eq!(first.rows.len(), 25);
    let last = store.message_page("t1", 9, 25).unwrap();
    assert_eq!(last.page, 3);
    assert_eq!(last.rows.len(), 10);
    assert_eq!(
        store.message_page("t1", 1, 101).unwrap_err(),
        StoreError::InvalidPage
    );
}
