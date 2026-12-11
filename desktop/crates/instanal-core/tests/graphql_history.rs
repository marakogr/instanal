use base64::{Engine, engine::general_purpose::STANDARD};
use instanal_core::har::{HarInspection, InspectionStatus, IssueCode, inspect_har};
use serde_json::{Value, json};

fn inspect(entries: Vec<Value>) -> HarInspection {
    let bytes = serde_json::to_vec(&json!({"log":{"entries":entries}})).unwrap();
    inspect_har(bytes.as_slice()).unwrap()
}

fn http_response(body: &str, encoding: Option<&str>) -> Value {
    let mut content = json!({"mimeType":"text/javascript", "text":body});
    if let Some(encoding) = encoding {
        content["encoding"] = json!(encoding);
    }
    json!({
        "_resourceType":"xhr",
        "request":{"url":"https://www.instagram.com/api/graphql"},
        "response":{"status":200,"content":content}
    })
}

fn page(thread_id: &str, root: &str, nodes: Vec<Value>, is_group: Option<bool>) -> Value {
    let mut thread = json!({
        "id":thread_id,
        "slide_messages":{"edges":nodes.into_iter().map(|node| json!({"node":node})).collect::<Vec<_>>(),
            "page_info":{"has_previous_page":true}}
    });
    if let Some(is_group) = is_group {
        thread["is_group"] = json!(is_group);
    }
    http_response(
        &json!({"data":{root:{"as_ig_direct_thread":thread}}}).to_string(),
        None,
    )
}

fn text(id: &str, body: &str) -> Value {
    json!({"id":id,"text_body":body,"content":{"__typename":"SlideMessageText","text_body":body}})
}

#[test]
fn discovers_graphql_history_with_text_instead_of_requiring_mqtt() {
    let report = inspect(vec![page(
        "synthetic-thread",
        "get_slide_thread_nullable",
        vec![text("m1", "synthetic text")],
        Some(false),
    )]);
    assert_eq!(report.status, InspectionStatus::MessageEventsFound);
    assert_eq!(report.websocket_entries, 0);
    assert_eq!(report.graphql.history_pages, 1);
    assert_eq!(report.graphql.unique_records, 1);
    assert_eq!(report.graphql.text_messages, 1);
    assert_eq!(report.graphql.records_with_text, 1);
    assert_eq!(report.graphql.direct_conversations, 1);
}

#[test]
fn joins_pagination_by_exact_thread_id_and_deduplicates_overlapping_pages() {
    let report = inspect(vec![
        page(
            "t1",
            "get_slide_thread_nullable",
            vec![text("m1", "one"), text("m2", "two")],
            Some(false),
        ),
        page(
            "t1",
            "fetch__SlideThread",
            vec![text("m2", "two"), text("m3", "three")],
            None,
        ),
        page(
            "t1",
            "get_slide_thread_nullable",
            vec![text("m1", "one"), text("m2", "two")],
            Some(false),
        ),
    ]);
    assert_eq!(report.graphql.history_pages, 3);
    assert_eq!(report.graphql.message_records, 6);
    assert_eq!(report.graphql.unique_records, 3);
    assert_eq!(report.graphql.duplicate_records, 3);
    assert_eq!(report.graphql.conversations, 1);
    assert_eq!(report.graphql.direct_conversations, 1);
}

#[test]
fn same_message_id_in_different_threads_is_not_merged() {
    let report = inspect(vec![
        page(
            "t1",
            "fetch__SlideThread",
            vec![text("m1", "one")],
            Some(false),
        ),
        page(
            "t10",
            "fetch__SlideThread",
            vec![text("m1", "two")],
            Some(true),
        ),
    ]);
    assert_eq!(report.graphql.conversations, 2);
    assert_eq!(report.graphql.unique_records, 2);
    assert_eq!(report.graphql.duplicate_records, 0);
    assert_eq!(report.graphql.group_conversations, 1);
}

#[test]
fn base64_bodies_and_xssi_prefix_are_supported() {
    let source = page("t1", "fetch__SlideThread", vec![text("m1", "one")], None);
    let body = source["response"]["content"]["text"].as_str().unwrap();
    let encoded = STANDARD.encode(format!("for (;;);{body}"));
    let report = inspect(vec![http_response(&encoded, Some("base64"))]);
    assert_eq!(report.graphql.unique_records, 1);
    assert_eq!(report.graphql.unknown_conversation_kind, 1);
}

#[test]
fn all_record_types_are_separate_and_shares_are_not_assumed_to_be_reels() {
    let report = inspect(vec![page(
        "t1",
        "fetch__SlideThread",
        vec![
            text("m1", "normal message"),
            json!({"id":"m2","content":{"__typename":"SlideMessageXMAContent","xma_text_body":"caption"}}),
            json!({"id":"m3","content":{"__typename":"SlideMessageAdminText"}}),
            json!({"id":"m4","content":{"__typename":"SlideMessageImageContent"}}),
            json!({"id":"m5","content":{"__typename":"FutureContentKind"}}),
        ],
        None,
    )]);
    assert_eq!(report.graphql.unique_records, 5);
    assert_eq!(report.graphql.text_messages, 1);
    assert_eq!(report.graphql.shared_messages, 1);
    assert_eq!(report.graphql.system_messages, 1);
    assert_eq!(report.graphql.image_messages, 1);
    assert_eq!(report.graphql.other_messages, 1);
    assert_eq!(report.graphql.records_with_text, 2);
}

#[test]
fn sparse_repeated_record_does_not_erase_known_text_or_kind() {
    let report = inspect(vec![
        page(
            "t1",
            "fetch__SlideThread",
            vec![text("m1", "known text")],
            None,
        ),
        page("t1", "fetch__SlideThread", vec![json!({"id":"m1"})], None),
    ]);
    assert_eq!(report.graphql.unique_records, 1);
    assert_eq!(report.graphql.text_messages, 1);
    assert_eq!(report.graphql.records_with_text, 1);
}

#[test]
fn metadata_can_arrive_after_pagination_without_reclassifying_group_as_direct() {
    let report = inspect(vec![
        page("t1", "fetch__SlideThread", vec![text("m1", "one")], None),
        page("t1", "get_slide_thread_nullable", vec![], Some(true)),
    ]);
    assert_eq!(report.graphql.group_conversations, 1);
    assert_eq!(report.graphql.unknown_conversation_kind, 0);
}

#[test]
fn unknown_graphql_queries_and_javascript_source_are_not_message_history() {
    let mut script = http_response("upsertMessage; upsertReaction;", None);
    script["request"]["url"] = json!("https://static.cdninstagram.com/script.js");
    let mut lookalike = page("t1", "fetch__SlideThread", vec![text("m1", "one")], None);
    lookalike["request"]["url"] = json!("https://www.instagram.com.attacker.invalid/api/graphql");
    let report = inspect(vec![
        script,
        lookalike,
        http_response("{\"data\":{\"unrelated_query\":{}}}", None),
    ]);
    assert_eq!(report.status, InspectionStatus::NoMessageEvents);
    assert_eq!(report.graphql.responses, 1);
    assert_eq!(report.graphql.unique_records, 0);
}

#[test]
fn query_parameters_do_not_prevent_known_endpoint_detection() {
    let mut entry = page("t1", "fetch__SlideThread", vec![text("m1", "one")], None);
    entry["request"]["url"] = json!("https://www.instagram.com/api/graphql?synthetic=1");
    assert_eq!(inspect(vec![entry]).graphql.unique_records, 1);
}

#[test]
fn invalid_body_encoding_json_or_structure_is_diagnosed_without_contents() {
    let mut missing_body = http_response("", None);
    missing_body["response"]["content"] = json!({});
    let report = inspect(vec![
        http_response("PRIVATE INVALID BASE64!", Some("base64")),
        http_response("PRIVATE INVALID JSON", None),
        http_response("{}", Some("unsupported")),
        http_response(
            "{\"data\":{\"fetch__SlideThread\":{\"as_ig_direct_thread\":{\"slide_messages\":{\"edges\":[]}}}}}",
            None,
        ),
        missing_body,
    ]);
    assert_eq!(report.issue_count, 5);
    assert_eq!(
        report.diagnostics[0].code,
        IssueCode::InvalidResponseEncoding
    );
    assert_eq!(
        report.diagnostics[1].code,
        IssueCode::InvalidGraphqlResponse
    );
    assert_eq!(
        report.diagnostics[3].code,
        IssueCode::UnsupportedGraphqlShape
    );
    assert_eq!(
        report.diagnostics[4].code,
        IssueCode::MissingResponseContent
    );
    assert!(!serde_json::to_string(&report).unwrap().contains("PRIVATE"));
}

#[test]
fn invalid_nodes_are_counted_without_discarding_valid_records() {
    let report = inspect(vec![page(
        "t1",
        "fetch__SlideThread",
        vec![json!({"id":null}), text("m1", "one"), json!({"id":""})],
        None,
    )]);
    assert_eq!(report.graphql.message_records, 3);
    assert_eq!(report.graphql.invalid_records, 2);
    assert_eq!(report.graphql.unique_records, 1);
    assert_eq!(report.graphql.duplicate_records, 0);
    assert_eq!(report.issue_count, 1);
}

#[test]
fn report_contains_no_identifiers_names_tokens_or_message_texts() {
    let secret = "SYNTHETIC_PRIVATE_SENTINEL";
    let entry = page(
        secret,
        "get_slide_thread_nullable",
        vec![text(secret, secret)],
        Some(false),
    );
    let report = inspect(vec![entry]);
    assert!(!serde_json::to_string(&report).unwrap().contains(secret));
}

#[test]
fn newer_gateway_transport_is_reported_once_not_as_many_mqtt_errors() {
    let report = inspect(vec![json!({
        "_resourceType":"websocket",
        "request":{"url":"wss://gateway.instagram.com/test"},
        "_webSocketMessages":[
            {"type":"receive","data":"synthetic unknown binary"},
            {"type":"receive","data":"synthetic unknown binary"},
            {"type":"send","data":"synthetic unknown binary"}
        ]
    })]);
    assert_eq!(report.issue_count, 1);
    assert_eq!(report.unsupported_websocket_entries, 1);
    assert_eq!(report.received_frames, 2);
    assert_eq!(report.sent_frames, 1);
    assert_eq!(report.diagnostics[0].code, IssueCode::UnsupportedTransport);
}

#[test]
fn oversized_graphql_body_is_rejected_before_decoding() {
    let report = inspect(vec![http_response(&"x".repeat(8 * 1024 * 1024 + 1), None)]);
    assert_eq!(report.diagnostics[0].code, IssueCode::ResponseTooLarge);
}
