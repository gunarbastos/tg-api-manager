use crate::{Result, Session, Vault, storage::id, text};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    fs::{File, OpenOptions},
    io::{Cursor, Read, Seek, Write},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
const IO: &str = "File unavailable. Check permissions and disk space.";
const CHANGED: &str = "File changed. Review the current file before sending.";
static USED: AtomicU64 = AtomicU64::new(0);
fn limit(key: &str, default: u64) -> u64 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.parse().ok())
        .filter(|v| (1..=1048576).contains(v))
        .unwrap_or(default)
        * 1048576
}
#[derive(Default)]
pub struct Files {
    pub selected: HashMap<String, (String, Value)>,
    pub results: HashMap<String, Shared>,
}
fn info(path: &PathBuf, f: &File) -> Result<Value> {
    let meta = f.metadata().map_err(|_| IO)?;
    if !meta.is_file() {
        return Err(IO.into());
    }
    #[cfg(not(unix))]
    let identity = meta.len().to_string();
    #[cfg(unix)]
    let identity = {
        use std::os::unix::fs::MetadataExt;
        format!("{}:{}", meta.dev(), meta.ino())
    };
    Ok(
        json!({"path":path,"mime":mime_guess::from_path(path).first_or_octet_stream().essence_str(),"name":path.file_name().and_then(|n|n.to_str()).ok_or(IO)?,"size":meta.len(),"modified":meta.modified().map_err(|_|IO)?.duration_since(std::time::UNIX_EPOCH).map_err(|_| IO)?.as_nanos().to_string(),"identity":identity}),
    )
}
fn open(record: &Value) -> Result<(File, Value)> {
    let p = PathBuf::from(text(record, "path"));
    if !p.metadata().is_ok_and(|m| m.is_file()) {
        return Err(IO.into());
    }
    let file = File::open(&p).map_err(|_| IO)?;
    let current = info(&p, &file)?;
    Ok((file, current))
}
fn expose(s: &mut Session, w: &str, record: Value) -> Value {
    let token = id();
    let value = json!({"token":token,"name":record["name"],"size":record["size"],"modified":record["modified"],"origin":record["origin"],"readable":record["readable"]==true,"mime":record["mime"]});
    s.files.selected.insert(token, (w.into(), record));
    value
}
fn selected<'a>(s: &'a Session, w: &str, token: &str) -> Result<&'a Value> {
    s.files
        .selected
        .get(token)
        .filter(|(scope, _)| scope == w)
        .map(|(_, v)| v)
        .ok_or(IO.into())
}
pub fn action(state: &crate::State, label: &str, data: &Value) -> Result<Value> {
    let w = text(data, "workspace");
    let v = &data["value"];
    let op = text(v, "op");
    let token = text(v, "token");
    let mut lock = state.lock().unwrap();
    let crate::Desktop { store, windows } = &mut *lock;
    let s = windows.get_mut(label).ok_or(IO)?;
    if s.user.is_empty()
        || s.server != text(data, "server")
        || s.user != text(data, "user")
        || !s.workspaces.contains(w)
    {
        return Err(crate::EXPIRED.into());
    }
    let key = format!("{}:{}", w, token);
    let vault = s.key.as_ref().map(|key| Vault {
        server: &s.server,
        user: &s.user,
        key,
        db: &store.db,
    });
    let record = text(data, "record");
    match op {
        "pick" => {
            drop(lock);
            #[cfg(all(debug_assertions, feature = "smoke"))]
            let paths = vec![
                std::env::var_os("HOME")
                    .map(PathBuf::from)
                    .ok_or(IO)?
                    .join("test.bin"),
            ];
            #[cfg(not(all(debug_assertions, feature = "smoke")))]
            let paths = if v["multiple"] == true {
                rfd::FileDialog::new().pick_files().unwrap_or_default()
            } else {
                rfd::FileDialog::new().pick_file().into_iter().collect()
            };
            let mut result = vec![];
            if paths.len() > 500 {
                return Err("Choose at most 500 files.".into());
            }
            for path in paths {
                let (_, file) = open(&json!({"path":path}))?;
                let mut guard = state.lock().unwrap();
                let win = guard
                    .windows
                    .get_mut(label)
                    .filter(|x| {
                        x.user == text(data, "user")
                            && x.server == text(data, "server")
                            && x.workspaces.contains(w)
                    })
                    .ok_or(IO)?;
                result.push(expose(win, w, file));
            }
            Ok(Value::Array(result))
        }
        "access" => {
            selected(s, w, token)?;
            let binding = &mut s.files.selected.get_mut(token).ok_or(IO)?.1;
            binding["readable"] = json!(v["readable"] == true);
            binding["slot"] = json!(record);
            Ok(Value::Null)
        }
        "remember" => {
            if let Some(vault) = vault {
                let mut value = if token.is_empty() {
                    Value::Null
                } else {
                    selected(s, w, token)?.clone()
                };
                if !value.is_null() {
                    value["origin"] = v["origin"].clone();
                    value["revision"] = v["revision"].clone()
                }
                vault.put(w, "binding", record, &value)?;
            }
            Ok(Value::Null)
        }
        "restore" => {
            if let Some(vault) = vault {
                let value = vault.get(w, "binding", record)?;
                if !value.is_null() && value["revision"] == v["revision"] {
                    return Ok(expose(s, w, value));
                }
            }
            Ok(Value::Null)
        }
        "forget" => {
            s.files.selected.remove(token);
            Ok(Value::Null)
        }
        "range" => {
            let job = s.files.results.get(&key).cloned().ok_or(IO)?;
            drop(lock);
            let mut job = job.lock().unwrap();
            let file = job.output.as_mut().ok_or(IO)?;
            let offset = v["offset"].as_u64().ok_or(IO)?;
            file.seek(std::io::SeekFrom::Start(offset))
                .map_err(|_| IO)?;
            let mut bytes = vec![];
            file.take(v["length"].as_u64().ok_or(IO)?.min(32768))
                .read_to_end(&mut bytes)
                .map_err(|_| IO)?;
            Ok(json!(STANDARD.encode(bytes)))
        }
        "release" => {
            s.files.results.remove(&key);
            Ok(Value::Null)
        }
        "progress" => {
            if let Some(worker) = s.scripts.get_mut(&key) {
                worker.touch()
            }
            Ok(s.files
                .results
                .get(&key)
                .map(|j| j.lock().unwrap().progress.clone())
                .unwrap_or(Value::Null))
        }
        "save" => {
            let job = s.files.results.get(&key).cloned().ok_or(IO)?;
            let name = text(v, "name");
            if name.contains(['/', '\\', ':']) || name.starts_with('.') {
                return Err(IO.into());
            }
            drop(lock);
            if let Some(path) = rfd::FileDialog::new().set_file_name(name).save_file() {
                let mut job = job.lock().unwrap();
                let file = job.output.as_mut().ok_or(IO)?;
                file.rewind().map_err(|_| IO)?;
                let mut dest = File::create(path).map_err(|_| IO)?;
                std::io::copy(file, &mut dest).map_err(|_| IO)?;
            }
            Ok(Value::Null)
        }
        _ => {
            let old = selected(s, w, token)?.clone();
            if op == "path" {
                return Ok(old["path"].clone());
            }
            drop(lock);
            let (mut file, current) = open(&old)?;
            if op == "accept" {
                if v["modified"] != current["modified"] || v["size"] != current["size"] {
                    return Err(CHANGED.into());
                }
                let mut guard = state.lock().unwrap();
                let win = guard.windows.get_mut(label).ok_or(IO)?;
                selected(win, w, token)?;
                return Ok(expose(win, w, current));
            }
            if !matches_file(&current, &old) {
                if op == "check" {
                    return Ok(
                        json!({"changed":true,"size":current["size"],"modified":current["modified"]}),
                    );
                }
                return Err(CHANGED.into());
            }
            if op == "preview" {
                let mut buf = vec![];
                Read::by_ref(&mut file)
                    .take(4096)
                    .read_to_end(&mut buf)
                    .map_err(|_| IO)?;
                return Ok(json!(STANDARD.encode(buf)));
            }
            Ok(Value::Null)
        }
    }
}
fn matches_file(a: &Value, b: &Value) -> bool {
    ["identity", "size", "modified"]
        .iter()
        .all(|k| a[k] == b[k])
}
pub type Shared = Arc<Mutex<Transfer>>;
enum Chunk {
    Bytes(Cursor<Vec<u8>>),
    File(File, Value),
}
#[derive(Default)]
pub struct Transfer {
    pub upload_only: bool,
    pub stream: Option<(crate::scripts::Stream, crate::transport::Cancel)>,
    chunks: VecDeque<Chunk>,
    index: usize,
    pub size: u64,
    pub upload: bool,
    sent: u64,
    pub received: u64,
    pub preview: String,
    pub warnings: Value,
    pub progress: Value,
    pub output: Option<File>,
    pub input: Option<File>,
    retain: bool,
    retained: u64,
    pub incomplete: bool,
}
impl Drop for Transfer {
    fn drop(&mut self) {
        USED.fetch_sub(self.received + self.retained, Ordering::Relaxed);
        self.retained = 0;
    }
}
pub fn prepare(s: &mut Session, w: &str, body: &Value, prepared: &Value) -> Result<Shared> {
    let t = &body["transfer"];
    if !s.workspaces.contains(w) || !crate::uuid(text(t, "id")) {
        return Err(IO.into());
    }
    let d = &body["item"]["request"];
    let mode = text(d, "mode");
    let parts = prepared["payload"]["segments"].as_array();
    let related = mode == "SOAP"
        && d["soap"]["attachments"]
            .as_array()
            .is_some_and(|rows| !rows.is_empty());
    if (related || matches!(mode, "Binary" | "Multipart")) != parts.is_some()
        || parts.is_some_and(Vec::is_empty)
    {
        return Err("Missing or unexpected prepared payload.".into());
    }
    let mut expected = vec![];
    if mode == "Binary" && d["payload"]["source"] == "File" {
        expected.push("binary")
    }
    if mode == "Multipart" {
        for p in d["payload"]["parts"].as_array().ok_or(IO)? {
            if p["enabled"] == true && p["kind"] == "File" {
                expected.push(text(p, "id"))
            }
        }
    }
    let mut job = Transfer::default();
    job.warnings = prepared["payload"]["warnings"].clone();
    if let Some(parts) = prepared["payload"]["segments"].as_array() {
        if !parts
            .iter()
            .filter_map(|p| p["file"].as_str())
            .eq(expected.iter().copied())
            || parts
                .iter()
                .filter_map(|p| p["filename"].as_str())
                .any(|id| !expected.contains(&id))
        {
            return Err("Prepared file list differs from the request.".into());
        }
        if mode == "Binary"
            && (parts.len() != 1 || expected.is_empty() && !parts[0]["hex"].is_string())
        {
            return Err("Missing binary source.".into());
        }
        job.upload = true;
        for part in parts {
            let mut data = vec![];
            if let Some(slot) = part["file"].as_str().or(part["filename"].as_str()) {
                let binding = &t["files"][slot];
                if let Some(encoded) = binding["generated"].as_str() {
                    if part["file"].is_string() {
                        data = STANDARD.decode(encoded).map_err(|_| IO)?;
                    } else {
                        let name = text(binding, "name");
                        if name.contains(['\r', '\n', '\0', '/', '\\']) {
                            return Err(IO.into());
                        }
                        data = name.replace('"', "\\\"").into_bytes();
                    }
                } else {
                    let record = selected(s, w, text(binding, "token"))?;
                    if record["readable"] != true
                        || record["slot"]
                            != format!("{}:{}", text(t, "request"), text(binding, "source"))
                    {
                        job.upload_only = true;
                    }
                    if part["file"].is_string() {
                        let (file, current) = open(record)?;
                        if !matches_file(&current, record) {
                            return Err(CHANGED.into());
                        }
                        let n = current["size"].as_u64().ok_or(IO)?;
                        job.size = job.size.checked_add(n).ok_or(IO)?;
                        job.chunks.push_back(Chunk::File(file, current));
                        if job.preview.len() < 8192 {
                            job.preview += &format!("<{n} bytes>")
                        }
                        continue;
                    }
                    let name = text(record, "name");
                    if name.contains(['\r', '\n', '\0']) {
                        return Err("Invalid file name.".into());
                    }
                    data = name.replace('\\', "\\\\").replace('"', "\\\"").into_bytes()
                }
            } else if let Some(hex) = part["hex"].as_str() {
                if hex.len() % 2 != 0 {
                    return Err("Incomplete hex byte.".into());
                }
                for p in hex.as_bytes().as_chunks::<2>().0 {
                    data.push(
                        u8::from_str_radix(std::str::from_utf8(p).map_err(|_| IO)?, 16)
                            .map_err(|_| IO)?,
                    )
                }
            } else {
                data.extend(text(part, "text").as_bytes())
            }
            job.size = job.size.checked_add(data.len() as u64).ok_or(IO)?;
            if job.preview.len() < 8192 {
                if let Some(hex) = part["hex"].as_str() {
                    job.preview += &hex[..hex.len().min(8192)]
                } else {
                    job.preview += &String::from_utf8_lossy(&data[..data.len().min(8192)])
                }
            }
            job.chunks.push_back(Chunk::Bytes(Cursor::new(data)))
        }
    } else {
        let body = text(prepared, "body");
        job.size = body.len() as u64;
        job.preview = if mode == "SOAP" {
            body.to_owned()
        } else {
            body.chars().take(8192).collect()
        }
    }
    if related {
        job.preview = text(prepared, "body").to_owned();
    }
    if job.size > limit("TGAM_REQUEST_MIB", 2048) {
        return Err("Request exceeds configured limit.".into());
    }
    job.retain = body["controls"]["binaryHistory"] == true && !body["automation"].is_object();
    let shared = Arc::new(Mutex::new(job));
    s.files
        .results
        .insert(format!("{}:{}", w, text(t, "id")), shared.clone());
    Ok(shared)
}
fn temporary() -> Result<File> {
    let path = std::env::temp_dir().join(format!("tgam-{}", id()));
    let mut opts = OpenOptions::new();
    opts.read(true).write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        opts.custom_flags(0x04000000);
    }
    let file = opts.open(&path).map_err(|_| IO)?;
    #[cfg(unix)]
    std::fs::remove_file(path).map_err(|_| IO)?;
    Ok(file)
}
impl Transfer {
    pub fn record_input(&mut self, bytes: &[u8]) -> Result<()> {
        if let Some(f) = &mut self.input {
            let n = bytes.len() as u64;
            let quota = limit("TGAM_TEMP_MIB", 8192);
            USED.try_update(Ordering::Relaxed, Ordering::Relaxed, |x| {
                (x + n <= quota).then_some(x + n)
            })
            .map_err(|_| "Temporary storage limit exceeded.")?;
            self.retained += n;
            f.write_all(bytes).map_err(|_| IO)?;
        }
        Ok(())
    }

    pub fn start(&mut self) -> Result<()> {
        self.index = 0;
        self.sent = 0;
        self.incomplete = false;
        for part in &mut self.chunks {
            match part {
                Chunk::Bytes(c) => c.set_position(0),
                Chunk::File(f, meta) => {
                    if !matches_file(&info(&PathBuf::from(text(meta, "path")), f)?, meta) {
                        return Err(CHANGED.into());
                    }
                    f.rewind().map_err(|_| IO)?;
                }
            }
        }
        self.output = Some(temporary()?);
        if self.retain {
            self.input = Some(temporary()?);
        }
        USED.fetch_sub(self.received + self.retained, Ordering::Relaxed);
        self.retained = 0;
        self.received = 0;
        self.progress = json!({"phase":"Sending","bytes":0,"total":self.size});
        Ok(())
    }
    pub fn read(&mut self, buf: &mut [u8]) -> Result<usize> {
        while let Some(part) = self.chunks.get_mut(self.index) {
            let n = match part {
                Chunk::Bytes(c) => c.read(buf).map_err(|_| IO)?,
                Chunk::File(f, meta) => {
                    let n = f.read(buf).map_err(|_| IO)?;
                    if !matches_file(&info(&PathBuf::from(text(meta, "path")), f)?, meta) {
                        return Err(CHANGED.into());
                    }
                    n
                }
            };
            if n > 0 {
                if let Some((stream, cancel)) = &self.stream {
                    stream.notify("upload", &buf[..n], cancel)?;
                }
                self.record_input(&buf[..n])?;
                self.sent += n as u64;
                self.progress["bytes"] = json!(self.sent);
                return Ok(n);
            }
            self.index += 1
        }
        if self.sent != self.size {
            return Err(CHANGED.into());
        }
        Ok(0)
    }
    pub fn receive(&mut self, data: &[u8], total: u64) -> Result<usize> {
        let n = data
            .len()
            .min(limit("TGAM_RESPONSE_MIB", 2048).saturating_sub(self.received) as usize);
        if let Some((stream, cancel)) = &self.stream {
            stream.notify("download", &data[..n], cancel)?;
        }
        let quota = limit("TGAM_TEMP_MIB", 8192);
        if USED
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |x| {
                (x + n as u64 <= quota).then_some(x + n as u64)
            })
            .is_err()
        {
            return Err("Temporary storage limit exceeded.".into());
        }
        self.received += n as u64;
        self.output
            .as_mut()
            .ok_or(IO)?
            .write_all(&data[..n])
            .map_err(|_| IO)?;
        self.progress = json!({"phase":"Receiving","bytes":self.received,"total":total});
        self.incomplete = n < data.len();
        Ok(n)
    }
    pub fn finish(&mut self) {
        self.chunks.clear()
    }
}

pub fn preview(body: &Value) -> Result<Shared> {
    let mut job = Transfer::default();
    if let Some(v) = body["binary"].as_str() {
        if v.len() > 1398104 || !text(body, "body").is_empty() {
            return Err("Invalid preview file.".into());
        }
        let bytes = STANDARD.decode(v).map_err(|_| "Invalid preview bytes.")?;
        if bytes.len() > 1048576 {
            return Err("Preview file exceeds 1 MiB.".into());
        }
        job.upload = true;
        job.size = bytes.len() as u64;
        job.chunks.push_back(Chunk::Bytes(Cursor::new(bytes)));
    }
    Ok(Arc::new(Mutex::new(job)))
}

pub fn script_range(shared: &Shared, data: &Value) -> Result<Value> {
    let offset = data["offset"].as_u64().ok_or(IO)?;
    let length = data["length"].as_u64().filter(|n| *n <= 262144).ok_or(IO)?;
    let mut job = shared.lock().unwrap();
    if offset.saturating_add(length) > job.received {
        return Err(IO.into());
    }
    let file = job.output.as_mut().ok_or(IO)?;
    file.seek(std::io::SeekFrom::Start(offset))
        .map_err(|_| IO)?;
    let mut bytes = vec![0; length as usize];
    file.read_exact(&mut bytes).map_err(|_| IO)?;
    Ok(json!(STANDARD.encode(bytes)))
}

pub fn read_attachment(s: &Session, w: &str, p: &Value, bindings: &Value) -> Result<Value> {
    let slot = text(p, "slot");
    let record = selected(s, w, text(&bindings["files"], slot))?;
    if record["readable"] != true
        || record["slot"] != format!("{}:{slot}", text(bindings, "request"))
    {
        return Err("Allow script access to this attachment first.".into());
    }
    let (mut file, current) = open(record)?;
    if !matches_file(record, &current) {
        return Err(CHANGED.into());
    }
    let len = p["length"].as_u64().filter(|n| *n <= 65536).ok_or(IO)?;
    let offset = p["offset"].as_u64().ok_or(IO)?;
    file.seek(std::io::SeekFrom::Start(offset))
        .map_err(|_| IO)?;
    let mut bytes = vec![0; len as usize];
    file.read_exact(&mut bytes).map_err(|_| IO)?;
    Ok(json!(
        bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn multipart_soap_preserves_xml_trace_and_binary_bytes() {
        let mut session = Session::default();
        session.workspaces.insert("workspace".into());
        let input = json!({"item":{"request":{"mode":"SOAP","soap":{"attachments":[{"id":"data"}]}}},"transfer":{"id":"eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee","files":{}}});
        let prepared =
            json!({"body":"<doc/>","payload":{"segments":[{"text":"<doc/>"},{"hex":"00ff"}]}});
        let shared = prepare(&mut session, "workspace", &input, &prepared).unwrap();
        let mut job = shared.lock().unwrap();
        assert_eq!(job.preview, "<doc/>");
        job.start().unwrap();
        let mut buf = [0; 8];
        let mut offset = 0;
        while offset < buf.len() {
            let n = job.read(&mut buf[offset..]).unwrap();
            assert!(n > 0);
            offset += n;
        }
        assert_eq!(buf, b"<doc/>\x00\xff"[..]);
    }
    #[test]
    fn upload_only_never_grants_a_read_or_upload_listener() {
        let path = std::env::temp_dir().join(id());
        std::fs::write(&path, b"ABCDE").unwrap();
        let (_, meta) = open(&json!({"path":path})).unwrap();
        let mut session = Session::default();
        session.workspaces.insert("workspace".into());
        let binding = expose(&mut session, "workspace", meta);
        let token = text(&binding, "token");
        let mut bindings = json!({"files":{"binary":token},"request":"test"});
        let read = json!({"slot":"binary","offset":1,"length":3});
        let input = json!({"item":{"request":{"mode":"Binary","payload":{"source":"File"}}},"transfer":{"request":"test","id":"eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee","files":{"binary":{"source":"binary","token":token}}}});
        let plan = json!({"payload":{"segments":[{"file":"binary"}]}});
        assert!(read_attachment(&session, "workspace", &read, &bindings).is_err());
        assert!(
            prepare(&mut session, "workspace", &input, &plan)
                .unwrap()
                .lock()
                .unwrap()
                .upload_only
        );
        let rec = &mut session.files.selected.get_mut(token).unwrap().1;
        rec["slot"] = json!("test:binary");
        rec["readable"] = json!(true);
        assert_eq!(
            read_attachment(&session, "workspace", &read, &bindings).unwrap(),
            "424344"
        );
        assert!(
            !prepare(&mut session, "workspace", &input, &plan)
                .unwrap()
                .lock()
                .unwrap()
                .upload_only
        );
        bindings["request"] = json!("another");
        assert!(read_attachment(&session, "workspace", &read, &bindings).is_err());
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn zero_byte_binding_is_scoped_and_changes_block_replay() {
        let path = std::env::temp_dir().join(id());
        File::create(&path).unwrap();
        let (_, meta) = open(&json!({"path":path})).unwrap();
        let mut session = Session::default();
        session.workspaces.insert("workspace".into());
        let binding = expose(&mut session, "workspace", meta);
        assert!(selected(&session, "other", text(&binding, "token")).is_err());
        let input = json!({"item":{"request":{"mode":"Binary","payload":{"source":"File"}}},"transfer":{"id":"eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee","files":{"binary":binding}}});
        let plan = json!({"payload":{"segments":[{"file":"binary"}]}});
        assert!(prepare(&mut session, "workspace", &input, &json!({"body":""})).is_err());
        let job = prepare(&mut session, "workspace", &input, &plan).unwrap();
        assert_eq!(job.lock().unwrap().size, 0);
        job.lock().unwrap().start().unwrap();
        std::fs::write(&path, b"changed").unwrap();
        assert!(job.lock().unwrap().start().is_err());
        assert!(prepare(&mut session, "workspace", &input, &plan).is_err());
        std::fs::remove_file(path).unwrap();
        assert!(prepare(&mut session, "workspace", &input, &plan).is_err());
    }
}
