// The WebView sees status and explicit access-token reveals only. The installation
// prepares public parameters. Credentials, exchanges and callback state stay here.
use super::{Cancel, EXPIRED, Request, Result, State, Vault, id, text, transport, uuid};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::{Read, Write},
    net::TcpListener,
    sync::{Arc, Mutex, atomic::Ordering, mpsc},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::Url;

const EXPIRED_FLOW: &str = "Authorization expired or cancelled.";
const CHANGED: &str = "Review Personal credentials for the changed OAuth configuration.";
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn hash(data: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(data.as_bytes()))
}
fn provider_error(code: &str) -> String {
    let safe = match code {
        "invalid_client"
        | "invalid_request"
        | "invalid_scope"
        | "invalid_grant"
        | "expired_token"
        | "access_denied"
        | "server_error"
        | "temporarily_unavailable"
        | "unauthorized_client"
        | "unsupported_token_type"
        | "unsupported_grant_type" => code,
        _ => "unexpected response",
    };
    format!("OAuth provider: {safe}")
}
#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(crate) fn launch(url: &Url) -> Result<()> {
    use std::process::{Command, Stdio};
    let mut child = Command::new(if cfg!(target_os = "macos") {
        "/usr/bin/open"
    } else {
        "xdg-open"
    })
    .arg(url.as_str())
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::null())
    .spawn()
    .map_err(|_| "Cannot open system browser.")?;
    thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}
#[cfg(windows)]
pub(crate) fn launch(url: &Url) -> Result<()> {
    use std::ptr::null;
    #[link(name = "shell32")]
    unsafe extern "system" {
        fn ShellExecuteW(
            hwnd: isize,
            op: *const u16,
            file: *const u16,
            args: *const u16,
            dir: *const u16,
            show: i32,
        ) -> isize;
    }
    let value: Vec<_> = url.as_str().encode_utf16().chain([0]).collect();
    // Only a parsed HTTP(S) URL is passed to the registered handler, with no arguments.
    if unsafe { ShellExecuteW(0, null(), value.as_ptr(), null(), null(), 1) } > 32 {
        Ok(())
    } else {
        Err("Cannot open system browser.".into())
    }
}
fn endpoint(address: &str, p: &Private) -> Result<Url> {
    if address.contains('#') {
        return Err("Invalid OAuth endpoint.".into());
    }
    let url = transport::parse(address)?;
    if url.scheme() == "http" && !p.allow_http {
        return Err(
            "HTTP exposes credentials. Enable HTTP for development in Personal credentials.".into(),
        );
    }
    Ok(url)
}
fn callback(request: &str, expected: &Url, state: &str, issuer: &str) -> Option<Result<String>> {
    let mut lines = request.split("\r\n");
    let mut line = lines.next()?.split_ascii_whitespace();
    if line.next()? != "GET" {
        return None;
    }
    let path = line.next()?;
    if path.split('?').next()? != expected.path() || path.contains('#') {
        return None;
    }
    let hosts = lines
        .filter_map(|l| l.split_once(':'))
        .filter(|(k, _)| k.eq_ignore_ascii_case("host"))
        .map(|(_, v)| v.trim())
        .collect::<Vec<_>>();
    if hosts != [expected.authority()] {
        return None;
    }
    let url = expected.join(path).ok()?;
    let mut fields = HashMap::new();
    for (k, v) in url.query_pairs() {
        if fields.insert(k.to_string(), v.to_string()).is_some() {
            return None;
        }
    }
    if fields.get("state")? != state {
        return None;
    }
    if fields.contains_key("iss") != !issuer.is_empty()
        || fields.get("iss").is_some_and(|v| v != issuer)
        || fields.contains_key("error") == fields.contains_key("code")
    {
        return Some(Err(
            "OAuth callback issuer or parameters did not match.".into()
        ));
    }
    if let Some(error) = fields.get("error") {
        return Some(Err(provider_error(error)));
    }
    Some(
        fields
            .remove("code")
            .filter(|v| !v.is_empty())
            .ok_or_else(|| "Missing authorization code.".into()),
    )
}
struct Listener {
    stop: Cancel,
    rx: mpsc::Receiver<Result<String>>,
}
impl Drop for Listener {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release)
    }
}
fn listen(
    socket: TcpListener,
    url: Url,
    state: String,
    issuer: String,
    language: &str,
) -> Result<Listener> {
    let message = match language {
        "pt-BR" => "Volte ao TGAM para verificar a autorização. Você pode fechar esta janela.",
        "ja-JP" => {
            "TGAM に戻って認可の結果を確認してください。このウィンドウは閉じてもかまいません。"
        }
        _ => "Return to TGAM to check authorization. You can close this window.",
    };
    socket
        .set_nonblocking(true)
        .map_err(|_| "Cannot listen for OAuth callback.")?;
    let (tx, rx) = mpsc::channel();
    let stop = Cancel::default();
    let stopped = stop.clone();
    thread::spawn(move || {
        let until = Instant::now() + Duration::from_secs(300);
        while Instant::now() < until && !stopped.load(Ordering::Acquire) {
            let Ok((mut stream, _)) = socket.accept() else {
                thread::sleep(Duration::from_millis(35));
                continue;
            };
            let _ = stream.set_read_timeout(Some(Duration::from_millis(750)));
            let _ = stream.set_write_timeout(Some(Duration::from_millis(750)));
            let start = Instant::now();
            let mut data = Vec::new();
            let mut chunk = [0; 2048];
            while data.len() < 16384 && start.elapsed() < Duration::from_secs(2) {
                let Ok(n) = stream.read(&mut chunk) else {
                    break;
                };
                if n == 0 {
                    break;
                }
                data.extend_from_slice(&chunk[..n]);
                if data.ends_with(b"\r\n\r\n") {
                    break;
                }
            }
            let result = std::str::from_utf8(&data)
                .ok()
                .filter(|s| s.ends_with("\r\n\r\n"))
                .and_then(|s| callback(s, &url, &state, &issuer));
            let status = if result.is_some() {
                "200 OK"
            } else {
                "400 Invalid"
            };
            let _ = write!(
                stream,
                "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{message}"
            );
            if let Some(code) = result {
                let _ = tx.send(code);
                return;
            }
        }
    });
    Ok(Listener { stop, rx })
}

type Pairs = Vec<(String, String)>;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Plan {
    id: String,
    environment: Option<String>,
    client: String,
    grant: String,
    auth: String,
    port: u16,
    authorization: String,
    token: String,
    revoke: String,
    device: String,
    issuer: String,
    callback: String,
    scope: String,
    resources_list: Vec<String>,
    authorization_params: Pairs,
    device_params: Pairs,
    refresh_params: Pairs,
    token_params: Pairs,
    token_headers: Pairs,
}
#[derive(Serialize, Deserialize)]
struct Grant {
    access: String,
    refresh: String,
    scope: String,
    acquired: u64,
    expires: Option<u64>,
    uncertain: bool,
}
#[derive(Serialize, Deserialize)]
struct Private {
    stamp: String,
    secret: String,
    auto: bool,
    verify: bool,
    allow_http: bool,
    grant: Option<Grant>,
}
impl Default for Private {
    fn default() -> Self {
        Self {
            stamp: String::new(),
            secret: String::new(),
            auto: false,
            verify: true,
            allow_http: false,
            grant: None,
        }
    }
}
struct Flow {
    stamp: String,
    id: String,
    deadline: u64,
    kind: Kind,
}
enum Kind {
    Code {
        listener: Listener,
        verifier: String,
        callback: String,
    },
    Device {
        code: String,
        next: u64,
        interval: u64,
    },
}
#[derive(Default)]
pub struct Slot {
    memory: Option<Private>,
    flow: Option<Flow>,
}
pub type Slots = HashMap<String, Arc<Mutex<Slot>>>;
struct Context<'a> {
    d: &'a State,
    label: &'a str,
    server: &'a str,
    user: &'a str,
    workspace: &'a str,
    record: String,
    cancel: &'a Cancel,
    input: &'a Value,
    plan: Plan,
    stamp: String,
}
fn encode(pairs: &[(String, String)]) -> String {
    let mut u = Url::parse("https://localhost/").unwrap();
    u.query_pairs_mut().extend_pairs(pairs);
    u.query().unwrap_or("").to_string()
}
fn basic(client: &str, secret: &str) -> String {
    let enc = |s: &str| encode(&[(String::new(), s.to_owned())])[1..].to_owned();
    format!(
        "Basic {}",
        STANDARD.encode(format!("{}:{}", enc(client), enc(secret)))
    )
}
fn issue(data: &Value, scope: &str, at: u64, old: &str) -> Result<Grant> {
    let access = text(data, "access_token");
    let refresh = data
        .get("refresh_token")
        .map_or(Some(old), Value::as_str)
        .ok_or("Invalid refresh token.")?;
    if access.trim_end_matches('=').is_empty()
        || access.len() > 32768
        || !access
            .trim_end_matches('=')
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._~+/".contains(&b))
        || !text(data, "token_type").eq_ignore_ascii_case("bearer")
        || refresh.len() > 65536
        || data.get("refresh_token").is_some() && refresh.is_empty()
    {
        return Err("Invalid OAuth bearer token response.".into());
    }
    let expires = data
        .get("expires_in")
        .map(|v| {
            v.as_u64()
                .or_else(|| v.as_str()?.parse().ok())
                .filter(|n| *n <= 2147483647)
                .map(|n| at + n * 1000)
                .ok_or("Invalid token lifetime.")
        })
        .transpose()?;
    Ok(Grant {
        access: access.into(),
        refresh: refresh.into(),
        scope: data["scope"].as_str().unwrap_or(scope).into(),
        acquired: at,
        expires,
        uncertain: false,
    })
}
impl Context<'_> {
    fn vault<T>(&self, op: impl FnOnce(Option<Vault>) -> Result<T>) -> Result<T> {
        if self.cancel.load(Ordering::Acquire) {
            return Err("OAuth operation cancelled.".into());
        }
        let state = self.d.lock().unwrap();
        let s = state.windows.get(self.label).ok_or(EXPIRED)?;
        if s.server != self.server || s.user != self.user || s.user.is_empty() {
            return Err(EXPIRED.into());
        }
        op(s.key.as_ref().map(|key| Vault {
            db: &state.store.db,
            server: self.server,
            user: self.user,
            key,
        }))
    }
    // Do not accept a grant completed after an installation or membership change.
    // The second preparation carries only the original template and environment.
    fn recheck(&self) -> Result<()> {
        let req = {
            let lock = self.d.lock().unwrap();
            let session = lock.windows.get(self.label).ok_or(EXPIRED)?;
            if session.server != self.server
                || session.user != self.user
                || session.token.is_empty()
            {
                return Err(EXPIRED.into());
            }
            Request {
                job: None,
                method: "POST".into(),
                address: format!(
                    "{}/api/workspaces/{}/rest/oauth",
                    lock.store.url(self.server)?,
                    self.workspace
                ),
                headers: vec![
                    ("X-TGAM-Desktop".into(), "1".into()),
                    ("X-TGAM-User".into(), self.user.into()),
                    ("Content-Type".into(), "application/json".into()),
                    ("Authorization".into(), format!("Bearer {}", session.token)),
                ],
                body: json!({"item":self.input["item"],"environment":self.input["environment"]})
                    .to_string(),
                verify: true,
            }
        };
        let res = transport::api(req, self.cancel)?;
        if res.status != 200 {
            return Err(EXPIRED.into());
        }
        let raw: Value = serde_json::from_str(&res.body).map_err(|_| CHANGED)?;
        if hash(&raw.to_string()) != self.stamp {
            return Err(CHANGED.into());
        }
        Ok(())
    }
    fn save(&self, p: &Private) -> Result<()> {
        self.vault(|v| {
            if let Some(v) = v {
                v.put(self.workspace, "oauth", &self.record, &json!(p))?
            }
            Ok(())
        })
    }
    fn exchange(&self, p: &Private, action: &str, params: &[(&str, &str)]) -> Result<Value> {
        let c = &self.plan;
        let address = match action {
            "device" => &c.device,
            "revoke" => &c.revoke,
            _ => &c.token,
        };
        endpoint(address, p)?;
        let mut body: Pairs = params
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        let mut headers = vec![
            (
                "Content-Type".into(),
                "application/x-www-form-urlencoded".into(),
            ),
            ("Accept".into(), "application/json".into()),
        ];
        if c.auth != "none" && p.secret.is_empty() {
            return Err("Set your private client secret first.".into());
        }
        match c.auth.as_str() {
            "client_secret_basic" => {
                headers.push(("Authorization".into(), basic(&c.client, &p.secret)))
            }
            "none" | "client_secret_post" => {
                body.push(("client_id".into(), c.client.clone()));
                if c.auth != "none" {
                    body.push(("client_secret".into(), p.secret.clone()))
                }
            }
            _ => return Err("Unsupported client authentication.".into()),
        }
        if action != "revoke" {
            if !c.scope.is_empty()
                && (action == "device"
                    || params.first() == Some(&("grant_type", "client_credentials")))
            {
                body.push(("scope".into(), c.scope.clone()))
            }
            for r in &c.resources_list {
                body.push(("resource".into(), r.clone()))
            }
            body.extend_from_slice(match action {
                "device" => &c.device_params,
                "refresh" => &c.refresh_params,
                _ => &c.token_params,
            });
            if action != "device" {
                headers.extend_from_slice(&c.token_headers)
            }
        }
        let res = transport::oauth(
            Request {
                job: None,
                method: "POST".into(),
                address: address.clone(),
                headers,
                body: encode(&body),
                verify: p.verify,
            },
            self.cancel,
        )?;
        if action == "revoke" && res.status == 200 {
            return Ok(Value::Null);
        }
        let value: Value = serde_json::from_str(&res.body).map_err(|_| {
            format!(
                "OAuth endpoint returned HTTP {} without valid JSON.",
                res.status
            )
        })?;
        if let Some(err) = value["error"].as_str() {
            if action != "poll" || !matches!(err, "authorization_pending" | "slow_down") {
                return Err(provider_error(err));
            }
        } else if res.status != 200 {
            return Err(format!("OAuth endpoint returned HTTP {}.", res.status));
        }
        if value.get("access_token").is_some() {
            self.recheck()?;
        }
        Ok(value)
    }
    fn renew(&self, p: &mut Private) -> Result<()> {
        let g = p.grant.as_mut().ok_or("No authorization.")?;
        if g.uncertain {
            return Err("Get a new OAuth token to continue.".into());
        }
        let refresh = g.refresh.clone();
        let scope = g.scope.clone();
        let at = now();
        let data = if !refresh.is_empty() {
            g.uncertain = true;
            self.save(p)?;
            match self.exchange(
                p,
                "refresh",
                &[("grant_type", "refresh_token"), ("refresh_token", &refresh)],
            ) {
                Ok(value) => value,
                Err(err) => {
                    if err.starts_with("OAuth provider: ") && !err.ends_with("invalid_grant") {
                        if let Some(g) = &mut p.grant {
                            g.uncertain = false;
                        }
                        self.save(p)?;
                    }
                    return Err(err);
                }
            }
        } else if self.plan.grant == "Client Credentials" {
            self.exchange(p, "token", &[("grant_type", "client_credentials")])?
        } else {
            return Err("Get a new OAuth token to continue.".into());
        };
        p.grant = Some(issue(&data, &scope, at, &refresh)?);
        self.save(p)
    }
    fn status(&self, p: &Private) -> Value {
        let c = &self.plan;
        let changed = !p.stamp.is_empty() && p.stamp != self.stamp;
        let callback = if c.callback.is_empty() {
            String::new()
        } else {
            format!(
                "http://127.0.0.1:{}{}",
                if c.port == 0 {
                    "<port>".into()
                } else {
                    c.port.to_string()
                },
                c.callback
            )
        };
        let mut v = json!({"stamp":self.stamp,"hasSecret":!changed&&!p.secret.is_empty(),"auto":!changed && p.auto,"verify":changed || p.verify,"allowHttp":!changed && p.allow_http,"changed":changed,"token":c.token,"authorization":c.authorization,"device":c.device,"revoke":c.revoke,"client":c.client,"callback":callback});
        if !changed && let Some(g) = &p.grant {
            v["uncertain"] = json!(g.uncertain);
            v["acquired"] = json!(g.acquired);
            v["expires"] = json!(g.expires);
            v["scope"] = json!(g.scope);
            v["refreshable"] =
                json!(!g.uncertain && (!g.refresh.is_empty() || c.grant == "Client Credentials"));
        }
        v
    }
    fn start(&self, p: &mut Private, slot: &mut Slot) -> Result<Value> {
        let c = &self.plan;
        if c.auth != "none" && p.secret.is_empty() {
            return Err("Set your private client secret first.".into());
        }
        endpoint(&c.token, p)?;
        let at = now();
        if c.grant == "Client Credentials" {
            let data = self.exchange(p, "token", &[("grant_type", "client_credentials")])?;
            p.grant = Some(issue(&data, &c.scope, at, "")?);
            self.save(p)?;
            return Ok(self.status(p));
        }
        if slot.flow.as_ref().is_some_and(|f| f.deadline > at) {
            return Err("Authorization already in progress.".into());
        }
        let mut result = self.status(p);
        let attempt = id();
        result["attempt"] = json!(attempt);
        let flow = if c.grant == "Authorization Code (PKCE)" {
            let socket = TcpListener::bind(("127.0.0.1", c.port))
                .map_err(|_| "OAuth callback port is unavailable.")?;
            if !c.callback.starts_with("/oauth/callback/")
                || !c.callback[16..].bytes().all(|b| b.is_ascii_hexdigit())
            {
                return Err("Invalid callback.".into());
            }
            let callback = format!(
                "http://{}{}",
                socket.local_addr().map_err(|_| "Port unavailable.")?,
                c.callback
            );
            let state = id();
            let verifier = id();
            let mut url = endpoint(&c.authorization, p)?;
            url.query_pairs_mut()
                .extend_pairs(&c.authorization_params)
                .append_pair("response_type", "code")
                .append_pair("state", &state)
                .append_pair("client_id", &c.client)
                .append_pair("redirect_uri", &callback)
                .append_pair("code_challenge", &hash(&verifier))
                .append_pair("code_challenge_method", "S256");
            if !c.scope.is_empty() {
                url.query_pairs_mut().append_pair("scope", &c.scope);
            }
            for r in &c.resources_list {
                url.query_pairs_mut().append_pair("resource", r);
            }
            let listener = listen(
                socket,
                transport::parse(&callback)?,
                state,
                c.issuer.clone(),
                text(self.input, "language"),
            )?;
            result["callback"] = json!(callback);
            launch(&url)?;
            Flow {
                stamp: self.stamp.clone(),
                id: attempt,
                deadline: at + 300000,
                kind: Kind::Code {
                    listener,
                    verifier,
                    callback,
                },
            }
        } else if c.grant == "Device Authorization" {
            let data = self.exchange(p, "device", &[])?;
            let code = text(&data, "device_code");
            let user = text(&data, "user_code");
            if code.is_empty() || user.is_empty() || user.len() > 128 {
                return Err("Invalid device response.".into());
            }
            let url = endpoint(text(&data, "verification_uri"), p)?;
            let interval = match data.get("interval") {
                None => 5,
                Some(v) => v
                    .as_u64()
                    .filter(|n| (1..=3600).contains(n))
                    .ok_or("Invalid device interval.")?,
            } * 1000;
            let deadline = at
                + data["expires_in"]
                    .as_u64()
                    .filter(|n| *n > 0)
                    .ok_or("Invalid device expiration.")?
                    .min(3600)
                    * 1000;
            result["url"] = json!(url.as_str());
            result["code"] = json!(user);
            result["expires"] = json!(deadline);
            launch(&url)?;
            Flow {
                stamp: self.stamp.clone(),
                id: attempt,
                deadline,
                kind: Kind::Device {
                    code: code.into(),
                    next: at + interval,
                    interval,
                },
            }
        } else {
            return Err("Unsupported grant.".into());
        };
        slot.flow = Some(flow);
        Ok(result)
    }
    fn poll(&self, p: &mut Private, slot: &mut Slot, input: &Value) -> Result<Value> {
        let at = now();
        let f = slot
            .flow
            .as_mut()
            .filter(|f| f.id == text(input, "attempt") && f.stamp == self.stamp && f.deadline > at)
            .ok_or(EXPIRED_FLOW)?;
        let mut result = self.status(p);
        result["attempt"] = json!(f.id);
        let data = match &mut f.kind {
            Kind::Code {
                listener,
                callback,
                verifier,
            } => {
                let code = match listener.rx.try_recv() {
                    Ok(code) => code?,
                    Err(mpsc::TryRecvError::Empty) => return Ok(result),
                    _ => return Err(EXPIRED_FLOW.into()),
                };
                self.exchange(
                    p,
                    "token",
                    &[
                        ("grant_type", "authorization_code"),
                        ("code", &code),
                        ("redirect_uri", callback),
                        ("code_verifier", verifier),
                    ],
                )?
            }
            Kind::Device {
                code,
                next,
                interval,
            } => {
                if at < *next {
                    return Ok(result);
                }
                let data = self.exchange(
                    p,
                    "poll",
                    &[
                        ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                        ("device_code", code),
                    ],
                )?;
                if let Some(error) = data["error"].as_str() {
                    if error == "slow_down" {
                        *interval += 5000
                    }
                    *next = now() + *interval;
                    return Ok(result);
                }
                data
            }
        };
        slot.flow = None;
        p.grant = Some(issue(&data, &self.plan.scope, at, "")?);
        self.save(p)?;
        Ok(self.status(p))
    }
    fn act(&self, slot: &mut Slot, p: &mut Private, input: &Value) -> Result<Value> {
        let op = text(input, "op");
        if op == "status" {
            return Ok(self.status(p));
        }
        if op == "cancel" {
            if slot
                .flow
                .as_ref()
                .is_some_and(|f| f.id == text(input, "attempt"))
            {
                slot.flow = None
            }
            return Ok(self.status(p));
        }
        if text(input, "stamp") != self.stamp {
            return Err(CHANGED.into());
        }
        let changed = !p.stamp.is_empty() && p.stamp != self.stamp;
        if op == "remove" {
            p.grant = None;
            slot.flow = None;
            self.save(p)?;
            return Ok(self.status(p));
        }
        if op == "settings" {
            if changed {
                *p = Private::default();
            }
            if let Some(secret) = input["secret"].as_str() {
                if secret.len() > 65536 {
                    return Err("Client secret too long.".into());
                }
                p.secret = secret.into();
                p.grant = None
            }
            let verify = input["verify"].as_bool().unwrap_or(p.verify);
            let http = input["allowHttp"].as_bool().unwrap_or(p.allow_http);
            if p.verify != verify || p.allow_http != http {
                p.grant = None
            }
            p.stamp = self.stamp.clone();
            p.auto = input["auto"].as_bool().unwrap_or(p.auto);
            p.verify = verify;
            p.allow_http = http;
            slot.flow = None;
            self.save(p)?;
            return Ok(self.status(p));
        }
        if changed {
            return Err(CHANGED.into());
        }
        p.stamp = self.stamp.clone();
        match op {
            "get" => return self.start(p, slot),
            "poll" => return self.poll(p, slot, input),
            "refresh" => self.renew(p)?,
            "reveal" => {
                let mut status = self.status(p);
                status["access"] = json!(p.grant.as_ref().ok_or("No token.")?.access);
                return Ok(status);
            }
            "revoke" => {
                let g = p.grant.as_ref().ok_or("No token.")?;
                let (token, hint) = if g.refresh.is_empty() {
                    (&g.access, "access_token")
                } else {
                    (&g.refresh, "refresh_token")
                };
                self.exchange(p, "revoke", &[("token", token), ("token_type_hint", hint)])?;
                p.grant = None;
                self.save(p)?
            }
            _ => return Err("Invalid OAuth action.".into()),
        }
        Ok(self.status(p))
    }
    fn authorize(&self, p: &mut Private, prepared: &Value, input: &Value) -> Result<Authorization> {
        if p.stamp != self.stamp {
            return Err("Get an OAuth token in Authorization before sending.".into());
        }
        let g = p
            .grant
            .as_ref()
            .ok_or("Get an OAuth token before sending.")?;
        let url = transport::parse(text(prepared, "address"))?;
        let origin = url.origin().ascii_serialization();
        let familiar = prepared["oauth"]["familiar"]
            .as_array()
            .ok_or("Missing destination policy.")?;
        let mut reasons = vec![];
        if !familiar.is_empty() && !familiar.iter().any(|v| v == &origin) {
            reasons.push("Unfamiliar destination")
        }
        let deliberate_override = input["verify"] == false
            && input["script"]["hooks"] != true
            && familiar.iter().any(|v| v == &origin);
        if url.scheme() == "http" || (prepared["verify"] != true && !deliberate_override) {
            reasons.push("Unverified connection")
        }
        if !p.auto && g.expires.is_some_and(|e| e <= now()) {
            reasons.push("Expired token")
        }
        let stamp = hash(&json!([self.stamp, origin, reasons, p.auto]).to_string());
        if !reasons.is_empty() && text(input, "confirmed") != stamp {
            return Ok(Authorization::Confirm(
                json!({"confirm":format!("{} — send OAuth token to {origin}?",reasons.join(" · ")),"stamp":stamp}),
            ));
        }
        if p.auto
            && g.expires
                .is_some_and(|e| e <= now() + 60000.min(e.saturating_sub(g.acquired) / 10))
        {
            self.renew(p)?
        }
        let g = p.grant.as_ref().ok_or("No token.")?;
        Ok(Authorization::Send([
            g.access.clone(),
            g.refresh.clone(),
            p.secret.clone(),
        ]))
    }
}
enum Authorization {
    Confirm(Value),
    Send([String; 3]),
}
pub fn run(
    d: &State,
    label: &str,
    data: &Value,
    prepared: &Value,
    request: Option<Request>,
    cancel: &Cancel,
) -> Result<Value> {
    let input = &data["body"];
    let raw = if request.is_some() {
        &prepared["oauth"]["plan"]
    } else {
        prepared
    };
    let plan: Plan =
        serde_json::from_value(raw.clone()).map_err(|_| "Invalid OAuth preparation.")?;
    let workspace = text(data, "path").split('/').nth(2).ok_or(EXPIRED)?;
    if !uuid(&plan.id)
        || plan.environment.as_deref().is_some_and(|e| !uuid(e))
        || input["environment"] != raw["environment"]
    {
        return Err(EXPIRED.into());
    }
    let record = format!("{}:{}", plan.id, plan.environment.as_deref().unwrap_or(""));
    let ctx = Context {
        d,
        label,
        workspace,
        user: text(data, "user"),
        server: text(data, "server"),
        record,
        input,
        plan,
        stamp: hash(&raw.to_string()),
        cancel,
    };
    let slot = {
        let mut lock = d.lock().unwrap();
        let s = lock.windows.get_mut(label).ok_or(EXPIRED)?;
        s.oauth
            .entry(format!("{workspace}:{}", ctx.record))
            .or_default()
            .clone()
    };
    let mut guard = slot.lock().map_err(|_| "OAuth state unavailable.")?;
    let mut p = ctx.vault(|vault| {
        if let Some(v) = vault {
            let value = v.get(workspace, "oauth", &ctx.record)?;
            if !value.is_null() {
                return serde_json::from_value(value).map_err(|_| "Invalid OAuth record.".into());
            }
        }
        Ok(guard.memory.take().unwrap_or_default())
    })?;
    let outcome = if request.is_some() {
        ctx.authorize(&mut p, prepared, input)
    } else {
        ctx.act(&mut guard, &mut p, input)
            .map(Authorization::Confirm)
    };
    if outcome.is_err()
        && text(input, "op") == "poll"
        && guard
            .flow
            .as_ref()
            .is_some_and(|f| f.id == text(input, "attempt"))
    {
        guard.flow = None
    }
    // A cancelled operation must not discard the previous memory-only grant.
    if d.lock()
        .unwrap()
        .windows
        .get(label)
        .is_some_and(|s| s.key.is_none() && s.server == ctx.server && s.user == ctx.user)
    {
        guard.memory = Some(p)
    }
    ctx.vault(|_| Ok(()))?;
    drop(guard);
    let value = match outcome? {
        Authorization::Confirm(v) => v,
        Authorization::Send(secrets) => {
            let mut req = request.ok_or(EXPIRED)?;
            req.headers
                .retain(|(k, _)| !k.eq_ignore_ascii_case("authorization"));
            req.headers
                .push(("Authorization".into(), format!("Bearer {}", secrets[0])));
            crate::scripts::transfer(
                req,
                input,
                prepared,
                cancel,
                &secrets,
                crate::scripts::reserve(d, label, data)?,
            )?
        }
    };
    Ok(json!({"status":200,"data":value}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpStream;
    #[test]
    fn rfc_pkce_and_client_auth_encoding() {
        assert_eq!(
            hash("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        assert_eq!(
            basic("a:b", "p+a s"),
            format!("Basic {}", STANDARD.encode("a%3Ab:p%2Ba+s"))
        );
        assert!(endpoint("http://127.0.0.1/token", &Private::default()).is_err());
    }
    #[test]
    fn callback_rejects_wrong_host_path_state_duplicates_and_issuer() {
        let expected = Url::parse("http://127.0.0.1:5511/oauth/callback/abc").unwrap();
        let valid = "GET /oauth/callback/abc?code=token%2B1&state=one&iss=https%3A%2F%2Fissuer HTTP/1.1\r\nHost: 127.0.0.1:5511\r\n\r\n";
        let check = |s: &str| callback(s, &expected, "one", "https://issuer");
        assert_eq!(check(valid).unwrap().unwrap(), "token+1");
        for (from, to) in [
            ("5511", "5512"),
            ("abc", "def"),
            ("one", "two"),
            ("one", "one&state=one"),
            ("GET", "POST"),
        ] {
            assert!(check(&valid.replace(from, to)).is_none());
        }
        assert!(check(&valid.replace("issuer", "other")).unwrap().is_err());
        assert!(
            check(&valid.replace("code=token%2B1", "error=access_denied"))
                .unwrap()
                .unwrap_err()
                .contains("access_denied")
        );
    }
    #[test]
    fn loopback_accepts_only_the_bound_attempt_once() {
        let socket = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = socket.local_addr().unwrap();
        let url = Url::parse(&format!("http://{addr}/oauth/callback/key")).unwrap();
        let listener = listen(socket, url, "right".into(), String::new(), "en-US").unwrap();
        for (state, status) in [("other", "400"), ("right", "200")] {
            let mut conn = TcpStream::connect(addr).unwrap();
            conn.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            write!(
                conn,
                "GET /oauth/callback/key?code=once&state={state} HTTP/1.1\r\nHost: {addr}\r\n\r\n"
            )
            .unwrap();
            let mut s = String::new();
            conn.read_to_string(&mut s).unwrap();
            assert!(s.starts_with(&format!("HTTP/1.1 {status}")));
            assert!(!s.contains("once"));
        }
        assert_eq!(
            listener
                .rx
                .recv_timeout(Duration::from_secs(1))
                .unwrap()
                .unwrap(),
            "once"
        );
        assert!(listener.rx.recv_timeout(Duration::from_secs(1)).is_err());
    }
    #[test]
    fn rotation_and_unknown_expiry_are_preserved() {
        let mut value = json!({"access_token":"abc","token_type":"bearer"});
        let g = issue(&value, "read", 1000, "original").unwrap();
        assert!(g.expires.is_none());
        assert_eq!(g.refresh, "original");
        value["refresh_token"] = json!("rotated");
        value["expires_in"] = json!(5);
        let next = issue(&value, "read", 1000, "original").unwrap();
        assert_eq!(next.expires, Some(6000));
        assert_eq!(next.refresh, "rotated");
        value["access_token"] = json!("bad\nheader");
        assert!(issue(&value, "", 0, "").is_err());
    }
}
