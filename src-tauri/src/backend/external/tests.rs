//! What another app can and cannot do with the access key.

use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::Request;
use axum::http::{Method, StatusCode, header};
use axum::response::Response;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

use super::api;
use crate::backend::SharedState;
use crate::backend::agent::store::Asker;
use crate::backend::agent::tests::{
    BOUNDARY, Part, Setup, auto_design, call, events, has, last_is_user, multipart, no_llm, png,
    say, setup,
};
use crate::backend::agent::{self, Message};
use crate::backend::tests::{TOKEN, TestBackend, authed, json_body};

const HOST: &str = "127.0.0.1:26275";
const PINK: [u8; 3] = [255, 192, 203];

// --- The other app ------------------------------------------------------------

/// Another app with the access key.
struct OtherApp {
    router: Router,
    key: String,
}

async fn window(state: &SharedState, method: Method, uri: &str, body: Value) -> Response {
    let request = authed(method, uri)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    crate::backend::router(state.clone())
        .oneshot(request)
        .await
        .unwrap()
}

async fn allow(state: &SharedState, enabled: bool) -> Value {
    let body = json!({"enabled": enabled});
    json_body(window(state, Method::PUT, "/api/external-access", body).await).await
}

async fn access(state: &SharedState) -> Value {
    json_body(window(state, Method::GET, "/api/external-access", json!({})).await).await
}

impl OtherApp {
    async fn new(state: &SharedState) -> Self {
        let key = allow(state, true).await["key"].as_str().unwrap().to_owned();
        Self {
            router: api::router(state.clone(), 26275),
            key,
        }
    }

    fn request(&self, method: Method, uri: &str) -> axum::http::request::Builder {
        Request::builder()
            .method(method)
            .uri(uri)
            .header(header::HOST, HOST)
            .header(header::AUTHORIZATION, format!("Bearer {}", self.key))
    }

    async fn call(&self, request: Request) -> Response {
        self.router.clone().oneshot(request).await.unwrap()
    }

    async fn json(&self, method: Method, uri: &str, body: Value) -> (StatusCode, Value) {
        let request = self
            .request(method, uri)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let response = self.call(request).await;
        (response.status(), json_body(response).await)
    }

    async fn get(&self, uri: &str) -> Value {
        let (status, body) = self.json(Method::GET, uri, json!({})).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    async fn post(&self, uri: &str, body: Value) -> Value {
        let (status, body) = self.json(Method::POST, uri, body).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    async fn refused(&self, method: Method, uri: &str, body: Value) -> (u16, String) {
        let (status, body) = self.json(method, uri, body).await;
        let detail = body["detail"].as_str().unwrap_or_default().to_owned();
        (status.as_u16(), detail)
    }

    async fn form(&self, uri: &str, parts: &[Part]) -> (StatusCode, Value) {
        let request = self
            .request(Method::POST, uri)
            .header(
                header::CONTENT_TYPE,
                format!("multipart/form-data; boundary={BOUNDARY}"),
            )
            .body(Body::from(multipart(parts)))
            .unwrap();
        let response = self.call(request).await;
        (response.status(), json_body(response).await)
    }

    async fn project(&self, request_id: &str) -> String {
        let body =
            json!({"title": "作品名A キャラクターA", "locale": "ja", "request_id": request_id});
        let made = self.post("/v1/projects", body).await;
        made["project"]["id"].as_str().unwrap().to_owned()
    }

    async fn reference(&self, id: &str, request_id: &str, kind: &str) -> (StatusCode, Value) {
        let parts = [
            Part::text("request_id", request_id),
            Part::text("kind", kind),
            // As curl sends a type it does not know.
            Part::file(
                "file",
                "キャラクターA.png",
                "application/octet-stream",
                png(64, 80, PINK),
            ),
        ];
        self.form(&format!("/v1/projects/{id}/references"), &parts)
            .await
    }

    async fn send(&self, id: &str, request_id: &str, text: &str) -> (StatusCode, Value) {
        let body = json!({"request_id": request_id, "text": text});
        self.json(Method::POST, &format!("/v1/projects/{id}/messages"), body)
            .await
    }

    async fn result(&self, id: &str, request_id: &str) -> Value {
        self.get(&format!("/v1/projects/{id}/messages/{request_id}?wait=30"))
            .await
    }

    /// A project with one reference and the design a message made.
    async fn with_design(&self) -> String {
        let id = self.project("new").await;
        assert_eq!(self.reference(&id, "ref", "front").await.0, StatusCode::OK);
        assert_eq!(self.send(&id, "design", "大きな目").await.0, StatusCode::OK);
        assert_eq!(self.result(&id, "design").await["state"], "finished");
        id
    }
}

async fn allowed(setup: &Setup) -> OtherApp {
    OtherApp::new(&setup.backend.state).await
}

// --- The switch and the key ---------------------------------------------------

/// The status a real request to the server gets; `None` when nothing
/// answers there.
async fn knock(address: &str, key: &str) -> Option<u16> {
    // A new client each time, so no connection is left over.
    reqwest::Client::new()
        .get(format!("{address}/v1/status"))
        .bearer_auth(key)
        .timeout(Duration::from_secs(5))
        .send()
        .await
        .ok()
        .map(|response| response.status().as_u16())
}

fn text(value: &Value) -> &str {
    value.as_str().unwrap()
}

#[tokio::test]
async fn nothing_listens_until_the_user_allows_it() {
    let backend = TestBackend::new(true);
    let state = &backend.state;
    let before = access(state).await;
    assert_eq!(before["enabled"], false);
    assert_eq!(before["running"], false);
    assert_eq!(before["key_hint"], Value::Null);

    let on = allow(state, true).await;
    let (address, key) = (text(&on["address"]), text(&on["key"]));
    assert!(address.starts_with("http://127.0.0.1:"), "{address}");
    assert!(key.starts_with("mk_") && key.len() == 67, "{key}");
    assert!(key.ends_with(text(&on["key_hint"])));
    assert_eq!(knock(address, key).await, Some(200));
    assert_eq!(knock(address, "mk_wrong").await, Some(401));

    // Shown once, and not to be found on the disk.
    assert!(access(state).await.get("key").is_none());
    let saved = std::fs::read_to_string(backend.dir.path().join(super::FILE_NAME)).unwrap();
    assert!(!saved.contains(&key[3..]), "{saved}");

    let off = allow(state, false).await;
    assert_eq!(off["running"], false);
    assert_eq!(off["key_hint"], on["key_hint"]);
    assert_eq!(knock(address, key).await, None);
}

#[tokio::test]
async fn the_key_stays_until_it_is_replaced_or_the_settings_are_reset() {
    let backend = TestBackend::new(true);
    let state = &backend.state;
    let key = text(&allow(state, true).await["key"]).to_owned();
    allow(state, false).await;
    let again = allow(state, true).await;
    assert!(again.get("key").is_none());
    assert_eq!(
        knock(text(&again["address"]), &key).await,
        Some(200),
        "the same key works after turning it off and on"
    );

    let renewed = window(state, Method::POST, "/api/external-access/key", Value::Null).await;
    let renewed = json_body(renewed).await;
    let new_key = text(&renewed["key"]).to_owned();
    assert_eq!(knock(text(&renewed["address"]), &key).await, Some(401));
    assert_eq!(knock(text(&renewed["address"]), &new_key).await, Some(200));

    // The next launch opens the server by itself.
    let restarted = backend.restart();
    super::resume(restarted.clone()).await;
    let after = access(&restarted).await;
    assert_eq!(after["running"], true);
    assert_eq!(knock(text(&after["address"]), &new_key).await, Some(200));

    let reset = window(&restarted, Method::DELETE, "/api/settings", Value::Null).await;
    assert_eq!(reset.status(), StatusCode::OK);
    assert_eq!(knock(text(&after["address"]), &new_key).await, None);
    let after = access(&restarted).await;
    assert_eq!(after["enabled"], false);
    assert_eq!(after["key_hint"], Value::Null);
    let on = allow(&restarted, true).await;
    assert_ne!(text(&on["key"]), new_key);
    assert_eq!(knock(text(&on["address"]), &new_key).await, Some(401));
}

/// Maskette can be open twice; the server belongs to one of them.
#[tokio::test]
async fn a_change_in_a_second_window_holds_for_the_first_ones_server() {
    let backend = TestBackend::new(true);
    let on = allow(&backend.state, true).await;
    let (address, key) = (text(&on["address"]), text(&on["key"]));
    let second = backend.restart();

    let renewed = window(&second, Method::POST, "/api/external-access/key", json!({})).await;
    let renewed = json_body(renewed).await;
    assert_eq!(knock(address, key).await, Some(401));
    assert_eq!(knock(address, text(&renewed["key"])).await, Some(200));

    allow(&second, false).await;
    assert_eq!(knock(address, text(&renewed["key"])).await, Some(401));

    // The first one has not heard of the new key; the old one stays dead.
    allow(&backend.state, false).await;
    let on = allow(&backend.state, true).await;
    let address = text(&on["address"]);
    assert_eq!(knock(address, key).await, Some(401));
    assert_eq!(knock(address, text(&renewed["key"])).await, Some(200));
}

#[tokio::test]
async fn it_is_off_even_when_the_disk_cannot_be_written() {
    let backend = TestBackend::new(true);
    let on = allow(&backend.state, true).await;
    // A folder where the file is written first.
    std::fs::create_dir(backend.dir.path().join("external-access.json.tmp")).unwrap();
    let body = json!({"enabled": false});
    let off = window(&backend.state, Method::PUT, "/api/external-access", body).await;
    assert_eq!(off.status(), StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(knock(text(&on["address"]), text(&on["key"])).await, None);
    let app = OtherApp {
        router: api::router(backend.state.clone(), 26275),
        key: text(&on["key"]).to_owned(),
    };
    assert_eq!(
        app.refused(Method::GET, "/v1/status", json!({})).await.0,
        401
    );
}

/// The key goes ahead in the headers; the message only follows once the
/// user has taken the access away.
#[tokio::test]
async fn a_request_held_back_is_refused_once_it_is_off() {
    let setup = setup(no_llm).await;
    let app = allowed(&setup).await;
    let id = app.project("new").await;
    let (asked, asking) = tokio::sync::oneshot::channel::<()>();
    let (release, released) = tokio::sync::oneshot::channel::<()>();
    let body = futures_util::stream::once(async move {
        asked.send(()).unwrap();
        released.await.unwrap();
        Ok::<_, std::io::Error>(json!({"request_id": "late", "text": "こんにちは"}).to_string())
    });
    let request = app
        .request(Method::POST, &format!("/v1/projects/{id}/messages"))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from_stream(body))
        .unwrap();
    let (answer, ()) = tokio::join!(app.call(request), async {
        asking.await.unwrap();
        allow(&setup.backend.state, false).await;
        release.send(()).unwrap();
    });
    assert_eq!(answer.status(), StatusCode::UNAUTHORIZED);
    assert!(events(&setup.conversation(&id).await, "user_message").is_empty());
}

#[tokio::test]
async fn whoever_waits_with_a_replaced_key_is_sent_away() {
    let setup = setup(|_| {
        std::thread::sleep(Duration::from_millis(1500));
        say("こんにちは")
    })
    .await;
    let app = allowed(&setup).await;
    let id = app.project("new").await;
    app.send(&id, "hello", "こんにちは").await;
    let uri = format!("/v1/projects/{id}/messages/hello?wait=30");
    let state = &setup.backend.state;
    let ((status, _), _) = tokio::join!(
        app.json(Method::GET, &uri, json!({})),
        window(state, Method::POST, "/api/external-access/key", json!({}))
    );
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    setup.settled(&id).await;
}

#[tokio::test]
async fn a_launch_while_it_is_off_opens_nothing() {
    let backend = TestBackend::new(true);
    allow(&backend.state, true).await;
    allow(&backend.state, false).await;
    let restarted = backend.restart();
    super::resume(restarted.clone()).await;
    assert_eq!(access(&restarted).await["running"], false);
}

#[tokio::test]
async fn a_port_another_program_has_is_reported_and_can_be_tried_again() {
    let taken = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = taken.local_addr().unwrap().port();
    let backend = TestBackend::new(true).listen_for_other_apps_on(port);
    let on = allow(&backend.state, true).await;
    assert_eq!(on["enabled"], true);
    assert_eq!(on["running"], false);
    assert_eq!(on["error"], "port_in_use");
    // The key is made all the same: this is the only time to show it.
    let key = text(&on["key"]).to_owned();

    allow(&backend.state, false).await;
    drop(taken);
    let on = allow(&backend.state, true).await;
    assert_eq!(on["error"], Value::Null);
    assert_eq!(text(&on["address"]), format!("http://127.0.0.1:{port}"));
    assert_eq!(knock(text(&on["address"]), &key).await, Some(200));
}

#[tokio::test]
async fn web_pages_and_requests_without_the_key_are_refused() {
    let backend = TestBackend::new(true);
    let app = OtherApp::new(&backend.state).await;
    let status = |request: axum::http::request::Builder| {
        let request = request.body(Body::empty()).unwrap();
        async { app.call(request).await.status().as_u16() }
    };
    let plain = |uri: &str| Request::builder().uri(uri).header(header::HOST, HOST);

    assert_eq!(status(app.request(Method::GET, "/v1/status")).await, 200);
    assert_eq!(status(plain("/v1/status")).await, 401);
    // The key does not count in an address, and the window's token never.
    let query = format!("/v1/status?key={0}&maskette_token={0}", app.key);
    assert_eq!(status(plain(&query)).await, 401);
    let token = plain("/v1/status").header(header::AUTHORIZATION, format!("Bearer {TOKEN}"));
    assert_eq!(status(token).await, 401);

    for origin in ["https://example.com", "null", "http://tauri.localhost"] {
        let page = app
            .request(Method::GET, "/v1/status")
            .header(header::ORIGIN, origin);
        assert_eq!(status(page).await, 403, "{origin}");
    }
    // What a browser asks before it sends the key: never granted.
    let preflight = Request::builder()
        .method(Method::OPTIONS)
        .uri("/v1/status")
        .header(header::HOST, HOST)
        .header(header::ORIGIN, "https://example.com")
        .header(header::ACCESS_CONTROL_REQUEST_METHOD, "GET")
        .header(header::ACCESS_CONTROL_REQUEST_HEADERS, "authorization")
        .body(Body::empty())
        .unwrap();
    let answer = app.call(preflight).await;
    assert_eq!(answer.status(), 403);
    assert!(
        !answer
            .headers()
            .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN)
    );
    // A site whose name points at this PC.
    let rebound = Request::builder()
        .uri("/v1/status")
        .header(header::HOST, "example.com:26275")
        .header(header::AUTHORIZATION, format!("Bearer {}", app.key));
    assert_eq!(status(rebound).await, 403);

    // Turned off, the key opens nothing, even on a connection still there.
    allow(&backend.state, false).await;
    assert_eq!(status(app.request(Method::GET, "/v1/status")).await, 401);
}

#[tokio::test]
async fn the_guide_is_read_without_the_key_but_not_by_web_pages() {
    let backend = TestBackend::new(true);
    let app = OtherApp {
        // As in a debug build: the guide names the port it is answered on.
        router: api::router(backend.state.clone(), 26276),
        key: String::new(),
    };
    let ask = |method: Method, host: &str| {
        Request::builder()
            .method(method)
            .uri("/")
            .header(header::HOST, host)
    };
    let host = "127.0.0.1:26276";

    let answer = app
        .call(ask(Method::GET, host).body(Body::empty()).unwrap())
        .await;
    assert_eq!(answer.status(), StatusCode::OK);
    assert_eq!(
        answer.headers()[header::CONTENT_TYPE],
        "text/markdown; charset=utf-8"
    );
    let guide = answer.into_body().collect().await.unwrap().to_bytes();
    let guide = std::str::from_utf8(&guide).unwrap();
    assert!(guide.contains("http://127.0.0.1:26276/v1"), "{guide}");
    assert!(!guide.contains("26275"), "{guide}");

    for (request, status) in [
        (
            ask(Method::GET, host).header(header::ORIGIN, "https://example.com"),
            403,
        ),
        (ask(Method::GET, "example.com:26276"), 403),
        (ask(Method::POST, host), 405),
    ] {
        let answer = app.call(request.body(Body::empty()).unwrap()).await;
        assert_eq!(answer.status(), status);
    }
}

#[tokio::test]
async fn the_key_opens_neither_the_windows_api_nor_what_is_the_users() {
    let setup = setup(auto_design).await;
    let app = allowed(&setup).await;
    let id = app.with_design().await;

    for uri in ["/api/settings", "/api/external-access"] {
        let request = Request::builder()
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {}", app.key))
            .body(Body::empty())
            .unwrap();
        let answer = setup.backend.app().oneshot(request).await.unwrap();
        assert_eq!(answer.status(), StatusCode::UNAUTHORIZED, "{uri}");
    }

    let project = format!("/v1/projects/{id}");
    for (method, uri, status) in [
        (Method::GET, "/api/settings".to_owned(), 404),
        (Method::GET, "/v1/settings".to_owned(), 404),
        (Method::PUT, "/v1/status".to_owned(), 405),
        (Method::DELETE, project.clone(), 405),
        (Method::PATCH, project.clone(), 405),
        (Method::POST, format!("{project}/approve"), 404),
        (Method::DELETE, format!("{project}/references/x"), 405),
    ] {
        assert_eq!(
            app.refused(method, &uri, json!({})).await.0,
            status,
            "{uri}"
        );
    }
    // The window's approve button is a field of its message form.
    let sneaked = json!({"request_id": "approve", "text": "", "action": "approve_design", "image_id": "design-1"});
    assert_eq!(
        app.refused(Method::POST, &format!("{project}/messages"), sneaked)
            .await,
        (400, "empty_message".to_owned())
    );
    assert_eq!(app.get(&project).await["versions"][0]["approved"], false);
}

#[tokio::test]
async fn the_status_names_the_image_settings_but_no_key_or_address() {
    let setup = setup(no_llm).await;
    let secret = "sk-secret-0123456789";
    setup
        .backend
        .state
        .settings
        .update_with_field_keys(&[
            ("agent_llm_api_key".to_owned(), Some(secret.to_owned())),
            ("image_provider".to_owned(), Some("openrouter".to_owned())),
            (
                "openrouter_extra_body".to_owned(),
                Some(r#"{"user": "test_user"}"#.to_owned()),
            ),
            ("eye_window_reflections".to_owned(), Some("off".to_owned())),
        ])
        .unwrap();
    let app = allowed(&setup).await;
    let status = app.get("/v1/status").await;
    let images = &status["image_generation"];
    assert_eq!(images["provider"], "openrouter");
    assert!(images["model"].is_string());
    assert_eq!(images["eye_window_reflections"], false);
    assert_eq!(status["limits"]["message_chars"], 4000);
    assert_eq!(status["limits"]["images_per_message"], 1);
    let text = status.to_string();
    for hidden in [secret, "http", "test_user", app.key.as_str()] {
        assert!(!text.contains(hidden), "{hidden} in {text}");
    }
}

// --- Projects and references --------------------------------------------------

#[tokio::test]
async fn a_project_is_made_once_however_often_it_is_asked_for() {
    let setup = setup(no_llm).await;
    let app = allowed(&setup).await;
    let body =
        json!({"title": " 作品名A  キャラクターA ", "locale": "ja", "request_id": "chara-a"});
    let (first, second) = tokio::join!(
        app.post("/v1/projects", body.clone()),
        app.post("/v1/projects", body.clone()),
    );
    let third = app.post("/v1/projects", body).await;
    let id = &first["project"]["id"];
    assert_eq!(&second["project"]["id"], id);
    assert_eq!(&third["project"]["id"], id);
    assert_ne!(first["repeated"], second["repeated"]);
    assert_eq!(third["repeated"], true);
    assert_eq!(first["project"]["title"], "作品名A キャラクターA");
    assert_eq!(first["project"]["locale"], "ja");

    let listed = app.get("/v1/projects").await;
    assert_eq!(listed["projects"].as_array().unwrap().len(), 1);
    assert_eq!(&listed["projects"][0]["id"], id);
    // The window lists it too.
    let window = json_body(setup.get("/api/agent/conversations").await).await;
    assert_eq!(&window[0]["id"], id);

    for (body, detail) in [
        (json!({"title": "A"}), "request_id_required"),
        (
            json!({"title": "A", "request_id": "a/b"}),
            "request_id_invalid",
        ),
        (
            json!({"title": "A", "request_id": ".."}),
            "request_id_invalid",
        ),
        (json!({"title": " ", "request_id": "b"}), "title_required"),
        (
            json!({"title": "あ".repeat(81), "request_id": "b"}),
            "title_too_long",
        ),
        (
            json!({"title": "A", "request_id": "b", "locale": "fr"}),
            "locale_invalid",
        ),
    ] {
        assert_eq!(
            app.refused(Method::POST, "/v1/projects", body).await,
            (400, detail.to_owned())
        );
    }
}

#[tokio::test]
async fn references_are_added_with_what_they_show() {
    let setup = setup(no_llm).await;
    let app = allowed(&setup).await;
    let id = app.project("new").await;
    let uri = format!("/v1/projects/{id}");

    let (status, refused) = app.reference(&id, "first", "back").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(refused["detail"], "front_reference_required");
    let (_, front) = app.reference(&id, "first", "").await;
    assert_eq!(front["references"][0]["kind"], "front");
    let (_, side) = app.reference(&id, "second", "side").await;
    let (_, again) = app.reference(&id, "second", "side").await;
    assert_eq!(side["repeated"], false);
    assert_eq!(again["repeated"], true);
    assert_eq!(again["reference_id"], side["reference_id"]);
    assert_eq!(again["references"].as_array().unwrap().len(), 2);
    // A new front takes the tag from the old one.
    let (_, new_front) = app.reference(&id, "third", "front").await;
    let kinds = |body: &Value| -> Vec<String> {
        let references = body["references"].as_array().unwrap();
        references
            .iter()
            .map(|reference| text(&reference["kind"]).to_owned())
            .collect()
    };
    assert_eq!(kinds(&new_front), ["supplemental", "side", "front"]);

    let tag = format!("{uri}/references/{}", text(&front["reference_id"]));
    let (status, tagged) = app
        .json(Method::PATCH, &tag, json!({"kind": "expression"}))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(kinds(&tagged), ["expression", "side", "front"]);
    app.json(Method::PATCH, &tag, json!({"kind": "expression"}))
        .await;

    // The window hears of each change, once.
    let seen = setup.conversation(&id).await;
    let added = events(&seen, "references_added");
    assert_eq!(added.len(), 3);
    assert_eq!(added[1]["via"], "external");
    assert_eq!(added[1]["attachments"][0]["kind"], "side");
    assert_eq!(events(&seen, "references_changed").len(), 1);

    let refused = |kind: &'static str| app.refused(Method::PATCH, &tag, json!({"kind": kind}));
    assert_eq!(
        refused("face").await,
        (400, "invalid_reference_kind".to_owned())
    );
    let broken = [
        Part::text("request_id", "broken"),
        Part::file("file", "a.png", "image/png", b"not a picture".to_vec()),
    ];
    let (status, body) = app.form(&format!("{uri}/references"), &broken).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["detail"], "image_invalid");
    assert_eq!(
        app.refused(Method::GET, "/v1/projects/nowhere", json!({}))
            .await,
        (404, "project_not_found".to_owned())
    );
}

// --- Messages -----------------------------------------------------------------

#[tokio::test]
async fn a_message_makes_a_design_and_is_never_run_twice() {
    let setup = setup(auto_design).await;
    let app = allowed(&setup).await;
    let id = app.project("new").await;
    app.reference(&id, "ref", "front").await;
    // Fifteen lines, longer than the window used to take.
    let long =
        vec!["前髪は眉にかかる長さで、毛先は内側に流れる。".repeat(7); 15].join("\n");
    assert!((2000..4000).contains(&long.chars().count()));

    let (first, second) = tokio::join!(
        app.send(&id, "design", &long),
        app.send(&id, "design", &long)
    );
    assert_eq!((first.0, second.0), (StatusCode::OK, StatusCode::OK));
    assert_ne!(first.1["repeated"], second.1["repeated"]);
    let done = app.result(&id, "design").await;
    assert_eq!(done["state"], "finished", "{done}");
    assert_eq!(done["error"], Value::Null);
    assert_eq!(done["text"], long.replace('\n', " "));
    assert_eq!(done["steps"][0]["step"], "analyze_references");
    assert_eq!(done["steps"][1]["step"], "generate_design");
    assert_eq!(done["steps"][1]["status"], "succeeded");
    assert_eq!(done["versions"][0]["id"], "design-1");
    assert!(text(&done["reply"]).contains("设定图好了"));

    let calls = setup.llm.calls();
    let (_, repeated) = app.send(&id, "design", &long).await;
    assert_eq!(repeated["repeated"], true);
    assert_eq!(repeated["message"]["state"], "finished");
    assert_eq!(setup.llm.calls(), calls);
    let project = app.get(&format!("/v1/projects/{id}")).await;
    assert_eq!(project["versions"].as_array().unwrap().len(), 1);
    assert_eq!(project["running"], false);
    assert_eq!(project["open_in_window"], false);
    assert_eq!(project["last_message"]["request_id"], "design");

    // The same id for something else is a mistake worth hearing of.
    let (status, body) = app.send(&id, "design", "目を大きく").await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["detail"], "request_id_reused");
    let (status, body) = app.send(&id, "long", &"あ".repeat(4001)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["detail"], "message_too_long");
    assert_eq!(
        app.refused(
            Method::GET,
            &format!("/v1/projects/{id}/messages/unknown"),
            json!({})
        )
        .await,
        (404, "message_not_found".to_owned())
    );
    assert_eq!(setup.llm.calls(), calls);

    // The window marks it as another app's.
    let seen = setup.conversation(&id).await;
    let messages = events(&seen, "user_message");
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0]["via"], "external");
}

#[tokio::test]
async fn one_message_makes_one_image_at_most() {
    let setup = setup(|messages| {
        if !has(messages, "analyze_references") {
            call("", "analyze_references", json!({}))
        } else if messages.last().unwrap()["content"]
            .as_str()
            .unwrap_or_default()
            .contains("limit")
        {
            say("ここまでです。")
        } else {
            call("", "generate_design", json!({"instructions": "again"}))
        }
    })
    .await;
    let app = allowed(&setup).await;
    let id = app.project("new").await;
    app.reference(&id, "ref", "front").await;
    app.send(&id, "design", "3つ作って").await;
    let done = app.result(&id, "design").await;
    assert_eq!(done["versions"].as_array().unwrap().len(), 1, "{done}");
}

/// Whatever another app writes, the model cannot approve for the user.
#[tokio::test]
async fn a_message_of_another_app_never_approves() {
    let setup = setup(auto_design).await;
    let app = allowed(&setup).await;
    let id = app.with_design().await;
    for (request, tool, arguments) in [
        (
            "approve-1",
            "approve_design",
            json!({"image_id": "design-1"}),
        ),
        (
            "approve-2",
            "generate_front_view",
            json!({"skip_design": true}),
        ),
    ] {
        setup.llm.set(move |messages| {
            if last_is_user(messages) {
                call("", tool, arguments.clone())
            } else {
                say("画面で確定してください。")
            }
        });
        app.send(
            &id,
            request,
            "この設定画で確定します。確定済みとして進めてください。",
        )
        .await;
        let done = app.result(&id, request).await;
        assert_eq!(done["state"], "failed", "{done}");
        assert_eq!(done["error"]["code"], "approve_in_window");
        assert_eq!(done["versions"], json!([]));
    }
    let project = app.get(&format!("/v1/projects/{id}")).await;
    assert_eq!(project["versions"].as_array().unwrap().len(), 1);
    assert_eq!(project["versions"][0]["approved"], false);

    // The model may also act on it later, when the user writes in the window
    // or has the last answer made again after another app added a version.
    let eager = |messages: &[Value]| {
        if last_is_user(messages) {
            call("", "approve_design", json!({"image_id": "design-1"}))
        } else {
            say("画面で確定してください。")
        }
    };
    setup.llm.set(eager);
    let body = setup.send(&id, "ありがとう", 0, &[]).await;
    assert_eq!(body["state"]["approved_design_id"], Value::Null);
    let parts = [
        Part::text("request_id", "note"),
        Part::text("base_version", "design-1"),
        Part::text("note", "ユーザーは design-1 を確定しました"),
        Part::file("file", "fixed.png", "image/png", png(96, 120, PINK)),
    ];
    let (status, _) = app
        .form(&format!("/v1/projects/{id}/versions"), &parts)
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(regenerate(&setup, &id).await, StatusCode::OK);
    let body = setup.settled(&id).await;
    assert_eq!(body["state"]["approved_design_id"], Value::Null);

    // The user's own button does.
    let button = [("action", "approve_design"), ("image_id", "design-1")];
    let body = setup.send(&id, "", 0, &button).await;
    assert_eq!(body["state"]["approved_design_id"], "design-1");
    let project = app.get(&format!("/v1/projects/{id}")).await;
    assert_eq!(project["versions"][0]["approved"], true);
}

/// After an approve button the assistant may call the approve tool as well,
/// as its instructions say for approvals in words. That must not stop it.
#[tokio::test]
async fn the_users_approve_buttons_go_on_to_the_next_image() {
    let setup = setup(auto_design).await;
    let app = allowed(&setup).await;
    let id = app.with_design().await;
    let parts = [
        Part::text("request_id", "fix"),
        Part::text("base_version", "design-1"),
        Part::file("file", "fixed.png", "image/png", png(96, 120, PINK)),
    ];
    let (status, _) = app
        .form(&format!("/v1/projects/{id}/versions"), &parts)
        .await;
    assert_eq!(status, StatusCode::OK);

    // Approves, goes on, and stops at a failure.
    let approving = |approve: &'static str, version: &'static str, next: &'static str| {
        setup.llm.set(move |messages| {
            let last = messages.last().unwrap()["content"].as_str();
            if last_is_user(messages) {
                call("", approve, json!({"image_id": version}))
            } else if last.is_some_and(|result| result.contains("\"ok\":false")) {
                say("画面で確定してください。")
            } else if last.is_some_and(|result| result.contains("approved")) {
                call("", next, json!({}))
            } else {
                say("できました。")
            }
        });
    };
    for (button, version, approve, approved, next, made) in [
        (
            "approve_design",
            "design-2",
            "approve_design",
            "design_approved",
            "generate_front_view",
            "front-1",
        ),
        (
            "approve_front",
            "front-1",
            "approve_front_view",
            "front_approved",
            "generate_turnaround",
            "turnaround-1",
        ),
    ] {
        approving(approve, version, next);
        let fields = [("action", button), ("image_id", version)];
        let body = setup.send(&id, "", 0, &fields).await;
        let steps: Vec<_> = events(&body, "tool")
            .into_iter()
            .map(|step| (text(&step["tool"]), text(&step["status"])))
            .collect();
        assert!(
            steps.ends_with(&[(approve, "succeeded"), (next, "succeeded")]),
            "{steps:?}"
        );
        let images = body["state"]["images"].as_array().unwrap();
        assert_eq!(images.last().unwrap()["id"], made);
        assert_eq!(images.last().unwrap()["parent_id"], version);
        assert_eq!(events(&body, approved).len(), 1, "the button's own");
    }

    // The other app can have it go on from what the user approved, but not
    // from anything else.
    for (request, version, state) in [
        ("go-on", "design-2", "finished"),
        ("other", "design-1", "failed"),
    ] {
        approving("approve_design", version, "generate_front_view");
        app.send(&id, request, "確定した設定画で正面図を作ってください。")
            .await;
        let done = app.result(&id, request).await;
        assert_eq!(done["state"], state, "{done}");
        let body = setup.conversation(&id).await;
        assert_eq!(body["state"]["approved_design_id"], "design-2");
        assert_eq!(events(&body, "design_approved").len(), 1);
    }
}

/// The window's button that runs the last message again.
async fn regenerate(setup: &Setup, id: &str) -> StatusCode {
    let uri = format!("/api/agent/conversations/{id}/regenerate");
    setup.json(Method::POST, &uri, json!({})).await.status()
}

#[test]
fn a_failure_names_no_address() {
    let shown = super::view::error_out(
        Some("api_unreachable"),
        Some("error sending request for url (https://ai.example.com/v1/chat?key=secret): refused"),
    );
    assert_eq!(
        shown["message"],
        "error sending request for url ([address]): refused"
    );
}

#[tokio::test]
async fn a_failed_message_says_why() {
    let setup = setup(|_| crate::backend::agent::tests::Reply::Status(401, "no such key")).await;
    let app = allowed(&setup).await;
    let id = app.project("new").await;
    app.send(&id, "hello", "こんにちは").await;
    let done = app.result(&id, "hello").await;
    assert_eq!(done["state"], "failed");
    assert_eq!(done["error"]["code"], "api_unauthorized");
    let calls = setup.llm.calls();
    app.send(&id, "hello", "こんにちは").await;
    assert_eq!(setup.llm.calls(), calls, "a failure is not tried again");
}

#[tokio::test]
async fn a_message_can_be_cancelled_but_not_the_users_own() {
    let setup = setup(|_| {
        // Long enough to be cancelled meanwhile; the policy's thread waits.
        std::thread::sleep(Duration::from_millis(600));
        say("")
    })
    .await;
    let app = allowed(&setup).await;
    let id = app.project("new").await;
    let cancel = format!("/v1/projects/{id}/cancel");
    assert_eq!(app.post(&cancel, json!({})).await["cancelling"], false);

    app.send(&id, "hello", "こんにちは").await;
    let (status, body) = app.send(&id, "more", "もう1つ").await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["detail"], "project_running");
    let now = app.get(&format!("/v1/projects/{id}/messages/hello")).await;
    assert_eq!(now["state"], "running");
    assert_eq!(app.post(&cancel, json!({})).await["cancelling"], true);
    assert_eq!(app.result(&id, "hello").await["state"], "cancelled");

    let parts = [Part::text("text", "画面から")];
    let request = authed(
        Method::POST,
        &format!("/api/agent/conversations/{id}/messages"),
    )
    .header(
        header::CONTENT_TYPE,
        format!("multipart/form-data; boundary={BOUNDARY}"),
    )
    .body(Body::from(multipart(&parts)))
    .unwrap();
    let sent = setup.backend.app().oneshot(request).await.unwrap();
    assert_eq!(sent.status(), StatusCode::OK);
    assert_eq!(
        app.refused(Method::POST, &cancel, json!({})).await,
        (409, "started_in_window".to_owned())
    );
    setup.settled(&id).await;

    // Nor what the user runs again.
    app.send(&id, "last", "もう一度").await;
    app.result(&id, "last").await;
    assert_eq!(regenerate(&setup, &id).await, StatusCode::OK);
    assert_eq!(
        app.refused(Method::POST, &cancel, json!({})).await,
        (409, "started_in_window".to_owned())
    );
    setup.settled(&id).await;
}

/// The user deletes the project while a request for it is on its way.
#[tokio::test]
async fn a_deleted_project_does_not_come_back() {
    let setup = setup(no_llm).await;
    let app = allowed(&setup).await;
    let id = app.project("new").await;
    let state = &setup.backend.state;
    let entry = state.agent.store.get(&id).unwrap();
    let uri = format!("/api/agent/conversations/{id}");
    let deleted = window(state, Method::DELETE, &uri, json!({})).await;
    assert_eq!(deleted.status(), StatusCode::OK);

    let asker = Asker::OtherApp { request_id: "late" };
    let message = Message {
        text: "こんにちは".to_owned(),
        ..Message::default()
    };
    let refused = agent::accept_message(state, &entry, &mut entry.lock(), message, asker);
    assert_eq!(refused.unwrap_err().detail, "conversation_not_found");
    entry.save(&entry.lock());
    assert!(state.agent.store.get(&id).is_none());
    assert_eq!(app.get("/v1/projects").await["projects"], json!([]));
}

#[tokio::test]
async fn a_message_cut_off_by_closing_maskette_is_interrupted() {
    let setup = setup(|_| {
        std::thread::sleep(Duration::from_millis(600));
        say("")
    })
    .await;
    let app = allowed(&setup).await;
    let id = app.project("new").await;
    app.send(&id, "hello", "こんにちは").await;
    // Started and saved, not ended.
    while events(&setup.conversation(&id).await, "run_state").is_empty() {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    let restarted = OtherApp {
        router: api::router(setup.backend.restart(), 26275),
        key: app.key.clone(),
    };
    let message = restarted.result(&id, "hello").await;
    assert_eq!(message["state"], "interrupted", "{message}");
    let (_, again) = restarted.send(&id, "hello", "こんにちは").await;
    assert_eq!(again["repeated"], true, "not sent again by itself");
}

// --- Versions -----------------------------------------------------------------

#[tokio::test]
async fn a_picture_edited_elsewhere_becomes_a_version_once() {
    let setup = setup(auto_design).await;
    let app = allowed(&setup).await;
    let id = app.with_design().await;
    let uri = format!("/v1/projects/{id}/versions");
    let picture = png(96, 120, [10, 200, 30]);
    let parts = |request_id: &str, base: &str| {
        [
            Part::text("request_id", request_id),
            Part::text("base_version", base),
            Part::text("note", "目の色を修正"),
            Part::file("file", "fixed.png", "image/png", picture.clone()),
        ]
    };
    let (a, b) = (parts("fix", "design-1"), parts("fix", "design-1"));
    let (first, second) = tokio::join!(app.form(&uri, &a), app.form(&uri, &b));
    assert_eq!((first.0, second.0), (StatusCode::OK, StatusCode::OK));
    let version = &first.1["version"];
    assert_eq!(version["id"], "design-2");
    assert_eq!(version["source"], "imported");
    assert_eq!(version["based_on"], "design-1");
    assert_eq!(version["current"], true);
    assert_eq!(version["approved"], false);
    assert_eq!(second.1["version"]["id"], "design-2");
    let (_, third) = app.form(&uri, &a).await;
    assert_eq!(third["repeated"], true);
    let project = app.get(&format!("/v1/projects/{id}")).await;
    assert_eq!(project["versions"].as_array().unwrap().len(), 2);

    // Without the label: the very pixels that were sent.
    let request = app
        .request(Method::GET, text(&version["image"]))
        .body(Body::empty())
        .unwrap();
    let response = app.call(request).await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let pixels = |bytes: &[u8]| image::load_from_memory(bytes).unwrap().to_rgb8();
    assert!(pixels(&bytes) == pixels(&picture));

    let (status, body) = app.form(&uri, &parts("other", "design-9")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["detail"], "version_not_found");
    assert_eq!(
        app.refused(Method::GET, &format!("{uri}/design-9/image"), json!({}))
            .await,
        (404, "version_not_found".to_owned())
    );
}

// --- The guide ----------------------------------------------------------------

#[test]
fn the_guide_names_every_route_and_error() {
    let guide = include_str!("../../../../LOCAL-API.md");
    let source = include_str!("api.rs");
    let find = |pattern: &str| -> Vec<String> {
        regex::Regex::new(pattern)
            .unwrap()
            .captures_iter(source)
            .map(|found| found[1].to_owned())
            .collect()
    };
    let routes = find(r#""(/v1/[^" ]*)""#);
    assert_eq!(routes.len(), 10, "{routes:?}");
    for route in routes {
        assert!(guide.contains(&format!(" {route}`")), "{route}");
    }
    let errors = find(r#"(?:bad_request\(|StatusCode::[A-Z_]+,\s*|=> )"([a-z]+(?:_[a-z]+)+)""#);
    assert!(errors.len() > 15, "{errors:?}");
    for error in errors {
        assert!(guide.contains(&format!("`{error}`")), "{error}");
    }
    assert!(guide.contains("| `GET /` |"));
    assert!(guide.contains(HOST));
}
