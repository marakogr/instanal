use instanal_core::store::{NewAnalysis, Store};

fn save(store: &mut Store, conversation: Option<&str>, kind: &str, body: &str) {
    let targets = conversation
        .map(|id| vec![id.to_owned()])
        .unwrap_or_default();
    store
        .save_analysis(NewAnalysis {
            kind,
            conversation_id: conversation,
            targets: &targets,
            mode: "detailed",
            period: r#""all""#,
            timezone: "UTC",
            granularity: r#""week""#,
            provider: "open_code_go",
            model: "deepseek-v4.1-flash",
            body,
        })
        .unwrap();
}

#[test]
fn analyses_are_saved_listed_and_deleted() {
    let mut store = Store::in_memory().unwrap();
    save(&mut store, Some("chat-1"), "conversation", "Первый разбор");
    save(&mut store, Some("chat-1"), "conversation", "Второй разбор");
    save(&mut store, None, "comparison", "Сравнение A и B");
    save(&mut store, Some("chat-2"), "conversation", "Чужой чат");

    let chat = store
        .analyses(Some("chat-1"), Some("conversation"))
        .unwrap();
    assert_eq!(chat.len(), 2);
    assert!(
        chat.iter()
            .all(|item| item.conversation_id.as_deref() == Some("chat-1"))
    );
    assert!(chat[0].characters > 0);
    assert_eq!(chat[0].provider, "open_code_go");

    let comparisons = store.analyses(None, Some("comparison")).unwrap();
    assert_eq!(comparisons.len(), 1);
    assert!(comparisons[0].conversation_id.is_none());

    let record = store.analysis(chat[0].id).unwrap();
    assert!(record.body.contains("разбор"));
    assert_eq!(record.targets, vec!["chat-1".to_owned()]);
    assert_eq!(record.mode, "detailed");
    assert_eq!(record.granularity, r#""week""#);

    store.delete_analysis(chat[0].id).unwrap();
    assert_eq!(store.analyses(Some("chat-1"), None).unwrap().len(), 1);
    assert!(store.analysis(chat[0].id).is_err());
}

#[test]
fn empty_and_oversized_analyses_are_rejected() {
    let mut store = Store::in_memory().unwrap();
    let targets: Vec<String> = Vec::new();
    assert!(
        store
            .save_analysis(NewAnalysis {
                kind: "conversation",
                conversation_id: Some("chat"),
                targets: &targets,
                mode: "brief",
                period: "all",
                timezone: "UTC",
                granularity: "week",
                provider: "p",
                model: "m",
                body: "   ",
            })
            .is_err()
    );
    assert!(
        store
            .save_analysis(NewAnalysis {
                kind: "unknown",
                conversation_id: None,
                targets: &targets,
                mode: "detailed",
                period: "all",
                timezone: "UTC",
                granularity: "week",
                provider: "p",
                model: "m",
                body: "ok",
            })
            .is_err()
    );
}
