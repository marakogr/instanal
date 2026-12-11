//! Read-only recognition of Instagram's SlideThread GraphQL history pages.
//! Identifiers are used for exact deduplication but are never serialized.

use std::collections::BTreeMap;

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use serde_json::Value;

use crate::har::IssueCode;

const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Default, Serialize)]
pub struct GraphqlSummary {
    pub responses: usize,
    pub history_pages: usize,
    pub conversations: usize,
    pub direct_conversations: usize,
    pub group_conversations: usize,
    pub unknown_conversation_kind: usize,
    pub message_records: usize,
    pub unique_records: usize,
    pub duplicate_records: usize,
    pub invalid_records: usize,
    pub text_messages: usize,
    pub shared_messages: usize,
    pub system_messages: usize,
    pub image_messages: usize,
    pub other_messages: usize,
    pub records_with_text: usize,
}

#[derive(Default)]
pub(crate) struct GraphqlInspector {
    responses: usize,
    history_pages: usize,
    message_records: usize,
    invalid_records: usize,
    threads: BTreeMap<String, ThreadFacts>,
}

#[derive(Default)]
struct ThreadFacts {
    is_group: Option<bool>,
    messages: BTreeMap<String, MessageFacts>,
}

struct MessageFacts {
    kind: MessageKind,
    has_text: bool,
}

#[derive(Clone, Copy)]
enum MessageKind {
    Text,
    Share,
    System,
    Image,
    Other,
}

impl MessageFacts {
    fn from_node(node: &Value) -> Self {
        let kind = match node["content"]["__typename"].as_str() {
            Some("SlideMessageText") => MessageKind::Text,
            Some("SlideMessageXMAContent") => MessageKind::Share,
            Some("SlideMessageAdminText") => MessageKind::System,
            Some("SlideMessageImageContent") => MessageKind::Image,
            _ => MessageKind::Other,
        };
        let has_text = [
            &node["text_body"],
            &node["content"]["text_body"],
            &node["content"]["xma_text_body"],
        ]
        .iter()
        .any(|value| value.as_str().is_some_and(|text| !text.trim().is_empty()));
        Self { kind, has_text }
    }
}

impl GraphqlInspector {
    pub(crate) fn observe_entry(&mut self, entry: &Value) -> Result<(), IssueCode> {
        if !is_graphql_entry(entry) {
            return Ok(());
        }
        self.responses += 1;
        let response = decode_response(entry)?;

        for root in ["get_slide_thread_nullable", "fetch__SlideThread"] {
            let thread = &response["data"][root]["as_ig_direct_thread"];
            let Some(connection) = thread.get("slide_messages") else {
                continue;
            };
            let id = nonempty_id(&thread["id"]).ok_or(IssueCode::UnsupportedGraphqlShape)?;
            let edges = connection["edges"]
                .as_array()
                .ok_or(IssueCode::UnsupportedGraphqlShape)?;
            self.history_pages += 1;
            self.message_records += edges.len();
            let facts = self.threads.entry(id.to_owned()).or_default();
            if let Some(is_group) = thread["is_group"].as_bool() {
                facts.is_group = Some(is_group);
            }
            let mut invalid = false;
            for edge in edges {
                let node = &edge["node"];
                let Some(message_id) = nonempty_id(&node["id"]) else {
                    self.invalid_records += 1;
                    invalid = true;
                    continue;
                };
                let incoming = MessageFacts::from_node(node);
                facts
                    .messages
                    .entry(message_id.to_owned())
                    .and_modify(|existing| {
                        existing.has_text |= incoming.has_text;
                        if matches!(existing.kind, MessageKind::Other) {
                            existing.kind = incoming.kind;
                        }
                    })
                    .or_insert(incoming);
            }
            if invalid {
                return Err(IssueCode::UnsupportedGraphqlShape);
            }
        }
        Ok(())
    }

    pub(crate) fn summary(self) -> GraphqlSummary {
        let mut summary = GraphqlSummary {
            responses: self.responses,
            history_pages: self.history_pages,
            conversations: self.threads.len(),
            message_records: self.message_records,
            invalid_records: self.invalid_records,
            ..GraphqlSummary::default()
        };
        for thread in self.threads.into_values() {
            match thread.is_group {
                Some(true) => summary.group_conversations += 1,
                Some(false) => summary.direct_conversations += 1,
                None => summary.unknown_conversation_kind += 1,
            }
            summary.unique_records += thread.messages.len();
            for message in thread.messages.into_values() {
                summary.records_with_text += usize::from(message.has_text);
                match message.kind {
                    MessageKind::Text => summary.text_messages += 1,
                    MessageKind::Share => summary.shared_messages += 1,
                    MessageKind::System => summary.system_messages += 1,
                    MessageKind::Image => summary.image_messages += 1,
                    MessageKind::Other => summary.other_messages += 1,
                }
            }
        }
        summary.duplicate_records =
            summary.message_records - summary.invalid_records - summary.unique_records;
        summary
    }
}

fn nonempty_id(value: &Value) -> Option<&str> {
    value.as_str().filter(|id| !id.is_empty())
}

pub(crate) fn is_graphql_entry(entry: &Value) -> bool {
    let Some(url) = entry["request"]["url"].as_str() else {
        return false;
    };
    matches!(
        url.split('?').next().unwrap_or(url),
        "https://www.instagram.com/api/graphql"
            | "https://www.instagram.com/graphql/query"
            | "https://www.instagram.com/api/graphql/"
            | "https://www.instagram.com/graphql/query/"
    )
}

pub(crate) fn decode_response(entry: &Value) -> Result<Value, IssueCode> {
    let content = &entry["response"]["content"];
    let text = content["text"]
        .as_str()
        .ok_or(IssueCode::MissingResponseContent)?;
    if text.len() > MAX_RESPONSE_BYTES {
        return Err(IssueCode::ResponseTooLarge);
    }
    let body = match content.get("encoding").and_then(Value::as_str) {
        None => text.as_bytes().to_vec(),
        Some("base64") => STANDARD
            .decode(text)
            .map_err(|_| IssueCode::InvalidResponseEncoding)?,
        Some(_) => return Err(IssueCode::InvalidResponseEncoding),
    };
    let trimmed = body.trim_ascii_start();
    let json = trimmed.strip_prefix(b"for (;;);").unwrap_or(trimmed);
    serde_json::from_slice(json).map_err(|_| IssueCode::InvalidGraphqlResponse)
}
