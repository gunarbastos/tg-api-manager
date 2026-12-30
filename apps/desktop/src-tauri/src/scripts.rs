use super::{EXPIRED, Result, State, text, uuid};
use crate::transport::Cancel;
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, Command, Stdio},
    sync::{
        Arc, OnceLock,
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};

// All script workers in this application share the same sequence.
fn tick_at(previous: &mut Option<(u64, u16)>, time: u64) -> Option<i64> {
    let sequence = match *previous {
        Some((last, _)) if time < last => return Some(-1),
        Some((last, 4095)) if time == last => return None,
        Some((last, n)) if time == last => n + 1,
        _ => 0,
    };
    *previous = Some((time, sequence));
    Some((time * 4096 + u64::from(sequence)) as i64)
}

fn next_tick() -> i64 {
    static CLOCK: std::sync::Mutex<Option<(u64, u16)>> = std::sync::Mutex::new(None);
    loop {
        {
            let mut previous = CLOCK.lock().unwrap();
            let time = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64;
            if let Some(tick) = tick_at(&mut previous, time) {
                return tick;
            }
        }
        std::thread::sleep(Duration::from_millis(1));
    }
}

#[test]
fn snowflake_ticks() {
    let mut previous = None;
    for n in 0..4096 {
        assert_eq!(tick_at(&mut previous, 100), Some(409600 + n));
    }
    assert_eq!(tick_at(&mut previous, 100), None);
    assert_eq!(tick_at(&mut previous, 99), Some(-1));
    assert_eq!(tick_at(&mut previous, 101), Some(413696));
}

static ACTIVE: AtomicUsize = AtomicUsize::new(0);
type Pipes = (std::process::ChildStdin, std::process::ChildStdout);
type Reply = mpsc::SyncSender<Result<()>>;
enum Message {
    Chunk(String, Reply),
    End(mpsc::SyncSender<Pipes>),
}
#[derive(Clone)]
pub struct Stream {
    tx: mpsc::Sender<Message>,
    directions: Vec<String>,
}
impl Stream {
    fn start(worker: &mut Worker) -> Result<Self> {
        let mut input = worker.child.stdin.take().ok_or(EXPIRED)?;
        let mut output = worker.child.stdout.take().ok_or(EXPIRED)?;
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(&mut output);
            while let Ok(message) = rx.recv() {
                match message {
                    Message::End(done) => {
                        let _ = done.send((input, output));
                        break;
                    }
                    Message::Chunk(frame, reply) => {
                        if writeln!(input, "{frame}").is_err() {
                            break;
                        }
                        let mut line = String::new();
                        if !matches!(reader.read_line(&mut line),Ok(n) if n>0) {
                            break;
                        }
                        let Ok(value) = serde_json::from_str::<Value>(&line) else {
                            break;
                        };
                        let _ = reply.send(match value["failure"].as_str() {
                            Some(reason) => Err(reason.to_owned()),
                            None => Ok(()),
                        });
                    }
                }
            }
        });
        Ok(Self {
            tx,
            directions: worker.directions.clone(),
        })
    }
    pub fn notify(&self, direction: &str, bytes: &[u8], cancel: &Cancel) -> Result<()> {
        use base64::{Engine, engine::general_purpose::STANDARD};
        if !self.directions.iter().any(|s| s == direction) {
            return Ok(());
        }
        for chunk in bytes.chunks(65536) {
            let (done, rx) = mpsc::sync_channel(1);
            let line = format!(
                r#"{{"stream":"{}","data":"{}"}}"#,
                direction,
                STANDARD.encode(chunk)
            );
            self.tx
                .send(Message::Chunk(line, done))
                .map_err(|_| EXPIRED)?;
            let start = Instant::now();
            loop {
                if cancel.load(Ordering::Acquire) {
                    return Err("Request cancelled.".into());
                }
                if start.elapsed() > Duration::from_secs(60) {
                    return Err("Stream listener timed out.".into());
                }
                match rx.recv_timeout(Duration::from_millis(20)) {
                    Ok(result) => {
                        result?;
                        break;
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => return Err(EXPIRED.into()),
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                }
            }
        }
        Ok(())
    }
    fn finish(self, worker: &mut Worker) -> Result<()> {
        let (done, rx) = mpsc::sync_channel(1);
        self.tx.send(Message::End(done)).map_err(|_| EXPIRED)?;
        let (input, output) = rx
            .recv_timeout(Duration::from_secs(1))
            .map_err(|_| EXPIRED)?;
        worker.child.stdin = Some(input);
        worker.child.stdout = Some(output);
        Ok(())
    }
}
#[derive(Clone, Default)]
pub struct Capture {
    data: Arc<OnceLock<(Value, Option<crate::payload::Shared>)>>,
    stream: Option<Stream>,
}
struct Suspension {
    token: String,
    pre: bool,
    deadline: Instant,
}

pub struct Worker {
    child: Child,
    started: Instant,
    directions: Vec<String>,
    capture: Option<Capture>,
    retries: u64,
    pending: Option<Suspension>,
    source: Option<crate::payload::Shared>,
    bindings: Value,
}

// A response belongs to this particular worker, even if the same ID is
// subsequently reused. Never pass this copy through the WebView or history.
pub fn reserve(state: &State, label: &str, data: &Value) -> Result<Option<Capture>> {
    let script = &data["body"]["script"];
    if script["hooks"] != true {
        return Ok(None);
    }
    let workspace = text(data, "path").split('/').nth(2).ok_or(EXPIRED)?;
    let id = text(script, "id");
    let mut lock = state.lock().unwrap();
    let s = lock.windows.get_mut(label).ok_or(EXPIRED)?;
    if !uuid(id)
        || s.server != data["server"]
        || s.user != data["user"]
        || !s.workspaces.contains(workspace)
    {
        return Err(EXPIRED.into());
    }
    let worker = s
        .scripts
        .get_mut(&format!("{workspace}:{id}"))
        .ok_or("Script execution expired.")?;
    if worker.pending.is_some() || worker.capture.is_some() || worker.expired() {
        return Err("Script execution expired or already used.".into());
    }
    let mut capture = Capture::default();
    if !worker.directions.is_empty() {
        capture.stream = Some(Stream::start(worker)?);
    }
    worker.capture = Some(capture.clone());
    Ok(Some(capture))
}
impl Worker {
    pub fn touch(&mut self) {
        self.started = Instant::now()
    }
    pub fn expired(&self) -> bool {
        self.started.elapsed() >= Duration::from_secs(600)
    }
}
impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        ACTIVE.fetch_sub(1, Ordering::Relaxed);
    }
}

fn start() -> Result<Worker> {
    let exe = std::env::current_exe().map_err(|_| "Script executable unavailable.")?;
    let mut cmd = Command::new(exe);
    cmd.arg("--script-worker")
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    // Count even workers currently checked out of the window for a running phase.
    ACTIVE
        .try_update(Ordering::Relaxed, Ordering::Relaxed, |n| {
            (n < 16).then_some(n + 1)
        })
        .map_err(|_| "Too many concurrent scripts.")?;
    cmd.spawn()
        .map(|child| Worker {
            child,
            started: Instant::now(),
            directions: vec![],
            capture: None,
            retries: 1,
            pending: None,
            source: None,
            bindings: Value::Null,
        })
        .map_err(|_| {
            ACTIVE.fetch_sub(1, Ordering::Relaxed);
            "Could not start script worker.".into()
        })
}

pub fn phase(state: &State, label: &str, data: &Value, cancel: Cancel) -> Result<Value> {
    let mut body = data["body"].clone();
    let id = text(&body, "id").to_owned();
    let workspace = text(data, "path").split('/').nth(2).ok_or(EXPIRED)?;
    if !uuid(&id) {
        return Err("Invalid script identifier.".into());
    }
    let key = format!("{workspace}:{id}");
    let seconds = body["seconds"].as_u64().unwrap_or(0);
    let mut pre = body["start"].is_object();
    let transmit = body["transmit"].is_string();
    let resume = body["resume"].is_object();
    let mut worker = {
        let mut lock = state.lock().unwrap();
        let s = lock.windows.get_mut(label).ok_or(EXPIRED)?;
        s.scripts.retain(|_, worker| !worker.expired());
        if s.token.is_empty()
            || s.server != data["server"]
            || s.user != data["user"]
            || !s.workspaces.contains(workspace)
        {
            return Err(EXPIRED.into());
        }
        if !transmit && !resume && !pre && !body["end"].is_object() {
            s.scripts.remove(&key);
            return Ok(json!({"status":200,"data":{}}));
        }
        if !(1..=3600).contains(&seconds) {
            return Err("Invalid scripting timeout.".into());
        }
        if pre {
            if s.scripts.len() >= 6 || s.scripts.contains_key(&key) {
                return Err("Too many concurrent scripts.".into());
            }
            body["start"]["location"] = json!("desktop");
            start()?
        } else {
            s.scripts.remove(&key).ok_or("Script execution expired.")?
        }
    };
    let mut deadline = if let Some(pending) = worker.pending.take() {
        if !resume
            || text(&body["resume"], "token") != pending.token
            || !body["resume"]["result"].is_object()
        {
            return Err("Invalid script continuation".into());
        }
        pre = pending.pre;
        pending.deadline
    } else {
        if resume {
            return Err("Unexpected continuation".into());
        }
        if pre {
            worker.bindings = body["start"]["localBindings"].take();
            let start = &body["start"];
            worker.retries = start["retries"].as_u64().unwrap_or(1).min(20);
            if worker.bindings.is_object() {
                use sha2::{Digest, Sha256};
                let chain: Vec<Value> = start["parents"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .chain([&start["item"], &start["environment"]])
                    .map(|x| {
                        json!([
                            x["id"],
                            x["settings"]["scripts"],
                            x["settings"]["libraries"]
                        ])
                    })
                    .collect();
                let revision = Sha256::digest(
                    json!([chain, start["packages"], worker.bindings["request"]]).to_string(),
                );
                worker.bindings["revision"] = json!(
                    revision
                        .iter()
                        .map(|b| format!("{b:02x}"))
                        .collect::<String>()
                );
                worker.bindings["title"] = start["item"]["name"].clone();
            }
        }
        Instant::now() + Duration::from_secs(seconds)
    };
    if !pre && !resume && !transmit {
        let capture = worker.capture.take().ok_or("No script transfer.")?;
        if let Some(stream) = capture.stream {
            stream.finish(&mut worker)?;
        }
        if let Some((response, source)) = Arc::into_inner(capture.data)
            .ok_or("Transfer still running.")?
            .into_inner()
        {
            worker.source = source;
            body["end"]["response"] = response;
            body["end"]["error"] = Value::Null;
        } else if body["end"]["error"].is_object() {
            body["end"]["response"] = Value::Null;
        } else {
            return Err("Script response unavailable.".into());
        }
    }
    let input = if transmit {
        json!({"transmit":body["transmit"]}).to_string()
    } else if resume {
        body["resume"]["result"].to_string()
    } else {
        body[if pre { "start" } else { "end" }].to_string()
    };
    if input.len() >= 16 << 20 {
        return Err("Script input too large.".into());
    }
    let mut stdin = worker.child.stdin.take().ok_or(EXPIRED)?;
    let mut stdout = worker.child.stdout.take().ok_or(EXPIRED)?;
    let (tx, rx) = mpsc::channel();
    let context = state.clone();
    let label_id = label.to_owned();
    let ws = workspace.to_owned();
    let bindings = worker.bindings.clone();
    let asking = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let prompt = asking.clone();
    let source = worker.source.clone();
    std::thread::spawn(move || {
        let mut line = String::new();
        if writeln!(stdin, "{input}").is_err() {
            return;
        }
        let mut reader = BufReader::new(&mut stdout);
        while matches!(reader.read_line(&mut line),Ok(n) if n>0) {
            if let Some(frame) = line.strip_prefix("@host ") {
                let Ok(call) = serde_json::from_str::<Value>(frame) else {
                    return;
                };
                let op = text(&call, "op");
                let payload = &call["payload"];
                let reply = match op {
                    "range" => source
                        .as_ref()
                        .ok_or_else(|| "Download unavailable.".to_owned())
                        .and_then(|s| crate::payload::script_range(s, payload)),
                    "database" | "attachment" => crate::connections::host(
                        &context, &label_id, &ws, op, payload, &bindings, &prompt,
                    ),
                    "validateSoap" => validate_soap(payload),
                    "crypto" => crate::script_crypto::operate(payload),
                    "codec" => crate::script_codec::operate(payload),
                    "requests" | "oauth" | "personalCrypto" | "jar" | "events" => {
                        let _ = tx.send((stdin, stdout, line));
                        return;
                    }
                    _ => Err("Unsupported host call.".to_owned()),
                };
                let response = match reply {
                    Ok(value) => json!({"value":value}),
                    Err(e) => json!({"error":e}),
                };
                line.clear();
                if writeln!(stdin, "{response}").is_err() {
                    return;
                }
                continue;
            }
            if line != "@tick\n" {
                let _ = tx.send((stdin, stdout, line));
                break;
            }
            line.clear();
            if writeln!(stdin, "{}", next_tick()).is_err() {
                break;
            }
        }
    });
    let value: Value = loop {
        if cancel.load(Ordering::Acquire) {
            return Err("Request cancelled.".into());
        }
        if asking.load(Ordering::Acquire) {
            std::thread::sleep(Duration::from_millis(20));
            deadline += Duration::from_millis(20);
            continue;
        }
        if Instant::now() >= deadline {
            return Err("Script timed out.".into());
        }
        match rx.recv_timeout(Duration::from_millis(20)) {
            Ok((stdin, stdout, line)) => {
                worker.child.stdin = Some(stdin);
                worker.child.stdout = Some(stdout);
                if let Some(frame) = line.strip_prefix("@host ") {
                    let call =
                        serde_json::from_str::<Value>(frame).map_err(|_| "Invalid host command")?;
                    let token = crate::id();
                    worker.pending = Some(Suspension {
                        pre,
                        token: token.clone(),
                        deadline,
                    });
                    break json!({"token":token,"call":call});
                }
                break serde_json::from_str(&line).map_err(|_| "Script worker stopped.")?;
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err("Script worker stopped.".into());
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    };
    if let Some(streams) = value["streams"].as_array() {
        worker.directions = streams
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect();
    }
    let repeat = !pre && worker.retries > 0 && value["retry"] == true;
    if (transmit || pre || repeat || worker.pending.is_some())
        && value.get("failure").is_none()
        && value.get("skipped").is_none()
    {
        if repeat {
            worker.retries -= 1;
            worker.source = None;
        }
        worker.touch();
        let mut lock = state.lock().unwrap();
        let s = lock.windows.get_mut(label).ok_or(EXPIRED)?;
        if s.server != data["server"]
            || s.user != data["user"]
            || !s.workspaces.contains(workspace)
            || cancel.load(Ordering::Acquire)
        {
            return Err(EXPIRED.into());
        }
        s.scripts.insert(key, worker);
    }
    Ok(json!({"status":200,"data":value}))
}

pub fn restore_transmission(value: &str, slots: &Value) -> Result<String> {
    let mut out = String::new();
    let mut rest = value;
    while let Some((part, tail)) = rest.split_once("__TGAM_") {
        out.push_str(part);
        if let Some(token) = tail.get(..38).filter(|s| s.ends_with("__"))
            && let Some(secret) = slots[format!("__TGAM_{token}")].as_str()
        {
            out.push_str(secret);
            rest = &tail[38..];
        } else {
            out.push_str("__TGAM_");
            rest = tail;
        }
        if out.len() > 4 << 20 {
            return Err("Pre-transmission output too large.".into());
        }
    }
    out.push_str(rest);
    if out.len() > 4 << 20 {
        return Err("Pre-transmission output too large.".into());
    }
    Ok(out)
}

fn xml_job(action: &str, xml: &str, args: &[&str]) -> Result<String> {
    if xml.contains('\0') || args.iter().any(|v| v.contains('\0')) {
        return Err("Invalid XML input.".into());
    }
    let mut child = Command::new(std::env::current_exe().map_err(|_| EXPIRED)?)
        .arg("--xml")
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| EXPIRED)?;
    let mut stdin = child.stdin.take().ok_or(EXPIRED)?;
    let mut stdout = child.stdout.take().ok_or(EXPIRED)?;
    let input = format!("{action}\0{xml}\0{}", args.join("\0"));
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut out = String::new();
        if stdin.write_all(input.as_bytes()).is_err() {
            return;
        }
        drop(stdin);
        if std::io::Read::read_to_string(&mut std::io::Read::take(&mut stdout, 4 << 20), &mut out)
            .is_ok()
            && out.len() < 4 << 20
        {
            let _ = tx.send(out);
        }
    });
    let reply = rx.recv_timeout(Duration::from_secs(5));
    if reply.is_err() {
        let _ = child.kill();
    }
    if !child.wait().is_ok_and(|s| s.success()) {
        return Err("XML processing failed.".into());
    }
    reply.map_err(|_| "XML processing failed.".to_owned())
}
pub fn validate_soap(value: &Value) -> Result<Value> {
    let args = value["schemas"]
        .as_array()
        .ok_or("Missing schemas")?
        .iter()
        .map(|s| s.as_str().ok_or("Invalid schema"))
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let source = text(value, "source");
    if args.is_empty()
        || args.len() > 128
        || source.len() + args.iter().map(|s| s.len()).sum::<usize>() > 4 << 20
    {
        return Err("Invalid XML input.".into());
    }
    xml_job("envelope", source, &args).map(Value::String)
}

fn inspect_soap(
    response: &mut crate::transport::Response,
    body: &Value,
    prepared: &Value,
) -> Vec<Value> {
    let mut checks = prepared["soapDiagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    if response.incomplete || response.truncated || body["item"]["request"]["mode"] != "SOAP" {
        return checks;
    }
    if let Some(key) = prepared["soapDecrypt"].as_str().filter(|v| !v.is_empty()) {
        match xml_job("decrypt", &response.body, &[key]) {
            Ok(xml) => {
                response.body = xml;
                checks.push(json!("Response decrypted"));
            }
            Err(_) => checks.push(json!("Response decryption failed")),
        }
    }
    if let Some(key) = prepared["soapVerify"].as_str().filter(|v| !v.is_empty()) {
        checks.push(json!(
            xml_job("verify", &response.body, &[key])
                .unwrap_or_else(|_| "Signature verification failed".to_owned())
        ));
    }
    if let Some(schemas) = body["item"]["request"]["soap"]["contract"]["schemas"]
        .as_array()
        .filter(|s| !s.is_empty())
    {
        let args = schemas.iter().filter_map(Value::as_str).collect::<Vec<_>>();
        let result = xml_job("envelope", &response.body, &args)
            .unwrap_or_else(|_| "Unable to validate the SOAP message.".to_owned());
        if !result.is_empty() {
            checks.push(json!(format!(
                "Response · {}",
                result.chars().take(4096).collect::<String>()
            )));
        }
    }
    checks
}
fn mask_response(res: &mut crate::transport::Response, secret: &str, replacement: &str) {
    if res.body.contains(secret) {
        res.raw = None;
    }
    res.body = res.body.replace(secret, replacement);
    res.url = res.url.replace(secret, replacement);
    res.status_text = res.status_text.replace(secret, replacement);
    for (k, v) in &mut res.headers {
        *k = k.replace(secret, replacement);
        *v = v.replace(secret, replacement);
    }
}
pub fn transfer(
    request: crate::transport::Request,
    body: &Value,
    prepared: &Value,
    cancel: &Cancel,
    oauth: &[String],
    capture: Option<Capture>,
) -> Result<Value> {
    crate::transport::validate(&request, body["timeout"].as_u64().unwrap_or(0))?;
    let now = Instant::now();
    let protect = prepared["protectedValues"]
        .as_array()
        .is_some_and(|a| !a.is_empty())
        && body["showSecrets"] != true;
    let interactive = !body["automation"].is_object();
    let script_mask = if interactive {
        body["controls"]["maskScripts"] == true
            || (!oauth.is_empty() && body["controls"]["protectedStreams"] != true)
    } else {
        !oauth.is_empty() || protect
    };
    let source = request.job.clone();
    if let Some(stream) = capture.as_ref().and_then(|slot| slot.stream.clone()) {
        if script_mask {
            return Ok(
                json!({"transport":"Streaming is unavailable with protected credentials.","elapsed":0}),
            );
        }
        let job = source
            .as_ref()
            .ok_or("Missing transfer for script stream.")?;
        let mut job = job.lock().unwrap();
        if job.upload_only && stream.directions.iter().any(|v| v == "upload") {
            return Ok(
                json!({"transport":"Allow script access to every attachment before streaming uploads.","elapsed":0}),
            );
        }
        job.stream = Some((stream, cancel.clone()));
    }
    let mut res =
        match crate::transport::execute(request, body["timeout"].as_u64().unwrap_or(0), cancel) {
            Ok(r) => r,
            Err(e) if body["script"]["hooks"] == true && !cancel.load(Ordering::Acquire) => {
                return Ok(json!({"transport":e,"elapsed":now.elapsed().as_millis()}));
            }
            Err(e) => return Err(e),
        };
    if body["item"]["settings"]["decompress"] == true {
        crate::script_codec::preview(&mut res);
    }
    let mut checks = inspect_soap(&mut res, body, prepared);
    let mut trace = std::mem::take(&mut res.trace);
    // Interactive scripts receive the original transfer independently of display settings.
    let inspection = (body["inspectSecrets"] == true && !body["automation"].is_object() && (protect||!oauth.is_empty()||prepared["redact"].as_array().is_some_and(|a|!a.is_empty())||body["controls"]["captureWire"]==true||body["controls"]["capturePrepared"]==true))
        .then(|| json!({"body":res.body,"headers":res.headers,"trace":trace,"statusText":res.status_text,"raw":res.raw}));
    let presentation = if inspection.is_some()
        && (prepared["visible"].is_array() || body["controls"]["revealOAuth"] == true)
    {
        let mut view = res.clone();
        for secret in oauth
            .iter()
            .map(String::as_str)
            .filter(|_| body["controls"]["revealOAuth"] != true)
            .chain(
                prepared["redact"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .filter(|v| {
                        !prepared["visible"]
                            .as_array()
                            .is_some_and(|a| a.iter().any(|s| s == v))
                    }),
            )
            .filter(|s| !s.is_empty())
        {
            mask_response(
                &mut view,
                secret,
                if secret.chars().count() < 10 {
                    "*"
                } else {
                    "[redacted]"
                },
            );
        }
        Some(json!({"body":view.body,"headers":view.headers}))
    } else {
        None
    };
    if script_mask {
        res.raw = None;
        for secret in oauth
            .iter()
            .map(String::as_str)
            .chain(
                prepared[if body["controls"]["maskScripts"] == true {
                    "redact"
                } else {
                    "protectedValues"
                }]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|_| protect || body["controls"]["maskScripts"] == true),
            )
            .filter(|s| !s.is_empty())
        {
            res.cookie_updates
                .retain(|(url, line)| !url.contains(secret) && !line.contains(secret));
            mask_response(
                &mut res,
                secret,
                if secret.chars().count() < 10 {
                    "*"
                } else {
                    "[redacted]"
                },
            );
        }
    }
    if let Some(slot) = capture {
        let mut captured = json!(res);
        if !checks.is_empty() {
            captured["soapDiagnostics"] = json!(checks);
        }
        captured["transfers"] = json!(res.transfers);
        let download = if script_mask { None } else { source };
        slot.data
            .set((captured, download))
            .map_err(|_| "Response already recorded.")?;
    }
    if protect {
        res.raw = None;
    }
    for secret in oauth
        .iter()
        .map(String::as_str)
        .chain(
            prepared["redact"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str),
        )
        .filter(|s| !s.is_empty())
    {
        let replacement = if secret.chars().count() < 10 {
            "*"
        } else {
            "[redacted]"
        };

        for line in &mut trace {
            for key in ["url", "preview"] {
                if let Some(value) = line[key].as_str() {
                    line[key] = json!(value.replace(secret, replacement))
                }
            }
            if let Some(rows) = line["headers"].as_array_mut() {
                for row in rows {
                    for i in 0..2 {
                        if let Some(v) = row[i].as_str() {
                            row[i] = json!(v.replace(secret, replacement))
                        }
                    }
                }
            }
        }
        if body["showSecrets"] == true
            && !protect
            && (!body["automation"].is_object() || body["showSecrets"] == true)
            && !oauth.iter().any(|v| v == secret)
        {
            continue;
        }
        for line in &mut checks {
            if let Some(text) = line.as_str() {
                *line = json!(text.replace(secret, replacement));
            }
        }
        mask_response(&mut res, secret, replacement);
    }
    if body["script"]["hooks"] != true {
        res.url.clear();
    }
    for line in &mut trace {
        if let Some(object) = line.as_object_mut() {
            object.remove("wire");
        }
        if let Some(rows) = line["headers"].as_array_mut() {
            for row in rows {
                if matches!(
                    row[0].as_str().unwrap_or("").to_lowercase().as_str(),
                    "authorization" | "cookie" | "proxy-authorization"
                ) {
                    row[1] = json!("[redacted]")
                }
            }
        }
    }
    res.trace = trace;
    let mut result = json!(res);
    if !checks.is_empty() {
        result["soapDiagnostics"] = json!(checks);
    }
    if let Some(rendered) = presentation {
        result["presentation"] = rendered;
    }
    if let Some(mut original) = inspection {
        if original["raw"].is_null() {
            original.as_object_mut().unwrap().remove("raw");
        }
        result["inspection"] = original;
    }
    if !res.cookie_updates.is_empty() {
        result["cookieUpdates"] = json!(res.cookie_updates);
    }
    if !oauth.is_empty()
        || prepared["protectedValues"]
            .as_array()
            .is_some_and(|a| !a.is_empty())
    {
        result["protectedResponse"] = json!(true);
        if !protect && body["showSecrets"] == true {
            result["unmasked"] = json!(true);
        }
    }
    if !res.incomplete && body["transfer"]["id"].is_string() {
        result["download"] = body["transfer"]["id"].clone()
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Read, net::TcpListener, thread};

    #[test]
    fn native_script_masks_response_before_return_to_webview() {
        masks_response(json!({"timeout":3,"script":{"hooks":true}}));
    }
    #[test]
    fn automation_masks_personal_values_even_without_hooks() {
        masks_response(json!({"timeout":3,"automation":{}}));
    }
    fn masks_response(body: Value) {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let secret = "private-test-token";
        let request = crate::transport::Request {
            recheck: None,
            transport: serde_json::Value::Null,
            cookies: None,
            connection: None,
            negotiate: None,
            job: None,
            method: "QUERY".into(),
            address: format!("http://{}/?key={secret}", server.local_addr().unwrap()),
            body: "{}".into(),
            verify: true,
            headers: vec![("Content-Type".into(), "application/json".into())],
        };
        let listener = thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut buf = [0; 2048];
            let n = stream.read(&mut buf).unwrap();
            assert!(buf[..n].starts_with(b"QUERY /?key="));
            write!(stream,"HTTP/1.1 422 {secret}\r\nX-Reflection: {secret}\r\nContent-Length: {}\r\n\r\n{secret}",secret.len()).unwrap();
        });
        let raw = Capture::default();
        let result = transfer(
            request,
            &body,
            &json!({"redact":[secret]}),
            &Cancel::default(),
            &[],
            Some(raw.clone()),
        )
        .unwrap();
        listener.join().unwrap();
        let original = &raw.data.get().unwrap().0;
        assert_eq!(original["body"], secret);
        assert_eq!(original["statusText"], secret);
        assert_eq!(original["headers"][0][1], secret);
        assert_eq!(result["status"], 422);
        assert!(!result.to_string().contains(secret));
        assert_eq!(result["body"], "[redacted]");
    }
}
