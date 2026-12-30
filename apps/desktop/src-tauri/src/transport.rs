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
    #[serde(default)]
    pub transport: Value,
    #[serde(skip)]
    pub recheck: Option<Box<Request>>,
    #[serde(skip)]
    pub connection: Option<crate::connections::Routing>,
    #[serde(skip)]
    pub cookies: Option<Vec<String>>,
    #[serde(skip)]
    pub negotiate: Option<Value>,
    #[serde(skip)]
    pub job: Option<crate::payload::Shared>,
    pub method: String,
    pub address: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
    pub verify: bool,
}
impl Request {
    pub fn access_check(address: String, headers: Vec<(String, String)>, body: String) -> Self {
        Self {
            address,
            headers,
            body,
            method: "POST".into(),
            verify: true,
            connection: None,
            cookies: None,
            negotiate: None,
            job: None,
            recheck: None,
            transport: serde_json::Value::Null,
        }
    }
}
#[derive(Serialize, Debug, Clone)]
pub struct Response {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub routing: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decoding: Option<&'static str>,
    #[serde(skip)]
    pub transfers: Vec<Value>,
    #[serde(skip)]
    cookie_lines: Vec<String>,
    #[serde(skip)]
    pub cookie_updates: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Option::is_none", rename = "authentication")]
    pub authentication: Option<&'static str>,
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
    wire: bool,
    sent: Vec<u8>,
    received: Vec<u8>,
    clipped: bool,
    presented: bool,
    job: Option<crate::payload::Shared>,
    error: Option<String>,
    status_text: String,
    headers: Vec<(String, String)>,
    buffer: Vec<u8>,
    limit: usize,
    header_size: usize,
    block_size: usize,
    complete_headers: bool,
    challenges: Vec<usize>,
    cookies: Vec<String>,
    status_code: u16,
    overflow: bool,
    reuse_only: bool,
}
struct SocketFactory;
impl Handler for SocketFactory {}
impl Handler for Sink {
    fn open_socket(
        &mut self,
        family: i32,
        kind: i32,
        protocol: i32,
    ) -> Option<curl_sys::curl_socket_t> {
        if self.reuse_only {
            self.error = Some("NTLM connection closed during authentication.".into());
            return None;
        }
        SocketFactory.open_socket(family, kind, protocol)
    }
    fn seek(&mut self, whence: std::io::SeekFrom) -> curl::easy::SeekResult {
        if whence == std::io::SeekFrom::Start(0)
            && let Some(job) = &self.job
        {
            match job.lock().unwrap().start() {
                Ok(()) => return curl::easy::SeekResult::Ok,
                Err(e) => {
                    self.error = Some(e);
                    return curl::easy::SeekResult::Fail;
                }
            }
        }
        curl::easy::SeekResult::CantSeek
    }

    fn debug(&mut self, kind: curl::easy::InfoType, data: &[u8]) {
        use curl::easy::InfoType::*;
        if self.wire {
            let dest = match kind {
                HeaderOut | DataOut => Some(&mut self.sent),
                HeaderIn | DataIn => Some(&mut self.received),
                _ => None,
            };
            if let Some(dest) = dest {
                let count = data.len().min((2 * MIB).saturating_sub(dest.len()));
                dest.extend_from_slice(&data[..count]);
                self.clipped |= count != data.len();
            }
        }
        // Observe outbound TLS Certificate handshake messages only. A client
        // may send an empty certificate list when the server rejects its CA.
        if matches!(kind, curl::easy::InfoType::SslDataOut)
            && data.first() == Some(&11)
            && data.len() > 10
        {
            self.presented = true;
        }
    }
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
        // Keep the final status block only, excluding 1xx blocks and trailers.
        if data.starts_with(b"HTTP/") {
            if self.status_code == 401 {
                self.challenges.push(self.block_size);
            }
            self.status_code = std::str::from_utf8(data)
                .ok()
                .and_then(|s| s.split_whitespace().nth(1)?.parse().ok())
                .unwrap_or_default();
            self.block_size = 0;
            self.complete_headers = false;
        }
        if !self.complete_headers {
            self.block_size += data.len();
            self.complete_headers = data == b"\r\n" || data == b"\n";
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
            if !self.complete_headers
                && self.status_code >= 200
                && data[..i].eq_ignore_ascii_case(b"set-cookie")
            {
                self.cookies.push(
                    data[i + 1..]
                        .iter()
                        .copied()
                        .map(char::from)
                        .collect::<String>()
                        .trim()
                        .to_owned(),
                );
            }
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
                let matches = |var: &str, pair: &str| {
                    std::env::var(var)
                        .is_ok_and(|s| s.split(',').any(|v| v.trim().eq_ignore_ascii_case(pair)))
                };
                let authority = format!("{}:{port}", url.host_str().unwrap_or_default());
                if matches("TGAM_NATIVE_DENY", &authority)
                    || ips.iter().any(|ip| {
                        let pair = std::net::SocketAddr::new(*ip, port).to_string();
                        matches("TGAM_NATIVE_DENY", &pair)
                            || (blocked(*ip)
                                && !(authority == pair && matches("TGAM_NATIVE_EXCEPTIONS", &pair)))
                    })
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
        if req.transport["manual"] != true
            && (key.starts_with("proxy-")
                || matches!(
                    key.as_str(),
                    "host"
                        | "content-length"
                        | "connection"
                        | "keep-alive"
                        | "upgrade"
                        | "expect"
                        | "te"
                        | "trailer"
                        | "transfer-encoding"
                ))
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
    let omitted = |name: &str| {
        req.transport["omit"]
            .as_array()
            .is_some_and(|a| a.iter().any(|k| k == name))
    };
    for name in [
        "host",
        "content-length",
        "user-agent",
        "connection",
        "accept-encoding",
    ] {
        if omitted(name) {
            list.append(&format!("{name}:")).map_err(net)?;
        }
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
    if !omitted("accept-encoding")
        && !req
            .headers
            .iter()
            .any(|(name, _)| name.eq_ignore_ascii_case("Accept-Encoding"))
    {
        list.append("Accept-Encoding: identity").map_err(net)?;
    }
    if req.negotiate.is_none()
        && !omitted("connection")
        && !req
            .headers
            .iter()
            .any(|(k, _)| k.eq_ignore_ascii_case("connection"))
    {
        list.append("Connection: close").map_err(net)?;
    }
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
// CONNECT_ONLY keeps DNS pinning, proxy selection and TLS verification on
// the same handle. Only the bytes entered in the message go to the peer.
fn literal(
    mut easy: Easy2<Sink>,
    req: &Request,
    url: &Url,
    cancel: &Cancel,
    deadline: Instant,
    routing: Option<Value>,
) -> Outcome<Response> {
    let message = req.transport["message"]
        .as_str()
        .filter(|m| !m.is_empty() && m.len() <= MIB)
        .ok_or("Enter an HTTP message up to 1 MiB.")?;
    easy.connect_only(true).map_err(net)?;
    easy.timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(net)?;
    easy.perform().map_err(net)?;
    let mut rest = message.as_bytes();
    while !rest.is_empty() {
        check(cancel, deadline)?;
        match easy.send(rest) {
            Ok(0) => return Err("Connection closed.".into()),
            Ok(n) => rest = &rest[n..],
            Err(e) if e.is_again() => std::thread::sleep(POLL),
            Err(e) => return Err(net(e)),
        }
    }
    let mut buffer = Vec::new();
    let mut chunk = [0; 16384];
    let mut start = None;
    let mut size = None;
    loop {
        check(cancel, deadline)?;
        match easy.recv(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                buffer.extend_from_slice(&chunk[..n]);
                if buffer.len() > 2 * MIB + 65536 {
                    return Err("Literal response exceeds 2 MiB.".into());
                }
                if start.is_none()
                    && let Some(i) = buffer.windows(4).position(|w| w == b"\r\n\r\n")
                {
                    start = Some(i + 4);
                    size = String::from_utf8_lossy(&buffer[..i])
                        .lines()
                        .find_map(|line| {
                            let (k, v) = line.split_once(':')?;
                            if k.eq_ignore_ascii_case("content-length") {
                                v.trim().parse::<usize>().ok()
                            } else {
                                None
                            }
                        });
                    if message.starts_with("HEAD ") {
                        size = Some(0);
                    }
                }
                if let Some(i) = start
                    && (size.is_some_and(|n| buffer.len() - i >= n)
                        || buffer.ends_with(b"\r\n0\r\n\r\n"))
                {
                    break;
                }
            }
            Err(e) if e.is_again() => std::thread::sleep(POLL),
            Err(e) => return Err(net(e)),
        }
    }
    let offset = start.unwrap_or_default();
    let head = String::from_utf8_lossy(&buffer[..offset]);
    let mut lines = head.lines();
    let mut status = lines.next().unwrap_or_default().splitn(3, ' ');
    status.next();
    let code = status
        .next()
        .and_then(|s| s.parse().ok())
        .unwrap_or_default();
    let data = &buffer[offset..];
    let bytes = data.len();
    let incomplete = size.is_some_and(|n| n > bytes);
    if let Some(job) = &req.job {
        job.lock().unwrap().receive(data, bytes as u64)?;
    }
    Ok(Response {
        bytes,
        routing,
        decoding: None,
        transfers: vec![
            json!({"status":code,"sentHeaders":0,"sentBody":message.len(),"receivedHeaders":offset,"receivedBody":bytes,"incomplete":incomplete}),
        ],
        cookie_lines: vec![],
        cookie_updates: vec![],
        authentication: None,
        raw: Some(STANDARD.encode(data)),
        truncated: incomplete,
        incomplete,
        trace: if req.transport["wire"] == true {
            vec![
                json!({"source":"literal","sent":STANDARD.encode(message),"received":STANDARD.encode(&buffer),"truncated":incomplete}),
            ]
        } else {
            vec![]
        },
        status: code,
        status_text: status.next().unwrap_or_default().to_string(),
        url: url.to_string(),
        headers: lines
            .filter_map(|line| {
                line.split_once(':')
                    .map(|(k, v)| (k.to_owned(), v.trim().to_owned()))
            })
            .collect(),
        body: String::from_utf8_lossy(data).into_owned(),
        elapsed: 0,
    })
}
fn once(
    req: &Request,
    url: &Url,
    cancel: &Cancel,
    deadline: Instant,
    limit: usize,
) -> Outcome<Response> {
    if let Some(job) = &req.job {
        let mut guard = job.lock().unwrap();
        guard.start()?;
        if !guard.upload {
            guard.record_input(if req.transport["literal"] == true {
                req.transport["message"]
                    .as_str()
                    .unwrap_or_default()
                    .as_bytes()
            } else {
                req.body.as_bytes()
            })?;
        }
        if !guard.upload
            && let Some((stream, cancel)) = &guard.stream
        {
            stream.notify("upload", req.body.as_bytes(), cancel)?;
        }
    }
    let mut easy = Easy2::new(Sink {
        wire: req.transport["wire"] == true,
        job: req.job.clone(),
        limit,
        ..Sink::default()
    });
    let mut outgoing = headers(req)?;
    let mut kerberos = false;
    let mut explicit_ntlm = None;
    if let Some(options) = &req.negotiate {
        if options["mode"] == "NTLM" && options["options"]["current"] != true {
            let fields = &options["options"];
            outgoing
                .append(&crate::negotiate::ntlm(fields, None)?)
                .map_err(net)?;
            explicit_ntlm = Some(fields);
        } else if let Some(ticket) = crate::negotiate::kerberos(options, url)? {
            outgoing.append(&ticket).map_err(net)?;
            kerberos = true;
        } else {
            crate::negotiate::configure(&mut easy, options)?;
        }
    }
    easy.http_headers(outgoing).map_err(net)?;
    if let Some(lines) = &req.cookies {
        easy.cookie_file("").map_err(net)?;
        for line in lines {
            if line.split('\t').count() != 7 || line.contains(['\r', '\n']) {
                return Err("Invalid cookie record.".into());
            }
            // Do not apply libcurl's special Secure-on-localhost exception.
            if url.scheme() == "http" && line.split('\t').nth(3) == Some("TRUE") {
                continue;
            }
            easy.cookie_list(line).map_err(net)?;
        }
    }
    let (proxied, mut routing) =
        crate::connections::configure(&mut easy, req.connection.as_ref(), url)?;
    if req.transport["wire"] == true {
        easy.verbose(true).map_err(net)?;
    }
    if !proxied {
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
    }
    easy.url(url.as_str()).map_err(net)?;
    easy.http_version(HttpVersion::V11).map_err(net)?;
    easy.ssl_verify_peer(req.verify).map_err(net)?;
    easy.ssl_verify_host(req.verify).map_err(net)?;
    if req.transport["literal"] == true {
        return literal(easy, req, url, cancel, deadline, routing);
    }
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
    let incomplete = loop {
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
        easy = engine.remove2(handle).map_err(multi)?;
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
        if !incomplete
            && !easy.get_ref().reuse_only
            && easy.response_code().map_err(net)? == 401
            && let Some(options) = explicit_ntlm
            && let Some(token) = easy.get_ref().headers.iter().find_map(|(key, v)| {
                let (name, value) = v.split_once(' ')?;
                (key.eq_ignore_ascii_case("www-authenticate") && name.eq_ignore_ascii_case("ntlm"))
                    .then_some(value.trim())
            })
        {
            let mut rows = headers(req)?;
            rows.append(&crate::negotiate::ntlm(options, Some(token))?)
                .map_err(net)?;
            easy.http_headers(rows).map_err(net)?;
            if let Some(job) = &req.job {
                job.lock().unwrap().start()?;
            }
            easy.get_mut().reuse_only = true;
            easy.get_mut().buffer.clear();
            easy.timeout(deadline.saturating_duration_since(Instant::now()))
                .map_err(net)?;
            continue;
        }
        break incomplete;
    };
    let status = easy.response_code().map_err(net)?;
    let sent = easy.upload_size().map_err(net)? as u64;
    let request_size = easy.request_size().map_err(net)?;
    let authentication = if explicit_ntlm.is_some() && easy.get_ref().reuse_only {
        Some("NTLM")
    } else if kerberos {
        Some("Kerberos")
    } else {
        req.negotiate
            .as_ref()
            .and_then(|_| crate::negotiate::used(&easy))
    };
    let cookie_lines = if req.cookies.is_some() {
        easy.cookies()
            .map_err(net)?
            .iter()
            .map(|line| String::from_utf8_lossy(line).into_owned())
            .collect()
    } else {
        vec![]
    };
    let sink = easy.get_mut();
    if req.method == "HEAD" {
        sink.buffer.clear();
    }
    let bytes = req
        .job
        .as_ref()
        .map_or(sink.buffer.len(), |j| j.lock().unwrap().received as usize);
    let declared = sink
        .headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, v)| v.parse::<u64>().ok())
        .filter(|n| *n <= 9_007_199_254_740_991);
    let encoded = sink.headers.iter().any(|(k, v)| {
        k.eq_ignore_ascii_case("content-encoding") && !v.eq_ignore_ascii_case("identity")
    });
    let mut transfers:Vec<_>=sink.challenges.iter().map(|n|json!({"status":401,"sentHeaders":0,"sentBody":0,"estimatedUpload":true,"receivedHeaders":n,"estimatedHeaders":true,"receivedBody":0,"declared":null,"encoded":false,"incomplete":false})).collect();
    transfers.push(json!({
        "status":status,"sentHeaders":request_size.saturating_sub(sent),"sentBody":sent,
        "estimatedUpload":false, "receivedHeaders":sink.block_size,"estimatedHeaders":false,
        "receivedBody":bytes,"declared":declared,"encoded":encoded,"incomplete":incomplete
    }));
    let mut cookie_url = url.clone();
    cookie_url.set_query(None);
    cookie_url.set_fragment(None);
    let cookie_updates = if req.cookies.is_some() {
        std::mem::take(&mut sink.cookies)
            .into_iter()
            .map(|line| (cookie_url.to_string(), line))
            .collect()
    } else {
        vec![]
    };
    if let Some(info) = routing.as_mut()
        && info["certificate"].is_object()
    {
        info["certificate"]["presented"] = json!(sink.presented);
    }
    Ok(Response {
        routing,
        cookie_updates,
        cookie_lines,
        authentication,
        transfers,
        bytes,
        decoding: None,
        raw: req.job.as_ref().map(|_| STANDARD.encode(&sink.buffer)),
        truncated: incomplete || bytes > sink.buffer.len(),
        incomplete,
        trace: if sink.wire {
            vec![
                json!({"source":"libcurl","sent":STANDARD.encode(&sink.sent),"received":STANDARD.encode(&sink.received),"truncated":sink.clipped||incomplete}),
            ]
        } else {
            vec![]
        },
        status,
        status_text: std::mem::take(&mut sink.status_text),
        url: url.to_string(),
        headers: std::mem::take(&mut sink.headers),

        body: String::from_utf8_lossy(&sink.buffer).into_owned(),
        elapsed: 0,
    })
}

pub fn oauth(req: Request, cancel: &Cancel) -> Outcome<Response> {
    let seconds = req.transport["timeout"].as_u64().unwrap_or(30);
    execute(req, seconds, cancel)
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
        || req.method.len() > 128
        || tauri::http::Method::from_bytes(req.method.as_bytes()).is_err()
        || req.body.len() > MIB
    {
        return Err("Invalid method, timeout or body size.".into());
    }
    parse(&req.address)?;
    headers(req)?;
    Ok(())
}
pub fn preview(mut req: Request, cancel: &Cancel) -> Outcome<Response> {
    let seconds = req.transport["timeout"].as_u64().unwrap_or(30);
    req.transport = json!({"follow":req.transport["follow"]==true,"hops":req.transport["hops"],"crossOrigin":req.transport["crossOrigin"]==true});
    let mut result = execute(req, seconds, cancel)?;
    result.trace.clear();
    Ok(result)
}
pub fn execute(mut req: Request, seconds: u64, cancel: &Cancel) -> Outcome<Response> {
    validate(&req, seconds)?;
    let mut url = parse(&req.address)?;
    let start = Instant::now();
    let deadline = start + Duration::from_secs(seconds);
    let mut trace = vec![];
    let mut transfers = vec![];
    let mut cookie_updates = vec![];
    let limit = if req.transport["literal"] == true || req.transport["follow"] == false {
        0
    } else {
        req.transport["hops"].as_u64().unwrap_or(5).min(100)
    };
    for hop in 0..=limit {
        if hop > 0
            && let Some(check) = req.recheck.as_ref()
        {
            let retry = Request::access_check(
                check.address.clone(),
                check.headers.clone(),
                check.body.clone(),
            );
            if api(retry, cancel)?.status != 200 {
                return Err("Access changed during redirect.".into());
            }
        }
        crate::bridge::spend()?;
        let limit_bytes = req.transport["previewKiB"]
            .as_u64()
            .unwrap_or(2048)
            .clamp(1, 2048) as usize
            * 1024;
        let mut res = once(&req, &url, cancel, deadline, limit_bytes)?;
        for exchange in res
            .transfers
            .iter()
            .take(res.transfers.len().saturating_sub(1))
        {
            trace.push(json!({"url":url.as_str(),"method":req.method,"headers":[],"status":exchange["status"],"preview":"","bytes":0,"warnings":["Authentication challenge"]}));
        }
        transfers.append(&mut res.transfers);
        if req.cookies.is_some() {
            req.cookies = Some(std::mem::take(&mut res.cookie_lines));
            cookie_updates.append(&mut res.cookie_updates);
        }
        if let Some(job) = &req.job {
            let j = job.lock().unwrap();
            let mut headers = req.headers.clone();
            if !headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("host")) {
                headers.push((
                    "Host".into(),
                    url.host_str().unwrap_or("").to_string()
                        + &url.port().map(|n| format!(":{n}")).unwrap_or_default(),
                ));
            }
            if !req
                .headers
                .iter()
                .any(|(name, _)| name.eq_ignore_ascii_case("Accept-Encoding"))
            {
                headers.push(("Accept-Encoding".into(), "identity".into()));
            }
            if req.negotiate.is_none()
                && !headers
                    .iter()
                    .any(|(k, _)| k.eq_ignore_ascii_case("connection"))
            {
                headers.push(("Connection".into(), "close".into()));
            }
            if (j.upload
                || !req.body.is_empty()
                || matches!(req.method.as_str(), "POST" | "PATCH" | "QUERY" | "PUT"))
                && !headers
                    .iter()
                    .any(|(k, _)| k.eq_ignore_ascii_case("content-length"))
            {
                headers.push(("Content-Length".into(), j.size.to_string()))
            }
            headers.retain(|(k, _)| {
                !req.transport["omit"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|v| v == &k.to_ascii_lowercase()))
            });
            let preview = if req.transport["capture"] == true && !j.upload {
                &req.body
            } else {
                &j.preview
            };
            let mut row = json!({"url":url.as_str(),"method":req.method,"headers":headers,"status":res.status,"preview":preview,"bytes":j.size,"warnings":j.warnings});
            if req.transport["literal"] == true {
                row["headers"] = json!([]);
                row["preview"] = json!("[literal HTTP message]");
                row["bytes"] = json!(req.transport["message"].as_str().unwrap_or_default().len());
                row["method"] = json!("HTTP/1.1");
            }
            if let Some(wire) = res.trace.pop() {
                row["wire"] = wire;
            }
            trace.push(row);
        }
        if hop < limit
            && !res.incomplete
            && matches!(res.status, 301 | 302 | 303 | 307 | 308)
            && (res.status != 303
                || matches!(req.method.as_str(), "HEAD" | "GET")
                    && req.body.is_empty()
                    && !req.job.as_ref().is_some_and(|j| j.lock().unwrap().upload))
            && let Some(location) = res.header("location")
            && let Ok(next) = url.join(location)
            && (next.origin() == url.origin()
                || (req.transport["crossOrigin"] == true
                    && req.transport["origins"].as_array().is_none_or(|a| {
                        a.iter().any(|o| o == &next.origin().ascii_serialization())
                    })
                    && (req.body.is_empty() || req.transport["forwardCredentials"] == true)
                    && (!req.job.as_ref().is_some_and(|j| j.lock().unwrap().upload)
                        || req.transport["forwardFiles"] == true)))
            && next.username().is_empty()
            && next.password().is_none()
        {
            if next.origin() != url.origin() && req.transport["forwardCredentials"] != true {
                req.headers.retain(|(k, _)| {
                    matches!(
                        k.to_ascii_lowercase().as_str(),
                        "user-agent"
                            | "accept"
                            | "accept-encoding"
                            | "content-type"
                            | "content-length"
                    )
                });
                req.cookies = None;
                req.negotiate = None;
                req.connection = None;
            }
            url = parse(next.as_str())?;
            continue;
        }
        if let Some(j) = &req.job {
            j.lock().unwrap().finish()
        }
        res.transfers = transfers;
        res.cookie_updates = cookie_updates;
        res.trace = trace;
        res.elapsed = start.elapsed().as_millis();
        return Ok(res);
    }
    Err("Too many redirects.".into())
}

// Metadata acquisition never goes through TGAM's API or its session.
pub fn wsdl(input: &Value, cancel: &Cancel) -> Outcome<Value> {
    let address = input["url"].as_str().ok_or("Invalid URL.")?.to_owned();
    let mut headers = vec![];
    if let Some(auth) = input["authorization"].as_str().filter(|v| !v.is_empty()) {
        headers.push(("Authorization".to_owned(), auth.to_owned()));
    }
    let request = Request {
        recheck: None,
        transport: serde_json::Value::Null,
        connection: None,
        cookies: None,
        negotiate: None,
        job: None,
        method: "GET".to_owned(),
        address,
        headers,
        body: String::new(),
        verify: true,
    };
    let response = preview(request, cancel)?;
    if response.truncated || !(200..300).contains(&response.status) {
        return Err(format!("WSDL GET failed (HTTP {}).", response.status));
    }
    Ok(Value::String(response.body))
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
            recheck: None,
            transport: serde_json::Value::Null,
            cookies: None,
            connection: None,
            negotiate: None,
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
    fn wsdl_uses_isolated_authorization_and_stops_at_redirect() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/service?wsdl", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (mut connection, _) = listener.accept().unwrap();
            connection
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut message = vec![];
            let mut buf = [0; 2048];
            while !message.windows(4).any(|w| w == b"\r\n\r\n") {
                let count = connection.read(&mut buf).unwrap();
                assert_ne!(count, 0);
                message.extend_from_slice(&buf[..count]);
            }
            let received = String::from_utf8(message).unwrap().to_ascii_lowercase();
            assert!(received.starts_with("get /service?wsdl "));
            assert!(received.contains("authorization: basic demo"));
            assert!(!received.contains("cookie:"));
            connection
                .write_all(b"HTTP/1.1 302 Found\r\nLocation: /private\r\nContent-Length: 0\r\n\r\n")
                .unwrap();
        });
        let input = json!({"url":url,"authorization":"Basic demo"});
        assert!(
            wsdl(&input, &Cancel::default())
                .unwrap_err()
                .contains("302")
        );
        server.join().unwrap();
    }
    #[test]
    fn literal_and_native_capture_match_peer_bytes() {
        for literal in [true, false] {
            let server = TcpListener::bind("127.0.0.1:0").unwrap();
            let mut req = request(server.local_addr().unwrap().port(), "PROPFIND");
            let message =
                "PROPFIND /unchanged HTTP/1.1\r\nHost: virtual.test\r\nX-A:  1\r\nX-A:2\r\n\r\n";
            let reply = b"HTTP/1.1 302 Found\r\nLocation: /stop\r\nContent-Length: 2\r\n\r\nok";
            req.body.clear();
            req.job = Some(crate::payload::preview(&json!({"body":""})).unwrap());
            req.transport = json!({"wire":true,"literal":literal,"message":message,"follow":false});
            let handle = thread::spawn(move || {
                let (mut connection, _) = server.accept().unwrap();
                let mut bytes = vec![];
                let mut buf = [0; 2048];
                while !bytes.ends_with(b"\r\n\r\n") {
                    let n = connection.read(&mut buf).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buf[..n]);
                }
                connection.write_all(reply).unwrap();
                bytes
            });
            let res = execute(req, 3, &Cancel::default()).unwrap();
            let received = handle.join().unwrap();
            if literal {
                assert_eq!(received, message.as_bytes());
            }
            assert_eq!(res.status, 302);
            assert_eq!(res.trace[0]["wire"]["sent"], STANDARD.encode(received));
            assert_eq!(res.trace[0]["wire"]["received"], STANDARD.encode(reply));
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
                let header_bytes = wire.len() - body.len();
                stream
                    .write_all(
                        b"HTTP/1.1 422 Test\r\nContent-Length: 2\r\nX-A: a\r\nX-A: b\r\n\r\nok",
                    )
                    .unwrap();
                header_bytes
            });
            let res = execute(req, 3, &Cancel::default()).unwrap();
            assert_eq!(res.status, 422);
            assert_eq!(res.headers.len(), 3);
            assert_eq!(res.bytes, if method == "HEAD" { 0 } else { 2 });
            let wire = listener.join().unwrap();
            assert_eq!(res.transfers[0]["sentHeaders"], wire);
            assert_eq!(res.transfers[0]["sentBody"], "São Paulo".len());
            assert_eq!(
                res.transfers[0]["receivedHeaders"],
                b"HTTP/1.1 422 Test\r\nContent-Length: 2\r\nX-A: a\r\nX-A: b\r\n\r\n".len()
            );
            assert_eq!(res.transfers[0]["declared"], 2);
            assert_eq!(res.transfers[0]["receivedBody"], res.bytes);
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
        assert_eq!(res.transfers.len(), 2);
        for hop in &res.transfers {
            assert_eq!(hop["sentBody"], 4);
            assert_eq!(hop["receivedBody"], 3);
        }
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
    fn ntlm_challenge_stays_on_one_connection() {
        for version in [1, 2] {
            let server = TcpListener::bind("127.0.0.1:0").unwrap();
            let mut req = request(server.local_addr().unwrap().port(), "GET");
            req.body.clear();
            req.negotiate = Some(
                json!({"mode":"NTLM","options":{"username":"user","password":"fixture","domain":"test","workstation":"test","version":version}}),
            );
            let listener = thread::spawn(move || {
                let (mut stream, _) = server.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                for expected in [1, 3] {
                    let mut buf = [0; 4096];
                    let n = stream.read(&mut buf).unwrap();
                    let text = String::from_utf8_lossy(&buf[..n]);
                    let header = text
                        .lines()
                        .find_map(|line| line.strip_prefix("Authorization: NTLM "))
                        .unwrap();
                    let message = STANDARD.decode(header).unwrap();
                    assert_eq!(message[8], expected);
                    if expected == 1 {
                        let mut challenge = [0; 60];
                        challenge[..8].copy_from_slice(b"NTLMSSP\0");
                        challenge[8] = 2;
                        challenge[20..24].copy_from_slice(&0x00880201_u32.to_le_bytes());
                        challenge[40] = 4;
                        challenge[42] = 4;
                        challenge[44] = 56;
                        write!(stream,"HTTP/1.1 401 Challenge\r\nWWW-Authenticate: NTLM {}\r\nContent-Length: 0\r\n\r\n",STANDARD.encode(challenge)).unwrap();
                    } else {
                        assert_eq!(message[20] == 24, version == 1);
                        stream
                            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n")
                            .unwrap();
                    }
                }
            });
            let res = execute(req, 4, &Cancel::default()).unwrap();
            listener.join().unwrap();
            assert_eq!(res.status, 200);
            assert_eq!(res.transfers.len(), 2);
            assert_eq!(res.authentication, Some("NTLM"));
        }
    }

    #[test]
    fn cookie_engine_rechecks_domain_path_and_secure_on_redirect() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut req = request(server.local_addr().unwrap().port(), "GET");
        req.body.clear();
        req.cookies = Some(vec![
            "127.0.0.1\tFALSE\t/products\tFALSE\t0\tfirst\tone".into(),
            "127.0.0.1\tFALSE\t/\tTRUE\t0\tsecure\tonly".into(),
            "example.org\tFALSE\t/\tFALSE\t0\tother\tdomain".into(),
        ]);
        let listener = thread::spawn(move || {
            for first in [true, false] {
                let (mut stream, _) = server.accept().unwrap();
                let mut buf = [0; 2048];
                let n = stream.read(&mut buf).unwrap();
                let text = String::from_utf8_lossy(&buf[..n]);
                let expected = if first { "first=one" } else { "new=two" };
                assert!(text.contains(&format!("Cookie: {expected}\r\n")), "{text}");
                stream.write_all(if first {
                    b"HTTP/1.1 307 Go\r\nLocation: /second\r\nSet-Cookie: new=two; Path=/second; HttpOnly\r\nContent-Length: 0\r\n\r\n"
                }else{
                    b"HTTP/1.1 200 OK\r\nSet-Cookie: new=gone; Path=/second; Max-Age=0\r\nContent-Length: 0\r\n\r\n"
                }).unwrap();
            }
        });
        let response = execute(req, 3, &Cancel::default()).unwrap();
        listener.join().unwrap();
        assert_eq!(response.cookie_updates.len(), 2);
        assert!(response.cookie_updates[0].0.ends_with("/products"));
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
