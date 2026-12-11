use std::io;

use base64::{Engine, engine::general_purpose::STANDARD};
use instanal_core::har::{InspectError, InspectionStatus, IssueCode, MAX_HAR_BYTES, inspect_har};
use serde_json::{Value, json};

fn har(frames: Vec<Value>) -> Vec<u8> {
    serde_json::to_vec(&json!({
        "log": { "entries": [{ "_resourceType": "websocket", "_webSocketMessages": frames }] }
    }))
    .unwrap()
}

fn text_frame(step: Value) -> Value {
    json!({"type": "receive", "opcode": 1, "data": json!({"payload": {"step": step}}).to_string()})
}

fn mqtt_publish(payload: &[u8], qos: u8) -> Vec<u8> {
    let mut body = vec![0, 8];
    body.extend_from_slice(b"/ls_resp");
    if qos > 0 {
        body.extend_from_slice(&[0, 1]);
    }
    body.extend_from_slice(payload);
    let mut result = vec![0x30 | (qos << 1)];
    let mut remaining = body.len();
    loop {
        let byte = (remaining % 128) as u8;
        remaining /= 128;
        result.push(byte | if remaining > 0 { 0x80 } else { 0 });
        if remaining == 0 {
            break;
        }
    }
    result.extend(body);
    result
}

#[test]
fn control_only_capture_is_not_a_successful_import() {
    let bytes = har(vec![
        json!({"type": "send", "data": "private outgoing data"}),
        json!({"type": "receive", "opcode": 2, "data": "IAIAAA=="}),
        json!({"type": "receive", "opcode": 2, "data": "kAMAAQA="}),
        json!({"type": "receive", "opcode": 2, "data": "0AA="}),
    ]);
    let report = inspect_har(bytes.as_slice()).unwrap();
    assert_eq!(report.status, InspectionStatus::NoMessageEvents);
    assert_eq!(report.control_frames, 3);
    assert_eq!(report.received_frames, 3);
    assert_eq!(report.sent_frames, 1);
    assert_eq!(report.issue_count, 0);
}

#[test]
fn finds_text_events_without_claiming_normalization() {
    let bytes = har(vec![text_frame(json!([
        1,
        [
            23,
            [
                1,
                [5, "upsertMessage", "synthetic argument"],
                [5, "upsertReaction"],
                [5, "insertXmaAttachment"],
                [5, "insertAttachmentCta"],
                [5, "insertAttachmentItem"]
            ]
        ]
    ]))]);
    let report = inspect_har(bytes.as_slice()).unwrap();
    assert_eq!(report.status, InspectionStatus::MessageEventsFound);
    assert_eq!(report.events.message_upserts, 1);
    assert_eq!(report.events.reaction_upserts, 1);
    assert_eq!(report.events.xma_attachments, 1);
    assert_eq!(report.events.attachment_ctas, 1);
    assert_eq!(report.events.attachment_items, 1);
    assert_eq!(report.history_payloads, 1);
}

#[test]
fn parses_binary_mqtt_headers_and_stringified_payload_for_each_qos() {
    let envelope =
        json!({"payload": json!({"step": [[5, "upsertMessage", "я".repeat(150)]]}).to_string()});
    for qos in 0..=2 {
        let packet = mqtt_publish(envelope.to_string().as_bytes(), qos);
        assert!(packet[1] >= 128, "exercise multi-byte remaining length");
        let bytes = har(vec![
            json!({"type":"receive", "opcode":2, "data":STANDARD.encode(packet)}),
        ]);
        let report = inspect_har(bytes.as_slice()).unwrap();
        assert_eq!(report.status, InspectionStatus::MessageEventsFound);
        assert_eq!(report.events.message_upserts, 1);
        assert_eq!(report.issue_count, 0);
    }
}

#[test]
fn attachment_or_reaction_only_history_is_explicitly_partial() {
    let bytes = har(vec![text_frame(json!([[5, "upsertReaction"]]))]);
    let report = inspect_har(bytes.as_slice()).unwrap();
    assert_eq!(report.status, InspectionStatus::PartialHistory);
    assert_eq!(report.events.message_upserts, 0);
    assert_eq!(report.events.reaction_upserts, 1);
}

#[test]
fn malformed_frame_does_not_discard_other_frames() {
    let bytes = har(vec![
        json!({"type":"receive", "data":"not base64!"}),
        text_frame(json!([[5, "upsertMessage"]])),
    ]);
    let report = inspect_har(bytes.as_slice()).unwrap();
    assert_eq!(report.status, InspectionStatus::MessageEventsFound);
    assert_eq!(report.issue_count, 1);
    assert_eq!(report.diagnostics[0].code, IssueCode::InvalidBase64);
    assert_eq!(report.diagnostics[0].frame_index, Some(0));
}

#[test]
fn unknown_operations_and_envelopes_are_not_silently_ignored() {
    let bytes = har(vec![
        text_frame(json!([[5, "newOperation"]])),
        json!({"type":"receive", "data":"{\"unknown\":true}"}),
    ]);
    let report = inspect_har(bytes.as_slice()).unwrap();
    assert_eq!(report.status, InspectionStatus::UnsupportedHistory);
    assert_eq!(report.events.unsupported, 1);
    assert_eq!(report.issue_count, 2);
    assert_eq!(report.diagnostics[0].code, IssueCode::UnsupportedOperation);
    assert_eq!(report.diagnostics[1].code, IssueCode::UnsupportedEnvelope);
}

#[test]
fn event_arguments_are_not_interpreted_as_operations() {
    let bytes = har(vec![text_frame(json!([[
        5,
        "upsertMessage",
        [5, "upsertReaction"]
    ]]))]);
    let report = inspect_har(bytes.as_slice()).unwrap();
    assert_eq!(report.events.message_upserts, 1);
    assert_eq!(report.events.reaction_upserts, 0);
}

#[test]
fn diagnostic_details_are_bounded_but_total_is_preserved() {
    let bytes = har(vec![json!({"type":"receive", "data":"!"}); 110]);
    let report = inspect_har(bytes.as_slice()).unwrap();
    assert_eq!(report.issue_count, 110);
    assert_eq!(report.diagnostics.len(), 100);
}

#[test]
fn report_never_contains_input_contents_or_unknown_operation_names() {
    let secret = "SYNTHETIC_PRIVATE_SENTINEL";
    let bytes = har(vec![
        text_frame(json!([[5, "upsertMessage", secret], [5, secret]])),
        json!({"type":"receive", "data":format!("{{\"{secret}\":")}),
    ]);
    let report = inspect_har(bytes.as_slice()).unwrap();
    assert!(!serde_json::to_string(&report).unwrap().contains(secret));
}

#[test]
fn rejects_non_har_and_invalid_json_with_content_free_errors() {
    for bytes in [
        b"{}".as_slice(),
        b"{\"messages\":[]}",
        b"{\"log\":{\"entries\":{}}}",
    ] {
        assert!(matches!(inspect_har(bytes), Err(InspectError::InvalidHar)));
    }
    let error = inspect_har(b"PRIVATE INVALID JSON".as_slice()).unwrap_err();
    assert!(matches!(error, InspectError::InvalidJson));
    assert!(!error.to_string().contains("PRIVATE"));
}

#[test]
fn handles_bom_and_empty_har() {
    let bytes = [b"\xef\xbb\xbf".as_slice(), b"{\"log\":{\"entries\":[]}}"].concat();
    let report = inspect_har(bytes.as_slice()).unwrap();
    assert_eq!(report.status, InspectionStatus::NoMessageEvents);
    assert_eq!(report.websocket_entries, 0);
}

#[test]
fn detects_missing_frame_list_and_invalid_directions() {
    let bytes = serde_json::to_vec(&json!({"log":{"entries":[
        {"_resourceType":"websocket"},
        {"_webSocketMessages":[{"type":"unexpected"}, {"type":"receive"}]},
        {"_resourceType":"xhr"}
    ]}}))
    .unwrap();
    let report = inspect_har(bytes.as_slice()).unwrap();
    assert_eq!(report.websocket_entries, 2);
    assert_eq!(report.issue_count, 3);
    assert_eq!(report.diagnostics[0].code, IssueCode::InvalidFrameList);
    assert_eq!(report.diagnostics[1].code, IssueCode::InvalidDirection);
    assert_eq!(report.diagnostics[2].code, IssueCode::MissingFrameData);
}

#[test]
fn skips_websocket_controls_and_rejects_continuation_without_reassembly() {
    let bytes = har(vec![
        json!({"type":"receive", "opcode":9, "data":"ping"}),
        json!({"type":"receive", "opcode":0, "data":"fragment"}),
    ]);
    let report = inspect_har(bytes.as_slice()).unwrap();
    assert_eq!(report.control_frames, 1);
    assert_eq!(report.issue_count, 1);
    assert_eq!(report.diagnostics[0].code, IssueCode::UnsupportedOpcode);
}

#[test]
fn rejects_truncated_mqtt_bad_lengths_headers_and_invalid_envelopes() {
    let packets: &[&[u8]] = &[
        &[],
        &[0x30],
        &[0x30, 0x80, 0x80, 0x80, 0x80],
        &[0x30, 2, 0],
        &[0x30, 2, 0, 20],
        &[0x00, 0],
        &[0x36, 2, 0, 0],
        &[0x30, 2, 0, 0],
        &[0xd0, 0, 0],
    ];
    for packet in packets {
        let bytes = har(vec![
            json!({"type":"receive", "data":STANDARD.encode(packet)}),
        ]);
        let report = inspect_har(bytes.as_slice()).unwrap();
        assert_eq!(report.status, InspectionStatus::UnsupportedHistory);
        assert_eq!(report.diagnostics[0].code, IssueCode::InvalidMqtt);
    }
    let bytes = har(vec![
        json!({"type":"receive", "data":STANDARD.encode(mqtt_publish(b"not json", 0))}),
    ]);
    let report = inspect_har(bytes.as_slice()).unwrap();
    assert_eq!(report.diagnostics[0].code, IssueCode::InvalidEnvelope);
}

#[test]
fn rejects_oversized_frames_without_decoding() {
    let bytes = har(vec![
        json!({"type":"receive", "data":"x".repeat(8 * 1024 * 1024 + 1)}),
    ]);
    let report = inspect_har(bytes.as_slice()).unwrap();
    assert_eq!(report.diagnostics[0].code, IssueCode::FrameTooLarge);
}

#[test]
fn input_read_is_bounded_and_io_errors_are_private() {
    assert!(matches!(
        inspect_har(io::Read::take(io::repeat(b' '), (MAX_HAR_BYTES + 2) as u64)),
        Err(InspectError::FileTooLarge)
    ));
    struct BrokenReader;
    impl io::Read for BrokenReader {
        fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
            Err(io::Error::other("PRIVATE PATH"))
        }
    }
    let error = inspect_har(BrokenReader).unwrap_err();
    assert!(matches!(error, InspectError::Read));
    assert!(!error.to_string().contains("PRIVATE"));
}
