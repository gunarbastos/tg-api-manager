use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
// TGAM API and target transfers never share handles, cookies, connection pools or credentials.
use curl::{
    easy::{Easy2, Handler, HttpVersion, List, WriteError},
    multi::Multi,
};
use serde::{Deserialize, Serialize};
use std::{
    net::{IpAddr, ToSocketAddrs},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};
use tauri::Url;

pub type Cancel = Arc<AtomicBool>;
type Outcome<T> = Result<T, String>;
const MIB: usize = 1024 * 1024;
const POLL: Duration = Duration::from_millis(25);

#[derive(Deserialize)]
pub struct Request {
    #[serde(skip)]
    pub job: Option<crate::payload::Shared>,
    pub method: String,
    pub address: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
    pub verify: bool,
}
#[derive(Serialize, Debug)]
pub struct Response {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raw: Option<String>,
    pub truncated: bool,
    pub incomplete: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub trace: Vec<Value>,
    pub status: u32,
    #[serde(rename = "statusText")]
    pub status_text: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
    pub elapsed: u128,
    pub bytes: usize,
}
impl Response {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
}
#[derive(Default)]
struct Sink {
    job: Option<crate::payload::Shared>,
    error: Option<String>,
    status_text: String,
    headers: Vec<(String, String)>,
    buffer: Vec<u8>,
    limit: usize,
    header_size: usize,
    overflow: bool,
}
impl Handler for Sink {
    fn read(&mut self, buf: &mut [u8]) -> Result<usize, curl::easy::ReadError> {
        if let Some(job) = &self.job {
            return job.lock().unwrap().read(buf).map_err(|e| {
                self.error = Some(e);
                curl::easy::ReadError::Abort
            });
        }
        Ok(0)
    }
    fn write(&mut self, data: &[u8]) -> Result<usize, WriteError> {
        if let Some(job) = &self.job {
            let total = self
                .headers
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case("Content-Length"))
                .and_then(|(_, v)| v.parse().ok())
                .unwrap_or(0);
            let n = match job.lock().unwrap().receive(data, total) {
                Ok(n) => n,
                Err(e) => {
                    self.error = Some(e);
                    return Ok(0);
                }
            };
            self.buffer
                .extend(&data[..n.min(self.limit.saturating_sub(self.buffer.len()))]);
            return Ok(n);
        }
        if self.buffer.len() + data.len() > self.limit {
            self.overflow = true;
            return Ok(0);
        }
        self.buffer.extend(data);
        Ok(data.len())
    }
    fn header(&mut self, data: &[u8]) -> bool {
        self.header_size += data.len();
        if self.header_size > 65536 {
            self.overflow = true;
            return false;
        }
        if data.starts_with(b"HTTP/") {
            self.headers.clear();
            self.status_text = String::from_utf8_lossy(data)
                .trim()
                .splitn(3, ' ')
                .nth(2)
                .unwrap_or("")
                .to_owned();
        } else if let Some(i) = data.iter().position(|b| *b == b':') {
            self.headers.push((
                String::from_utf8_lossy(&data[..i]).into_owned(),
                data[i + 1..]
                    .iter()
                    .copied()
                    .map(char::from)
                    .collect::<String>()
                    .trim()
                    .to_owned(),
            ));
        }
        true
    }
}

pub fn parse(raw: &str) -> Outcome<Url> {
    let mut url = Url::parse(raw).map_err(|_| "Invalid URL.")?;
    if !matches!(url.scheme(), "http" | "https")
        || !raw
            .to_ascii_lowercase()
            .starts_with(&format!("{}://", url.scheme()))
        || url.host_str().is_none()
        || url.port() == Some(0)
        || !url.username().is_empty()
        || url.password().is_some()
        || url.as_str().len() > 32768
        || raw.contains(['\r', '\n', '\0', '\\'])
    {
        return Err("Enter an HTTP or HTTPS URL without embedded credentials.".into());
    }
    url.set_fragment(None);
    Ok(url)
}
fn blocked(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v) => {
            let [a, b, _, _] = v.octets();
            a == 0
                || a >= 224
                || (a == 169 && b == 254)
                || matches!(v.octets(), [100, 100, 100, 200] | [168, 63, 129, 16])
        }
        IpAddr::V6(v) => {
            let s = v.segments();
            v.is_unicast_link_local()
                || v.is_multicast()
                || (!v.is_loopback() && s[..6] == [0; 6])
                || s[..2] == [0x2001, 0]
                || s[0] == 0x2002
                || s[..2] == [0x64, 0xff9b]
                || s == [0xfd20, 0xce, 0, 0, 0, 0, 0, 0x254]
                || s == [0xfd00, 0xec2, 0, 0, 0, 0, 0, 0x254]
        }
    }
}
fn check(cancel: &Cancel, deadline: Instant) -> Outcome<()> {
    if cancel.load(Ordering::Acquire) {
        return Err("Request cancelled.".into());
    }
    if Instant::now() >= deadline {
        return Err("Request timed out.".into());
    }
    Ok(())
}
fn resolve(url: &Url, cancel: &Cancel, deadline: Instant) -> Outcome<IpAddr> {
    let host = url
        .host_str()
        .ok_or("Missing host.")?
        .trim_matches(['[', ']'])
        .to_owned();
    let port = url.port_or_known_default().ok_or("Invalid port.")?;
    // OS DNS may block. Discard late results, never let a resolver initiate I/O to the target.
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(
            (host.as_str(), port)
                .to_socket_addrs()
                .map(|a| a.map(|v| v.ip()).collect::<Vec<_>>()),
        );
    });
    loop {
        check(cancel, deadline)?;
        match rx.recv_timeout(POLL) {
            Ok(Ok(ips)) if !ips.is_empty() => {
                if ips.iter().copied().any(blocked)
                    || (url.scheme() == "http"
                        && url.host_str() == Some("localhost")
                        && ips.iter().any(|ip| !ip.is_loopback()))
                {
                    return Err("Blocked destination.".into());
                }
                return Ok(ips[0]);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            _ => return Err("DNS lookup failed.".into()),
        }
    }
}
fn headers(req: &Request) -> Outcome<List> {
    let mut list = List::new();
    let mut size = 64;
    for (name, value) in &req.headers {
        size += name.len() + value.len() + 2;
        if size > 65536
            || tauri::http::HeaderName::from_bytes(name.as_bytes()).is_err()
            || tauri::http::HeaderValue::from_str(value).is_err()
        {
            return Err("Invalid or oversized HTTP headers.".into());
        }
        let key = name.to_ascii_lowercase();
        if key.starts_with("proxy-")
            || matches!(
                key.as_str(),
                "host"
                    | "content-length"
                    | "accept-encoding"
                    | "connection"
                    | "keep-alive"
                    | "upgrade"
                    | "expect"
                    | "te"
                    | "trailer"
                    | "transfer-encoding"
            )
        {
            return Err("Remove transport-managed headers before sending.".into());
        }
        let line = if value.is_empty() {
            format!("{name};")
        } else {
            format!("{name}: {value}")
        };
        list.append(&line).map_err(net)?;
    }
    for name in ["Content-Type", "Accept", "Expect"] {
        if !req
            .headers
            .iter()
            .any(|(k, _)| k.eq_ignore_ascii_case(name))
        {
            list.append(&format!("{name}:")).map_err(net)?;
        }
    }
    list.append("Accept-Encoding: identity").map_err(net)?;
    list.append("Connection: close").map_err(net)?;
    Ok(list)
}
fn net(e: curl::Error) -> String {
    match e.code() {
        7 => "Connection failed. Check the desktop network and target port.".into(),
        28 => "Request timed out.".into(),
        35 | 51 | 60 | 77 | 90 => {
            "TLS failed. Check the certificate, hostname and protocol.".into()
        }
        n => format!("HTTP transport failed (curl {n})."),
    }
}
fn multi(_: curl::MultiError) -> String {
    "Could not run HTTP transfer.".into()
}
fn once(
    req: &Request,
    url: &Url,
    cancel: &Cancel,
    deadline: Instant,
    limit: usize,
) -> Outcome<Response> {
    if let Some(job) = &req.job {
        job.lock().unwrap().start()?
    }
    let mut easy = Easy2::new(Sink {
        job: req.job.clone(),
        limit,
        ..Sink::default()
    });
    easy.http_headers(headers(req)?).map_err(net)?;
    let ip = resolve(url, cancel, deadline)?;
    let port = url.port_or_known_default().ok_or("Invalid port.")?;
    let addr = if ip.is_ipv6() {
        format!("[{ip}]")
    } else {
        ip.to_string()
    };
    let mut mapping = List::new();
    mapping.append(&format!("::{addr}:{port}")).map_err(net)?;
    easy.connect_to(mapping).map_err(net)?;
    easy.url(url.as_str()).map_err(net)?;
    easy.proxy("").map_err(net)?;
    easy.http_version(HttpVersion::V11).map_err(net)?;
    easy.ssl_verify_peer(req.verify).map_err(net)?;
    easy.ssl_verify_host(req.verify).map_err(net)?;
    if let Some(job) = &req.job
        && job.lock().unwrap().upload
    {
        easy.upload(true).map_err(net)?;
        if req.method == "HEAD" {
            easy.ignore_content_length(true).map_err(net)?;
        }
        easy.in_filesize(job.lock().unwrap().size).map_err(net)?;
    } else if req.method == "HEAD" && req.body.is_empty() {
        easy.nobody(true).map_err(net)?;
    } else if !req.body.is_empty()
        || matches!(req.method.as_str(), "POST" | "PUT" | "PATCH" | "QUERY")
    {
        easy.post_fields_copy(req.body.as_bytes()).map_err(net)?;
        if req.method == "HEAD" {
            // CURLOPT_NOBODY would discard an explicitly supplied request body.
            easy.ignore_content_length(true).map_err(net)?;
        }
    }
    easy.custom_request(&req.method).map_err(net)?;
    check(cancel, deadline)?;
    easy.timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(net)?;
    let engine = Multi::new();
    let handle = engine.add2(easy).map_err(multi)?;
    loop {
        if let Err(error) = check(cancel, deadline) {
            engine.remove2(handle).map_err(multi)?;
            return Err(error);
        }
        if engine.perform().map_err(multi)? == 0 {
            break;
        }
        engine.wait(&mut [], POLL).map_err(multi)?;
    }
    let mut result = None;
    engine.messages(|message| result = message.result_for2(&handle));
    let mut easy = engine.remove2(handle).map_err(multi)?;
    if easy.get_ref().overflow {
        return Err("Response exceeds the size limit.".into());
    }
    if let Some(error) = easy.get_mut().error.take() {
        return Err(error);
    }
    let incomplete = req
        .job
        .as_ref()
        .is_some_and(|j| j.lock().unwrap().incomplete);
    if !incomplete {
        result.ok_or("No HTTP result.")?.map_err(net)?;
    }
    let status = easy.response_code().map_err(net)?;
    let sink = easy.get_mut();
    if req.method == "HEAD" {
        sink.buffer.clear();
    }
    let bytes = req
        .job
        .as_ref()
        .map_or(sink.buffer.len(), |j| j.lock().unwrap().received as usize);
    Ok(Response {
        bytes,
        raw: req.job.as_ref().map(|_| STANDARD.encode(&sink.buffer)),
        truncated: incomplete || bytes > sink.buffer.len(),
        incomplete,
        trace: vec![],
        status,
        status_text: std::mem::take(&mut sink.status_text),
        url: url.to_string(),
        headers: std::mem::take(&mut sink.headers),

        body: String::from_utf8_lossy(&sink.buffer).into_owned(),
        elapsed: 0,
    })
}

pub fn oauth(req: Request, cancel: &Cancel) -> Outcome<Response> {
    crate::bridge::spend()?;
    let url = parse(&req.address)?;
    if req.body.len() > MIB {
        return Err("OAuth request too large.".into());
    }
    once(
        &req,
        &url,
        cancel,
        Instant::now() + Duration::from_secs(30),
        MIB,
    )
}
pub fn api(req: Request, cancel: &Cancel) -> Outcome<Response> {
    let url = parse(&req.address)?;
    if !req.verify {
        return Err("TGAM requires TLS verification.".into());
    }
    once(
        &req,
        &url,
        cancel,
        Instant::now() + Duration::from_secs(30),
        if url.path().ends_with("/exchange") {
            256 * MIB
        } else {
            32 * MIB
        },
    )
}
pub fn validate(req: &Request, seconds: u64) -> Outcome<()> {
    if !(1..=3600).contains(&seconds)
        || !matches!(
            req.method.as_str(),
            "GET" | "QUERY" | "POST" | "PATCH" | "PUT" | "DELETE" | "HEAD" | "OPTIONS"
        )
        || req.body.len() > MIB
    {
        return Err("Invalid method, timeout or body size.".into());
    }
    parse(&req.address)?;
    headers(req)?;
    Ok(())
}
pub fn preview(req: Request, cancel: &Cancel) -> Outcome<Response> {
    validate(&req, 30)?;
    let url = parse(&req.address)?;
    once(
        &req,
        &url,
        cancel,
        Instant::now() + Duration::from_secs(30),
        2 * MIB,
    )
}
pub fn execute(req: Request, seconds: u64, cancel: &Cancel) -> Outcome<Response> {
    validate(&req, seconds)?;
    let mut url = parse(&req.address)?;
    let start = Instant::now();
    let deadline = start + Duration::from_secs(seconds);
    let mut trace = vec![];
    for hop in 0..=5 {
        crate::bridge::spend()?;
        let mut res = once(&req, &url, cancel, deadline, 2 * MIB)?;
        if let Some(job) = &req.job {
            let j = job.lock().unwrap();
            let mut headers = req.headers.clone();
            headers.push((
                "Host".into(),
                url.host_str().unwrap_or("").to_string()
                    + &url.port().map(|n| format!(":{n}")).unwrap_or_default(),
            ));
            headers.push(("Accept-Encoding".into(), "identity".into()));
            headers.push(("Connection".into(), "close".into()));
            if j.upload
                || !req.body.is_empty()
                || matches!(req.method.as_str(), "POST" | "PATCH" | "QUERY" | "PUT")
            {
                headers.push(("Content-Length".into(), j.size.to_string()))
            }
            trace.push(json!({"url":url.as_str(),"method":req.method,"headers":headers,"status":res.status,"preview":j.preview,"bytes":j.size,"warnings":j.warnings}));
        }
        if hop < 5
            && !res.incomplete
            && matches!(res.status, 301 | 302 | 303 | 307 | 308)
            && (res.status != 303
                || matches!(req.method.as_str(), "HEAD" | "GET")
                    && req.body.is_empty()
                    && !req.job.as_ref().is_some_and(|j| j.lock().unwrap().upload))
            && let Some(location) = res.header("location")
            && let Ok(next) = url.join(location)
            && next.origin() == url.origin()
            && next.username().is_empty()
            && next.password().is_none()
        {
            url = parse(next.as_str())?;
            continue;
        }
        if let Some(j) = &req.job {
            j.lock().unwrap().finish()
        }
        res.trace = trace;
        res.elapsed = start.elapsed().as_millis();
        return Ok(res);
    }
    Err("Too many redirects.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };
    fn request(port: u16, method: &str) -> Request {
        Request {
            job: None,
            address: format!("http://127.0.0.1:{port}/products?tag=a&tag=b"),
            method: method.to_string(),
            body: "São Paulo".into(),
            verify: true,
            headers: vec![
                ("Content-Type".into(), "text/plain".into()),
                ("X-Test".into(), "first".into()),
                ("X-Test".into(), "second".into()),
            ],
        }
    }
    #[test]
    fn real_wire_methods() {
        for method in [
            "QUERY", "POST", "PUT", "GET", "DELETE", "OPTIONS", "PATCH", "HEAD",
        ] {
            let server = TcpListener::bind("127.0.0.1:0").unwrap();
            let req = request(server.local_addr().unwrap().port(), method);
            let body = req.body.clone();
            let listener = thread::spawn(move || {
                let (mut stream, _) = server.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut bytes = Vec::new();
                let mut buf = [0; 2048];
                loop {
                    let n = stream.read(&mut buf).unwrap();
                    assert_ne!(n, 0);
                    bytes.extend_from_slice(&buf[..n]);
                    if let Some(i) = bytes.windows(4).position(|s| s == b"\r\n\r\n")
                        && bytes.len() >= i + 4 + body.len()
                    {
                        break;
                    }
                }
                let wire = String::from_utf8(bytes).unwrap();
                assert!(wire.starts_with(&format!("{method} /products?tag=a&tag=b HTTP/1.1\r\n")));
                assert!(wire.contains("X-Test: first\r\nX-Test: second\r\n"));
                assert!(wire.contains("Content-Type: text/plain\r\n"));
                assert!(!wire.contains("Origin:") && !wire.contains("Cookie:"));
                assert!(wire.ends_with(&body));
                stream
                    .write_all(
                        b"HTTP/1.1 422 Test\r\nContent-Length: 2\r\nX-A: a\r\nX-A: b\r\n\r\nok",
                    )
                    .unwrap();
            });
            let res = execute(req, 3, &Cancel::default()).unwrap();
            assert_eq!(res.status, 422);
            assert_eq!(res.headers.len(), 3);
            assert_eq!(res.bytes, if method == "HEAD" { 0 } else { 2 });
            listener.join().unwrap();
        }
    }
    #[test]
    fn binary_query_redirect_replays_exact_bytes_and_keeps_error() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut req = request(server.local_addr().unwrap().port(), "QUERY");
        req.body.clear();
        req.job = Some(crate::payload::preview(&json!({"binary":"AP8ADQ=="})).unwrap());
        let listener = thread::spawn(move || {
            for status in ["307 Redirect\r\nLocation: /next", "422 Test"] {
                let (mut stream, _) = server.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut bytes = Vec::new();
                let mut buf = [0; 2048];
                while !bytes.ends_with(b"\r\n\r\n\0\xff\0\r") {
                    let n = stream.read(&mut buf).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buf[..n]);
                }
                assert!(bytes.starts_with(b"QUERY "));
                write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Length: 3\r\nConnection: close\r\n\r\n"
                )
                .unwrap();
                stream.write_all(b"\0\xff\x80").unwrap();
            }
        });
        let res = execute(req, 3, &Cancel::default()).unwrap();
        assert_eq!(res.status, 422);
        assert_eq!(res.trace.len(), 2);
        assert_eq!(res.raw.unwrap(), "AP+A");
        listener.join().unwrap();
    }
    #[test]
    fn policy() {
        for ip in [
            "169.254.169.254",
            "::ffff:169.254.169.254",
            "100.100.100.200",
            "fd00:ec2::254",
            "fe80::1",
            "::",
            "0.0.0.0",
        ] {
            assert!(blocked(ip.parse().unwrap()))
        }
        for ip in ["127.0.0.1", "10.0.0.4", "::1", "fd11::1"] {
            assert!(!blocked(ip.parse().unwrap()))
        }
        for u in [
            "file:///etc/passwd",
            "http://a:b@host",
            "https://example.com:0/",
        ] {
            assert!(parse(u).is_err())
        }
        let mut req = request(80, "GET");
        for pair in [
            ("Host", "foo"),
            ("Transfer-Encoding", "chunked"),
            ("A", "x\r\nY:z"),
        ] {
            req.headers = vec![(pair.0.into(), pair.1.into())];
            assert!(headers(&req).is_err())
        }
    }

    #[test]
    fn redirect_checks_each_hop_and_limits_response() {
        for (response, expected) in [
            (
                "HTTP/1.1 307 Go\r\nLocation: http://169.254.169.254/\r\nContent-Length: 0\r\n\r\n"
                    .to_owned(),
                "Blocked redirect",
            ),
            (
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: 2097153\r\n\r\n{}",
                    "a".repeat(2097153)
                ),
                "Response exceeds",
            ),
        ] {
            let server = TcpListener::bind("127.0.0.1:0").unwrap();
            let req = request(server.local_addr().unwrap().port(), "QUERY");
            let listener = thread::spawn(move || {
                let (mut stream, _) = server.accept().unwrap();
                let _ = stream.read(&mut [0; 2048]).unwrap();
                let _ = stream.write_all(response.as_bytes());
            });
            let result = execute(req, 3, &Cancel::default());
            if expected == "Blocked redirect" {
                assert_eq!(result.unwrap().status, 307)
            } else {
                assert!(result.unwrap_err().contains(expected))
            }
            listener.join().unwrap();
        }
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let req = request(server.local_addr().unwrap().port(), "QUERY");
        let listener = thread::spawn(move || {
            for path in ["/products?tag=a&tag=b", "/second"] {
                let (mut stream, _) = server.accept().unwrap();
                let mut buf = [0; 2048];
                let n = stream.read(&mut buf).unwrap();
                assert!(buf[..n].starts_with(format!("QUERY {path} HTTP/1.1").as_bytes()));
                let response = if path == "/second" {
                    "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok"
                } else {
                    "HTTP/1.1 307 Redirect\r\nLocation: /second\r\nContent-Length: 0\r\n\r\n"
                };
                stream.write_all(response.as_bytes()).unwrap();
            }
        });
        assert_eq!(execute(req, 3, &Cancel::default()).unwrap().body, "ok");
        listener.join().unwrap();
    }

    #[test]
    fn cancellation_and_timeout_stop_a_stalled_transfer() {
        for abort in [true, false] {
            let server = TcpListener::bind("127.0.0.1:0").unwrap();
            let req = request(server.local_addr().unwrap().port(), "QUERY");
            let cancel = Cancel::default();
            let flag = cancel.clone();
            let listener = thread::spawn(move || {
                let (mut stream, _) = server.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let _ = stream.read(&mut [0; 2048]).unwrap();
                if abort {
                    flag.store(true, Ordering::Release);
                }
                let _ = stream.read_to_end(&mut Vec::new());
            });
            let error = execute(req, 1, &cancel).unwrap_err();
            assert_eq!(
                error,
                if abort {
                    "Request cancelled."
                } else {
                    "Request timed out."
                }
            );
            listener.join().unwrap();
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn self_signed_target_requires_explicit_bypass() {
        use std::{
            io::{BufRead, BufReader},
            process::{Command, Stdio},
        };
        let mut child = Command::new("node")
            .arg("../../../tools/tls-fixture.mjs")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let address = BufReader::new(child.stdout.take().unwrap())
            .lines()
            .next()
            .unwrap()
            .unwrap();
        for verify in [true, false, true] {
            let mut req = request(1, "QUERY");
            req.verify = verify;
            req.address = address.clone();
            let res = execute(req, 3, &Cancel::default());
            if verify {
                assert!(res.unwrap_err().contains("TLS"));
            } else {
                assert_eq!(res.unwrap().body, "QUERY");
            }
        }
        drop(child.stdin.take());
        child.wait().unwrap();
    }
}
