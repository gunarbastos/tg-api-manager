mod connections;
mod connector;
mod database;
use tauri_plugin_deep_link::DeepLinkExt;
mod agents;
#[cfg(target_os = "macos")]
mod apple;
mod backup;
mod bridge;
mod file_auth;
mod negotiate;
mod oauth;
mod payload;
mod script_codec;
mod script_crypto;
mod scripts;
mod storage;
mod transport;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex, atomic::Ordering},
};
use storage::{Store, Vault, id};
use tauri::{AppHandle, Manager, WebviewWindow, WebviewWindowBuilder};
use transport::{Cancel, Request};
type Result<T> = std::result::Result<T, String>;
const EXPIRED: &str = "Installation or user changed. Sign in again.";
#[derive(Default)]
struct Session {
    #[cfg(target_os = "macos")]
    password: Option<apple::Pending>,
    bridge: Option<bridge::Bridge>,
    budget: bridge::Budget,
    server: String,
    token: String,
    user: String,
    key: Option<aes_gcm::Aes256Gcm>,
    remember: bool,
    warning: String,
    workspaces: HashSet<String>,
    files: payload::Files,
    oauth: oauth::Slots,
    scripts: HashMap<String, scripts::Worker>,
    tasks: HashMap<String, Cancel>,
}
impl Drop for Session {
    fn drop(&mut self) {
        for task in self.tasks.values() {
            task.store(true, Ordering::Release)
        }
    }
}
struct Desktop {
    store: Store,
    windows: HashMap<String, Session>,
}
type State = Arc<Mutex<Desktop>>;
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}
fn window(app: &AppHandle, label: String) -> Result<()> {
    let mut config = app.config().app.windows[0].clone();
    config.label = label.clone();
    let state = app.state::<State>();
    let desktop = state.lock().unwrap();
    if let Some(session) = desktop.windows.get(&label) {
        let size = desktop.store.pref(&format!("geometry-{}", session.server));
        if let Ok(v) = serde_json::from_str::<Value>(&size) {
            config.width = v["width"].as_f64().unwrap_or(1200.).clamp(800., 5000.);
            config.height = v["height"].as_f64().unwrap_or(800.).clamp(600., 3000.);
            config.maximized = v["maximized"] == true;
        }
    }
    drop(desktop);
    let origin = if cfg!(debug_assertions) {
        app.config().build.dev_url.as_ref().map(|u| u.origin())
    } else {
        None
    };
    let builder = WebviewWindowBuilder::from_config(app, &config).map_err(|e| e.to_string())?;
    #[cfg(all(debug_assertions, feature = "smoke"))]
    let builder = {
        let config = std::env::var("TGAM_SMOKE").expect("missing test fixture");
        let options: Value = serde_json::from_str(&config).expect("invalid fixture");
        let fixture = if label == "main" {
            &options["primary"]
        } else {
            &options["secondary"]
        };
        assert!(app.config().identifier.ends_with(".smoke"));
        let url = text(fixture, "url");
        assert!(url.starts_with("http://127.0.0.1:"));
        {
            let desktop = state.lock().unwrap();
            let session = &desktop.windows[&label];
            if !session.server.is_empty() {
                assert_eq!(desktop.store.url(&session.server)?, url);
            }
        }
        let script =
            include_str!("../../../../tools/smoke-ui.mjs").replace("export async", "async");
        builder.initialization_script(format!(
            "{script}\nwindow.addEventListener('DOMContentLoaded',()=>window===window.top&&smoke({fixture}).then(result=>document.title='TGAM-smoke-'+result).catch(e=>document.title='TGAM-smoke-failed-'+String(e.message).slice(0,160)))"
        )).on_document_title_changed(|_,title|{
            if let Some(code)=title.strip_prefix("TGAM-device-") && code.len()==8 && code.bytes().all(|b|b.is_ascii_hexdigit()){println!("TGAM-device-{code}");}
            if title.starts_with("TGAM-smoke-failed-") || matches!(title.as_str(),"TGAM-smoke-pass"|"TGAM-smoke-failed"|"TGAM-smoke-window"|"TGAM-smoke-draft"|"TGAM-smoke-restored"){
                println!("{title}");
            }
        })
    };
    let web = builder
        // Tauri tracks protocol registration per WebContext. WebKit creates a fresh
        // private context for every window, so each needs a distinct registration key.
        .data_directory(
            app.path()
                .app_cache_dir()
                .map_err(|e| e.to_string())?
                .join("webviews")
                .join(&label),
        )
        .incognito(true)
        .on_navigation(move |url| {
            url.as_str() == "about:srcdoc"
                || origin
                    .as_ref()
                    .is_some_and(|expected| url.origin() == *expected)
                || (url.port().is_none()
                    && if cfg!(windows) {
                        url.scheme() == "http" && url.host_str() == Some("tgvisualizer.localhost")
                    } else {
                        url.scheme() == "tgvisualizer" && url.host_str() == Some("localhost")
                    })
                || (url.port().is_none()
                    && if cfg!(windows) {
                        url.scheme() == "http" && url.host_str() == Some("tauri.localhost")
                    } else {
                        url.scheme() == "tauri" && url.host_str() == Some("localhost")
                    })
        })
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build()
        .map_err(|e| e.to_string())?;
    let state = state.inner().clone();
    web.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            state.lock().unwrap().windows.remove(&label);
        }
    });
    Ok(())
}
fn server_url(raw: &str) -> Result<String> {
    let url = transport::parse(raw.trim())?;
    if raw.contains(['?', '#']) || url.query().is_some() {
        return Err("Use an HTTP or HTTPS server without query or fragment.".into());
    }
    Ok(url.as_str().trim_end_matches('/').to_string())
}
fn connect(store: &Store, server: String) -> Session {
    let mut session = Session::default();
    if store.url(&server).is_ok() {
        match store.session(&server) {
            Ok(Some(token)) => {
                session.token = token;
                session.remember = true;
            }
            Err(e) => session.warning = e,
            _ => (),
        }
        session.server = server;
    }
    session
}
#[tauri::command]
async fn profiles(
    window: WebviewWindow,
    state: tauri::State<'_, State>,
    action: String,
    data: Value,
) -> Result<Value> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manage_profiles(window, state, action, data))
        .await
        .map_err(|_| "Server configuration failed.")?
}
fn manage_profiles(
    window: WebviewWindow,
    state: State,
    action: String,
    data: Value,
) -> Result<Value> {
    #[cfg(target_os = "macos")]
    if action == "choosePassword" {
        return apple::choose(&window, &state, text(&data, "server"));
    }
    let mut d = state.lock().unwrap();
    let Desktop { store, windows } = &mut *d;
    let label = window.label();
    let selected = windows.get(label).ok_or(EXPIRED)?.server.clone();
    let mut server = text(&data, "id").to_owned();
    match action.as_str() {
        "list" => {}
        #[cfg(target_os = "macos")]
        "discardPassword" if selected == text(&data, "server") => {
            windows.get_mut(label).ok_or(EXPIRED)?.password = None;
        }
        "choice" => store.set_pref("choice", text(&data, "choice"))?,
        "geometry" => store.set_pref(&format!("geometry-{selected}"), &data.to_string())?,
        "save" => {
            let url = server_url(text(&data, "url"))?;
            let name = text(&data, "name").trim();
            if name.is_empty() || name.len() > 150 {
                return Err("Enter a server name.".into());
            }
            if !server.is_empty() && store.url(&server)? != url {
                return Err("Use a new profile for a changed server URL.".into());
            }
            if server.is_empty() {
                server = id();
            }
            store
                .db
                .execute(
                    "INSERT INTO servers(id,name,url) VALUES(?1,?2,?3)
                 ON CONFLICT(id) DO UPDATE SET name=excluded.name",
                    [&server, name, &url],
                )
                .map_err(|_| "That server URL is already configured.")?;
        }
        "remove" => {
            if windows
                .iter()
                .any(|(l, s)| l != label && s.server == server)
            {
                return Err("Close the other server window first.".into());
            }
            store.remove(&server)?;
            if server == selected {
                windows.insert(label.into(), Session::default());
                store.set_pref("last", "")?;
            }
        }
        "open" => {
            store.url(&server)?;
            if let Some((other, _)) = windows
                .iter()
                .find(|(l, s)| l.as_str() != label && s.server == server)
            {
                let other = other.clone();
                drop(d);
                if let Some(w) = window.app_handle().get_webview_window(&other) {
                    let _ = w.set_focus();
                }
                return Ok(json!({"opened":true}));
            }
            store.set_pref("last", &server)?;
            if let Some(pref) = data["choice"].as_str() {
                store.set_pref("choice", pref)?;
            }
            let next = connect(store, server.clone());
            if data["newWindow"] == true {
                let key = format!("server-{}", id());
                windows.insert(key.clone(), next);
                drop(d);
                if let Err(e) = crate::window(window.app_handle(), key.clone()) {
                    state.lock().unwrap().windows.remove(&key);
                    return Err(e);
                }
                return Ok(json!({"opened":true}));
            }
            windows.insert(label.into(), next);
        }
        _ => return Err("Invalid server action.".into()),
    }
    let s = &windows[label];
    #[cfg(target_os = "macos")]
    let picker = store.url(&s.server).is_ok_and(|url| apple::enabled(&url));
    #[cfg(not(target_os = "macos"))]
    let picker = false;
    Ok(
        json!({"applePasswords":picker, "servers":store.servers()?,"selected":s.server,"choice":store.pref("choice"),"secure":store.secure,"warning":s.warning,"saved":server}),
    )
}
#[tauri::command]
fn cancel(window: WebviewWindow, state: tauri::State<State>, id: String) {
    if let Some(task) = state
        .lock()
        .unwrap()
        .windows
        .get(window.label())
        .and_then(|s| s.tasks.get(&id))
    {
        task.store(true, Ordering::Release);
    }
}
fn uuid(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}
fn route(method: &str, path: &str) -> bool {
    if path.ends_with('?') {
        return false;
    }
    let (path, query) = path.split_once('?').unwrap_or((path, ""));
    if !query.is_empty()
        && !(method == "GET"
            && path.ends_with("/rest")
            && query.split('&').all(|s| {
                s == "settings=1"
                    || s.strip_prefix("personalStamp=")
                        .is_some_and(|v| v.len() == 32 && v.bytes().all(|c| c.is_ascii_hexdigit()))
                    || s.strip_prefix("since=")
                        .is_some_and(|n| n.parse::<i64>().is_ok())
            }))
    {
        return false;
    }
    let parts = path.split('/').collect::<Vec<_>>();
    match (method, parts.as_slice()) {
        (
            "GET",
            [
                "",
                "health" | "desktop" | "setup" | "settings" | "workspaces" | "session-policy",
            ]
            | ["", "auth", "me" | "providers" | "registration"],
        )
        | (
            "POST",
            [
                "",
                "setup" | "settings" | "workspaces" | "admin" | "account",
            ]
            | ["", "settings", "skin"]
            | [
                "",
                "auth",
                "login" | "logout" | "renew" | "start" | "finish" | "recover" | "factor"
                | "register" | "change" | "verify-email" | "email",
            ],
        ) => true,
        ("GET" | "PATCH", ["", "workspaces", w]) => uuid(w),
        (_, ["", "workspaces", w, "rest", tail @ ..]) if uuid(w) => match (method, tail) {
            ("GET", [] | ["connections" | "exchange" | "imports" | "changes"])
            | (
                "POST",
                [
                    "destinations"
                    | "connections"
                    | "validate"
                    | "items"
                    | "personal"
                    | "personal-environments"
                    | "environment-values"
                    | "environment"
                    | "scripts"
                    | "variables"
                    | "packages"
                    | "snippets"
                    | "script-key"
                    | "script-variables"
                    | "secure-variable"
                    | "execute"
                    | "oauth"
                    | "oauth-config"
                    | "exchange-values"
                    | "exchange"
                    | "swagger-dismissals"
                    | "transfer",
                ],
            ) => true,
            ("DELETE", ["oauth-config"])
            | (
                "POST",
                [
                    "personal-environments",
                    "publish" | "reassign" | "delete-unassigned",
                ],
            ) => true,
            ("GET" | "DELETE", ["items", v])
            | ("POST", ["imports", v, "undo"] | ["items", v, "move"] | ["tls", v])
            | ("DELETE", ["personal" | "personal-environments", v]) => uuid(v),
            _ => false,
        },
        _ => false,
    }
}
fn command(d: &State, label: &str, data: &Value, cancel: Cancel) -> Result<Value> {
    let method = text(data, "method");
    let path = text(data, "path");
    let body = &data["body"];
    let oauth_action = path.ends_with("/oauth");
    let execution = path.ends_with("/execute");
    if !route(method, path) {
        return Err("Invalid API operation.".into());
    }
    if path.ends_with("/scripts") {
        return scripts::phase(d, label, data, cancel);
    }
    let server = text(data, "server");
    let (url, token, user) = {
        let lock = d.lock().unwrap();
        let s = lock.windows.get(label).ok_or(EXPIRED)?;
        if server != s.server || (!text(data, "user").is_empty() && text(data, "user") != s.user) {
            return Err(EXPIRED.into());
        }
        (lock.store.url(server)?, s.token.clone(), s.user.clone())
    };
    #[cfg(target_os = "macos")]
    let login;
    #[cfg(target_os = "macos")]
    let body = if path == "/auth/login" && method == "POST" && data["automation"] != true {
        login = apple::login(d, label, server, body)?;
        &login
    } else {
        body
    };
    if path.ends_with("/transfer") {
        if user.is_empty()
            || !d
                .lock()
                .unwrap()
                .windows
                .get(label)
                .is_some_and(|s| s.workspaces.contains(path.split('/').nth(2).unwrap_or("")))
        {
            return Err(EXPIRED.into());
        }
        let mut payload = body.clone();
        payload["verify"] = json!(body["verify"] != false);
        let mut request: Request =
            serde_json::from_value(payload).map_err(|_| "Invalid transfer.")?;
        request.job = Some(payload::preview(body)?);
        let result = transport::preview(request, &cancel)?;
        if result.truncated {
            return Err("Response too large for preview.".into());
        }
        return Ok(json!({"status":200,"data":result}));
    }
    let mut headers = vec![
        ("X-TGAM-OAuth".into(), "1".into()),
        ("X-TGAM-Desktop".into(), "1".into()),
        ("Content-Type".into(), "application/json".into()),
    ];
    if data["automation"] == true {
        headers.push(("X-TGAM-Automation".into(), "mcp".into()));
    }
    if !token.is_empty() {
        headers.push(("Authorization".into(), format!("Bearer {token}")));
    }
    if !user.is_empty() {
        headers.push(("X-TGAM-User".into(), user.clone()));
    }
    let req = Request {
        recheck: None,
        transport: serde_json::Value::Null,
        cookies: None,
        connection: None,
        negotiate: None,
        job: None,
        method: method.into(),
        address: format!("{url}/api{}", path.replace("/execute", "/prepare")),
        body: if oauth_action {
            json!({"item":body["item"],"environment":body["environment"],"withoutPersonal":body["withoutPersonal"]}).to_string()
        } else if execution {
            let mut filtered = body.clone();
            if let Some(map) = filtered.as_object_mut() {
                map.remove("transfer");
                map.insert(
                    "proxyKeys".into(),
                    connections::proxy_keys(d, label, path.split('/').nth(2).unwrap_or(""), body)?,
                );
                map.remove("localCookies");
                map.insert("nativeFiles".into(), json!(true));
            }
            filtered.to_string()
        } else if body.is_null() {
            String::new()
        } else {
            body.to_string()
        },
        headers: headers.clone(),
        verify: true,
    };
    let response = transport::api(req, &cancel);
    let mut lock = d.lock().unwrap();
    let Desktop { store, windows } = &mut *lock;
    let s = windows.get_mut(label).ok_or(EXPIRED)?;
    if s.server != server || s.user != user {
        return Err(EXPIRED.into());
    }
    if path == "/auth/logout"
        || response
            .as_ref()
            .is_ok_and(|r| r.status == 401 && s.token == token && path != "/auth/login")
    {
        #[cfg(target_os = "macos")]
        {
            s.password = None;
        }
        s.bridge = None;
        s.oauth.clear();
        s.files = Default::default();
        s.scripts.clear();
        s.user.clear();
        s.workspaces.clear();
        s.key = None;
        s.token.clear();
        s.remember = false;
        for task in s.tasks.values() {
            task.store(true, Ordering::Release)
        }
        if !label.starts_with("connector-")
            && let Err(e) = store.remember(server, None)
        {
            s.warning = e;
        }
        if path == "/auth/logout" {
            return Ok(
                json!({"status":204,"data":{"revoked":response.is_ok_and(|r|r.status==204)}}),
            );
        }
    }
    let response = response?;
    let status = response.status;
    if (300..400).contains(&status) {
        return Err("The TGAM URL redirected. Enter the final installation URL.".into());
    }
    let mut data_out: Value = if status == 204 {
        Value::Null
    } else {
        match serde_json::from_str(&response.body) {
            Ok(data) => data,
            Err(_) if status >= 400 => json!({"error":format!("TGAM returned HTTP {status}.")}),
            Err(_) => return Err("Invalid TGAM response.".into()),
        }
    };
    if !(200..300).contains(&status) {
        let error = if execution && status >= 500 {
            "TGAM preparation failed."
        } else {
            text(&data_out, "error")
        };
        if status == 404
            && path.split('?').next().is_some_and(|p| p.ends_with("/rest"))
            && let Some(id) = path.split('/').nth(2)
        {
            s.workspaces.remove(id);
        }
        return Ok(json!({"status":status,"error":error}));
    }
    if path == "/auth/start" {
        let target = transport::parse(text(&data_out, "url"))?;
        if target.scheme() != "https" {
            return Err("Invalid provider URL.".into());
        }
        drop(lock);
        oauth::launch(&target)?;
        return Ok(json!({"status":status,"data":{"receipt":data_out["receipt"]}}));
    }
    let signed_in = status != 202
        && data_out["linked"] != true
        && matches!(
            path,
            "/auth/login" | "/auth/factor" | "/auth/finish" | "/auth/change" | "/setup"
        );
    if method == "POST" && (signed_in || path == "/auth/renew") {
        if let Some(new) = response.header("x-tgam-session") {
            if new.len() != 43
                || !new
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            {
                return Err("Invalid desktop session.".into());
            }
            if path != "/auth/renew" {
                s.remember = body["remember"] == true;
            }
            s.token = new.into();
            if let Err(e) = store.remember(server, s.remember.then_some(new)) {
                s.warning = e;
            }
        } else if path != "/auth/renew" {
            return Err("Missing desktop session.".into());
        }
    }
    if path == "/auth/me" || method == "POST" && signed_in {
        let account = text(&data_out["user"], "id");
        if !uuid(account) {
            return Err("Invalid TGAM account.".into());
        }
        if s.user != account {
            s.workspaces.clear();
            s.bridge = None;
            s.oauth.clear();
            s.files = Default::default();
            s.scripts.clear();
            s.user = account.into();
            s.key = match store.key(server, account) {
                Ok(k) => Some(k),
                Err(e) => {
                    s.warning = e;
                    None
                }
            };
        }
    }
    if path == "/workspaces" {
        if method == "GET" {
            s.workspaces = data_out["workspaces"]
                .as_array()
                .ok_or("Invalid workspace list.")?
                .iter()
                .map(|w| text(w, "id").to_owned())
                .filter(|id| uuid(id))
                .collect();
        } else if let Some(id) = data_out["workspace"]["id"].as_str().filter(|id| uuid(id)) {
            s.workspaces.insert(id.into());
        }
    }
    if method == "GET"
        && data["automation"] != true
        && path.contains("settings=1")
        && path.split('?').next().is_some_and(|p| p.ends_with("/rest"))
        && let (Some(configs), Some(entries), Some(workspace)) = (
            data_out["oauth"].as_array(),
            data_out["entries"].as_array(),
            path.split('/').nth(2),
        )
    {
        let ids: HashSet<_> = configs.iter().map(|c| text(c, "id")).collect();
        let envs: HashSet<_> = entries
            .iter()
            .filter(|e| e["kind"] == "environment")
            .chain(data_out["unassigned"].as_array().into_iter().flatten())
            .map(|e| text(e, "id"))
            .collect();
        let valid = |r: &str| {
            r.split_once(':')
                .is_some_and(|(id, env)| ids.contains(id) && (env.is_empty() || envs.contains(env)))
        };
        s.oauth.retain(|k, _| {
            k.split_once(':')
                .is_none_or(|(w, r)| w != workspace || valid(r))
        });
        if let Some(key) = &s.key {
            Vault {
                db: &store.db,
                server,
                user: &s.user,
                key,
            }
            .prune_oauth(workspace, valid)?;
        }
    }
    s.scripts.retain(|key, worker| {
        !worker.expired()
            && key
                .split_once(':')
                .is_some_and(|(w, _)| s.workspaces.contains(w))
    });
    if oauth_action {
        drop(lock);
        return oauth::run(d, label, data, &data_out, None, &cancel);
    }
    if execution && data_out["unfamiliar"] == true {
        return Ok(json!({"status":200,"data":data_out}));
    }
    if execution {
        let mut request: Request =
            serde_json::from_value(data_out.clone()).map_err(|_| "Invalid prepared request.")?;
        if let Some(stamp) = data_out["accessStamp"].as_str().filter(|s| !s.is_empty()) {
            request.recheck = Some(Box::new(Request::access_check(
                format!("{url}/api{}", path.replace("/execute", "/recheck")),
                headers,
                json!({"stamp":stamp}).to_string(),
            )));
        }
        if !request.transport.is_object() {
            request.transport = json!({});
        }
        if body["automation"].is_object() {
            request.transport["crossOrigin"] = json!(false);
            if request.transport["literal"] == true {
                return Err("Send as written requires interactive execution.".into());
            }
        } else {
            for (field, key) in [
                ("forwardFiles", "forwardFiles"),
                ("forwardCredentials", "forwardCredentials"),
                ("capture", "capturePrepared"),
                ("wire", "captureWire"),
            ] {
                request.transport[field] = json!(body["controls"][key] == true);
            }
        }
        request.transport["previewKiB"] = body["previewKiB"].clone();
        request.negotiate = data_out.get("negotiate").cloned();
        if let Some(rows) = body.get("localCookies") {
            request.cookies =
                Some(serde_json::from_value(rows.clone()).map_err(|_| "Invalid cookie jar.")?);
        }
        if body["item"]["request"]["method"] != request.method {
            return Err("Unexpected prepared method.".into());
        }
        if body["verify"] != request.verify {
            return Err("Unexpected prepared TLS policy.".into());
        }
        if let Some(policy) = body.get("automation") {
            let origin = tauri::Url::parse(&request.address)
                .map_err(|_| "Invalid destination.")?
                .origin()
                .ascii_serialization();
            if policy["preview"] == true {
                let public = |value: &str| {
                    if data_out["redact"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .any(|s| !s.is_empty() && value.contains(s))
                    {
                        "[TGAM masked]".to_owned()
                    } else {
                        value.to_owned()
                    }
                };
                return Ok(json!({"status":200,"data":{
                    "origin":public(&origin),"method":request.method,"verify":request.verify,
                    "headers":request.headers.iter().map(|h|public(&h.0)).collect::<Vec<_>>(),
                    "oauth":data_out.get("oauth").is_some()
                }}));
            }
            if (policy["restricted"] == true
                && !policy["origins"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|x| x == &origin)))
                || (!request.verify && policy["insecure"] != origin)
                || (data_out.get("oauth").is_some() && policy["oauth"] != true)
            {
                return Ok(
                    json!({"status":200,"data":{"review":origin,"tls":request.verify,"oauth":data_out.get("oauth").is_some()}}),
                );
            }
        }
        if body["item"]["request"]["mode"] == "SOAP"
            && body["script"]["hooks"] == true
            && body["script"]["transmit"] == true
        {
            drop(lock);
            let mut input = data.clone();
            let preview = data_out["hookView"]["body"]
                .as_str()
                .ok_or("SOAP hook requires an updated server.")?;
            input["body"] = json!({"transmit":preview,"seconds":body["script"]["seconds"].as_u64().unwrap_or(5),"id":body["script"]["id"]});
            let output = scripts::phase(d, label, &input, cancel.clone())?;
            let value = output["data"]["body"]
                .as_str()
                .ok_or("Pre-transmission script failed.")?;
            let value = scripts::restore_transmission(value, &data_out["hookView"]["slots"])?;
            if value != request.body {
                if data_out.get("fileAuth").is_some() {
                    return Err("Cannot change the body after file signing.".into());
                }
                if let Some(root) = data_out["payload"]["segments"][0]["text"].as_str() {
                    let (headers, _) = root.split_once("\r\n\r\n").ok_or("Invalid SOAP root.")?;
                    data_out["payload"]["segments"][0]["text"] =
                        json!(format!("{headers}\r\n\r\n{value}\r\n"));
                }
                request.body = value.clone();
                data_out["body"] = json!(value);
            }
            lock = d.lock().unwrap();
        }
        let Desktop { store, windows } = &mut *lock;
        let s = windows.get_mut(label).ok_or(EXPIRED)?;
        if s.server != server || s.user != user {
            return Err(EXPIRED.into());
        }
        request.connection = connections::routing(
            &store.db,
            s,
            path.split('/').nth(2).unwrap_or(""),
            body,
            &data_out,
        )?;
        if body["transfer"].is_object() {
            if data_out["payload"]["segments"]
                .as_array()
                .is_some_and(|rows| rows.iter().any(|r| r["file"].is_string()))
            {
                let target = tauri::Url::parse(&request.address)
                    .map_err(|_| "Invalid file destination.")?
                    .origin()
                    .ascii_serialization();
                if body["transfer"]["origin"] != target {
                    return Ok(json!({"status":200,"data":{"destination":target}}));
                }
            }
            request.job = Some(payload::prepare(
                s,
                path.split('/').nth(2).unwrap_or(""),
                body,
                &data_out,
            )?);
        } else if data_out["payload"].is_object() {
            return Err("Upgrade desktop for binary transfers.".into());
        }
        drop(lock);
        if let Some(plan) = data_out.get("fileAuth") {
            let signature = file_auth::sign(&mut request, plan, &cancel)?;
            if let Some(values) = data_out["redact"].as_array_mut() {
                values.push(json!(signature));
            }
        }
        if data_out.get("oauth").is_some() {
            return oauth::run(d, label, data, &data_out, Some(request), &cancel);
        }
        let result = scripts::transfer(
            request,
            body,
            &data_out,
            &cancel,
            &[],
            scripts::reserve(d, label, data)?,
        )?;
        return Ok(json!({"status":200,"data":result}));
    }
    Ok(json!({"status":status,"data":data_out,"warning":s.warning}))
}
#[tauri::command]
async fn call(window: WebviewWindow, state: tauri::State<'_, State>, data: Value) -> Result<Value> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let key = text(&data, "id");
        let label = window.label();
        let cancel = Cancel::default();
        {
            let mut lock = state.lock().unwrap();
            let tasks = &mut lock.windows.get_mut(label).ok_or(EXPIRED)?.tasks;
            if tasks.len() >= 32 || tasks.contains_key(key) {
                return Err("Too many operations.".into());
            }
            tasks.insert(key.to_string(), cancel.clone());
        }
        let result = if data["automation"] == true {
            let budget = state
                .lock()
                .unwrap()
                .windows
                .get(label)
                .ok_or(EXPIRED)?
                .budget
                .clone();
            bridge::with_budget(
                budget,
                data["httpLimit"].as_u64().unwrap_or(0) as usize,
                || command(&state, label, &data, cancel),
            )
        } else {
            command(&state, label, &data, cancel)
        };
        if let Some(s) = state.lock().unwrap().windows.get_mut(label) {
            s.tasks.remove(key);
        }
        result
    })
    .await
    .map_err(|_| "Desktop operation failed.")?
}
#[tauri::command]
async fn local(
    window: WebviewWindow,
    state: tauri::State<'_, State>,
    data: Value,
) -> Result<Value> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let file = match text(&data, "action") {
            "save-body" => rfd::FileDialog::new().set_file_name("body.bin").save_file(),
            "backup" => rfd::FileDialog::new()
                .set_file_name("account.tgam-backup")
                .save_file(),
            "import-backup" => rfd::FileDialog::new().pick_file(),
            _ => None,
        };
        let mut d = state.lock().unwrap();
        let s = d.windows.get_mut(window.label()).ok_or(EXPIRED)?;
        if text(&data, "action") == "bridge-stop" {
            if s.bridge
                .as_ref()
                .is_some_and(|b| b.epoch == data["value"]["epoch"])
            {
                s.bridge = None;
            }
            return Ok(Value::Null);
        }
        if s.user.is_empty() || s.user != text(&data, "user") || s.server != text(&data, "server") {
            return Err(EXPIRED.into());
        }
        match text(&data, "action") {
            "validate-soap" => {
                drop(d);
                return scripts::validate_soap(&data["value"]);
            }
            "wsdl" => {
                drop(d);
                return transport::wsdl(&data["value"], &Cancel::default());
            }
            "retry-storage" => {
                let server = s.server.clone();
                let user = s.user.clone();
                let remember = s.remember;
                let token = s.token.clone();
                let key = d.store.retry_key(&server, &user)?;
                let vault = Vault {
                    server: &server,
                    user: &user,
                    key: &key,
                    db: &d.store.db,
                };
                let preferences = vault.get("", "state", "settings")?;
                let layout = vault.get("", "state", "layout")?;
                let mut saved = vault.get("", "state", "window")?;
                if remember && !token.is_empty() {
                    d.store.remember(&server, Some(&token))?;
                }
                let s = d.windows.get_mut(window.label()).ok_or(EXPIRED)?;
                if let Some(contexts) = saved.get_mut("contexts").and_then(Value::as_array_mut) {
                    contexts.retain(|ctx| s.workspaces.contains(text(ctx, "workspace")));
                }
                s.key = Some(key);
                s.warning.clear();
                return Ok(json!({"preferences":preferences,"layout":layout,"saved":saved}));
            }
            "bridge-on" => {
                s.bridge = None;
                s.bridge = Some(bridge::Bridge::start(window, &data["value"])?);
                return Ok(Value::Null);
            }
            "bridge-reply" => return s.bridge.as_ref().ok_or(EXPIRED)?.reply(&data["value"]),
            _ => {}
        }
        let s = d.windows.get(window.label()).ok_or(EXPIRED)?;
        if text(&data, "action") == "connections" {
            drop(d);
            return connections::action(&state, window.label(), &data);
        }
        if text(&data, "action") == "payload" {
            drop(d);
            return payload::action(&state, window.label(), &data);
        }
        if text(&data, "action") == "external" {
            let url = tauri::Url::parse(text(&data, "value")).map_err(|_| "Invalid link")?;
            if !matches!(url.scheme(), "http" | "https")
                || !url.username().is_empty()
                || url.password().is_some()
            {
                return Err("Invalid link".into());
            }
            drop(d);
            oauth::launch(&url)?;
            return Ok(json!(true));
        }
        if text(&data, "action") == "export" {
            use base64::{Engine, engine::general_purpose::STANDARD};
            let name = text(&data, "record");
            if name.is_empty() || name.contains(['/', '\\', ':']) || name.starts_with('.') {
                return Err("Invalid file name.".into());
            }
            drop(d);
            let Some(file) = rfd::FileDialog::new().set_file_name(name).save_file() else {
                return Ok(json!(false));
            };
            let bytes = STANDARD
                .decode(text(&data, "value"))
                .map_err(|_| "Invalid export data.")?;
            std::fs::write(file, bytes).map_err(|_| "Could not write export.")?;
            return Ok(json!(true));
        }
        let vault = Vault {
            server: &s.server,
            user: &s.user,
            key: s.key.as_ref().ok_or(storage::LOCKED)?,
            db: &d.store.db,
        };
        let w = text(&data, "workspace");
        let record = text(&data, "record");
        let value = &data["value"];
        let action = text(&data, "action");
        if matches!(
            action,
            "history"
                | "keep-example"
                | "has-example"
                | "save-body"
                | "read"
                | "append"
                | "console-read"
                | "console-write"
                | "cookies-read"
                | "cookies-write"
        ) && !s.workspaces.contains(w)
        {
            return Err("Workspace unavailable.".into());
        }
        match action {
            "backup" | "import-backup" => {
                let Some(path) = file else {
                    return Ok(json!(false));
                };
                let url = d.store.url(vault.server)?;
                let password = value.as_str().unwrap_or_else(|| text(value, "password"));
                if action == "backup" {
                    let f = std::fs::File::create_new(&path)
                        .map_err(|_| "Choose a new writable file.")?;
                    if let Err(e) = backup::write(&vault, &url, password, &value["categories"], f) {
                        let _ = std::fs::remove_file(path);
                        return Err(e);
                    }
                } else {
                    let f = std::fs::File::open(path).map_err(|_| "Cannot open backup.")?;
                    backup::restore(&vault, &url, password, &value["categories"], f)?;
                }
                return Ok(json!(true));
            }
            "cookies-read" => return vault.get(w, "device", "target-cookies"),
            "cookies-write" => vault.put(w, "device", "target-cookies", value)?,
            "cookies-policy-read" => return vault.get("", "device", "cookie-policy"),
            "cookies-policy-write" => vault.put("", "device", "cookie-policy", value)?,
            "console-read" => return vault.get(w, "device", "console"),
            "console-write" => vault.put(w, "device", "console", value)?,
            "policy-read" => return vault.get("", "device", "visualizer"),
            "policy-write" => vault.put("", "device", "visualizer", value)?,
            "package-budget" => return vault.get("", "device", "budget"),
            "package-read" => return vault.package(record),
            "package-trim" => {
                if let Some(limit) = value.as_u64() {
                    vault.put("", "device", "budget", &json!(limit.min(1024)))?;
                }
                return vault.trim_packages();
            }
            "package-write" => {
                if vault.get("", "device", "budget")? != 0 {
                    vault.put("", "npm", record, value)?;
                }
                return vault.trim_packages();
            }
            "mcp-load" => return vault.get("", "state", "mcp"),
            "mcp-store" => vault.put("", "state", "mcp", value)?,
            "layout" => return vault.get("", "state", "layout"),
            "resize" => vault.put("", "state", "layout", value)?,
            "restore" => {
                let mut saved = vault.get("", "state", "window")?;
                if let Some(contexts) = saved.get_mut("contexts").and_then(Value::as_array_mut) {
                    contexts.retain(|ctx| s.workspaces.contains(text(ctx, "workspace")));
                }
                return Ok(saved);
            }
            "checkpoint" => vault.put("", "state", "window", value)?,
            "preferences" => return vault.get("", "state", "settings"),
            "settings" => {
                vault.put("", "state", "settings", value)?;
                vault.prune(value)?;
            }
            "history" => {
                vault.prune(&vault.get("", "state", "settings")?)?;
                return vault.history(w);
            }
            "save-body" => {
                if let Some(path) = file {
                    vault.prune(&vault.get("", "state", "settings")?)?;
                    vault.save_body(w, record, value.as_str().unwrap_or("response"), &path)?;
                }
            }
            "has-example" => {
                vault.prune(&vault.get("", "state", "settings")?)?;
                return vault.get(w, "example", record);
            }
            "keep-example" => {
                let job = s
                    .files
                    .results
                    .get(&format!("{w}:{}", text(value, "download")))
                    .ok_or("Transfer expired.")?;
                vault.append(
                    w,
                    &Value::Null,
                    &vault.get("", "state", "settings")?,
                    Some(job),
                    Some(record),
                )?;
            }
            "read" => return vault.get(w, "history", record),
            "clear" => vault.clear(w, record)?,
            "append" => {
                let prefs = vault.get("", "state", "settings")?;
                if prefs["history"] != false {
                    let job = value["retain"]
                        .as_str()
                        .and_then(|key| s.files.results.get(&format!("{w}:{key}")));
                    vault.append(w, value, &prefs, job, None)?;
                }
            }
            _ => return Err("Invalid local operation.".into()),
        }
        Ok(Value::Null)
    })
    .await
    .map_err(|_| "Local operation failed.")?
}
#[tauri::command]
async fn agent(window: WebviewWindow, data: Value) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || agents::agent(&window, &data))
        .await
        .map_err(|_| "Registration failed.")?
}
pub fn run() {
    tauri::Builder::default()
        // Serve only the inert iframe shell on a separate origin. The app's
        // own CSP never permits user script execution or third-party scripts.
        .register_uri_scheme_protocol("tgvisualizer", |_, _| {
            tauri::http::Response::builder()
                .header("Content-Type", "text/html; charset=utf-8")
                .body(include_bytes!("../../../web/public/visualizer.html").to_vec())
                .expect("static visualization response")
        })
        .plugin(tauri_plugin_deep_link::init())
        .setup(|app| {
            let store = Store::open(&app.path().app_data_dir()?, app.config().identifier.clone())?;
            let session = connect(&store, store.pref("last"));
            app.manage(Arc::new(Mutex::new(Desktop {
                store,
                windows: HashMap::from([("main".into(), session)]),
            })));
            let state = app.state::<State>().inner().clone();
            #[cfg(all(any(target_os = "linux", target_os = "windows"), not(debug_assertions)))]
            if let Err(error) = app.deep_link().register_all() {
                eprintln!("Could not register the TGAM Local Connector protocol: {error}");
            }
            if let Some(urls) = app.deep_link().get_current()? {
                for url in urls {
                    connector::launch(state.clone(), url);
                }
            }
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    connector::launch(state.clone(), url);
                }
            });
            window(app.handle(), "main".into())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            profiles, call, cancel, local, agent
        ])
        .run(tauri::generate_context!())
        .expect("error while running TGAM");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_installations_and_ipc_to_known_routes() {
        assert_eq!(
            server_url("https://example.test/tgam/").unwrap(),
            "https://example.test/tgam"
        );
        assert!(server_url("http://localhost:5173").is_ok());
        assert!(server_url("http://example.test").is_ok());
        assert!(server_url("http://192.168.0.1").is_ok());
        for url in [
            "https://a:b@host",
            "https://host/?key=secret",
            "file:///tmp",
        ] {
            assert!(server_url(url).is_err());
        }
        let w = "5bebc61d-d451-441b-aa1f-736d98dcafef";
        let base = format!("/workspaces/{w}/rest");
        assert!(route("GET", &format!("{base}?settings=1&since=-1")));
        assert!(route("POST", &format!("{base}/execute")));
        assert!(route("POST", &format!("{base}/environment-values")));
        assert!(route("POST", &format!("{base}/swagger-dismissals")));
        assert!(!route("GET", &format!("{base}/swagger-dismissals")));
        assert!(!route("GET", &format!("{base}/environment-values")));
        assert!(route("POST", "/settings/skin"));
        assert!(!route("POST", "/settings/other"));
        assert!(route(
            "GET",
            &format!("{base}?settings=1&since=4&personalStamp=0123456789abcdef0123456789abcdef")
        ));
        assert!(route(
            "POST",
            &format!("{base}/personal-environments/publish")
        ));
        assert!(route(
            "POST",
            &format!("{base}/personal-environments/reassign")
        ));
        assert!(route(
            "POST",
            &format!("{base}/personal-environments/delete-unassigned")
        ));
        assert!(route(
            "DELETE",
            &format!("{base}/personal-environments/{w}")
        ));
        for path in [
            "/../auth/login",
            "//host",
            "/auth/login?",
            "/workspaces/../../auth/login",
            &format!("{base}/prepare"),
            &format!("{base}/execute?"),
        ] {
            assert!(!route("POST", path));
        }
    }
}
