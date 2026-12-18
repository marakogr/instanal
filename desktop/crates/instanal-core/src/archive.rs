use std::{collections::BTreeMap, io::Read};

use chrono::DateTime;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    graphql::{decode_response, is_graphql_entry},
    har::{InspectError, read_document},
};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ConversationInfo {
    pub id: String,
    pub name: String,
    pub username: Option<String>,
    pub owner_id: Option<String>,
    pub is_group: Option<bool>,
    #[serde(default)]
    pub participants: BTreeMap<String, String>,
}

impl ConversationInfo {
    pub fn merge(&mut self, incoming: &Self) {
        if incoming.name != "Разговор" {
            self.name.clone_from(&incoming.name);
        }
        if incoming.username.is_some() {
            self.username.clone_from(&incoming.username);
        }
        if incoming.owner_id.is_some() {
            self.owner_id.clone_from(&incoming.owner_id);
        }
        if incoming.is_group.is_some() {
            self.is_group = incoming.is_group;
        }
        self.participants.extend(
            incoming
                .participants
                .iter()
                .map(|(k, v)| (k.clone(), v.clone())),
        );
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MessageKind {
    Text,
    Reel,
    Share,
    Image,
    System,
    Unknown,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Reaction {
    pub sender_id: String,
    pub emoji: String,
    pub timestamp_ms: Option<i64>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Message {
    pub id: String,
    pub sender_id: String,
    #[serde(default)]
    pub sender_name: Option<String>,
    pub timestamp_ms: i64,
    pub text: Option<String>,
    pub kind: MessageKind,
    pub shared_url: Option<String>,
    pub reactions: Vec<Reaction>,
    /// Id of the message this one directly replies to, when Instagram exposes it.
    #[serde(default)]
    pub reply_to_id: Option<String>,
}

impl Message {
    /// Missing snapshot fields never mean deletion. Explicit reaction removal
    /// and message edits need their own source events; not inferred here.
    pub fn merge(&mut self, incoming: &Self) {
        if incoming.text.is_some() {
            self.text.clone_from(&incoming.text);
        }
        if incoming.shared_url.is_some() {
            self.shared_url.clone_from(&incoming.shared_url);
        }
        if incoming.sender_name.is_some() {
            self.sender_name.clone_from(&incoming.sender_name);
        }
        if incoming.kind != MessageKind::Unknown && self.kind != MessageKind::Reel {
            self.kind = incoming.kind;
        }
        for reaction in &incoming.reactions {
            if let Some(existing) = self
                .reactions
                .iter_mut()
                .find(|item| item.sender_id == reaction.sender_id)
            {
                if reaction.timestamp_ms >= existing.timestamp_ms {
                    *existing = reaction.clone();
                }
            } else {
                self.reactions.push(reaction.clone());
            }
        }
        self.reactions.sort_by(|a, b| a.sender_id.cmp(&b.sender_id));
    }
}

#[derive(Debug)]
pub struct Conversation {
    pub info: ConversationInfo,
    pub messages: BTreeMap<String, Message>,
}

#[derive(Debug, Default)]
pub struct Archive {
    pub conversations: BTreeMap<String, Conversation>,
    pub rejected_records: usize,
    pub rejected_responses: usize,
    pub duplicate_records: usize,
}

#[derive(Serialize)]
pub struct ConversationPreview {
    #[serde(flatten)]
    pub info: ConversationInfo,
    pub records: usize,
    pub importable: bool,
}

impl Archive {
    pub fn previews(&self) -> Vec<ConversationPreview> {
        let mut result: Vec<_> = self
            .conversations
            .values()
            .map(|conversation| ConversationPreview {
                info: conversation.info.clone(),
                records: conversation.messages.len(),
                importable: conversation.info.owner_id.is_some()
                    && !conversation.messages.is_empty(),
            })
            .collect();
        result.sort_by(|a, b| a.info.name.cmp(&b.info.name));
        result
    }
}

pub fn parse_har(reader: impl Read) -> Result<Archive, InspectError> {
    let (har, _) = read_document(reader)?;
    let entries = har["log"]["entries"]
        .as_array()
        .ok_or(InspectError::InvalidHar)?;
    let mut archive = Archive::default();
    for entry in entries {
        if !is_graphql_entry(entry) {
            continue;
        }
        let response = match decode_response(entry) {
            Ok(response) => response,
            Err(_) => {
                archive.rejected_responses += 1;
                continue;
            }
        };
        for root in ["get_slide_thread_nullable", "fetch__SlideThread"] {
            let thread = &response["data"][root]["as_ig_direct_thread"];
            if thread.is_null() {
                continue;
            }
            let Some(id) = string(&thread["id"]) else {
                archive.rejected_responses += 1;
                continue;
            };
            let info = conversation_info(thread, id);
            let conversation = archive
                .conversations
                .entry(id.to_owned())
                .or_insert_with(|| Conversation {
                    info: info.clone(),
                    messages: BTreeMap::new(),
                });
            conversation.info.merge(&info);
            let Some(connection) = thread.get("slide_messages") else {
                continue;
            };
            let Some(edges) = connection["edges"].as_array() else {
                archive.rejected_responses += 1;
                continue;
            };
            for edge in edges {
                let Some(message) = parse_message(&edge["node"]) else {
                    archive.rejected_records += 1;
                    continue;
                };
                if let Some(existing) = conversation.messages.get_mut(&message.id) {
                    archive.duplicate_records += 1;
                    existing.merge(&message);
                } else {
                    conversation.messages.insert(message.id.clone(), message);
                }
            }
        }
    }
    Ok(archive)
}

fn conversation_info(thread: &Value, id: &str) -> ConversationInfo {
    let user = thread["users"].as_array().and_then(|users| users.first());
    let is_group = thread["is_group"].as_bool();
    let username = user
        .and_then(|user| string(&user["username"]))
        .map(str::to_owned);
    let person_name = user.and_then(|user| string(&user["full_name"]));
    let name = if is_group == Some(true) {
        string(&thread["thread_title"])
    } else {
        person_name
    }
    .or_else(|| string(&thread["thread_title"]))
    .or(username.as_deref())
    .unwrap_or("Разговор")
    .to_owned();
    let mut participants = BTreeMap::new();
    if let Some(users) = thread["users"].as_array() {
        for member in users {
            let display = string(&member["full_name"]).or_else(|| string(&member["username"]));
            let Some(display) = display else { continue };
            for field in ["interop_messaging_user_fbid", "id", "pk", "fbid_v2"] {
                if let Some(alias) = string(&member[field]) {
                    participants.insert(alias.to_owned(), display.to_owned());
                }
            }
        }
    }
    ConversationInfo {
        id: id.to_owned(),
        name,
        username: if is_group == Some(true) {
            None
        } else {
            username
        },
        // sender_fbid and this field share a namespace. viewer.id does not.
        owner_id: string(&thread["viewer"]["interop_messaging_user_fbid"]).map(str::to_owned),
        is_group,
        participants,
    }
}

fn parse_message(node: &Value) -> Option<Message> {
    let id = string(&node["id"])?;
    let sender_id = string(&node["sender_fbid"])?;
    let timestamp_ms = integer(&node["timestamp_ms"])?;
    let date = DateTime::from_timestamp_millis(timestamp_ms)?;
    if !(0..=4_133_980_800_000).contains(&date.timestamp_millis()) {
        return None;
    }
    let content = &node["content"];
    let shared_url = string(&content["xma"]["target_url"]).and_then(instagram_url);
    let kind = match content["__typename"].as_str() {
        Some("SlideMessageText") => MessageKind::Text,
        Some("SlideMessageAdminText") => MessageKind::System,
        Some("SlideMessageImageContent") => MessageKind::Image,
        Some("SlideMessageXMAContent") if shared_url.as_deref().is_some_and(is_reel_url) => {
            MessageKind::Reel
        }
        Some("SlideMessageXMAContent") => MessageKind::Share,
        _ => MessageKind::Unknown,
    };
    let text = string(&node["text_body"])
        .or_else(|| string(&content["text_body"]))
        .or_else(|| string(&content["xma_text_body"]))
        .map(str::to_owned);
    let sender_name = string(&node["sender"]["user_dict"]["full_name"])
        .or_else(|| string(&node["sender"]["name"]))
        .or_else(|| string(&node["sender"]["user_dict"]["username"]))
        .map(str::to_owned);
    let mut reactions = BTreeMap::new();
    if let Some(items) = node["reactions"].as_array() {
        for item in items {
            if let (Some(sender_id), Some(emoji)) =
                (string(&item["sender_fbid"]), string(&item["reaction"]))
            {
                let reaction = Reaction {
                    sender_id: sender_id.to_owned(),
                    emoji: emoji.to_owned(),
                    timestamp_ms: integer(&item["reaction_timestamp_ms"]),
                };
                reactions
                    .entry(sender_id.to_owned())
                    .and_modify(|existing: &mut Reaction| {
                        if reaction.timestamp_ms >= existing.timestamp_ms {
                            *existing = reaction.clone();
                        }
                    })
                    .or_insert(reaction);
            }
        }
    }
    let reply_to_id = string(&node["replied_to_message"]["id"])
        .or_else(|| string(&node["reply_to_message"]["id"]))
        .or_else(|| string(&node["replied_to_message_id"]))
        .or_else(|| string(&node["reply_to_message_id"]))
        .map(str::to_owned);
    Some(Message {
        id: id.to_owned(),
        sender_id: sender_id.to_owned(),
        sender_name,
        timestamp_ms,
        text,
        kind,
        shared_url,
        reactions: reactions.into_values().collect(),
        reply_to_id,
    })
}

fn instagram_url(raw: &str) -> Option<String> {
    let mut url = url::Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || !matches!(url.host_str(), Some("instagram.com" | "www.instagram.com"))
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    url.set_query(None);
    url.set_fragment(None);
    Some(url.into())
}

fn is_reel_url(raw: &str) -> bool {
    url::Url::parse(raw).ok().is_some_and(|url| {
        let parts: Vec<_> = url.path_segments().into_iter().flatten().collect();
        matches!(parts.first(), Some(&"reel" | &"reels"))
            && parts.get(1).is_some_and(|id| !id.is_empty())
    })
}

fn string(value: &Value) -> Option<&str> {
    value.as_str().filter(|text| !text.trim().is_empty())
}
fn integer(value: &Value) -> Option<i64> {
    value.as_i64().or_else(|| value.as_str()?.parse().ok())
}
