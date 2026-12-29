//! One private, user-activated Desktop window owns the local rendezvous.
//! No HTTP parser, web route, database credential or arbitrary command proxy.
use crate::{Result, id, text};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    fs::{self, File},
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc::{self, Sender},
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, WebviewWindow};

#[derive(Default)]
struct Bus {
    stop: AtomicBool,
    active: AtomicUsize,
    replies: Mutex<HashMap<String, Sender<Value>>>,
}
pub struct Bridge {
    bus: Arc<Bus>,
    paths: Vec<PathBuf>,
    _lock: File,
    pub epoch: Value,
}
impl Drop for Bridge {
    fn drop(&mut self) {
        self.bus.stop.store(true, Ordering::Release);
        self.bus.replies.lock().unwrap().clear();
        for path in &self.paths {
            let _ = fs::remove_file(path);
        }
    }
}
fn configure_stream(stream: &TcpStream) -> std::io::Result<()> {
    // Winsock inherits nonblocking mode from the listener. Only accept polls.
    stream.set_nonblocking(false)?;
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))
}
fn serve(
    mut stream: TcpStream,
    window: &WebviewWindow,
    bus: &Bus,
    sessions: &[Value],
) -> std::io::Result<()> {
    configure_stream(&stream)?;
    let mut key = [0; 64];
    stream.read_exact(&mut key)?;
    let Some(session) = sessions.iter().find(|s| key == text(s, "key").as_bytes()) else {
        return Ok(());
    };
    stream.write_all(text(session, "proof").as_bytes())?;
    let mut bytes = Vec::new();
    BufReader::new((&stream).take(9 * 1024 * 1024)).read_until(b'\n', &mut bytes)?;
    let mut msg: Value = serde_json::from_slice(&bytes)?;
    if !msg.is_object()
        || !msg["name"].is_string()
        || !msg["args"].is_object()
        || bus.stop.load(Ordering::Acquire)
    {
        return Ok(());
    }
    let key = id();
    msg["id"] = json!(key);
    msg["registration"] = session["registration"].clone();
    msg["epoch"] = session["epoch"].clone();
    let (tx, rx) = mpsc::channel();
    stream.set_read_timeout(Some(Duration::from_millis(20)))?;
    bus.replies.lock().unwrap().insert(key.clone(), tx);
    let start = Instant::now();
    if window.emit_to(window.label(), "tgam-mcp", &msg).is_ok() {
        while start.elapsed().as_secs() < 3690 && !bus.stop.load(Ordering::Acquire) {
            match rx.recv_timeout(Duration::from_millis(150)) {
                Ok(reply) => {
                    if !bus.stop.load(Ordering::Acquire) {
                        stream.write_all(reply.to_string().as_bytes())?;
                    }
                    return Ok(());
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
                Err(_) => {}
            }
            match stream.peek(&mut [0u8; 1]) {
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
                    ) => {}
                _ => break,
            }
        }
    }
    bus.replies.lock().unwrap().remove(&key);
    let _ = window.emit_to(window.label(), "tgam-mcp-cancel", &key);
    Ok(())
}
pub fn descriptor(window: &WebviewWindow) -> Result<PathBuf> {
    Ok(window
        .app_handle()
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("mcp-session.json"))
}
pub fn private_file(path: &Path) -> std::io::Result<File> {
    let mut opts = File::options();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts.open(path)
}
impl Bridge {
    pub fn reply(&self, data: &Value) -> Result<Value> {
        let tx = self
            .bus
            .replies
            .lock()
            .unwrap()
            .remove(text(data, "id"))
            .ok_or("MCP call expired.")?;
        tx.send(data["result"].clone())
            .map_err(|_| "MCP session ended.")?;
        Ok(Value::Null)
    }
    pub fn start(window: WebviewWindow, data: &Value) -> Result<Self> {
        let path = descriptor(&window)?;
        let file = File::create(path.with_extension("lock")).map_err(|e| e.to_string())?;
        file.try_lock()
            .map_err(|_| "MCP is active in another TGAM window. Disable it there first.")?;
        let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let mut sessions = vec![];
        let mut paths = vec![];
        for name in ["", "claude", "codex", "antigravity"] {
            let file = if name.is_empty() {
                path.clone()
            } else {
                path.with_file_name(format!("mcp-{name}.json"))
            };
            let tools = if name.is_empty() {
                &data["tools"]
            } else {
                &data["registrations"][name]
            };
            let _ = fs::remove_file(&file);
            if !tools.is_array() {
                continue;
            }
            let session = json!({"bridge":1,"port":listener.local_addr().map_err(|e|e.to_string())?.port(),"key":id(),"proof":id(),"tools":tools,"epoch":data["epoch"],"registration":name});
            let mut f = private_file(&file).map_err(|e| e.to_string())?;
            f.write_all(session.to_string().as_bytes())
                .map_err(|e| e.to_string())?;
            paths.push(file);
            sessions.push(session);
        }
        let session = Arc::new(sessions);
        let bus = Arc::new(Bus::default());
        let handle = Self {
            bus: bus.clone(),
            paths,
            _lock: file,
            epoch: data["epoch"].clone(),
        };
        thread::spawn(move || {
            while !bus.stop.load(Ordering::Acquire) {
                let Ok((stream, _)) = listener.accept() else {
                    thread::sleep(Duration::from_millis(40));
                    continue;
                };
                if bus.active.load(Ordering::Relaxed) >= 16 {
                    continue;
                }
                bus.active.fetch_add(1, Ordering::Relaxed);
                let (bus, window, session) = (bus.clone(), window.clone(), session.clone());
                thread::spawn(move || {
                    let _ = serve(stream, &window, &bus, &session);
                    bus.active.fetch_sub(1, Ordering::Relaxed);
                });
            }
        });
        Ok(handle)
    }
}

// One outgoing budget shared by all stdio clients. Set only on the native
// blocking thread handling an MCP call, never on the manual Send path.
#[derive(Default, Clone)]
pub struct Budget(Arc<Mutex<VecDeque<Instant>>>);
thread_local! {static HTTP:std::cell::RefCell<Option<(Budget,usize)>>=const{std::cell::RefCell::new(None)};}
pub fn with_budget<T>(budget: Budget, n: usize, f: impl FnOnce() -> T) -> T {
    HTTP.set(Some((budget, n)));
    let out = f();
    HTTP.set(None);
    out
}
pub fn spend() -> Result<()> {
    HTTP.with_borrow(|b| {
        if let Some((budget, n)) = b
            && *n > 0
        {
            let mut times = budget.0.lock().unwrap();
            times.retain(|t| t.elapsed() < Duration::from_secs(60));
            if times.len() >= *n {
                return Err(format!(
                    "HTTP rate limit. Retry in {} seconds.",
                    60 - times[0].elapsed().as_secs()
                ));
            }
            times.push_back(Instant::now());
        }
        Ok(())
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepted_stream_waits_for_the_call_after_proof() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (mut stream, _) = listener.accept().unwrap();
        // Reproduce the Windows socket state on every platform.
        stream.set_nonblocking(true).unwrap();
        configure_stream(&stream).unwrap();
        let sender = thread::spawn(move || {
            let mut proof = [0; 64];
            client.read_exact(&mut proof).unwrap();
            thread::sleep(Duration::from_millis(50));
            client.write_all(b"call\n").unwrap();
        });
        stream.write_all(&[0; 64]).unwrap();
        let mut call = String::new();
        BufReader::new(stream).read_line(&mut call).unwrap();
        sender.join().unwrap();
        assert_eq!(call, "call\n");
    }

    #[test]
    fn budget_is_shared_and_manual_calls_are_exempt() {
        let b = Budget::default();
        assert!(with_budget(b.clone(), 1, spend).is_ok());
        assert!(with_budget(b, 1, spend).is_err());
        assert!(spend().is_ok());
    }
}
