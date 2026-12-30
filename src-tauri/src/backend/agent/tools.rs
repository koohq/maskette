//! The tools the agent's model can call, and the editor actions that reuse
//! them. Each one wraps the generation pipeline (see
//! [`crate::backend::generation`]).
//!
//! Ported from the old backend's `app/agent/tools.py`.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use image::DynamicImage;
use serde_json::{Value, json};

use super::llm::ToolSpec;
use super::store::{
    AgentState, Conversation, DESIGN_ROLES, DesignImage, Entry, event_seq, event_type,
};
use crate::backend::SharedState;
use crate::backend::chat_api::JsonObject;
use crate::backend::failure::Failure;
use crate::backend::generation::analysis::{self, AnalysisError, AnalysisRequest};
use crate::backend::generation::design_notes::{self, DesignNotesRequest, Picture, Section};
use crate::backend::generation::{
    self, EyeDetail, GenerationRequest, LocalEdit, Mode, ReferenceDescription,
};
use crate::backend::ids;
use crate::backend::references;
use crate::backend::safety::sanitize_user_text;

pub const GENERATION_TOOLS: [&str; 6] = [
    "generate_design",
    "revise_design",
    "generate_front_view",
    "revise_front_view",
    "generate_turnaround",
    "generate_eye_detail",
];

pub(crate) const APPROVED_DESIGN_NOTE: &str = "User-approved 2D character design from stage 1 (it may include the user's manual edits). It is the primary design source: convert it into the physical head shell while keeping its face, eyes, expression, hairstyle, colors, and accessories.";

const MAX_LOCAL_EDIT_SIDE: u32 = 4096;
const LOCAL_REVISIONS_DIR: &str = "local-revisions";

pub fn tool_specs() -> Vec<ToolSpec> {
    let instructions = json!({
        "type": "string",
        "description": "Extra design requirements from the user, written as short descriptive phrases. Include what has to stay hidden or left out, not only what shows.",
    });
    let changes =
        json!({"type": "string", "description": "The requested changes, concrete and visual."});
    vec![
        ToolSpec {
            name: "analyze_references",
            description: "Run the safety check and head-detail analysis on all uploaded character reference images. Call this once after the user uploads references (and again if they add new ones), before generating the character design. Returns the detected features (hair, eyes, ears, headwear...).",
            parameters: json!({
                "type": "object",
                "properties": {"focus_note": {
                    "type": "string",
                    "description": "Everything the user said about how the head should look, copied in full in their own words, not summarized: every detail, which side it is on, and what must stay hidden or be left out (such as an ear covered by hair). The analysis and the image model see only this text, never the chat, so whatever is missing here is lost. May be empty.",
                }},
                "required": [],
            }),
        },
        ToolSpec {
            name: "generate_design",
            description: "Stage 1. Draw a clean 2D character design of the head (anime illustration on white, not the physical head shell) from the character references: either a front view or a four-view sheet. The user can then edit it by hand and approve it. Costs one image generation and takes 1-3 minutes.",
            parameters: json!({
                "type": "object",
                "properties": {
                    "view": {
                        "type": "string",
                        "enum": ["front", "turnaround"],
                        "description": "front = one front view (default); turnaround = front, three-quarter, side and back.",
                    },
                    "instructions": instructions,
                    "base_image_id": {
                        "type": "string",
                        "description": "For view=turnaround: an existing design front view to expand into four views.",
                    },
                },
                "required": [],
            }),
        },
        ToolSpec {
            name: "revise_design",
            description: "Stage 1. Redraw an existing character design (front or four-view) with change instructions, keeping everything else. Costs one image generation.",
            parameters: json!({
                "type": "object",
                "properties": {
                    "instructions": changes,
                    "base_image_id": {
                        "type": "string",
                        "description": "Design image id to start from. Defaults to the current design.",
                    },
                },
                "required": ["instructions"],
            }),
        },
        ToolSpec {
            name: "approve_design",
            description: "Mark a character design image as approved by the user. Only call this when the user has explicitly said in their latest message that they accept that design. Required before generate_front_view.",
            parameters: json!({
                "type": "object",
                "properties": {"image_id": {"type": "string", "description": "Design image id the user approved."}},
                "required": ["image_id"],
            }),
        },
        ToolSpec {
            name: "generate_front_view",
            description: "Stage 2. Generate the front view of the physical kigurumi head shell (product photo) from the approved character design. Costs one image generation and takes 1-3 minutes.",
            parameters: json!({
                "type": "object",
                "properties": {
                    "instructions": instructions,
                    "skip_design": {
                        "type": "boolean",
                        "description": "Generate straight from the character references without an approved design. Only when the user explicitly asked to skip the design stage.",
                    },
                },
                "required": [],
            }),
        },
        ToolSpec {
            name: "revise_front_view",
            description: "Stage 2. Regenerate the head shell front view based on an existing one plus change instructions (e.g. 'make the eyes rounder', 'shorter bangs'). Costs one image generation.",
            parameters: json!({
                "type": "object",
                "properties": {
                    "instructions": changes,
                    "base_image_id": {
                        "type": "string",
                        "description": "Front image id to start from. Defaults to the current front view.",
                    },
                },
                "required": ["instructions"],
            }),
        },
        ToolSpec {
            name: "approve_front_view",
            description: "Mark a head shell front view as approved by the user. Only call this when the user has explicitly said in their latest message that they accept that image. Required before generate_turnaround.",
            parameters: json!({
                "type": "object",
                "properties": {"image_id": {"type": "string", "description": "Front image id the user approved."}},
                "required": ["image_id"],
            }),
        },
        ToolSpec {
            name: "generate_turnaround",
            description: "Stage 2. Generate the head shell four-view turnaround sheet (front, three-quarter, side, back) from the approved head shell front view. Costs one image generation and takes 1-3 minutes.",
            parameters: json!({
                "type": "object",
                "properties": {"instructions": {
                    "type": "string",
                    "description": "Optional notes for the turnaround, such as back-of-head hair details.",
                }},
                "required": [],
            }),
        },
        ToolSpec {
            name: "generate_eye_detail",
            description: "Stage 2. Draw the eyes and eyebrows of the approved head shell front view large and sharp, because the eye design is hard to read in the small front view. It keeps the design as it is. Costs one image generation and takes about a minute. Only call it when the user asked for it or said yes to your offer.",
            parameters: json!({"type": "object", "properties": {}, "required": []}),
        },
        ToolSpec {
            name: "write_design_notes",
            description: "Stage 2. Write the design notes: the shapes and colours of the eyes, brows, mouth, skin, hair, ears and accessories of the approved head shell front view in words, to go with the pictures, read from it, its turnaround and its eye close-up by the image-reading analysis model. They are shown to the user as a card they can copy or save. Call it when the user said yes to your offer or asks for the notes, again to correct them or to add something the user wants written (instructions), or to write them in another language (language). Costs one analysis call.",
            parameters: json!({
                "type": "object",
                "properties": {
                    "language": {
                        "type": "string",
                        "enum": design_notes::LANGUAGES,
                        "description": "The language to write the notes in. Omit it for the user's language, or to keep the language of notes written before.",
                    },
                    "instructions": {
                        "type": "string",
                        "description": "Optional: the user's corrections to the notes, or requests the pictures cannot show (such as a part that should come off), in their words.",
                    },
                },
                "required": [],
            }),
        },
    ]
}

/// A failure the model hears about and can recover from.
pub type ToolResult = Result<Value, Failure>;

/// What a running tool may touch.
pub struct ToolContext {
    pub state: SharedState,
    pub entry: Arc<Entry>,
    /// The tool's timeline event, for progress.
    pub seq: u64,
    pub cancelled: Arc<AtomicBool>,
}

impl ToolContext {
    pub fn progress(&self, value: u32, phase: &str) {
        let mut conversation = self.entry.lock();
        self.entry.replace_event(
            &mut conversation,
            self.seq,
            json!({"progress": value, "phase": phase}),
        );
    }

    fn data_dir(&self) -> &Path {
        &self.state.data_dir
    }
}

/// Python's `str(arguments.get(key) or "")`.
fn arg_text(arguments: &JsonObject, key: &str) -> String {
    match arguments.get(key) {
        None | Some(Value::Null | Value::Bool(false)) => String::new(),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) if number.as_f64() == Some(0.0) => String::new(),
        Some(Value::Bool(true)) => "True".to_owned(),
        Some(other) => other.to_string(),
    }
}

fn arg_flag(arguments: &JsonObject, key: &str) -> bool {
    match arguments.get(key) {
        None | Some(Value::Null | Value::Bool(false)) => false,
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Number(number)) => number.as_f64() != Some(0.0),
        Some(Value::Array(items)) => !items.is_empty(),
        Some(Value::Object(fields)) => !fields.is_empty(),
        Some(Value::Bool(true)) => true,
    }
}

fn clean_text(text: &str) -> String {
    sanitize_user_text(text).trim().to_owned()
}

pub fn reference_key(kind: &str, key: &str) -> String {
    format!("{kind}:{key}")
}

/// The `action` of the user message a retry adds to the timeline.
pub const RETRY_ACTION: &str = "retry_image";

/// The newest generated version and the tool call that makes it again: the
/// same tool, instructions and base version, run without the model. `None`
/// when no version may be retried.
///
/// Nothing new is stored: the version keeps its instructions and base, and
/// the `tool` event just before it names the tool that made it (an annotated
/// regeneration also saves an `agent` version, so its source cannot tell).
/// The tool reads the references and the image model when it runs again.
pub fn retry_call(conversation: &Conversation) -> Option<(&DesignImage, &'static str, JsonObject)> {
    let state = &conversation.state;
    // The screen's eye correction copies a version; the retry stays with
    // the version it copied.
    let image = state
        .images
        .iter()
        .rev()
        .find(|image| image.source != "auto_symmetry")?;
    if image.source != "agent" {
        return None;
    }
    let approved = |id: &str| {
        [&state.approved_design_id, &state.approved_front_id]
            .iter()
            .any(|approved| approved.as_deref() == Some(id))
    };
    let copy_approved = state.images.iter().any(|copy| {
        copy.source == "auto_symmetry"
            && copy.parent_id.as_deref() == Some(image.id.as_str())
            && approved(&copy.id)
    });
    if approved(&image.id) || copy_approved {
        return None;
    }
    // Once the user has said something else, the chat has moved on.
    let later_message = conversation.events.iter().any(|event| {
        event_seq(event) > image.created_seq
            && event_type(event) == "user_message"
            && event.get("action").and_then(Value::as_str) != Some(RETRY_ACTION)
    });
    if later_message {
        return None;
    }
    let made_by = conversation
        .events
        .iter()
        .rev()
        .find(|event| event_seq(event) < image.created_seq && event_type(event) == "tool")?
        .get("tool")
        .and_then(Value::as_str)?;
    let parent = match image.parent_id.as_deref() {
        Some(id) => Some(state.image(Some(id))?),
        None => None,
    };
    let parent_id = parent.map(|parent| Value::from(parent.id.clone()));
    let made_from_approved =
        |approved: &Option<String>| image.parent_id.is_some() && image.parent_id == *approved;
    let mut arguments = JsonObject::new();
    arguments.insert("instructions".to_owned(), image.instructions.clone().into());
    let tool = match made_by {
        "generate_design" => {
            if image.role == "design_turnaround" {
                arguments.insert("view".to_owned(), "turnaround".into());
                if let Some(parent_id) = parent_id {
                    arguments.insert("base_image_id".to_owned(), parent_id);
                }
            }
            "generate_design"
        }
        // The base is pinned: the current version is the retried one now.
        "revise_design" => {
            arguments.insert("base_image_id".to_owned(), parent_id?);
            "revise_design"
        }
        "revise_front_view" => {
            arguments.insert("base_image_id".to_owned(), parent_id?);
            "revise_front_view"
        }
        // Made from the approved design, or without one (skip_design).
        "generate_front_view" if image.parent_id == state.approved_design_id => {
            arguments.insert("skip_design".to_owned(), parent.is_none().into());
            "generate_front_view"
        }
        "generate_turnaround" if made_from_approved(&state.approved_front_id) => {
            "generate_turnaround"
        }
        "generate_eye_detail" if made_from_approved(&state.approved_front_id) => {
            arguments.clear();
            "generate_eye_detail"
        }
        _ => return None,
    };
    Some((image, tool, arguments))
}

pub async fn run_tool(name: &str, arguments: &JsonObject, context: &ToolContext) -> ToolResult {
    match name {
        "analyze_references" => analyze_references(arguments, context).await,
        "generate_design" => generate_design(arguments, context).await,
        "revise_design" => revise_design(arguments, context).await,
        "approve_design" => approve_design_tool(arguments, context),
        "generate_front_view" => generate_front_view(arguments, context).await,
        "revise_front_view" => revise_front_view(arguments, context).await,
        "approve_front_view" => approve_front_view(arguments, context),
        "generate_turnaround" => generate_turnaround(arguments, context).await,
        "generate_eye_detail" => generate_eye_detail(context).await,
        "write_design_notes" => write_design_notes(arguments, context).await,
        other => Err(format!("Unknown tool '{other}'").into()),
    }
}

/// Where a stored analysis lists the ids of the references it read.
const ANALYSED_IDS: &str = "reference_ids";

/// Whether the project's analysis read a reference. One stored before the
/// ids were kept does not say, so it counts as having read them all.
pub fn analysis_read(state: &AgentState, reference_id: &str) -> bool {
    let Some(analysis) = &state.analysis else {
        return false;
    };
    match analysis.get(ANALYSED_IDS).and_then(Value::as_array) {
        Some(ids) => ids.iter().any(|id| id.as_str() == Some(reference_id)),
        None => true,
    }
}

/// Whether `tool` would generate without the analysed details although the
/// project had them: they went with a deleted reference, and the references
/// that are left have not been read since.
pub fn lost_its_analysis(conversation: &Conversation, tool: &str) -> bool {
    let state = &conversation.state;
    // The tools that use `detail_lock`.
    matches!(tool, "generate_design" | "generate_front_view")
        && state.analysis.is_none()
        && !state.references.is_empty()
        && conversation.events.iter().any(|event| {
            let is = |field, value| event.get(field).and_then(Value::as_str) == Some(value);
            is("type", "tool") && is("tool", "analyze_references") && is("status", "succeeded")
        })
}

async fn analyze_references(arguments: &JsonObject, context: &ToolContext) -> ToolResult {
    let (locale, keys, ids, descriptions, session) = {
        let conversation = context.entry.lock();
        let state = &conversation.state;
        if state.references.is_empty() {
            return Err(Failure::coded(
                "no_references",
                "No reference images uploaded yet. Ask the user to upload at least one character image.",
            ));
        }
        let descriptions = state
            .references
            .iter()
            .filter(|reference| !reference.note.is_empty())
            .map(|reference| ReferenceDescription {
                reference_key: reference_key(&reference.kind, &reference.key),
                description: reference.note.clone(),
            })
            .collect();
        (
            conversation.locale.clone(),
            character_reference_keys(&conversation),
            state
                .references
                .iter()
                .map(|reference| reference.id.clone())
                .collect::<Vec<_>>(),
            descriptions,
            state.character_session_id.clone(),
        )
    };
    let focus_note = clean_text(&arg_text(arguments, "focus_note"));
    let backend = analysis::analysis_backend(&context.state.settings.settings())?;
    let analysis_id = ids::uuid4();
    context.progress(10, "analyzing");
    let request = AnalysisRequest {
        free_text: focus_note.clone(),
        locale: locale.clone(),
        reference_keys: keys,
        reference_descriptions: descriptions,
        character_session_id: session,
        analysis_id: analysis_id.clone(),
    };
    let result = match backend.analyze(&context.state, &request).await {
        Ok(result) => result,
        Err(AnalysisError::Rejected { reason, message }) => {
            context.entry.lock().state.analysis = None;
            return Err(Failure::coded(
                "reference_rejected",
                format!("Reference rejected ({reason}): {message}"),
            )
            .with_detail(if message == reason { "" } else { &message })
            .with("reason", reason));
        }
        Err(AnalysisError::Failed(message)) => return Err(message),
    };
    let result = analysis::ensure_user_requirement(
        analysis::filter_head_details(result),
        &focus_note,
        &locale,
    );
    let mut stored = analysis::stored_analysis(&analysis_id, &focus_note, &result);
    stored[ANALYSED_IDS] = json!(ids);
    context.entry.lock().state.analysis = Some(stored);
    Ok(json!({
        "ok": true,
        "features": result.features.iter().map(|feature| json!({
            "kind": feature.kind, "label": feature.label, "description": feature.description,
        })).collect::<Vec<_>>(),
        "warnings": result.warnings,
    }))
}

fn require_character_references(conversation: &Conversation) -> Result<(), Failure> {
    let references = &conversation.state.references;
    if references.is_empty() {
        return Err(Failure::coded(
            "no_references",
            "No reference images uploaded yet.",
        ));
    }
    if !references.iter().any(|reference| reference.kind == "front") {
        return Err(Failure::coded(
            "no_front_reference",
            "No reference is marked as the main front reference.",
        ));
    }
    Ok(())
}

fn character_reference_keys(conversation: &Conversation) -> Vec<String> {
    conversation
        .state
        .references
        .iter()
        .map(|reference| reference_key(&reference.kind, &reference.key))
        .collect()
}

/// The references as helpers of another primary image: the front loses its
/// rank, the other tags (side, back...) still say what each image shows.
fn supplemental_keys(conversation: &Conversation) -> Vec<String> {
    conversation
        .state
        .references
        .iter()
        .map(|reference| {
            let kind = if reference.kind == "front" {
                "supplemental"
            } else {
                &reference.kind
            };
            reference_key(kind, &reference.key)
        })
        .collect()
}

/// The analysed details, as the lock that keeps them in generated images.
/// Only the character design and the head shell front view carry it (the
/// compare harness's `LOCKED_MODES` follows this).
fn detail_lock(conversation: &Conversation) -> Option<Value> {
    conversation
        .state
        .analysis
        .as_ref()
        .map(analysis::detail_lock)
}

fn request_for(conversation: &Conversation, mode: Mode, free_text: &str) -> GenerationRequest {
    let mut request = GenerationRequest::new(
        &conversation.state.character_session_id,
        &conversation.locale,
        mode,
    );
    request.free_text = free_text.to_owned();
    request
}

async fn generate_design(arguments: &JsonObject, context: &ToolContext) -> ToolResult {
    let view = arg_text(arguments, "view");
    let view = if view.is_empty() {
        "front".to_owned()
    } else {
        view
    };
    if view != "front" && view != "turnaround" {
        return Err("view must be 'front' or 'turnaround'.".into());
    }
    let instructions = clean_text(&arg_text(arguments, "instructions"));
    let (request, base) = {
        let conversation = context.entry.lock();
        require_character_references(&conversation)?;
        let base_id = arg_text(arguments, "base_image_id");
        let base = if base_id.is_empty() {
            None
        } else {
            match conversation.state.image(Some(&base_id)) {
                Some(image) if image.role == "design" => Some(image.clone()),
                _ => return Err("base_image_id must be a design front view.".into()),
            }
        };
        if base.is_some() && view != "turnaround" {
            return Err("base_image_id is only used for view=turnaround; use revise_design to change a design.".into());
        }
        let mode = if view == "turnaround" {
            Mode::CharacterTurnaround
        } else {
            Mode::CharacterFront
        };
        let mut request = request_for(&conversation, mode, &instructions);
        request.reference_keys = match &base {
            // Expand an existing (maybe hand-edited) front design; the raw
            // references only clarify hidden details.
            Some(base) => std::iter::once(reference_key("design", &base.reference_key))
                .chain(supplemental_keys(&conversation))
                .collect(),
            None => character_reference_keys(&conversation),
        };
        request.detail_lock = detail_lock(&conversation);
        (request, base)
    };
    let role = if view == "turnaround" {
        "design_turnaround"
    } else {
        "design"
    };
    let image = run_generation(
        context,
        request,
        role,
        &instructions,
        base.as_ref(),
        "agent",
    )
    .await?;
    Ok(image_result(&image))
}

async fn revise_design(arguments: &JsonObject, context: &ToolContext) -> ToolResult {
    let instructions = clean_text(&arg_text(arguments, "instructions"));
    if instructions.is_empty() {
        return Err("instructions must describe the change.".into());
    }
    let (request, base) = {
        let conversation = context.entry.lock();
        let state = &conversation.state;
        let base_id = arg_text(arguments, "base_image_id");
        let base_id = if base_id.is_empty() {
            state.current_design_id.clone()
        } else {
            Some(base_id)
        };
        let Some(base) = state
            .image(base_id.as_deref())
            .filter(|image| DESIGN_ROLES.contains(&image.role.as_str()))
            .cloned()
        else {
            return Err("No character design to revise. Call generate_design first.".into());
        };
        let (kind, mode) = if base.role == "design_turnaround" {
            ("design", Mode::CharacterTurnaround)
        } else {
            ("front", Mode::CharacterRevision)
        };
        let mut request = request_for(&conversation, mode, &instructions);
        request.reference_keys = vec![reference_key(kind, &base.reference_key)];
        (request, base)
    };
    let image = run_generation(
        context,
        request,
        &base.role,
        &instructions,
        Some(&base),
        "agent",
    )
    .await?;
    Ok(image_result(&image))
}

/// Refuses what only the user may do, in a project another app has used:
/// whatever that app wrote there, now or earlier, it cannot approve. The
/// approve buttons do not come through here, but the model may call the
/// approve tool after one all the same (see [`already_approved`]).
fn only_by_button(conversation: &Conversation) -> Result<(), Failure> {
    if conversation.used_by_other_app() {
        return Err(Failure::coded(
            "approve_in_window",
            "Another app has worked on this project, so a chat message cannot approve a version or skip the design stage. Only the user can approve, with the approve button in Maskette's window. Tell them so and stop; do not try again.",
        ));
    }
    Ok(())
}

/// Whether the model approves, in a project another app has used, what the
/// user has already approved (`approved`), as it may do right after a click
/// on the button. That changes nothing, and refusing it would stop the
/// assistant short of the next image.
fn already_approved(conversation: &Conversation, approved: Option<&str>, image_id: &str) -> bool {
    conversation.used_by_other_app() && approved == Some(image_id)
}

fn approve_design_tool(arguments: &JsonObject, context: &ToolContext) -> ToolResult {
    let mut conversation = context.entry.lock();
    let image_id = arg_text(arguments, "image_id");
    let approved = conversation.state.approved_design_id.as_deref();
    if already_approved(&conversation, approved, &image_id) {
        return Ok(json!({"ok": true, "approved_design_id": image_id}));
    }
    only_by_button(&conversation)?;
    let Some(image) = conversation
        .state
        .image(Some(&image_id))
        .filter(|image| DESIGN_ROLES.contains(&image.role.as_str()))
        .cloned()
    else {
        return Err("Unknown design image id.".into());
    };
    if conversation.state.last_user_seq <= image.created_seq {
        return Err(
            "The user has not responded since this design was shown. Ask them to confirm it first."
                .into(),
        );
    }
    approve_design(&context.entry, &mut conversation, &image);
    Ok(json!({"ok": true, "approved_design_id": image.id}))
}

pub fn approve_design(entry: &Entry, conversation: &mut Conversation, image: &DesignImage) {
    conversation.state.approved_design_id = Some(image.id.clone());
    conversation.state.current_design_id = Some(image.id.clone());
    entry.emit(
        conversation,
        "design_approved",
        json!({"image_id": image.id, "url": image.url}),
    );
}

async fn generate_front_view(arguments: &JsonObject, context: &ToolContext) -> ToolResult {
    let instructions = clean_text(&arg_text(arguments, "instructions"));
    let (request, design) = {
        let conversation = context.entry.lock();
        let design = conversation
            .state
            .image(conversation.state.approved_design_id.as_deref())
            .cloned();
        let mut request = request_for(&conversation, Mode::FrontDesign, &instructions);
        match &design {
            None => {
                if !arg_flag(arguments, "skip_design") {
                    return Err("No approved character design yet. Generate a design with generate_design and wait for the user to approve it, or pass skip_design=true only if the user explicitly asked to skip the design stage.".into());
                }
                only_by_button(&conversation)?;
                require_character_references(&conversation)?;
                request.reference_keys = character_reference_keys(&conversation);
            }
            Some(design) => {
                // The approved design (with the user's edits) is the locked
                // source; raw references would pull the result back toward
                // the unedited character, so they stay out.
                let key = reference_key("design", &design.reference_key);
                request.reference_descriptions = vec![ReferenceDescription {
                    reference_key: key.clone(),
                    description: APPROVED_DESIGN_NOTE.to_owned(),
                }];
                request.reference_keys = vec![key];
            }
        }
        request.detail_lock = detail_lock(&conversation);
        (request, design)
    };
    let image = run_generation(
        context,
        request,
        "front",
        &instructions,
        design.as_ref(),
        "agent",
    )
    .await?;
    context.entry.lock().state.current_front_id = Some(image.id.clone());
    Ok(image_result(&image))
}

async fn revise_front_view(arguments: &JsonObject, context: &ToolContext) -> ToolResult {
    let instructions = clean_text(&arg_text(arguments, "instructions"));
    if instructions.is_empty() {
        return Err("instructions must describe the change.".into());
    }
    let (request, base) = {
        let conversation = context.entry.lock();
        let state = &conversation.state;
        let base_id = arg_text(arguments, "base_image_id");
        let base_id = if base_id.is_empty() {
            state.current_front_id.clone()
        } else {
            Some(base_id)
        };
        let Some(base) = state
            .image(base_id.as_deref())
            .filter(|image| image.role == "front")
            .cloned()
        else {
            return Err("No front-view image to revise. Generate one first.".into());
        };
        let mut request = request_for(&conversation, Mode::FrontRevision, &instructions);
        request.reference_keys = vec![reference_key("front", &base.reference_key)];
        (request, base)
    };
    let image = run_generation(
        context,
        request,
        "front",
        &instructions,
        Some(&base),
        "agent",
    )
    .await?;
    context.entry.lock().state.current_front_id = Some(image.id.clone());
    Ok(image_result(&image))
}

fn approve_front_view(arguments: &JsonObject, context: &ToolContext) -> ToolResult {
    let mut conversation = context.entry.lock();
    let image_id = arg_text(arguments, "image_id");
    let approved = conversation.state.approved_front_id.as_deref();
    if already_approved(&conversation, approved, &image_id) {
        return Ok(json!({"ok": true, "approved_image_id": image_id}));
    }
    only_by_button(&conversation)?;
    let Some(image) = conversation
        .state
        .image(Some(&image_id))
        .filter(|image| image.role == "front")
        .cloned()
    else {
        return Err("Unknown front image id.".into());
    };
    if conversation.state.last_user_seq <= image.created_seq {
        // The model must not approve on its own: the user has to have
        // spoken after seeing the image.
        return Err(
            "The user has not responded since this image was shown. Ask them to confirm it first."
                .into(),
        );
    }
    conversation.state.approved_front_id = Some(image.id.clone());
    conversation.state.current_front_id = Some(image.id.clone());
    context.entry.emit(
        &mut conversation,
        "front_approved",
        json!({"image_id": image.id, "url": image.url}),
    );
    Ok(json!({"ok": true, "approved_image_id": image.id}))
}

async fn generate_turnaround(arguments: &JsonObject, context: &ToolContext) -> ToolResult {
    let instructions = clean_text(&arg_text(arguments, "instructions"));
    let (request, approved) = {
        let conversation = context.entry.lock();
        let state = &conversation.state;
        let Some(approved) = state.image(state.approved_front_id.as_deref()).cloned() else {
            return Err("No approved front view. Show the front view to the user and wait for their approval first.".into());
        };
        let mut request = request_for(&conversation, Mode::Turnaround, &instructions);
        request.reference_keys = vec![reference_key("front", &approved.reference_key)];
        if let Some(design) = state
            .image(state.approved_design_id.as_deref())
            .filter(|design| design.role == "design_turnaround")
        {
            // The four-view design shows the sides and back of the hair
            // that the front view cannot.
            request
                .reference_keys
                .push(reference_key("design_extra", &design.reference_key));
        }
        (request, approved)
    };
    let image = run_generation(
        context,
        request,
        "turnaround",
        &instructions,
        Some(&approved),
        "agent",
    )
    .await?;
    Ok(image_result(&image))
}

/// The eyes of the approved front view, drawn larger for the mask maker.
async fn generate_eye_detail(context: &ToolContext) -> ToolResult {
    let (request, approved) = {
        let conversation = context.entry.lock();
        let state = &conversation.state;
        let Some(approved) = state.image(state.approved_front_id.as_deref()).cloned() else {
            return Err("No approved front view. Show the front view to the user and wait for their approval first.".into());
        };
        let base = reference_path(context.data_dir(), &approved.reference_key)
            .filter(|path| path.is_file())
            .ok_or("The approved front view's file is missing on disk.")?;
        let mut request = request_for(&conversation, Mode::EyeDetail, "");
        request.eye_detail = Some(EyeDetail {
            base_image_path: base,
            region: None,
        });
        (request, approved)
    };
    let image = run_generation(context, request, "eyes", "", Some(&approved), "agent").await?;
    Ok(image_result(&image))
}

/// The words for the mask maker that go with the approved front view and
/// the pictures made from it.
async fn write_design_notes(arguments: &JsonObject, context: &ToolContext) -> ToolResult {
    let asked = arg_text(arguments, "language");
    let user_notes = clean_text(&arg_text(arguments, "instructions"));
    let (request, front_id, views) = {
        let conversation = context.entry.lock();
        let state = &conversation.state;
        let Some(approved) = state.image(state.approved_front_id.as_deref()) else {
            return Err("No approved front view. Show the front view to the user and wait for their approval first.".into());
        };
        // The newest of each kind made from it.
        let newest = |role: &str| {
            state.images.iter().rev().find(|image| {
                image.role == role && image.parent_id.as_deref() == Some(approved.id.as_str())
            })
        };
        let mut pictures = vec![Picture {
            view: "front",
            key: approved.reference_key.clone(),
        }];
        for view in ["turnaround", "eyes"] {
            if let Some(image) = newest(view) {
                pictures.push(Picture {
                    view,
                    key: image.reference_key.clone(),
                });
            }
        }
        // Notes for this front view are kept, and so is their language
        // unless another one is asked for.
        let earlier = state.design_notes.as_ref().filter(|notes| {
            notes.get("front_id").and_then(Value::as_str) == Some(approved.id.as_str())
        });
        let language = [asked.as_str()]
            .into_iter()
            .chain(
                earlier
                    .and_then(|notes| notes.get("language"))
                    .and_then(Value::as_str),
            )
            .chain([conversation.locale.as_str()])
            .find(|language| design_notes::LANGUAGES.contains(language))
            .unwrap_or("en")
            .to_owned();
        let previous = earlier
            .and_then(|notes| notes.get("sections"))
            .and_then(|sections| serde_json::from_value::<Vec<Section>>(sections.clone()).ok())
            .unwrap_or_default();
        let views: Vec<&str> = pictures.iter().map(|picture| picture.view).collect();
        (
            DesignNotesRequest {
                language,
                pictures,
                user_notes,
                previous,
                character_session_id: state.character_session_id.clone(),
                notes_id: ids::short_hex(12),
            },
            approved.id.clone(),
            json!(views),
        )
    };
    let backend = analysis::analysis_backend(&context.state.settings.settings())?;
    context.progress(10, "writing_notes");
    let sections = design_notes::write(&context.state, &backend, &request).await?;
    if context.cancelled.load(Ordering::SeqCst) {
        return Err(Failure::cancelled());
    }
    let notes = json!({
        "front_id": front_id,
        "language": request.language,
        "views": views,
        "sections": sections,
    });
    let mut conversation = context.entry.lock();
    conversation.state.design_notes = Some(notes.clone());
    context.entry.emit(&mut conversation, "design_notes", notes);
    Ok(json!({
        "ok": true,
        "shown_to_user": true,
        "language": request.language,
        "notes": sections
            .iter()
            .map(|section| (section.key.clone(), Value::from(section.text.clone())))
            .collect::<JsonObject>(),
    }))
}

async fn run_generation(
    context: &ToolContext,
    mut request: GenerationRequest,
    role: &str,
    instructions: &str,
    parent: Option<&DesignImage>,
    source: &str,
) -> Result<DesignImage, Failure> {
    let settings = context.state.settings.settings();
    let backend = generation::image_backend(&settings)?;
    request.window_reflections = settings.window_reflections();
    if source == "local_revision" && !backend.supports_local_revision() {
        return Err("The configured image backend does not support local regeneration.".into());
    }
    if context.cancelled.load(Ordering::SeqCst) {
        return Err(Failure::cancelled());
    }
    context.progress(5, "generating");
    // The job's own steps (15, 45, 90) move the bar on from here.
    let progress = |value: u32, phase: &str| context.progress(value, phase);
    let output = backend
        .generate(&context.state, &request, &context.cancelled, &progress)
        .await
        .map_err(|error| {
            if context.cancelled.load(Ordering::SeqCst) {
                error
            } else {
                // A coded failure keeps its code: the screen says it in
                // the user's language.
                Failure {
                    message: format!("Generation failed: {error}"),
                    ..error
                }
            }
        })?;
    #[cfg(test)]
    context
        .state
        .generation_log
        .lock()
        .unwrap()
        .push((output.job_id.clone(), request));
    let mut conversation = context.entry.lock();
    Ok(register_version(
        context.data_dir(),
        &context.entry,
        &mut conversation,
        NewVersion {
            role,
            url: &output.url,
            clean_source: &output.clean_path,
            width: output.width,
            height: output.height,
            instructions,
            parent,
            source,
            job_id: &output.job_id,
            recipe: None,
            request_id: None,
        },
    )?)
}

pub struct NewVersion<'a> {
    pub role: &'a str,
    pub url: &'a str,
    pub clean_source: &'a Path,
    pub width: u32,
    pub height: u32,
    pub instructions: &'a str,
    pub parent: Option<&'a DesignImage>,
    pub source: &'a str,
    pub job_id: &'a str,
    pub recipe: Option<Value>,
    /// The request of another app that imported it.
    pub request_id: Option<&'a str>,
}

/// Adds an image to the project's versions and announces it.
pub fn register_version(
    data_dir: &Path,
    entry: &Entry,
    conversation: &mut Conversation,
    version: NewVersion<'_>,
) -> Result<DesignImage, String> {
    let state = &conversation.state;
    let count = state
        .images
        .iter()
        .filter(|image| image.role == version.role)
        .count();
    let image_id = format!("{}-{}", version.role, count + 1);
    let reference_key =
        copy_into_references(data_dir, &conversation.id, version.clean_source, &image_id)?;
    let image = DesignImage {
        id: image_id,
        role: version.role.to_owned(),
        job_id: version.job_id.to_owned(),
        url: version.url.to_owned(),
        reference_key,
        width: version.width,
        height: version.height,
        instructions: version.instructions.to_owned(),
        created_seq: conversation.next_seq(),
        parent_id: version.parent.map(|parent| parent.id.clone()),
        source: version.source.to_owned(),
        recipe: version.recipe,
        request_id: version.request_id.map(str::to_owned),
    };
    conversation.state.images.push(image.clone());
    if image.role == "front" {
        conversation.state.current_front_id = Some(image.id.clone());
    } else if DESIGN_ROLES.contains(&image.role.as_str()) {
        conversation.state.current_design_id = Some(image.id.clone());
    }
    entry.emit(
        conversation,
        "image",
        json!({
            "image_id": image.id,
            "role": image.role,
            "url": image.url,
            "width": image.width,
            "height": image.height,
            "instructions": image.instructions,
            "parent_id": image.parent_id,
            "source": image.source,
        }),
    );
    Ok(image)
}

/// Where a conversation keeps its files under `references/`.
pub fn conversation_references(data_dir: &Path, conversation_id: &str) -> PathBuf {
    references::root(data_dir)
        .join("agent")
        .join(conversation_id)
}

/// The file behind an object key (`references/...`), inside the folder.
pub fn reference_path(data_dir: &Path, reference_key: &str) -> Option<PathBuf> {
    let relative = reference_key
        .strip_prefix("references/")
        .unwrap_or(reference_key);
    generation::join_plain(&references::root(data_dir), relative)
}

/// Copies clean (unwatermarked) pixels next to the references, so later jobs
/// can attach them.
fn copy_into_references(
    data_dir: &Path,
    conversation_id: &str,
    source: &Path,
    image_id: &str,
) -> Result<String, String> {
    if !source.is_file() {
        return Err("Image file is missing on disk.".to_owned());
    }
    let suffix = source
        .extension()
        .and_then(|extension| extension.to_str())
        .map_or_else(
            || ".png".to_owned(),
            |extension| format!(".{}", extension.to_lowercase()),
        );
    let name = format!("{image_id}{suffix}");
    let folder = conversation_references(data_dir, conversation_id);
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    std::fs::copy(source, folder.join(&name)).map_err(|error| error.to_string())?;
    Ok(format!("references/agent/{conversation_id}/{name}"))
}

fn image_result(image: &DesignImage) -> Value {
    json!({
        "ok": true,
        "image_id": image.id,
        "role": image.role,
        "size": format!("{}x{}", image.width, image.height),
        "shown_to_user": true,
    })
}

fn decode(bytes: &[u8]) -> Option<DynamicImage> {
    image::load_from_memory(bytes).ok()
}

/// The mask's coverage: the alpha channel of an RGBA mask, else its grey.
fn mask_alpha(mask: &DynamicImage) -> image::GrayImage {
    if mask.color() == image::ColorType::Rgba8 || mask.color() == image::ColorType::Rgba16 {
        let rgba = mask.to_rgba8();
        image::GrayImage::from_fn(rgba.width(), rgba.height(), |x, y| {
            image::Luma([rgba.get_pixel(x, y).0[3]])
        })
    } else {
        mask.to_luma8()
    }
}

/// The old `validate_local_edit_images`, as an error code.
fn check_local_edit(
    base: Option<&DynamicImage>,
    mask: Option<&DynamicImage>,
) -> Result<(), &'static str> {
    let base = base.ok_or("local_revision_base_invalid")?;
    let mask = mask.ok_or("local_revision_mask_invalid")?;
    let (width, height) = (base.width(), base.height());
    if width == 0 || height == 0 || width > MAX_LOCAL_EDIT_SIDE || height > MAX_LOCAL_EDIT_SIDE {
        return Err("local_revision_base_invalid");
    }
    if (mask.width(), mask.height()) != (width, height) {
        return Err("local_revision_size_mismatch");
    }
    if mask_alpha(mask).pixels().all(|pixel| pixel.0[0] == 0) {
        return Err("local_revision_mask_empty");
    }
    Ok(())
}

pub struct LocalRevision {
    pub base: DesignImage,
    pub mask: Vec<u8>,
    pub edit_note: String,
    pub lock_outside: bool,
    pub reference_keys: Vec<String>,
    /// The editor's current export (it may hold unsaved deformations);
    /// `None` uses the version's pixels.
    pub base_bytes: Option<Vec<u8>>,
}

/// Regenerates only the masked area of a version. The editor starts it, not
/// the model.
pub async fn run_local_revision(
    context: &ToolContext,
    revision: LocalRevision,
) -> Result<DesignImage, Failure> {
    let base_bytes = match revision.base_bytes {
        Some(bytes) => bytes,
        None => {
            let path = reference_path(context.data_dir(), &revision.base.reference_key)
                .filter(|path| path.is_file())
                .ok_or("Base image file is missing on disk.")?;
            tokio::fs::read(&path)
                .await
                .map_err(|error| error.to_string())?
        }
    };
    let mask_bytes = revision.mask;
    let (base, mask) =
        tokio::task::spawn_blocking(move || (decode(&base_bytes), decode(&mask_bytes)))
            .await
            .map_err(|error| error.to_string())?;
    check_local_edit(base.as_ref(), mask.as_ref())
        .map_err(|code| format!("Invalid mask: {code}"))?;
    let (Some(base), Some(mask)) = (base, mask) else {
        return Err("Invalid mask: local_revision_base_invalid".into());
    };
    let note = clean_text(&revision.edit_note);
    let mut request = {
        let conversation = context.entry.lock();
        request_for(&conversation, Mode::FrontLocalRevision, &note)
    };
    let folder = context
        .data_dir()
        .join(LOCAL_REVISIONS_DIR)
        .join(&request.character_session_id)
        .join(ids::uuid4());
    let (base_path, mask_path) = (folder.join("base.png"), folder.join("mask.png"));
    let (width, height) = (base.width(), base.height());
    {
        let (base_path, mask_path) = (base_path.clone(), mask_path.clone());
        tokio::task::spawn_blocking(move || -> Result<(), String> {
            std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
            base.to_rgba8()
                .save(&base_path)
                .map_err(|error| error.to_string())?;
            mask_alpha(&mask)
                .save(&mask_path)
                .map_err(|error| error.to_string())
        })
        .await
        .map_err(|error| error.to_string())??;
    }
    request.reference_keys = revision.reference_keys;
    request.local_edit = Some(LocalEdit {
        base_image_path: base_path,
        mask_image_path: mask_path,
        edit_note: note.clone(),
        base_width: width,
        base_height: height,
        feather_radius_px: if revision.lock_outside { 3 } else { 16 },
        subject: if DESIGN_ROLES.contains(&revision.base.role.as_str()) {
            "design"
        } else {
            "head_shell"
        },
    });
    let role = revision.base.role.clone();
    run_generation(
        context,
        request,
        &role,
        &note,
        Some(&revision.base),
        "local_revision",
    )
    .await
}

/// Regenerates a front view (design or head shell) from an editor export
/// with the user's annotations drawn on it.
pub async fn run_annotated_revision(
    context: &ToolContext,
    base: &DesignImage,
    annotated: Vec<u8>,
    instructions: &str,
) -> Result<DesignImage, Failure> {
    if base.role != "front" && base.role != "design" {
        return Err("Annotated regeneration only applies to front views.".into());
    }
    let conversation_id = context.entry.lock().id.clone();
    let name = format!("{}.png", ids::short_hex(32));
    let folder = conversation_references(context.data_dir(), &conversation_id).join("annotated");
    tokio::fs::create_dir_all(&folder)
        .await
        .map_err(|error| error.to_string())?;
    tokio::fs::write(folder.join(&name), annotated)
        .await
        .map_err(|error| error.to_string())?;
    let note = clean_text(instructions);
    let mode = if base.role == "design" {
        Mode::CharacterRevision
    } else {
        Mode::FrontRevision
    };
    let mut request = {
        let conversation = context.entry.lock();
        request_for(&conversation, mode, &note)
    };
    request.reference_keys = vec![reference_key(
        "front",
        &format!("references/agent/{conversation_id}/annotated/{name}"),
    )];
    run_generation(context, request, &base.role, &note, Some(base), "agent").await
}
