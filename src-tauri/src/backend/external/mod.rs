//! Letting another app on this PC control Maskette, once the user allows it.
//!
//! The window's own API stays closed to everyone else: a random port and a
//! token made on every launch, handed to the window only. What other apps
//! get is a separate server ([`api`]) with its own few routes. It has none
//! for the settings, the API keys, approving or deleting, so having the
//! access key does not open them either.
//!
//! Off is how it starts, and while it is off nothing listens. Turning it on
//! in the settings makes an access key, shown once: only its SHA-256 is kept
//! (`external-access.json` in the data folder), so the key cannot be read
//! back from this PC's files. It stays valid across launches until a new key
//! is made or the settings are reset. The port is fixed, so an app given the
//! address and the key once needs nothing else.

pub mod api;
mod view;

use std::net::{Ipv4Addr, TcpListener};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::extract::State;
use axum::extract::rejection::JsonRejection;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::sync::oneshot;

use super::SharedState;
use super::error::ApiError;
use super::token::Token;

const FILE_NAME: &str = "external-access.json";

/// Where other apps find Maskette. Below the ports systems hand out by
/// themselves. A debug build has its own, so it can run next to the
/// installed app.
pub const PORT: u16 = if cfg!(debug_assertions) { 26276 } else { 26275 };

/// Tells an access key from the API keys of the AI services.
const KEY_PREFIX: &str = "mk_";

/// The screen translates it: another program has the port.
const PORT_IN_USE: &str = "port_in_use";
const NOT_LISTENING: &str = "not_listening";

/// What is kept between launches.
#[derive(Clone, Default, Serialize, Deserialize)]
struct Saved {
    #[serde(default)]
    enabled: bool,
    /// The access key's SHA-256, in hex; none until the first key is made.
    #[serde(default)]
    key_sha256: Option<String>,
    /// The key's last four characters, to tell which one an app has.
    #[serde(default)]
    key_hint: Option<String>,
}

impl Saved {
    fn read(path: &Path) -> Self {
        let Ok(text) = std::fs::read_to_string(path) else {
            return Self::default();
        };
        serde_json::from_str(&text).unwrap_or_else(|error| {
            log::warn!("ignoring unreadable {FILE_NAME}: {error}");
            Self::default()
        })
    }
}

struct Server {
    port: u16,
    /// Dropping it stops the server.
    _stop: oneshot::Sender<()>,
}

#[derive(Default)]
struct Inner {
    saved: Saved,
    server: Option<Server>,
    error: Option<&'static str>,
}

/// Whether other apps may control Maskette, their key, and the server they
/// reach it at.
pub struct Access {
    path: PathBuf,
    /// The port to listen on; 0 picks a free one (tests).
    port: u16,
    inner: Mutex<Inner>,
    /// Held while the access is changed, one change at a time.
    changing: tokio::sync::Mutex<()>,
    /// Held while a request makes a project, so the same request sent again
    /// meanwhile finds it.
    creating: Mutex<()>,
}

/// The section of the settings page.
#[derive(Serialize)]
struct AccessOut {
    enabled: bool,
    /// Whether the server is up.
    running: bool,
    address: String,
    key_hint: Option<String>,
    error: Option<&'static str>,
    /// A key just made; the only time it is shown.
    #[serde(skip_serializing_if = "Option::is_none")]
    key: Option<String>,
}

fn sha256(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

impl Access {
    /// Reads what was saved before. A file that cannot be read counts as
    /// off, with no key.
    pub fn new(data_dir: &Path, port: u16) -> Self {
        let path = data_dir.join(FILE_NAME);
        let saved = Saved::read(&path);
        Self {
            path,
            port,
            inner: Mutex::new(Inner {
                saved,
                ..Inner::default()
            }),
            changing: tokio::sync::Mutex::default(),
            creating: Mutex::default(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Held while a request looks for its project and makes it.
    fn creating(&self) -> MutexGuard<'_, ()> {
        self.creating.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn is_enabled(&self) -> bool {
        self.lock().saved.enabled
    }

    /// Whether `key` lets its bearer in now. The file has the last word:
    /// Maskette can be open twice, and turning the access off or replacing
    /// the key in one window must hold for the server of the other.
    fn accepts(&self, key: &str) -> bool {
        let inner = self.lock();
        if !inner.saved.enabled {
            return false;
        }
        let saved = Saved::read(&self.path);
        // Comparing hashes: how far they agree says nothing of the key.
        saved.enabled && saved.key_sha256.as_deref() == Some(sha256(key).as_str())
    }

    /// What to change from: the file, as a second window may have replaced
    /// the key since, and the one before must not come back.
    fn latest(&self) -> Saved {
        let _inner = self.lock();
        Saved::read(&self.path)
    }

    fn out(&self, key: Option<String>) -> Json<AccessOut> {
        let inner = self.lock();
        let port = inner
            .server
            .as_ref()
            .map_or(self.port, |server| server.port);
        Json(AccessOut {
            enabled: inner.saved.enabled,
            running: inner.server.is_some(),
            address: format!("http://127.0.0.1:{port}"),
            key_hint: inner.saved.key_hint.clone(),
            error: inner.error,
            key,
        })
    }

    /// Writes `saved` to the disk, then takes it on.
    fn save(&self, saved: Saved) -> Result<(), ApiError> {
        // Held while writing, so no request reads the file meanwhile.
        let mut inner = self.lock();
        let write = || -> std::io::Result<()> {
            if let Some(parent) = self.path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let temporary = self.path.with_extension("json.tmp");
            std::fs::write(&temporary, serde_json::to_string_pretty(&saved)?)?;
            std::fs::rename(&temporary, &self.path)
        };
        write().map_err(|error| {
            log::error!("cannot write {FILE_NAME}: {error}");
            ApiError::internal(format!("settings_not_saved: {error}"))
        })?;
        inner.saved = saved;
        Ok(())
    }

    /// Adds a new key to `saved` and returns it.
    fn make_key(saved: &mut Saved) -> Result<String, ApiError> {
        let random = Token::generate()
            .map_err(|error| ApiError::internal(format!("cannot make a key: {error}")))?;
        let key = format!("{KEY_PREFIX}{}", random.as_str());
        saved.key_sha256 = Some(sha256(&key));
        saved.key_hint = Some(key[key.len() - 4..].to_owned());
        Ok(key)
    }

    /// Starts the server unless it runs. Failing is no error of the caller:
    /// the settings page shows why.
    async fn listen(&self, state: &SharedState) {
        if self.lock().server.is_some() {
            return;
        }
        // One stopped a moment ago may not have let go of the port yet.
        let mut attempts = 0;
        let listener = loop {
            match TcpListener::bind((Ipv4Addr::LOCALHOST, self.port)) {
                Err(error) if error.kind() == std::io::ErrorKind::AddrInUse && attempts < 10 => {
                    attempts += 1;
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
                bound => break bound,
            }
        };
        let ready = listener.and_then(|listener| {
            listener.set_nonblocking(true)?;
            let port = listener.local_addr()?.port();
            Ok((listener, port))
        });
        let (listener, port) = match ready {
            Ok(ready) => ready,
            Err(error) => {
                log::error!("other apps cannot reach Maskette: {error}");
                self.lock().error = Some(match error.kind() {
                    // Windows says so for a port another program holds alone.
                    std::io::ErrorKind::AddrInUse | std::io::ErrorKind::PermissionDenied => {
                        PORT_IN_USE
                    }
                    _ => NOT_LISTENING,
                });
                return;
            }
        };
        let (stop, stopped) = oneshot::channel::<()>();
        let app = api::router(state.clone(), port);
        tauri::async_runtime::spawn(async move {
            let served = async {
                axum::serve(tokio::net::TcpListener::from_std(listener)?, app)
                    .with_graceful_shutdown(async {
                        let _ = stopped.await;
                    })
                    .await
            };
            if let Err(error) = served.await {
                log::error!("the server for other apps stopped: {error}");
            }
        });
        let mut inner = self.lock();
        inner.error = None;
        inner.server = Some(Server { port, _stop: stop });
    }

    /// Turns the access on or off. The first time on makes the key.
    async fn set_enabled(
        &self,
        state: &SharedState,
        enabled: bool,
    ) -> Result<Json<AccessOut>, ApiError> {
        let _changing = self.changing.lock().await;
        let mut saved = self.latest();
        saved.enabled = enabled;
        if !enabled {
            self.close();
        }
        let key = if enabled && saved.key_sha256.is_none() {
            Some(Self::make_key(&mut saved)?)
        } else {
            None
        };
        self.save(saved)?;
        if enabled {
            self.listen(state).await;
        }
        Ok(self.out(key))
    }

    /// Replaces the key; the one before stops working at once.
    async fn renew_key(&self) -> Result<Json<AccessOut>, ApiError> {
        let _changing = self.changing.lock().await;
        let mut saved = self.latest();
        let key = Self::make_key(&mut saved)?;
        self.save(saved)?;
        Ok(self.out(Some(key)))
    }

    /// Off and without a key, as at first.
    pub async fn reset(&self) -> Result<(), ApiError> {
        let _changing = self.changing.lock().await;
        self.close();
        self.save(Saved::default())
    }

    /// Off from now on, before the disk knows: a file that cannot be written
    /// must not keep the access open.
    fn close(&self) {
        let mut inner = self.lock();
        inner.saved.enabled = false;
        inner.server = None;
        inner.error = None;
    }
}

/// Opens the server at launch when the user had allowed other apps.
pub async fn resume(state: SharedState) {
    let _changing = state.external.changing.lock().await;
    if state.external.is_enabled() {
        state.external.listen(&state).await;
    }
}

/// The window's routes, for the settings page.
pub fn routes() -> Router<SharedState> {
    Router::new()
        .route("/api/external-access", get(read).put(update))
        .route("/api/external-access/key", post(renew_key))
}

async fn read(State(state): State<SharedState>) -> Json<AccessOut> {
    state.external.out(None)
}

#[derive(Deserialize)]
struct Update {
    enabled: bool,
}

async fn update(
    State(state): State<SharedState>,
    body: Result<Json<Update>, JsonRejection>,
) -> Result<Json<AccessOut>, ApiError> {
    let Json(update) = body?;
    state.external.set_enabled(&state, update.enabled).await
}

async fn renew_key(State(state): State<SharedState>) -> Result<Json<AccessOut>, ApiError> {
    state.external.renew_key().await
}

/// The settings other apps may read: how images are generated. Neither the
/// keys nor anything they could be part of (URLs, extra request fields).
fn image_settings(state: &SharedState) -> Value {
    let settings = state.settings.settings();
    let provider = settings.image_provider();
    let model = settings.get(&format!("{provider}_image_model")).trim();
    json!({
        "provider": provider,
        "model": (!model.is_empty()).then_some(model),
        "eye_window_reflections": settings.window_reflections(),
    })
}

#[cfg(test)]
mod tests;
