//! What other apps see of a project: its references, its versions and how
//! its last message went.

use std::collections::HashSet;
use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Value, json};

use crate::backend::SharedState;
use crate::backend::agent::store::{Conversation, DesignImage, Entry, event_seq, event_type};
use crate::backend::chat_api::JsonObject;

fn text<'a>(event: &'a JsonObject, key: &str) -> Option<&'a str> {
    event.get(key).and_then(Value::as_str)
}

static URL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)\b[a-z][a-z0-9+.-]*://[^\s"'<>)]+"#).expect("URL"));

/// Why something failed. The address of an AI service is a setting, and can
/// carry a key, so it stays out of the message.
pub(super) fn error_out(code: Option<&str>, message: Option<&str>) -> Value {
    let message = URL.replace_all(message.unwrap_or_default(), "[address]");
    json!({"code": code, "message": message})
}

pub fn version(conversation: &Conversation, image: &DesignImage) -> Value {
    let state = &conversation.state;
    let is = |id: &Option<String>| id.as_deref() == Some(image.id.as_str());
    json!({
        "id": image.id,
        "role": image.role,
        "source": image.source,
        "based_on": image.parent_id,
        "width": image.width,
        "height": image.height,
        "current": is(&state.current_design_id) || is(&state.current_front_id),
        "approved": is(&state.approved_design_id) || is(&state.approved_front_id),
        "image": format!("/v1/projects/{}/versions/{}/image", conversation.id, image.id),
    })
}

pub fn references(conversation: &Conversation) -> Value {
    conversation
        .state
        .references
        .iter()
        .map(|reference| {
            json!({"id": reference.id, "kind": reference.kind, "file_name": reference.file_name})
        })
        .collect()
}

pub fn summary(state: &SharedState, conversation: &Conversation) -> Value {
    json!({
        "id": conversation.id,
        "title": conversation.title,
        "created_at": conversation.created_at,
        "running": state.agent.runner.is_running(&conversation.id),
        "versions": conversation.state.images.len(),
    })
}

pub fn project(state: &SharedState, entry: &Entry, conversation: &Conversation) -> Value {
    let running = state.agent.runner.is_running(&conversation.id);
    let last_message = conversation
        .events
        .iter()
        .rev()
        .find(|event| event_type(event) == "user_message")
        .map(|event| message(conversation, event, running));
    json!({
        "id": conversation.id,
        "title": conversation.title,
        "created_at": conversation.created_at,
        "locale": conversation.locale,
        "running": running,
        "open_in_window": entry.is_open(),
        "references": references(conversation),
        "missing_views": conversation.state.missing_views(),
        "versions": conversation
            .state
            .images
            .iter()
            .map(|image| version(conversation, image))
            .collect::<Vec<_>>(),
        "last_message": last_message,
    })
}

/// A message (or a button of the window) and what came of it: the events
/// after it, up to the next one. `running` is whether the project's
/// assistant is at work now.
pub fn message(conversation: &Conversation, sent: &JsonObject, running: bool) -> Value {
    let seq = event_seq(sent);
    let next = conversation
        .events
        .iter()
        .find(|event| event_type(event) == "user_message" && event_seq(event) > seq)
        .map(event_seq);
    let events: Vec<&JsonObject> = conversation
        .events
        .iter()
        .filter(|event| event_seq(event) > seq && next.is_none_or(|next| event_seq(event) < next))
        .filter(|event| event.get("deleted") != Some(&Value::Bool(true)))
        .collect();
    let of_type = |kind: &'static str| events.iter().filter(move |event| event_type(event) == kind);
    // Only the last message's run can be the one at work.
    let running = running && next.is_none();
    let (state, error) = outcome(&events, running);

    let steps: Vec<Value> = of_type("tool")
        .map(|event| {
            let name = text(event, "tool").unwrap_or_default();
            let status = match text(event, "status").unwrap_or("running") {
                "running" if !running => "interrupted",
                status => status,
            };
            let error = (status == "failed")
                .then(|| error_out(text(event, "error_code"), text(event, "error")));
            json!({
                "step": name,
                "status": status,
                "progress": event.get("progress"),
                "error": error,
            })
        })
        .collect();
    let made: HashSet<&str> = of_type("image")
        .filter(|event| matches!(text(event, "source"), Some("agent" | "auto_symmetry")))
        .filter_map(|event| text(event, "image_id"))
        .collect();
    let replies: Vec<&str> = of_type("assistant_message")
        .filter_map(|event| text(event, "text"))
        .collect();
    json!({
        "request_id": text(sent, "request_id"),
        // As the assistant got it: line breaks become spaces.
        "text": sent.get("text"),
        "action": sent.get("action"),
        "sent_at": sent.get("created_at"),
        "state": state,
        "error": error,
        "steps": steps,
        "versions": conversation
            .state
            .images
            .iter()
            .filter(|image| made.contains(image.id.as_str()))
            .map(|image| version(conversation, image))
            .collect::<Vec<_>>(),
        "reply": replies.join("\n\n"),
    })
}

/// How a message's run ended, and why when it failed.
fn outcome(events: &[&JsonObject], running: bool) -> (&'static str, Option<Value>) {
    if running {
        return ("running", None);
    }
    // The user can have the window run a message again: the last run counts.
    let started = events
        .iter()
        .rposition(|event| {
            event_type(event) == "run_state" && text(event, "status") == Some("running")
        })
        .map_or(0, |index| index + 1);
    let run = &events[started..];
    let find = |kind: &str| run.iter().rfind(|event| event_type(event) == kind);
    if !run.iter().any(|event| event_type(event) == "run_state") {
        // Maskette was closed meanwhile.
        return ("interrupted", None);
    }
    if let Some(error) = find("error") {
        return (
            "failed",
            Some(error_out(text(error, "code"), text(error, "message"))),
        );
    }
    if let Some(notice) = find("notice") {
        let code = text(notice, "code");
        return match code {
            Some("cancelled") => ("cancelled", None),
            _ => ("failed", Some(error_out(code, None))),
        };
    }
    match find("tool") {
        Some(step) if text(step, "status") == Some("failed") => match text(step, "error_code") {
            Some("cancelled") => ("cancelled", None),
            code => ("failed", Some(error_out(code, text(step, "error")))),
        },
        _ => ("finished", None),
    }
}
