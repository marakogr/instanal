use std::collections::BTreeMap;
use std::path::Path;

use instanal_core::archive::{Archive, Conversation, ConversationInfo, Message, MessageKind};
use instanal_core::store::{
    NewReelAnalysis, NewReelContent, NewReelRun, ReelRunUpdate, ReelSemanticQuery, ReelStatus,
    Store,
};

const CHAT: &str = "chat-1";

fn reel_message(id: &str, timestamp_ms: i64, code: &str) -> (String, Message) {
    (
        id.to_owned(),
        Message {
            id: id.to_owned(),
            sender_id: "friend".into(),
            sender_name: Some("Nick".into()),
            timestamp_ms,
            text: None,
            kind: MessageKind::Reel,
            shared_url: Some(format!("https://www.instagram.com/reel/{code}/")),
            reactions: Vec::new(),
            reply_to_id: None,
        },
    )
}

fn text_message(id: &str, timestamp_ms: i64) -> (String, Message) {
    (
        id.to_owned(),
        Message {
            id: id.to_owned(),
            sender_id: "friend".into(),
            sender_name: Some("Nick".into()),
            timestamp_ms,
            text: Some("привет".into()),
            kind: MessageKind::Text,
            shared_url: None,
            reactions: Vec::new(),
            reply_to_id: None,
        },
    )
}

fn conversation(id: &str, messages: Vec<(String, Message)>) -> (String, Conversation) {
    (
        id.to_owned(),
        Conversation {
            info: ConversationInfo {
                id: id.to_owned(),
                name: "Nick".into(),
                username: Some("nick".into()),
                owner_id: Some("me".into()),
                is_group: Some(false),
                participants: BTreeMap::new(),
            },
            messages: messages.into_iter().collect(),
        },
    )
}

fn store_with(chats: Vec<(String, Conversation)>) -> Store {
    let mut archive = Archive::default();
    for (id, chat) in chats {
        archive.conversations.insert(id, chat);
    }
    let ids: Vec<String> = archive.conversations.keys().cloned().collect();
    let mut store = Store::in_memory().unwrap();
    store.import(&archive, &ids).unwrap();
    store
}

fn save_content(store: &mut Store, code: &str, transcript: Option<&str>, status: ReelStatus) {
    let tags = vec!["#мем".to_owned()];
    store
        .save_reel_content(NewReelContent {
            code,
            author: Some("author"),
            caption: Some("подпись"),
            hashtags: &tags,
            likes: Some(10),
            comments: Some(2),
            posted_at_ms: Some(1_700_000_000_000),
            duration_ms: Some(45_000),
            has_audio: status != ReelStatus::NoAudio,
            transcript,
            transcript_lang: Some("ru"),
            asr_seconds: Some(10.0),
            status,
        })
        .unwrap();
}

fn save_analysis(store: &mut Store, code: &str, topic: &str, cost: f64) {
    let secondary = vec!["юмор_скетч".to_owned()];
    let flags = vec!["мат".to_owned()];
    store
        .save_reel_analysis(NewReelAnalysis {
            code,
            topic: Some(topic),
            topics_secondary: &secondary,
            format: Some("скетч"),
            tone: Some("юмор"),
            summary: Some("кратко"),
            hypothesis: Some("гипотеза"),
            confidence: Some(0.8),
            flags: &flags,
            status: "ok",
            provider: Some("deepseek"),
            model: Some("deepseek-flash"),
            prompt_version: Some(1),
            frames_used: Some(11),
            input_tokens: 1200,
            output_tokens: 240,
            cost_usd: cost,
        })
        .unwrap();
}

#[test]
fn content_roundtrips_and_upsert_keeps_the_transcript() {
    let mut store = Store::in_memory().unwrap();
    save_content(&mut store, "AAA", Some("привет"), ReelStatus::Ok);

    let saved = store.reel_content("AAA").unwrap().unwrap();
    assert_eq!(saved.transcript.as_deref(), Some("привет"));
    assert_eq!(saved.hashtags, vec!["#мем".to_owned()]);
    assert!(saved.has_audio);
    assert_eq!(saved.duration_ms, Some(45_000));

    save_content(&mut store, "AAA", None, ReelStatus::NoAudio);
    let again = store.reel_content("AAA").unwrap().unwrap();
    assert_eq!(again.transcript.as_deref(), Some("привет"));
    assert_eq!(again.status, ReelStatus::NoAudio);
    assert!(!again.has_audio);
}

fn content_with<'a>(
    code: &'a str,
    transcript: Option<&'a str>,
    tags: &'a [String],
) -> NewReelContent<'a> {
    NewReelContent {
        code,
        author: None,
        caption: None,
        hashtags: tags,
        likes: None,
        comments: None,
        posted_at_ms: None,
        duration_ms: None,
        has_audio: true,
        transcript,
        transcript_lang: None,
        asr_seconds: None,
        status: ReelStatus::Ok,
    }
}

fn analysis_with<'a>(
    confidence: Option<f64>,
    status: &'a str,
    cost: f64,
    empty: &'a [String],
) -> NewReelAnalysis<'a> {
    NewReelAnalysis {
        code: "AAA",
        topic: Some("мем"),
        topics_secondary: empty,
        format: None,
        tone: None,
        summary: None,
        hypothesis: None,
        confidence,
        flags: empty,
        status,
        provider: None,
        model: None,
        prompt_version: None,
        frames_used: None,
        input_tokens: 10,
        output_tokens: 5,
        cost_usd: cost,
    }
}

#[test]
fn malformed_reel_input_is_rejected() {
    let mut store = Store::in_memory().unwrap();
    let tags: Vec<String> = Vec::new();
    let long = "я".repeat(40_001);

    assert!(
        store
            .save_reel_content(content_with("bad code!", None, &tags))
            .is_err()
    );
    assert!(
        store
            .save_reel_content(content_with("AAA", Some(long.as_str()), &tags))
            .is_err()
    );
    assert!(store.reel_content("AAA").unwrap().is_none());
}

#[test]
fn reanalysis_replaces_the_classification_and_its_cost() {
    let mut store = Store::in_memory().unwrap();
    save_content(&mut store, "AAA", Some("текст"), ReelStatus::Ok);
    save_analysis(&mut store, "AAA", "мем", 0.0003);

    let first = store.reel_analysis("AAA").unwrap().unwrap();
    assert_eq!(first.topic.as_deref(), Some("мем"));
    assert_eq!(first.frames_used, Some(11));
    assert_eq!(first.input_tokens, 1200);

    save_analysis(&mut store, "AAA", "спорт", 0.0005);
    let second = store.reel_analysis("AAA").unwrap().unwrap();
    assert_eq!(second.topic.as_deref(), Some("спорт"));
    assert!((second.cost_usd - 0.0005).abs() < 1e-9);
    assert_eq!(second.topics_secondary, vec!["юмор_скетч".to_owned()]);

    // the reel content is untouched by re-analysis
    assert_eq!(
        store
            .reel_content("AAA")
            .unwrap()
            .unwrap()
            .transcript
            .as_deref(),
        Some("текст")
    );
}

#[test]
fn invalid_analysis_is_rejected() {
    let mut store = Store::in_memory().unwrap();
    save_content(&mut store, "AAA", None, ReelStatus::Ok);
    let empty: Vec<String> = Vec::new();

    assert!(
        store
            .save_reel_analysis(analysis_with(Some(1.5), "ok", 0.001, &empty))
            .is_err()
    );
    assert!(
        store
            .save_reel_analysis(analysis_with(Some(0.5), "угадал", 0.001, &empty))
            .is_err()
    );
    assert!(
        store
            .save_reel_analysis(analysis_with(Some(0.5), "ok", -1.0, &empty))
            .is_err()
    );
    assert!(
        store
            .save_reel_analysis(analysis_with(Some(0.5), "ok", 0.001, &empty))
            .is_ok()
    );
}

#[test]
fn runs_record_their_lifecycle() {
    let mut store = Store::in_memory().unwrap();
    let id = store
        .start_reel_run(NewReelRun {
            conversation_id: CHAT,
            scope: "period",
            from_ms: Some(0),
            to_ms: Some(1_000),
            limit_n: None,
        })
        .unwrap();
    store
        .finish_reel_run(
            id,
            ReelRunUpdate {
                ok: 3,
                failed: 1,
                unavailable: 1,
                skipped: 2,
                input_tokens: 100,
                output_tokens: 50,
                cost_usd: 0.01,
                stop_reason: Some("complete"),
            },
        )
        .unwrap();

    let runs = store.reel_runs(Some(CHAT), 10).unwrap();
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0].ok, 3);
    assert_eq!(runs[0].cost_usd, 0.01);
    assert_eq!(runs[0].stop_reason.as_deref(), Some("complete"));
    assert!(runs[0].finished_at_ms.is_some());
    assert!(store.reel_runs(Some("other"), 10).unwrap().is_empty());

    assert!(
        store
            .start_reel_run(NewReelRun {
                conversation_id: CHAT,
                scope: "угадай",
                from_ms: None,
                to_ms: None,
                limit_n: None,
            })
            .is_err()
    );
    assert!(
        store
            .finish_reel_run(999, ReelRunUpdate::default())
            .is_err()
    );
}

#[test]
fn reel_codes_dedupe_and_follow_the_period() {
    let store = store_with(vec![conversation(
        CHAT,
        vec![
            reel_message("m1", 1_000, "AAA"),
            reel_message("m2", 2_000, "BBB"),
            reel_message("m3", 3_000, "AAA"),
            text_message("m4", 4_000),
        ],
    )]);

    assert_eq!(
        store.reel_codes_in_period(CHAT, 0, 5_000).unwrap(),
        vec!["AAA".to_owned(), "BBB".to_owned()]
    );
    assert_eq!(
        store.reel_codes_in_period(CHAT, 0, 1_500).unwrap(),
        vec!["AAA".to_owned()]
    );
    assert!(store.reel_codes_in_period(CHAT, 5_000, 0).is_err());
}

#[test]
fn topic_counts_weight_repeats_and_stay_inside_the_conversation() {
    let mut store = store_with(vec![
        conversation(
            CHAT,
            vec![
                reel_message("m1", 1_000, "AAA"),
                reel_message("m2", 2_000, "BBB"),
                reel_message("m3", 3_000, "AAA"),
            ],
        ),
        conversation("chat-2", vec![reel_message("n1", 1_500, "AAA")]),
    ]);

    save_content(&mut store, "AAA", None, ReelStatus::Ok);
    save_content(&mut store, "BBB", None, ReelStatus::Ok);
    save_analysis(&mut store, "AAA", "мем", 0.0003);
    save_analysis(&mut store, "BBB", "спорт", 0.0003);

    let counts = store.reel_topic_counts(CHAT, 0, 5_000).unwrap();
    assert_eq!(
        counts,
        vec![
            instanal_core::store::ReelTopicCount {
                topic: "мем".into(),
                reels: 2
            },
            instanal_core::store::ReelTopicCount {
                topic: "спорт".into(),
                reels: 1
            },
        ]
    );

    // A reel without a topic is not invented into the distribution.
    let empty = store.reel_topic_counts(CHAT, 3_500, 5_000).unwrap();
    assert!(empty.is_empty());
}

#[test]
fn reel_codes_ignore_foreign_hosts_and_broken_links() {
    assert_eq!(
        instanal_core::store::reel_code("https://www.instagram.com/reel/AbC-1_2/"),
        Some("AbC-1_2".to_owned())
    );
    assert_eq!(
        instanal_core::store::reel_code("http://instagram.com/reel/AAA/"),
        None
    );
    assert_eq!(
        instanal_core::store::reel_code("https://example.com/reel/AAA/"),
        None
    );
    assert_eq!(
        instanal_core::store::reel_code("https://www.instagram.com/reel/"),
        None
    );
}

#[test]
fn scope_keeps_only_reels_that_still_need_work() {
    let mut store = store_with(vec![conversation(
        CHAT,
        vec![
            reel_message("m1", 1_000, "AAA"),
            reel_message("m2", 2_000, "BBB"),
            reel_message("m3", 3_000, "CCC"),
        ],
    )]);

    save_content(&mut store, "AAA", None, ReelStatus::Ok);
    save_analysis(&mut store, "AAA", "мем", 0.0003);
    save_content(&mut store, "BBB", None, ReelStatus::Ok);
    save_analysis(&mut store, "BBB", "спорт", 0.0003);
    // CCC has no analysis at all.

    let all = store
        .reel_scope_codes(CHAT, 0, 5_000, "period", None)
        .unwrap();
    assert_eq!(all, vec!["CCC", "BBB", "AAA"]);

    let last_two = store
        .reel_scope_codes(CHAT, 0, 5_000, "last", Some(2))
        .unwrap();
    assert_eq!(last_two, vec!["CCC", "BBB"]);

    let new = store.reel_scope_codes(CHAT, 0, 5_000, "new", None).unwrap();
    assert_eq!(new, vec!["CCC"]);

    // Only a failed row is reopened by the unclassified scope.
    let empty: Vec<String> = Vec::new();
    store
        .save_reel_analysis(NewReelAnalysis {
            code: "BBB",
            topic: None,
            topics_secondary: &empty,
            format: None,
            tone: None,
            summary: None,
            hypothesis: None,
            confidence: Some(0.1),
            flags: &empty,
            status: "error",
            provider: None,
            model: None,
            prompt_version: None,
            frames_used: None,
            input_tokens: 10,
            output_tokens: 5,
            cost_usd: 0.0001,
        })
        .unwrap();
    let unclassified = store
        .reel_scope_codes(CHAT, 0, 5_000, "unclassified", None)
        .unwrap();
    assert_eq!(unclassified, vec!["CCC", "BBB"]);

    assert!(
        store
            .reel_scope_codes(CHAT, 0, 5_000, "угадай", None)
            .is_err()
    );
}

#[test]
fn scope_plan_skips_classified_and_unavailable_reels_without_payment() {
    let mut store = store_with(vec![conversation(
        CHAT,
        vec![
            reel_message("m1", 1_000, "AAA"),
            reel_message("m2", 2_000, "BBB"),
            reel_message("m3", 3_000, "CCC"),
            reel_message("m4", 4_000, "DDD"),
        ],
    )]);
    save_content(&mut store, "AAA", Some("текст"), ReelStatus::Ok);
    save_analysis(&mut store, "AAA", "мем", 0.0003);
    save_content(&mut store, "BBB", Some("текст"), ReelStatus::Ok);
    let empty: Vec<String> = Vec::new();
    store
        .save_reel_analysis(NewReelAnalysis {
            code: "BBB",
            topic: None,
            topics_secondary: &empty,
            format: None,
            tone: None,
            summary: None,
            hypothesis: None,
            confidence: Some(0.1),
            flags: &empty,
            status: "error",
            provider: None,
            model: None,
            prompt_version: None,
            frames_used: None,
            input_tokens: 10,
            output_tokens: 5,
            cost_usd: 0.0001,
        })
        .unwrap();
    save_content(&mut store, "CCC", None, ReelStatus::Unavailable);
    // DDD has never been analyzed.

    let plan = store
        .reel_scope_plan(CHAT, 0, 5_000, "period", None)
        .unwrap();
    assert_eq!(plan.codes, vec!["DDD".to_owned(), "BBB".to_owned()]);
    assert_eq!(plan.counts.total, 4);
    assert_eq!(plan.counts.already_processed, 2);
    assert_eq!(plan.counts.retry, 1);
    assert_eq!(plan.counts.pending(), 2);

    let estimate = store.reel_estimate_plan(CHAT, &plan, 500, 0.5).unwrap();
    assert_eq!(estimate.reels, 2);
    assert_eq!(estimate.total_reels, 4);
    assert_eq!(estimate.already_processed, 2);
    assert_eq!(estimate.pending_reels, 2);
    assert_eq!(estimate.retry_reels, 1);
    assert!(!estimate.limited);
    assert!((estimate.expected_cost_usd - 0.0006).abs() < 1e-12);

    let limited = store.reel_estimate_plan(CHAT, &plan, 1, 0.5).unwrap();
    assert_eq!(limited.reels, 1);
    assert!(limited.limited);
    assert!((limited.expected_cost_usd - 0.0003).abs() < 1e-12);

    let new = store.reel_scope_plan(CHAT, 0, 5_000, "new", None).unwrap();
    assert_eq!(new.codes, vec!["DDD".to_owned()]);
    let unclassified = store
        .reel_scope_plan(CHAT, 0, 5_000, "unclassified", None)
        .unwrap();
    assert_eq!(unclassified.codes, vec!["DDD".to_owned(), "BBB".to_owned()]);
}

#[test]
fn scope_plan_prioritizes_fresh_reels_over_error_retries() {
    let mut store = store_with(vec![conversation(
        CHAT,
        vec![
            reel_message("m1", 1_000, "OLD"),
            reel_message("m2", 2_000, "NEW"),
            reel_message("m3", 3_000, "ERR"),
        ],
    )]);
    save_content(&mut store, "ERR", None, ReelStatus::Error);
    save_content(&mut store, "OLD", Some("текст"), ReelStatus::Ok);
    save_analysis(&mut store, "OLD", "мем", 0.0003);
    // NEW has not been processed; ERR is an older failed retry.
    let plan = store
        .reel_scope_plan(CHAT, 0, 5_000, "period", None)
        .unwrap();
    assert_eq!(plan.codes, vec!["NEW".to_owned(), "ERR".to_owned()]);
    assert_eq!(plan.counts.retry, 1);
    assert_eq!(plan.counts.already_processed, 1);
    assert_eq!(plan.counts.pending(), 2);
}

#[test]
fn estimate_uses_history_or_the_measured_defaults() {
    let mut store = store_with(vec![conversation(
        CHAT,
        vec![
            reel_message("m1", 1_000, "AAA"),
            reel_message("m2", 2_000, "BBB"),
        ],
    )]);
    let codes = store
        .reel_scope_codes(CHAT, 0, 5_000, "period", None)
        .unwrap();
    assert_eq!(codes.len(), 2);

    let default = store.reel_estimate(CHAT, 2).unwrap();
    assert!(!default.from_history);
    assert!((default.expected_cost_usd - 0.0006).abs() < 1e-12);
    assert!((default.expected_seconds - 74.0).abs() < 1e-9);

    let id = store
        .start_reel_run(NewReelRun {
            conversation_id: CHAT,
            scope: "period",
            from_ms: Some(0),
            to_ms: Some(5_000),
            limit_n: None,
        })
        .unwrap();
    store
        .finish_reel_run(
            id,
            ReelRunUpdate {
                ok: 10,
                cost_usd: 0.01,
                stop_reason: Some("complete"),
                ..ReelRunUpdate::default()
            },
        )
        .unwrap();
    let from_history = store.reel_estimate(CHAT, 100).unwrap();
    assert!(from_history.from_history);
    assert!((from_history.expected_cost_usd - 0.1).abs() < 1e-9);
    assert!(store.reel_run_average("other", 5).unwrap().is_none());
}

#[test]
fn entries_join_topics_with_share_times() {
    let mut store = store_with(vec![conversation(
        CHAT,
        vec![
            reel_message("m1", 1_000, "AAA"),
            reel_message("m2", 2_000, "BBB"),
            reel_message("m3", 3_000, "AAA"),
        ],
    )]);
    save_content(&mut store, "AAA", None, ReelStatus::Ok);
    save_analysis(&mut store, "AAA", "мем", 0.0003);

    let entries = store.reel_entries(CHAT, 0, 5_000, None, 10).unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].code, "AAA");
    assert_eq!(entries[0].shared_at_ms, 3_000);
    assert_eq!(entries[0].topic.as_deref(), Some("мем"));
    assert_eq!(entries[0].format.as_deref(), Some("скетч"));
    assert_eq!(entries[0].tone.as_deref(), Some("юмор"));
    assert_eq!(entries[0].hypothesis.as_deref(), Some("гипотеза"));
    assert_eq!(entries[0].confidence, Some(0.8));
    assert_eq!(entries[0].topics_secondary, vec!["юмор_скетч".to_owned()]);
    assert_eq!(entries[0].status, "ok");
    assert_eq!(entries[1].code, "BBB");
    assert_eq!(entries[1].topic, None);
    assert_eq!(entries[1].status, "pending");
    assert_eq!(entries[1].summary, None);

    let only_topic = store.reel_entries(CHAT, 0, 5_000, Some("мем"), 10).unwrap();
    assert_eq!(only_topic.len(), 1);
    assert_eq!(only_topic[0].code, "AAA");
    assert!(
        store
            .reel_entries(CHAT, 0, 5_000, Some("спорт"), 10)
            .unwrap()
            .is_empty()
    );
}

fn save_classification(
    store: &mut Store,
    code: &str,
    topic: Option<&str>,
    status: &str,
    summary: Option<&str>,
    hypothesis: Option<&str>,
    cost: f64,
) {
    let empty: Vec<String> = Vec::new();
    store
        .save_reel_analysis(NewReelAnalysis {
            code,
            topic,
            topics_secondary: &empty,
            format: Some("нарезка"),
            tone: Some("нейтральный"),
            summary,
            hypothesis,
            confidence: Some(0.9),
            flags: &empty,
            status,
            provider: Some("deepseek"),
            model: Some("deepseek-flash"),
            prompt_version: Some(1),
            frames_used: Some(6),
            input_tokens: 100,
            output_tokens: 20,
            cost_usd: cost,
        })
        .unwrap();
}

#[test]
fn insights_break_down_period_outcomes() {
    let mut store = store_with(vec![conversation(
        CHAT,
        vec![
            reel_message("m1", 1_000, "AAA"),
            reel_message("m2", 2_000, "BBB"),
            reel_message("m3", 3_000, "CCC"),
            reel_message("m4", 4_000, "DDD"),
            reel_message("m5", 5_000, "EEE"),
        ],
    )]);
    save_content(&mut store, "AAA", Some("текст"), ReelStatus::Ok);
    save_classification(
        &mut store,
        "AAA",
        Some("Животные"),
        "ok",
        Some("кот"),
        None,
        0.0003,
    );
    save_content(&mut store, "BBB", Some("текст"), ReelStatus::Ok);
    save_classification(&mut store, "BBB", None, "insufficient", None, None, 0.0002);
    save_content(&mut store, "CCC", None, ReelStatus::Error);
    save_content(&mut store, "DDD", None, ReelStatus::Unavailable);
    // EEE has no content or analysis row.

    let insights = store.reel_insights(CHAT, 0, 6_000).unwrap();
    assert_eq!(insights.total, 5);
    assert_eq!(insights.processed, 2);
    assert_eq!(insights.with_topic, 1);
    assert_eq!(insights.insufficient, 1);
    assert_eq!(insights.failed, 1);
    assert_eq!(insights.unavailable, 1);
    assert_eq!(insights.pending, 1);
    assert!((insights.cost_usd - 0.0005).abs() < 1e-12);

    let period = store.reel_insights(CHAT, 0, 2_500).unwrap();
    assert_eq!(period.total, 2);
    assert_eq!(period.processed, 2);
}

#[test]
fn reel_dashboard_builds_topics_months_and_response_from_messages() {
    let jan = chrono::DateTime::parse_from_rfc3339("2026-01-15T12:00:00Z")
        .unwrap()
        .timestamp_millis();
    let feb_a = chrono::DateTime::parse_from_rfc3339("2026-02-10T12:00:00Z")
        .unwrap()
        .timestamp_millis();
    let feb_b = chrono::DateTime::parse_from_rfc3339("2026-02-20T12:00:00Z")
        .unwrap()
        .timestamp_millis();
    let feb_c = chrono::DateTime::parse_from_rfc3339("2026-02-15T12:00:00Z")
        .unwrap()
        .timestamp_millis();

    let mut first = reel_message("m1", jan, "AAA");
    first.1.reactions = vec![instanal_core::archive::Reaction {
        sender_id: "me".into(),
        emoji: "❤️".into(),
        timestamp_ms: None,
    }];
    let reply_to_first = text_message("m2", jan + 1_000);
    let mut reply = reply_to_first;
    reply.1.sender_id = "me".into();
    reply.1.reply_to_id = Some("m1".into());

    let mut second = reel_message("m3", feb_a, "BBB");
    second.1.sender_id = "me".into();
    second.1.reactions = vec![instanal_core::archive::Reaction {
        sender_id: "friend".into(),
        emoji: "👍".into(),
        timestamp_ms: None,
    }];

    let third = reel_message("m4", feb_b, "CCC");
    let same_sender_reply = text_message("m5", feb_b + 1_000);
    let mut same_sender_reply = same_sender_reply;
    same_sender_reply.1.reply_to_id = Some("m4".into());

    let mut fourth = reel_message("m6", feb_c, "AAA");
    fourth.1.sender_id = "me".into();

    let mut store = store_with(vec![
        conversation(
            CHAT,
            vec![first, reply, second, third, same_sender_reply, fourth],
        ),
        conversation("chat-2", vec![reel_message("n1", jan, "AAA")]),
    ]);
    for code in ["AAA", "BBB", "CCC"] {
        save_content(&mut store, code, Some("текст"), ReelStatus::Ok);
    }
    save_classification(
        &mut store,
        "AAA",
        Some("животные"),
        "ok",
        Some("кот"),
        None,
        0.0001,
    );
    save_classification(
        &mut store,
        "BBB",
        Some("еда"),
        "ok",
        Some("ужин"),
        None,
        0.0002,
    );
    save_classification(
        &mut store,
        "CCC",
        Some("животные"),
        "ok",
        Some("пёс"),
        None,
        0.0003,
    );

    let dashboard = store.reel_dashboard(CHAT, 0, i64::MAX, "UTC").unwrap();
    assert_eq!(dashboard.insights.total, 3);
    assert_eq!(dashboard.insights.processed, 3);
    assert_eq!(
        dashboard.topic_share,
        vec![
            instanal_core::store::ReelShareCount {
                topic: "животные".into(),
                reels_count: 3,
            },
            instanal_core::store::ReelShareCount {
                topic: "еда".into(),
                reels_count: 1,
            },
        ]
    );
    assert_eq!(
        dashboard.topic_by_month,
        vec![
            instanal_core::store::ReelTopicMonth {
                month: "2026-01".into(),
                topic: "животные".into(),
                reels_count: 1,
            },
            instanal_core::store::ReelTopicMonth {
                month: "2026-02".into(),
                topic: "еда".into(),
                reels_count: 1,
            },
            instanal_core::store::ReelTopicMonth {
                month: "2026-02".into(),
                topic: "животные".into(),
                reels_count: 2,
            },
        ]
    );
    assert_eq!(
        dashboard.topic_by_week,
        vec![
            instanal_core::store::ReelTopicWeek {
                week: "2026-01-12".into(),
                topic: "животные".into(),
                reels_count: 1,
            },
            instanal_core::store::ReelTopicWeek {
                week: "2026-02-09".into(),
                topic: "еда".into(),
                reels_count: 1,
            },
            instanal_core::store::ReelTopicWeek {
                week: "2026-02-09".into(),
                topic: "животные".into(),
                reels_count: 1,
            },
            instanal_core::store::ReelTopicWeek {
                week: "2026-02-16".into(),
                topic: "животные".into(),
                reels_count: 1,
            },
        ]
    );
    assert_eq!(
        dashboard.topic_response,
        vec![
            instanal_core::store::ReelTopicResponse {
                topic: "еда".into(),
                sender: "you".into(),
                reels_count: 1,
                with_reaction: 1,
                with_reply: 0,
            },
            instanal_core::store::ReelTopicResponse {
                topic: "животные".into(),
                sender: "you".into(),
                reels_count: 1,
                with_reaction: 0,
                with_reply: 0,
            },
            instanal_core::store::ReelTopicResponse {
                topic: "животные".into(),
                sender: "friend".into(),
                reels_count: 2,
                with_reaction: 1,
                with_reply: 1,
            },
        ]
    );
    assert_eq!(
        instanal_core::store::humanize_topic("юмор_скетч"),
        "Юмор скетч"
    );

    use instanal_core::metrics::Period;
    let (from, through) = store
        .reel_bounds_for_period(
            CHAT,
            Period::Custom {
                from: chrono::NaiveDate::from_ymd_opt(2026, 1, 1).unwrap(),
                through: chrono::NaiveDate::from_ymd_opt(2026, 1, 2).unwrap(),
            },
            "UTC",
        )
        .unwrap();
    assert_eq!(
        from,
        chrono::DateTime::parse_from_rfc3339("2026-01-01T00:00:00Z")
            .unwrap()
            .timestamp_millis()
    );
    assert_eq!(
        through,
        chrono::DateTime::parse_from_rfc3339("2026-01-02T23:59:59.999Z")
            .unwrap()
            .timestamp_millis()
    );
}

#[test]
fn free_text_search_covers_caption_transcript_and_classification() {
    let mut store = store_with(vec![
        conversation(
            CHAT,
            vec![
                reel_message("m1", 1_000, "AAA"),
                reel_message("m2", 2_000, "BBB"),
                reel_message("m3", 3_000, "CCC"),
            ],
        ),
        conversation("chat-2", vec![reel_message("n1", 4_000, "DDD")]),
    ]);
    let tags: Vec<String> = Vec::new();
    store
        .save_reel_content(NewReelContent {
            code: "AAA",
            author: Some("demo_author"),
            caption: Some("Кот открывает дверь"),
            hashtags: &tags,
            likes: None,
            comments: None,
            posted_at_ms: None,
            duration_ms: None,
            has_audio: true,
            transcript: Some("Пушистый кот решил проверить шкаф"),
            transcript_lang: Some("ru"),
            asr_seconds: None,
            status: ReelStatus::Ok,
        })
        .unwrap();
    store
        .save_reel_content(NewReelContent {
            code: "BBB",
            author: None,
            caption: Some("Рецепт пасты"),
            hashtags: &tags,
            likes: None,
            comments: None,
            posted_at_ms: None,
            duration_ms: None,
            has_audio: true,
            transcript: Some("Быстрый ужин за пятнадцать минут"),
            transcript_lang: Some("ru"),
            asr_seconds: None,
            status: ReelStatus::Ok,
        })
        .unwrap();
    store
        .save_reel_content(NewReelContent {
            code: "CCC",
            author: None,
            caption: Some("Зимняя ёлка"),
            hashtags: &tags,
            likes: None,
            comments: None,
            posted_at_ms: None,
            duration_ms: None,
            has_audio: false,
            transcript: None,
            transcript_lang: None,
            asr_seconds: None,
            status: ReelStatus::NoAudio,
        })
        .unwrap();
    save_classification(
        &mut store,
        "AAA",
        Some("Животные"),
        "ok",
        Some("Кот и дверь"),
        Some("Показать кота"),
        0.0003,
    );
    save_classification(
        &mut store,
        "BBB",
        Some("Еда и рецепты"),
        "ok",
        Some("Паста за 15 минут"),
        Some("Приготовить ужин"),
        0.0003,
    );
    save_content(&mut store, "DDD", Some("кот"), ReelStatus::Ok);

    let found = store.reel_search(CHAT, 0, 5_000, "КОТ", 20).unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].code, "AAA");
    assert_eq!(found[0].author.as_deref(), Some("demo_author"));

    let multi = store.reel_search(CHAT, 0, 5_000, "паста ужин", 20).unwrap();
    assert_eq!(multi.len(), 1);
    assert_eq!(multi[0].code, "BBB");

    let transcript = store.reel_search(CHAT, 0, 5_000, "шкаф,", 20).unwrap();
    assert_eq!(transcript.len(), 1);
    assert_eq!(transcript[0].code, "AAA");

    let yo = store.reel_search(CHAT, 0, 5_000, "елка", 20).unwrap();
    assert_eq!(yo.len(), 1);
    assert_eq!(yo[0].code, "CCC");
    assert_eq!(yo[0].status, "pending");

    let topic = store.reel_search(CHAT, 0, 5_000, "животные", 20).unwrap();
    assert_eq!(topic[0].code, "AAA");

    let outside_period = store.reel_search(CHAT, 0, 1_500, "кот", 20).unwrap();
    assert_eq!(outside_period.len(), 1);
    let other_chat = store.reel_search("chat-2", 0, 5_000, "кот", 20).unwrap();
    assert_eq!(other_chat.len(), 1);
    assert_eq!(other_chat[0].code, "DDD");
    assert!(
        store
            .reel_search(CHAT, 0, 5_000, "   ", 20)
            .unwrap()
            .is_empty()
    );
}

#[test]
fn semantic_search_ranks_indexed_vectors_and_tracks_index_coverage() {
    let mut store = store_with(vec![
        conversation(
            CHAT,
            vec![
                reel_message("m1", 1_000, "AAA"),
                reel_message("m2", 2_000, "BBB"),
                reel_message("m3", 3_000, "CCC"),
            ],
        ),
        conversation("chat-2", vec![reel_message("m4", 1_500, "DDD")]),
    ]);
    for code in ["AAA", "BBB", "CCC", "DDD"] {
        save_content(&mut store, code, Some("текст"), ReelStatus::Ok);
        if code == "DDD" {
            let secondary = Vec::new();
            store
                .save_reel_analysis(NewReelAnalysis {
                    code,
                    topic: Some("тема"),
                    topics_secondary: &secondary,
                    format: None,
                    tone: None,
                    summary: None,
                    hypothesis: None,
                    confidence: None,
                    flags: &secondary,
                    status: "ok",
                    provider: None,
                    model: None,
                    prompt_version: None,
                    frames_used: None,
                    input_tokens: 0,
                    output_tokens: 0,
                    cost_usd: 0.0,
                })
                .unwrap();
        } else {
            save_analysis(&mut store, code, "тема", 0.0);
        }
    }
    let model = "test-model";
    assert_eq!(store.reel_vector_status(model).unwrap(), (0, 4));
    assert_eq!(
        store.reel_conversation_vector_status(CHAT, model).unwrap(),
        (0, 3)
    );
    assert_eq!(
        store
            .reel_conversation_vector_status("chat-2", model)
            .unwrap(),
        (0, 1)
    );
    assert_eq!(
        store
            .reel_index_texts_for_conversation("chat-2", model, 10)
            .unwrap()
            .into_iter()
            .map(|(code, _)| code)
            .collect::<Vec<_>>(),
        vec!["DDD".to_owned()]
    );
    let first_batch = store.reel_index_texts(model, 2).unwrap();
    assert_eq!(first_batch.len(), 2);
    assert!(first_batch.iter().all(|(_, text)| text.contains("Тема:")));

    store
        .save_reel_vector("AAA", model, &[1.0, 0.0, 0.0])
        .unwrap();
    store
        .save_reel_vector("BBB", model, &[0.0, 1.0, 0.0])
        .unwrap();
    store
        .save_reel_vector("CCC", model, &[0.707, 0.707, 0.0])
        .unwrap();
    assert_eq!(store.reel_vector_status(model).unwrap(), (3, 4));
    assert_eq!(
        store.reel_conversation_vector_status(CHAT, model).unwrap(),
        (3, 3)
    );
    assert_eq!(
        store
            .reel_conversation_vector_status("chat-2", model)
            .unwrap(),
        (0, 1)
    );
    assert_eq!(
        store.reel_vector("AAA", model).unwrap().unwrap(),
        vec![1.0, 0.0, 0.0]
    );
    assert!(store.reel_vector("AAA", "other-model").unwrap().is_none());
    assert!(store.save_reel_vector("AAA", model, &[f32::NAN]).is_err());
    assert_eq!(
        store
            .reel_index_texts(model, 10)
            .unwrap()
            .into_iter()
            .map(|(code, _)| code)
            .collect::<Vec<_>>(),
        vec!["DDD".to_owned()]
    );

    let query = [1.0f32, 0.0, 0.0];
    let semantic = |limit, min_score| ReelSemanticQuery {
        model,
        vector: &query,
        limit,
        min_score,
    };
    let hits = store
        .reel_search_semantic(CHAT, 0, 5_000, semantic(10, 0.5))
        .unwrap();
    assert_eq!(
        hits.iter()
            .map(|entry| entry.code.as_str())
            .collect::<Vec<_>>(),
        vec!["AAA", "CCC"]
    );
    let limited = store
        .reel_search_semantic(CHAT, 0, 5_000, semantic(1, 0.5))
        .unwrap();
    assert_eq!(limited.len(), 1);
    assert_eq!(limited[0].code, "AAA");
    let early = store
        .reel_search_semantic(CHAT, 0, 1_500, semantic(10, 0.5))
        .unwrap();
    assert_eq!(early.len(), 1);
    assert_eq!(early[0].code, "AAA");

    store
        .save_reel_vector("DDD", model, &[1.0, 0.0, 0.0])
        .unwrap();
    assert_eq!(store.reel_vector_status(model).unwrap(), (4, 4));
    assert_eq!(
        store
            .reel_conversation_vector_status("chat-2", model)
            .unwrap(),
        (1, 1)
    );
    assert!(
        store
            .reel_index_texts_for_conversation("chat-2", model, 10)
            .unwrap()
            .is_empty()
    );
    assert!(store.reel_index_texts(model, 10).unwrap().is_empty());
    let other_chat = store
        .reel_search_semantic("chat-2", 0, 5_000, semantic(10, 0.5))
        .unwrap();
    assert_eq!(other_chat.len(), 1);
    assert_eq!(other_chat[0].code, "DDD");

    save_analysis(&mut store, "AAA", "новая тема", 0.0);
    assert!(store.reel_vector("AAA", model).unwrap().is_none());
    assert_eq!(store.reel_vector_status(model).unwrap(), (3, 4));
    assert_eq!(
        store.reel_conversation_vector_status(CHAT, model).unwrap(),
        (2, 3)
    );
    assert_eq!(
        store
            .reel_index_texts_for_conversation(CHAT, model, 10)
            .unwrap()
            .into_iter()
            .map(|(code, _)| code)
            .collect::<Vec<_>>(),
        vec!["AAA".to_owned()]
    );
    assert_eq!(
        store
            .reel_index_texts(model, 10)
            .unwrap()
            .into_iter()
            .map(|(code, _)| code)
            .collect::<Vec<_>>(),
        vec!["AAA".to_owned()]
    );
}

#[test]
#[ignore = "requires INSTANAL_TEST_DB pointing to a copy of a real database"]
fn a_copy_of_a_real_database_migrates() {
    let path = std::env::var("INSTANAL_TEST_DB").expect("INSTANAL_TEST_DB");
    let store = Store::open(Path::new(&path)).expect("open the copy");
    let stats = store.stats().expect("stats");
    assert!(stats.messages > 0, "the copy must contain messages");
    // Only aggregates are printed: no names, texts or identifiers.
    println!(
        "conversations={} messages={} analyses={}",
        stats.conversations, stats.messages, stats.analyses
    );
}
