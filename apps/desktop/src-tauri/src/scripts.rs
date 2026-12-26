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

static ACTIVE: AtomicUsize = AtomicUsize::new(0);
type Capture = Arc<OnceLock<Value>>;
pub struct Worker {
    child: Child,
    started: Instant,
    capture: Option<Capture>,
    retried: bool,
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
    if worker.capture.is_some() || worker.expired() {
        return Err("Script execution expired or already used.".into());
    }
    let capture = Capture::default();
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
            capture: None,
            retried: false,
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
    let pre = body["start"].is_object();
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
        if !pre && !body["end"].is_object() {
            s.scripts.remove(&key);
            return Ok(json!({"status":200,"data":{}}));
        }
        if !(1..=60).contains(&seconds) {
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
    if !pre {
        let capture = worker.capture.take().ok_or("No script transfer.")?;
        if let Some(response) = Arc::into_inner(capture)
            .ok_or("Transfer still running.")?
            .into_inner()
        {
            body["end"]["response"] = response;
            body["end"]["error"] = Value::Null;
        } else if body["end"]["error"].is_object() {
            body["end"]["response"] = Value::Null;
        } else {
            return Err("Script response unavailable.".into());
        }
    }
    let input = body[if pre { "start" } else { "end" }].to_string();
    if input.len() >= 16 << 20 {
        return Err("Script input too large.".into());
    }
    let mut stdin = worker.child.stdin.take().ok_or(EXPIRED)?;
    let mut stdout = worker.child.stdout.take().ok_or(EXPIRED)?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut line = String::new();
        if writeln!(stdin, "{input}").is_ok()
            && BufReader::new(&mut stdout).read_line(&mut line).is_ok()
        {
            let _ = tx.send((stdin, stdout, line));
        }
    });
    let now = Instant::now();
    let value: Value = loop {
        if cancel.load(Ordering::Acquire) {
            return Err("Request cancelled.".into());
        }
        if now.elapsed() >= Duration::from_secs(seconds) {
            return Err("Script timed out.".into());
        }
        match rx.recv_timeout(Duration::from_millis(20)) {
            Ok((stdin, stdout, line)) => {
                worker.child.stdin = Some(stdin);
                worker.child.stdout = Some(stdout);
                break serde_json::from_str(&line).map_err(|_| "Script worker stopped.")?;
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err("Script worker stopped.".into());
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    };
    let repeat = !pre && !worker.retried && value["retry"] == true;
    if (pre || repeat) && value.get("failure").is_none() {
        worker.retried = repeat;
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
    let mut res =
        match crate::transport::execute(request, body["timeout"].as_u64().unwrap_or(0), cancel) {
            Ok(r) => r,
            Err(e) if body["script"]["hooks"] == true && !cancel.load(Ordering::Acquire) => {
                return Ok(json!({"transport":e,"elapsed":now.elapsed().as_millis()}));
            }
            Err(e) => return Err(e),
        };
    let mut trace = std::mem::take(&mut res.trace);
    if let Some(slot) = capture.as_ref().filter(|_| oauth.is_empty()) {
        slot.set(json!(res))
            .map_err(|_| "Response already recorded.")?;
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
        if body["script"]["hooks"] != true
            && !body["automation"].is_object()
            && !oauth.iter().any(|v| v == secret)
        {
            continue;
        }
        if res.body.contains(secret) {
            res.raw = None
        }
        res.body = res.body.replace(secret, replacement);
        res.url = res.url.replace(secret, replacement);
        res.status_text = res.status_text.replace(secret, replacement);
        for (k, v) in &mut res.headers {
            *k = k.replace(secret, replacement);
            *v = v.replace(secret, replacement)
        }
    }
    if let Some(slot) = capture.filter(|_| !oauth.is_empty()) {
        slot.set(json!(res))
            .map_err(|_| "Response already recorded.")?;
    }
    if body["script"]["hooks"] != true {
        res.url.clear();
    }
    for line in &mut trace {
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
        let original = raw.get().unwrap();
        assert_eq!(original["body"], secret);
        assert_eq!(original["statusText"], secret);
        assert_eq!(original["headers"][0][1], secret);
        assert_eq!(result["status"], 422);
        assert!(!result.to_string().contains(secret));
        assert_eq!(result["body"], "[redacted]");
    }
}
