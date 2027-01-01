//! The routes other apps get, on their own port (see [`super`]). The public
//! guide is `LOCAL-API.md`; keep the two in step. It is part of the app and
//! answered at `/`, so that an AI agent told only the address reads the guide
//! of the version it talks to.
//!
//! What a caller can count on:
//! - Only sending a message can cost money: it starts the assistant, which
//!   calls the AI services set up in the settings. One message makes one
//!   image at most.
//! - Every request that adds something carries a `request_id` of the
//!   caller's. Sent again, it answers with what the first one did
//!   (`repeated`) and does nothing more, so a lost answer is safe to ask
//!   for again.
//! - Files come and go as bytes. No request names a path on this PC.

use std::sync::Arc;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::multipart::{Multipart, MultipartRejection};
use axum::extract::rejection::{JsonRejection, QueryRejection};
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::header::{AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE, HOST, ORIGIN};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::time::Instant;

use super::{image_settings, view};
use crate::backend::SharedState;
use crate::backend::agent::runner::MAX_GENERATIONS_FOR_OTHER_APPS;
use crate::backend::agent::store::{Asker, Conversation, Entry, event_type};
use crate::backend::agent::{self, Form, Message, ScreenVersion, Upload};
use crate::backend::chat_api::JsonObject;
use crate::backend::error::ApiError;
use crate::backend::references::MAX_UPLOAD_BYTES;
use crate::backend::safety::sanitize_user_text;

/// The longest a request for a message's result may wait for it.
const MAX_WAIT_SECONDS: u64 = 60;
/// How often a waiting request looks again.
const LOOK_AGAIN: Duration = Duration::from_millis(250);
const MAX_REQUEST_ID_CHARS: usize = 100;
const GUIDE: &str = include_str!("../../../../LOCAL-API.md");
/// Where the guide says Maskette is; replaced with where it really is.
const GUIDE_HOST: &str = "127.0.0.1:26275";
const GUIDE_PATH: &str = "/";

pub fn router(state: SharedState, port: u16) -> Router {
    let form_limit = DefaultBodyLimit::max(MAX_UPLOAD_BYTES);
    let guard = Guard {
        state: state.clone(),
        hosts: [format!("127.0.0.1:{port}"), format!("localhost:{port}")],
    };
    let guide = Bytes::from(GUIDE.replace(GUIDE_HOST, &guard.hosts[0]));
    Router::new()
        .route(
            GUIDE_PATH,
            get(move || async move {
                let markdown = "text/markdown; charset=utf-8";
                (
                    [(CONTENT_TYPE, markdown), (CACHE_CONTROL, "no-store")],
                    guide,
                )
            }),
        )
        .route("/v1/status", get(status))
        .route("/v1/projects", get(list_projects).post(create_project))
        .route("/v1/projects/{id}", get(get_project))
        .route(
            "/v1/projects/{id}/references",
            post(add_reference).layer(form_limit),
        )
        .route(
            "/v1/projects/{id}/references/{reference_id}",
            patch(tag_reference),
        )
        .route("/v1/projects/{id}/messages", post(send_message))
        .route("/v1/projects/{id}/messages/{request_id}", get(get_message))
        .route("/v1/projects/{id}/cancel", post(cancel))
        .route(
            "/v1/projects/{id}/versions",
            post(import_version).layer(form_limit),
        )
        .route(
            "/v1/projects/{id}/versions/{version_id}/image",
            get(get_image),
        )
        .fallback(|| async { ApiError::new(StatusCode::NOT_FOUND, "not_found") })
        .method_not_allowed_fallback(|| async {
            ApiError::new(StatusCode::METHOD_NOT_ALLOWED, "method_not_allowed")
        })
        .layer(middleware::from_fn_with_state(Arc::new(guard), admit))
        .with_state(state)
}

struct Guard {
    state: SharedState,
    hosts: [String; 2],
}

/// Lets a request in only with the access key, and never one of a web page.
/// The guide needs no key: it is public, holds nothing of the user's, and
/// says how to save the key in the first place.
async fn admit(State(guard): State<Arc<Guard>>, request: Request, next: Next) -> Response {
    if request.uri().path() == GUIDE_PATH {
        return match guard.check_sender(request.headers()) {
            Ok(()) => next.run(request).await,
            Err(refused) => refused.into_response(),
        };
    }
    if let Err(refused) = guard.check(request.headers()) {
        return refused.into_response();
    }
    // The body can come long after the headers. Taken in whole here, so that
    // a request held back is refused once the user takes the key away.
    let (parts, body) = request.into_parts();
    let Ok(body) = axum::body::to_bytes(body, MAX_UPLOAD_BYTES).await else {
        return ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "request_too_large").into_response();
    };
    if let Err(refused) = guard.check(&parts.headers) {
        return refused.into_response();
    }
    next.run(Request::from_parts(parts, Body::from(body))).await
}

/// The access key a request carries.
fn bearer(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(AUTHORIZATION)?.to_str().ok()?;
    value.strip_prefix("Bearer ").map(str::trim)
}

fn key_rejected() -> ApiError {
    ApiError::new(StatusCode::UNAUTHORIZED, "access_key_rejected")
}

impl Guard {
    /// A browser cannot send the key without asking first (CORS), which
    /// nothing here ever allows. Refusing its `Origin`, and any host but this
    /// PC's own (a site can point its name at 127.0.0.1), keeps pages out
    /// even if one got hold of the key.
    fn check_sender(&self, headers: &HeaderMap) -> Result<(), ApiError> {
        let text = |name| {
            headers
                .get(name)
                .and_then(|value| value.to_str().ok())
                .unwrap_or_default()
        };
        if headers.contains_key(ORIGIN) || !self.hosts.iter().any(|own| own == text(HOST)) {
            return Err(ApiError::new(
                StatusCode::FORBIDDEN,
                "web_pages_not_allowed",
            ));
        }
        Ok(())
    }

    /// The key is taken from the header only, so it does not end up in the
    /// addresses that programs log.
    fn check(&self, headers: &HeaderMap) -> Result<(), ApiError> {
        self.check_sender(headers)?;
        if bearer(headers).is_some_and(|key| self.state.external.accepts(key)) {
            Ok(())
        } else {
            Err(key_rejected())
        }
    }
}

/// The caller's id for a request. It is also a part of an address
/// (`/messages/{request_id}`), so it takes only what is plain there.
fn request_id(text: &str) -> Result<&str, ApiError> {
    let plain = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.');
    if text.is_empty() {
        Err(ApiError::bad_request("request_id_required"))
    } else if text.len() > MAX_REQUEST_ID_CHARS
        || !text.bytes().all(plain)
        || !text.as_bytes()[0].is_ascii_alphanumeric()
    {
        Err(ApiError::bad_request("request_id_invalid"))
    } else {
        Ok(text)
    }
}

fn project(state: &SharedState, id: &str) -> Result<Arc<Entry>, ApiError> {
    agent::require(state, id).map_err(own_words)
}

/// The window's API calls a project a conversation.
fn own_words(error: ApiError) -> ApiError {
    let detail = match error.detail.as_str() {
        "conversation_not_found" => "project_not_found",
        "conversation_running" => "project_running",
        "unknown_image" => "version_not_found",
        _ => return error,
    };
    ApiError::new(error.status, detail)
}

async fn status(State(state): State<SharedState>) -> Json<Value> {
    Json(json!({
        "app": "Maskette",
        "version": state.updates.current_version(),
        "image_generation": image_settings(&state),
        "may_cost_money": ["POST /v1/projects/{id}/messages"],
        "limits": {
            "title_chars": agent::MAX_TITLE_CHARS,
            "message_chars": agent::MAX_MESSAGE_CHARS,
            "references_per_project": agent::MAX_REFERENCES_PER_CONVERSATION,
            "images_per_message": MAX_GENERATIONS_FOR_OTHER_APPS,
            "wait_seconds": MAX_WAIT_SECONDS,
        },
    }))
}

async fn list_projects(State(state): State<SharedState>) -> Result<Json<Value>, ApiError> {
    let store = state.clone();
    let entries = agent::blocking(move || store.agent.store.list()).await?;
    let projects: Vec<Value> = entries
        .iter()
        .map(|entry| view::summary(&state, &entry.lock()))
        .collect();
    Ok(Json(json!({"projects": projects})))
}

#[derive(Deserialize)]
struct NewProject {
    #[serde(default)]
    request_id: String,
    #[serde(default)]
    title: String,
    /// The language the assistant answers in: `ja`, `en` or `zh-CN`. The
    /// PC's when missing, as the window starts in.
    locale: Option<String>,
}

async fn create_project(
    State(state): State<SharedState>,
    body: Result<Json<NewProject>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let Json(new) = body?;
    request_id(&new.request_id)?;
    if new.title.trim().is_empty() {
        return Err(ApiError::bad_request("title_required"));
    }
    if new.title.chars().count() > agent::MAX_TITLE_CHARS {
        return Err(ApiError::bad_request("title_too_long"));
    }
    let locale = match new.locale.as_deref() {
        None => agent::sample::ui_locale(sys_locale::get_locales()),
        Some(locale) => ["ja", "en", "zh-CN"]
            .into_iter()
            .find(|known| *known == locale)
            .ok_or_else(|| ApiError::bad_request("locale_invalid"))?,
    };
    let work = state.clone();
    // The one request at a time that looks for its project and makes it.
    let (entry, repeated) = agent::blocking(move || {
        let _creating = work.external.creating();
        let made = work
            .agent
            .store
            .list()
            .into_iter()
            .find(|entry| entry.lock().request_id.as_ref() == Some(&new.request_id));
        match made {
            Some(entry) => Ok((entry, true)),
            None => {
                let asker = Asker::OtherApp {
                    request_id: &new.request_id,
                };
                agent::create_project(&work, locale, &new.title, asker).map(|entry| (entry, false))
            }
        }
    })
    .await??;
    let conversation = entry.lock();
    Ok(Json(json!({
        "project": view::project(&state, &entry, &conversation),
        "repeated": repeated,
    })))
}

async fn get_project(
    State(state): State<SharedState>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let entry = project(&state, &id)?;
    let conversation = entry.lock();
    Ok(Json(view::project(&state, &entry, &conversation)))
}

/// The event an earlier request with this id left in the project.
fn event_of_request<'a>(
    conversation: &'a Conversation,
    kind: &str,
    asker: Asker<'_>,
) -> Option<&'a JsonObject> {
    let request_id = asker.request_id()?;
    conversation.events.iter().find(|event| {
        event_type(event) == kind
            && event.get("request_id").and_then(Value::as_str) == Some(request_id)
    })
}

/// The uploaded picture, checked to be one Maskette can read. Its type is
/// taken from the picture: not every program sends the right one along.
fn picture(form: &mut Form) -> Result<Upload, ApiError> {
    let mut upload = form
        .file("file")
        .ok_or_else(|| ApiError::bad_request("file_required"))?;
    upload.content_type = None;
    image::ImageReader::new(std::io::Cursor::new(&upload.bytes))
        .with_guessed_format()
        .ok()
        .and_then(|reader| reader.into_dimensions().ok())
        .ok_or_else(|| ApiError::bad_request("image_invalid"))?;
    Ok(upload)
}

async fn add_reference(
    State(state): State<SharedState>,
    Path(id): Path<String>,
    form: Result<Multipart, MultipartRejection>,
) -> Result<Json<Value>, ApiError> {
    let entry = project(&state, &id)?;
    let mut form = Form::read(form).await?;
    let request = form.text("request_id");
    let asker = Asker::OtherApp {
        request_id: request_id(&request)?,
    };
    let mut conversation = entry.lock();
    let earlier = event_of_request(&conversation, "references_added", asker)
        .map(|event| event["attachments"][0]["id"].clone());
    let (added, repeated) = if let Some(earlier) = earlier {
        (earlier, true)
    } else {
        let upload = picture(&mut form)?;
        let kind = form.text("kind");
        agent::ensure_idle(&state, &id).map_err(own_words)?;
        let added = agent::add_references(
            &state,
            &entry,
            &mut conversation,
            &[upload],
            (!kind.is_empty()).then_some(kind.as_str()),
            asker,
        )
        .map_err(own_words)?;
        (Value::from(added[0].id.as_str()), false)
    };
    Ok(Json(json!({
        // Kept as the id: the user may have deleted the image since.
        "reference_id": added,
        "references": view::references(&conversation),
        "repeated": repeated,
    })))
}

#[derive(Deserialize)]
struct Tag {
    kind: String,
}

/// Tagging twice is the same as once, so this one needs no `request_id`.
async fn tag_reference(
    State(state): State<SharedState>,
    Path((id, reference_id)): Path<(String, String)>,
    body: Result<Json<Tag>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let entry = project(&state, &id)?;
    let Json(tag) = body?;
    let mut conversation = entry.lock();
    agent::ensure_kept(&entry).map_err(own_words)?;
    if agent::retag_reference(&state, &mut conversation, &reference_id, &tag.kind)
        .map_err(own_words)?
    {
        // Tells the window, which only reads what changes through events.
        entry.emit(&mut conversation, "references_changed", json!({}));
        entry.save(&conversation);
    }
    Ok(Json(json!({"references": view::references(&conversation)})))
}

#[derive(Deserialize)]
struct NewMessage {
    #[serde(default)]
    request_id: String,
    #[serde(default)]
    text: String,
}

/// Starts the assistant on a message. The only request that may cost money.
async fn send_message(
    State(state): State<SharedState>,
    Path(id): Path<String>,
    body: Result<Json<NewMessage>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let entry = project(&state, &id)?;
    let Json(new) = body?;
    let asker = Asker::OtherApp {
        request_id: request_id(&new.request_id)?,
    };
    // Said rather than cut short: the end of a message matters too.
    if new.text.chars().count() > agent::MAX_MESSAGE_CHARS {
        return Err(ApiError::bad_request("message_too_long"));
    }
    let text = sanitize_user_text(new.text.trim());
    let mut conversation = entry.lock();
    let earlier = event_of_request(&conversation, "user_message", asker);
    let repeated = earlier.is_some();
    if let Some(earlier) = earlier {
        // The same id on another message is a mistake that would otherwise
        // look as if the new message had been answered.
        if earlier.get("text").and_then(Value::as_str) != Some(text.as_str()) {
            return Err(ApiError::new(StatusCode::CONFLICT, "request_id_reused"));
        }
    } else {
        let message = Message {
            text,
            ..Message::default()
        };
        agent::accept_message(&state, &entry, &mut conversation, message, asker)
            .map_err(own_words)?;
    }
    Ok(Json(json!({
        "message": message_view(&state, &conversation, asker)?,
        "repeated": repeated,
    })))
}

fn message_view(
    state: &SharedState,
    conversation: &Conversation,
    asker: Asker<'_>,
) -> Result<Value, ApiError> {
    let sent = event_of_request(conversation, "user_message", asker)
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "message_not_found"))?;
    let running = state.agent.runner.is_running(&conversation.id);
    Ok(view::message(conversation, sent, running))
}

#[derive(Deserialize)]
struct Wait {
    /// Seconds to wait for the end before answering with what there is.
    #[serde(default)]
    wait: u64,
}

async fn get_message(
    State(state): State<SharedState>,
    Path((id, request_id)): Path<(String, String)>,
    query: Result<Query<Wait>, QueryRejection>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let entry = project(&state, &id)?;
    let Query(query) = query.map_err(|_| ApiError::bad_request("wait_invalid"))?;
    let until = Instant::now() + Duration::from_secs(query.wait.min(MAX_WAIT_SECONDS));
    let asker = Asker::OtherApp {
        request_id: &request_id,
    };
    loop {
        let message = message_view(&state, &entry.lock(), asker)?;
        if message["state"] != "running" || Instant::now() >= until {
            return Ok(Json(message));
        }
        // Looks again now and then instead of listening for events: whoever
        // listens counts as the window showing the project.
        tokio::time::sleep(LOOK_AGAIN).await;
        if !bearer(&headers).is_some_and(|key| state.external.accepts(key)) {
            return Err(key_rejected());
        }
    }
}

/// Stops the assistant at work on another app's message. What the user
/// started in the window is theirs to stop.
async fn cancel(
    State(state): State<SharedState>,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let entry = project(&state, &id)?;
    let conversation = entry.lock();
    let running = state.agent.runner.is_running(&id);
    if running {
        if !conversation.run_by_other_app() {
            return Err(ApiError::new(StatusCode::CONFLICT, "started_in_window"));
        }
        state.agent.runner.cancel(&id);
    }
    Ok(Json(json!({"cancelling": running})))
}

/// Adds a picture edited elsewhere as a new version, like the window's
/// import: a copied label is removed and the version becomes the current one.
async fn import_version(
    State(state): State<SharedState>,
    Path(id): Path<String>,
    form: Result<Multipart, MultipartRejection>,
) -> Result<Json<Value>, ApiError> {
    let entry = project(&state, &id)?;
    let mut form = Form::read(form).await?;
    let request = form.text("request_id");
    let asker = Asker::OtherApp {
        request_id: request_id(&request)?,
    };
    let earlier = {
        let conversation = entry.lock();
        agent::version_of_request(&conversation, asker).cloned()
    };
    let repeated = earlier.is_some();
    let made = match earlier {
        Some(made) => made,
        None => {
            let base_image_id = form.text("base_version");
            if base_image_id.is_empty() {
                return Err(ApiError::bad_request("base_version_required"));
            }
            let version = ScreenVersion {
                base_image_id,
                bytes: picture(&mut form)?.bytes,
                source: "imported",
                recipe: None,
                note: form.text("note"),
            };
            agent::add_version(&state, &entry, version, asker)
                .await
                .map_err(own_words)?
        }
    };
    Ok(Json(json!({
        "version": view::version(&entry.lock(), &made),
        "repeated": repeated,
    })))
}

/// A version's picture without the "AI Generated" label.
async fn get_image(
    State(state): State<SharedState>,
    Path((id, version_id)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    let entry = project(&state, &id)?;
    let (media_type, bytes) = agent::version_source(&state, &entry, &version_id).await?;
    Ok((
        [(CONTENT_TYPE, media_type), (CACHE_CONTROL, "no-store")],
        bytes,
    )
        .into_response())
}
