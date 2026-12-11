use std::{fmt, io::Read};

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use serde_json::Value;

use crate::graphql::GraphqlInspector;
pub use crate::graphql::GraphqlSummary;

pub const MAX_HAR_BYTES: usize = 256 * 1024 * 1024;
const MAX_FRAME_BYTES: usize = 8 * 1024 * 1024;
const MAX_DIAGNOSTICS: usize = 100;

#[derive(Debug)]
pub enum InspectError {
    Read,
    FileTooLarge,
    InvalidJson,
    InvalidHar,
}

impl fmt::Display for InspectError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Do not include serde errors or I/O paths: they may contain private data.
        f.write_str(match self {
            Self::Read => "cannot read input file",
            Self::FileTooLarge => "input exceeds the 256 MiB limit",
            Self::InvalidJson => "input is not valid JSON",
            Self::InvalidHar => "expected a HAR object with log.entries array",
        })
    }
}

impl std::error::Error for InspectError {}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InspectionStatus {
    MessageEventsFound,
    PartialHistory,
    NoMessageEvents,
    UnsupportedHistory,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum IssueCode {
    InvalidFrameList,
    InvalidDirection,
    MissingFrameData,
    FrameTooLarge,
    UnsupportedOpcode,
    InvalidBase64,
    InvalidMqtt,
    InvalidEnvelope,
    UnsupportedEnvelope,
    UnsupportedOperation,
    UnsupportedTransport,
    MissingResponseContent,
    ResponseTooLarge,
    InvalidResponseEncoding,
    InvalidGraphqlResponse,
    UnsupportedGraphqlShape,
}

#[derive(Debug, Serialize)]
pub struct Diagnostic {
    pub entry_index: usize,
    pub frame_index: Option<usize>,
    pub code: IssueCode,
}

#[derive(Debug, Default, Serialize)]
pub struct EventCounts {
    pub message_upserts: usize,
    pub reaction_upserts: usize,
    pub xma_attachments: usize,
    pub attachment_ctas: usize,
    pub attachment_items: usize,
    pub unsupported: usize,
}

impl EventCounts {
    fn known_count(&self) -> usize {
        self.message_upserts
            + self.reaction_upserts
            + self.xma_attachments
            + self.attachment_ctas
            + self.attachment_items
    }
}

#[derive(Debug, Serialize)]
pub struct HarInspection {
    pub report_version: u8,
    pub status: InspectionStatus,
    pub input_bytes: usize,
    pub websocket_entries: usize,
    pub received_frames: usize,
    pub sent_frames: usize,
    pub control_frames: usize,
    pub history_payloads: usize,
    pub events: EventCounts,
    pub graphql: GraphqlSummary,
    pub unsupported_websocket_entries: usize,
    pub issue_count: usize,
    pub diagnostics: Vec<Diagnostic>,
}

impl HarInspection {
    fn issue(&mut self, entry_index: usize, frame_index: Option<usize>, code: IssueCode) {
        self.issue_count += 1;
        if self.diagnostics.len() < MAX_DIAGNOSTICS {
            self.diagnostics.push(Diagnostic {
                entry_index,
                frame_index,
                code,
            });
        }
    }

    fn inspect_frame(&mut self, frame: &Value) -> Result<(), IssueCode> {
        let data = frame["data"].as_str().ok_or(IssueCode::MissingFrameData)?;
        if data.len() > MAX_FRAME_BYTES {
            return Err(IssueCode::FrameTooLarge);
        }
        if let Some(opcode) = frame.get("opcode") {
            match opcode.as_u64() {
                Some(8..=10) => {
                    self.control_frames += 1;
                    return Ok(());
                }
                Some(1 | 2) => {}
                _ => return Err(IssueCode::UnsupportedOpcode),
            }
        }

        if data.trim_start().starts_with('{') {
            return self.inspect_envelope(data.as_bytes());
        }
        let bytes = STANDARD
            .decode(data)
            .map_err(|_| IssueCode::InvalidBase64)?;
        match mqtt_payload(&bytes)? {
            MqttPayload::Control => {
                self.control_frames += 1;
                Ok(())
            }
            MqttPayload::Publish(payload) => self.inspect_envelope(payload),
        }
    }

    fn inspect_envelope(&mut self, bytes: &[u8]) -> Result<(), IssueCode> {
        let envelope: Value =
            serde_json::from_slice(bytes).map_err(|_| IssueCode::InvalidEnvelope)?;
        let payload = match envelope.get("payload") {
            Some(Value::String(text)) => {
                serde_json::from_str(text).map_err(|_| IssueCode::InvalidEnvelope)?
            }
            Some(Value::Object(_)) => envelope["payload"].clone(),
            _ => return Err(IssueCode::UnsupportedEnvelope),
        };
        let step = payload
            .get("step")
            .filter(|step| step.is_array())
            .ok_or(IssueCode::UnsupportedEnvelope)?;
        self.history_payloads += 1;
        let previous_unsupported = self.events.unsupported;
        count_events(step, &mut self.events);
        if self.events.unsupported > previous_unsupported {
            Err(IssueCode::UnsupportedOperation)
        } else {
            Ok(())
        }
    }
}

/// Inspect without persisting any input contents. Event markers are not yet
/// normalized messages, and never establish complete history coverage.
pub fn inspect_har(reader: impl Read) -> Result<HarInspection, InspectError> {
    let (har, input_bytes) = read_document(reader)?;
    let entries = har["log"]["entries"]
        .as_array()
        .ok_or(InspectError::InvalidHar)?;
    inspect_entries(entries, input_bytes)
}

pub(crate) fn read_document(reader: impl Read) -> Result<(Value, usize), InspectError> {
    let mut bytes = Vec::new();
    reader
        .take((MAX_HAR_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| InspectError::Read)?;
    if bytes.len() > MAX_HAR_BYTES {
        return Err(InspectError::FileTooLarge);
    }
    let json_bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes);
    let har: Value = serde_json::from_slice(json_bytes).map_err(|_| InspectError::InvalidJson)?;
    har.get("log")
        .and_then(|log| log.get("entries"))
        .and_then(Value::as_array)
        .ok_or(InspectError::InvalidHar)?;
    Ok((har, bytes.len()))
}

fn inspect_entries(entries: &[Value], input_bytes: usize) -> Result<HarInspection, InspectError> {
    let mut report = HarInspection {
        report_version: 2,
        status: InspectionStatus::NoMessageEvents,
        input_bytes,
        websocket_entries: 0,
        received_frames: 0,
        sent_frames: 0,
        control_frames: 0,
        history_payloads: 0,
        events: EventCounts::default(),
        graphql: GraphqlSummary::default(),
        unsupported_websocket_entries: 0,
        issue_count: 0,
        diagnostics: Vec::new(),
    };

    let mut graphql = GraphqlInspector::default();
    for (entry_index, entry) in entries.iter().enumerate() {
        if let Err(code) = graphql.observe_entry(entry) {
            report.issue(entry_index, None, code);
        }
        if entry["_resourceType"] != "websocket" && entry.get("_webSocketMessages").is_none() {
            continue;
        }
        report.websocket_entries += 1;
        let Some(frames) = entry.get("_webSocketMessages").and_then(Value::as_array) else {
            report.issue(entry_index, None, IssueCode::InvalidFrameList);
            continue;
        };
        // Instagram's newer gateway uses a different binary transport. Do not
        // guess offsets or report every service frame as a corrupt MQTT packet.
        let gateway = entry["request"]["url"]
            .as_str()
            .is_some_and(|url| url.starts_with("wss://gateway.instagram.com/"));
        if gateway {
            report.unsupported_websocket_entries += 1;
            report.issue(entry_index, None, IssueCode::UnsupportedTransport);
        }
        for (frame_index, frame) in frames.iter().enumerate() {
            let result = match frame["type"].as_str() {
                Some("send") => {
                    report.sent_frames += 1;
                    Ok(())
                }
                Some("receive") => {
                    report.received_frames += 1;
                    if gateway {
                        Ok(())
                    } else {
                        report.inspect_frame(frame)
                    }
                }
                _ => Err(IssueCode::InvalidDirection),
            };
            if let Err(code) = result {
                report.issue(entry_index, Some(frame_index), code);
            }
        }
    }
    report.graphql = graphql.summary();
    report.status = if report.events.message_upserts > 0 || report.graphql.unique_records > 0 {
        InspectionStatus::MessageEventsFound
    } else if report.events.known_count() > 0 {
        InspectionStatus::PartialHistory
    } else if report.issue_count > 0 || report.events.unsupported > 0 {
        InspectionStatus::UnsupportedHistory
    } else {
        InspectionStatus::NoMessageEvents
    };
    Ok(report)
}

fn count_events(node: &Value, counts: &mut EventCounts) {
    let Some(items) = node.as_array() else {
        return;
    };
    if items.first().and_then(Value::as_u64) == Some(5) {
        if let Some(operation) = items.get(1).and_then(Value::as_str) {
            match operation {
                "upsertMessage" => counts.message_upserts += 1,
                "upsertReaction" => counts.reaction_upserts += 1,
                "insertXmaAttachment" => counts.xma_attachments += 1,
                "insertAttachmentCta" => counts.attachment_ctas += 1,
                "insertAttachmentItem" => counts.attachment_items += 1,
                _ => counts.unsupported += 1,
            }
            // Do not interpret event arguments as nested operations.
            return;
        }
    }
    for item in items {
        count_events(item, counts);
    }
}

enum MqttPayload<'a> {
    Control,
    Publish(&'a [u8]),
}

/// MQTT 3.x framing: decode the variable-length packet size before touching
/// UTF-8. The fixed/topic headers are binary and may not be valid UTF-8.
fn mqtt_payload(packet: &[u8]) -> Result<MqttPayload<'_>, IssueCode> {
    let header = *packet.first().ok_or(IssueCode::InvalidMqtt)?;
    let packet_type = header >> 4;
    if !(1..=14).contains(&packet_type) {
        return Err(IssueCode::InvalidMqtt);
    }
    let mut offset = 1;
    let mut remaining = 0_usize;
    for shift in [0, 7, 14, 21] {
        let byte = *packet.get(offset).ok_or(IssueCode::InvalidMqtt)?;
        offset += 1;
        remaining += usize::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            if packet.len() - offset != remaining {
                return Err(IssueCode::InvalidMqtt);
            }
            if packet_type != 3 {
                return Ok(MqttPayload::Control);
            }
            let qos = (header >> 1) & 3;
            if qos == 3 {
                return Err(IssueCode::InvalidMqtt);
            }
            let topic_len_bytes = packet
                .get(offset..offset + 2)
                .ok_or(IssueCode::InvalidMqtt)?;
            let topic_len =
                usize::from(u16::from_be_bytes([topic_len_bytes[0], topic_len_bytes[1]]));
            if topic_len == 0 {
                return Err(IssueCode::InvalidMqtt);
            }
            offset += 2 + topic_len + if qos > 0 { 2 } else { 0 };
            return packet
                .get(offset..)
                .map(MqttPayload::Publish)
                .ok_or(IssueCode::InvalidMqtt);
        }
    }
    Err(IssueCode::InvalidMqtt)
}
