// One loopback listener per approved tab. Only a one-time code goes back to
// the browser. The native credential never crosses the loopback boundary.
use crate::{EXPIRED, Result, State, command, id, payload, server_url, text, transport};
use serde_json::{Value, json};
use std::{
    io::Read,
    sync::atomic::Ordering,
    time::{Duration, Instant},
};
use tiny_http::{Method, Request, Response, Server};

fn header<'a>(request: &'a Request, name: &'static str) -> Option<&'a str> {
    request
        .headers()
        .iter()
        .find(|h| h.field.equiv(name))
        .map(|h| h.value.as_str())
}
fn reply(req: Request, origin: &str, result: Result<Value>) {
    let payload = match result {
        Ok(data) => json!({"data":data}),
        Err(error) => json!({"error":error}),
    };
    let mut response = Response::from_string(payload.to_string());
    for (name, value) in [
        ("Content-Type", "application/json"),
        ("Cache-Control", "no-store"),
        ("Access-Control-Allow-Origin", origin),
        ("Access-Control-Allow-Methods", "POST"),
        ("Access-Control-Allow-Headers", "Content-Type, X-TGAM-Tab"),
        ("Access-Control-Allow-Private-Network", "true"),
    ] {
        if let Ok(h) = tiny_http::Header::from_bytes(name, value) {
            response.add_header(h);
        }
    }
    let _ = req.respond(response);
}

pub fn launch(state: State, url: tauri::Url) {
    std::thread::spawn(move || {
        if let Err(reason) = serve(&state, url, approve) {
            eprintln!("TGAM Local Connector: {reason}");
        }
    });
}
fn serve(state: &State, url: tauri::Url, consent: fn(&str) -> bool) -> Result<()> {
    if url.scheme() != "tgam-connect" || url.host_str() != Some("pair") {
        return Err("Unknown connector request".into());
    }
    let query = url
        .query_pairs()
        .collect::<std::collections::HashMap<_, _>>();
    let endpoint = server_url(query.get("site").ok_or(EXPIRED)?)?;
    let origin = tauri::Url::parse(&endpoint)
        .map_err(|_| EXPIRED)?
        .origin()
        .ascii_serialization();
    let tab = query.get("tab").ok_or(EXPIRED)?;
    let port = query
        .get("port")
        .ok_or(EXPIRED)?
        .parse::<u16>()
        .map_err(|_| EXPIRED)?;
    if port < 49152 || tab.len() != 64 || !tab.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(EXPIRED.into());
    }
    let host = format!("127.0.0.1:{port}");
    let listener = Server::http(&host).map_err(|_| "Loopback port unavailable.")?;
    if !consent(&endpoint) {
        return Ok(());
    }
    let response=transport::api(serde_json::from_value(json!({"address":format!("{endpoint}/api/connector/begin"),"method":"POST","headers":[["X-TGAM-Desktop","1"],["Content-Type","application/json"]],"body":"{}","verify":true})).map_err(|_|EXPIRED)?,&transport::Cancel::default())?;
    let record: Value = serde_json::from_str(&response.body).map_err(|_| EXPIRED)?;
    if response.status != 200
        || text(&record, "token").len() != 43
        || text(&record, "code").len() != 64
    {
        return Err(EXPIRED.into());
    }
    let label = format!("connector-{}", id());
    let server = {
        let mut lock = state.lock().unwrap();
        let db = &lock.store.db;
        db.execute(
            "INSERT OR IGNORE INTO servers(id,name,url) VALUES(?1,?2,?2)",
            [id(), endpoint.clone()],
        )
        .map_err(|_| EXPIRED)?;
        let server: String = db
            .query_row("SELECT id FROM servers WHERE url=?", [&endpoint], |r| {
                r.get(0)
            })
            .map_err(|_| EXPIRED)?;
        let s = lock.windows.entry(label.clone()).or_default();
        s.server = server.clone();
        s.token = text(&record, "token").into();
        server
    };
    let mut active = false;
    let mut last = Instant::now();
    loop {
        if last.elapsed().as_secs() >= if active { 900 } else { 60 } {
            let busy = state
                .lock()
                .unwrap()
                .windows
                .get(&label)
                .is_some_and(|s| !s.tasks.is_empty());
            if !busy {
                break;
            }
            last = Instant::now();
        }
        let Ok(next) = listener.recv_timeout(Duration::from_secs(1)) else {
            break;
        };
        let Some(mut req) = next else { continue };
        if req.url() != "/"
            || header(&req, "Host") != Some(&host)
            || header(&req, "Origin") != Some(&origin)
        {
            let _ = req.respond(Response::empty(403));
            continue;
        }
        if req.method() == &Method::Options {
            reply(req, &origin, Ok(Value::Null));
            continue;
        }
        if req.method() != &Method::Post
            || header(&req, "X-TGAM-Tab") != Some(tab)
            || !req.body_length().is_some_and(|n| n <= 32 << 20)
        {
            let _ = req.respond(Response::empty(403));
            continue;
        }
        let mut body = String::new();
        if req
            .as_reader()
            .take(32 << 20)
            .read_to_string(&mut body)
            .is_err()
        {
            continue;
        }
        let Ok(mut data) = serde_json::from_str::<Value>(&body) else {
            reply(req, &origin, Err(EXPIRED.into()));
            continue;
        };
        last = Instant::now();
        let action = text(&data, "action").to_owned();
        if !active && action == "pair" {
            reply(req, &origin, Ok(record["code"].clone()));
            continue;
        }
        if !active && action == "activate" {
            let auth = || -> Result<Value> {
                for path in ["/auth/me", "/workspaces"] {
                    let result = command(
                        state,
                        &label,
                        &json!({"method":"GET","path":path,"server":server}),
                        transport::Cancel::default(),
                    )?;
                    if result["status"] != 200 {
                        return Err(EXPIRED.into());
                    }
                }
                let lock = state.lock().unwrap();
                if lock.windows[&label].user != data["user"] {
                    return Err(EXPIRED.into());
                }
                Ok(Value::Null)
            };
            let r = auth();
            active = r.is_ok();
            reply(req, &origin, r);
            continue;
        }
        if !active {
            reply(req, &origin, Err(EXPIRED.into()));
            break;
        }
        if action == "close" {
            reply(req, &origin, Ok(Value::Null));
            break;
        }
        data["server"] = json!(server);
        let state = state.clone();
        let label = label.clone();
        let origin = origin.clone();
        std::thread::spawn(move || {
            reply(req, &origin, invoke(&state, &label, &action, &data));
        });
    }
    let _ = command(
        state,
        &label,
        &json!({"method":"POST","path":"/auth/logout","server":server,"body":{}}),
        transport::Cancel::default(),
    );
    state.lock().unwrap().windows.remove(&label);
    Ok(())
}
fn invoke(state: &State, label: &str, action: &str, data: &Value) -> Result<Value> {
    let key = text(data, "id");
    let cancel = transport::Cancel::default();
    {
        let mut lock = state.lock().unwrap();
        let session = lock.windows.get_mut(label).ok_or(EXPIRED)?;
        if session.user != data["user"] || session.user.is_empty() {
            return Err(EXPIRED.into());
        }
        if action == "cancel" {
            if let Some(task) = session.tasks.get(key) {
                task.store(true, Ordering::Release);
            }
            return Ok(Value::Null);
        }
        if session.tasks.len() >= 32 || session.tasks.contains_key(key) {
            return Err("Too many operations.".into());
        }
        session.tasks.insert(key.into(), cancel.clone());
    }
    let result = match action {
        "wsdl" => transport::wsdl(&data["value"], &cancel),
        "connections" => crate::connections::action(state, label, data),
        "payload" if text(&data["value"], "op") != "path" => payload::action(state, label, data),
        "call"
            if matches!(
                text(data, "path").split('/').next_back(),
                Some("execute" | "scripts" | "oauth" | "transfer")
            ) && text(data, "method") == "POST" =>
        {
            command(state, label, data, cancel)
        }
        _ => Err(EXPIRED.into()),
    };
    if let Some(s) = state.lock().unwrap().windows.get_mut(label) {
        s.tasks.remove(key);
    }
    result
}

fn approve(endpoint: &str) -> bool {
    rfd::MessageDialog::new().set_title("TGAM Local Connector").set_description(format!("Allow {endpoint} to send requests, run scripts and use local connection profiles from this computer for this tab?")).set_buttons(rfd::MessageButtons::YesNo).show()==rfd::MessageDialogResult::Yes
}
#[cfg(all(test, not(target_os = "macos")))]
mod tests {
    use super::*;
    use crate::{Desktop, Store};
    use std::{
        collections::HashMap,
        sync::{Arc, Mutex},
    };
    #[test]
    fn local_tab_runs_through_real_loopback_with_an_isolated_session() {
        let remote = Server::http("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", remote.server_addr());
        let state = Arc::new(Mutex::new(Desktop {
            store: Store::init(
                rusqlite::Connection::open_in_memory().unwrap(),
                "test".into(),
                false,
            )
            .unwrap(),
            windows: HashMap::new(),
        }));
        let user = "12345678-1234-1234-1234-123456789abc";
        let workspace = "12345678-1234-1234-1234-123456789def";
        let api = std::thread::spawn(move || {
            for (path, body) in [
                (
                    "/api/connector/begin",
                    json!({"code":"a".repeat(64),"token":"b".repeat(43)}),
                ),
                ("/api/auth/me", json!({"user":{"id":user}})),
                ("/api/workspaces", json!({"workspaces":[{"id":workspace}]})),
                ("/api/auth/logout", json!({})),
            ] {
                let request = remote
                    .recv_timeout(Duration::from_secs(5))
                    .unwrap()
                    .expect("local API call");
                assert_eq!(request.url(), path);
                if path != "/api/connector/begin" {
                    assert_eq!(
                        header(&request, "Authorization"),
                        Some(format!("Bearer {}", "b".repeat(43)).as_str())
                    );
                }
                request
                    .respond(Response::from_string(body.to_string()))
                    .unwrap();
            }
        });
        let port = (49152..65535)
            .find(|p| std::net::TcpListener::bind(("127.0.0.1", *p)).is_ok())
            .unwrap();
        let tab = id();
        let url = tauri::Url::parse(&format!(
            "tgam-connect://pair?site={origin}&tab={tab}&port={port}"
        ))
        .unwrap();
        let clone = state.clone();
        let native = std::thread::spawn(move || serve(&clone, url, |_| true));
        let send = |action: &str, site: &str, nonce: &str| {
            transport::api(serde_json::from_value(json!({"address":format!("http://127.0.0.1:{port}/"),"method":"POST","headers":[["Origin",site],["X-TGAM-Tab",nonce],["Content-Type","application/json"]],"body":json!({"action":action,"user":user,"id":id()}).to_string(),"verify":true})).unwrap(),&transport::Cancel::default())
        };
        let mut result = None;
        for _ in 0..40 {
            if let Ok(r) = send("pair", &origin, &tab) {
                result = Some(r);
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let paired = result.expect("pair response");
        assert!(paired.body.contains(&"a".repeat(64)));
        assert!(!paired.body.contains(&"b".repeat(43)));
        assert_eq!(
            send("pair", "http://unrelated.invalid", &tab)
                .unwrap()
                .status,
            403
        );
        assert_eq!(send("pair", &origin, "other").unwrap().status, 403);
        let activated = send("activate", &origin, &tab).unwrap();
        assert_eq!(activated.body, r#"{"data":null}"#);
        assert!(
            state
                .lock()
                .unwrap()
                .windows
                .values()
                .any(|s| s.workspaces.contains(workspace))
        );
        send("close", &origin, &tab).unwrap();
        native.join().unwrap().unwrap();
        api.join().unwrap();
        assert!(state.lock().unwrap().windows.is_empty());
    }
}
