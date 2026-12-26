pub mod message;
// One disposable process per Send. Only the bundled engine is a Wasm module.
// Input from a workspace is always source text, never bytecode or Wasm.
use std::{
    io::{self, BufRead, Read, Write},
    time::{SystemTime, UNIX_EPOCH},
};
use wasmi::{Caller, Config, Engine, Linker, Module, Store};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const ENGINE: &[u8] = include_bytes!("../../../dist/scripts/engine.wasm");
const MODULES: &[u8] = include_bytes!("../../../dist/scripts/modules.bin");
const LIBRARY: &[u8] = include_bytes!("../../../dist/scripts/guest.js");
const MAX: u64 = 16 << 20;
const WASI: &str = "wasi_snapshot_preview1";

fn write(c: &mut Caller<'_, ()>, ptr: i32, data: &[u8]) -> i32 {
    if let Some(memory) = c.get_export("memory").and_then(|v| v.into_memory())
        && memory.write(c, ptr as usize, data).is_ok()
    {
        return 0;
    }
    21
}

#[cfg(unix)]
fn entropy(bytes: &mut [u8; 16]) -> bool {
    std::fs::File::open("/dev/urandom")
        .and_then(|mut file| file.read_exact(bytes))
        .is_ok()
}

#[cfg(windows)]
fn entropy(bytes: &mut [u8; 16]) -> bool {
    #[link(name = "bcrypt")]
    unsafe extern "system" {
        fn BCryptGenRandom(
            handle: *mut std::ffi::c_void,
            buffer: *mut u8,
            len: u32,
            flags: u32,
        ) -> i32;
    }
    // BCRYPT_USE_SYSTEM_PREFERRED_RNG accepts a null algorithm handle.
    unsafe { BCryptGenRandom(std::ptr::null_mut(), bytes.as_mut_ptr(), 16, 2) == 0 }
}

// Ask the parent for a host-wide millisecond/sequence pair. The guest
// cannot supply arbitrary commands, inspect the channel or select files.
fn next_tick() -> std::io::Result<i64> {
    let mut out = io::stdout().lock();
    out.write_all(b"@tick\n")?;
    out.flush()?;
    let mut response = String::new();
    io::stdin().lock().take(24).read_line(&mut response)?;
    response
        .trim()
        .parse()
        .map_err(|_| io::Error::other("Invalid tick"))
}

fn bindings(engine: &Engine) -> Result<Linker<()>> {
    let mut l = Linker::new(engine);
    l.func_wrap(
        WASI,
        "random_get",
        |mut c: Caller<'_, ()>, ptr: i32, length: i32| {
            let mut bytes = [0; 16];
            if length != 16 || !entropy(&mut bytes) {
                return 29;
            }
            write(&mut c, ptr, &bytes)
        },
    )?;
    let mailbox = std::sync::Arc::new(std::sync::Mutex::new(Vec::<u8>::new()));
    let reply = mailbox.clone();
    l.func_wrap(
        "tgam",
        "exchange",
        move |c: Caller<'_, ()>, ptr: i32, n: i32| -> i32 {
            let Some(memory) = c.get_export("memory").and_then(|v| v.into_memory()) else {
                return -1;
            };
            let Some(input) = memory
                .data(&c)
                .get(ptr as usize..)
                .and_then(|v| v.get(..n as usize))
            else {
                return -1;
            };
            if input.len() as u64 > MAX || input.contains(&b'\n') || input.contains(&b'\r') {
                return -1;
            }
            let mut buffer = reply.lock().unwrap();
            buffer.clear();
            let mut out = io::stdout().lock();
            if out
                .write_all(b"@host ")
                .and_then(|()| out.write_all(input))
                .and_then(|()| out.write_all(b"\n"))
                .and_then(|()| out.flush())
                .is_err()
                || io::stdin()
                    .lock()
                    .take(MAX + 1)
                    .read_until(b'\n', &mut buffer)
                    .is_err()
                || buffer.pop() != Some(b'\n')
            {
                return -1;
            }
            buffer.len() as i32
        },
    )?;
    l.func_wrap(
        "tgam",
        "receive",
        move |mut c: Caller<'_, ()>, ptr: i32, n: i32| {
            let mut buffer = mailbox.lock().unwrap();
            if buffer.len() != n as usize {
                return -1;
            }
            let status = write(&mut c, ptr, &buffer);
            buffer.clear();
            status
        },
    )?;
    l.func_wrap("tgam", "next_tick", || {
        next_tick().map_err(|_| wasmi::Error::new("Clock unavailable"))
    })?;
    l.func_wrap("tgam", "wait_ms", |delay: i32| {
        std::thread::sleep(std::time::Duration::from_millis(delay.clamp(0, 1000) as u64));
    })?;
    // No WASI context, stdio, inherited descriptors, process environment or scheduler.
    l.func_wrap(WASI, "environ_get", |_: i32, _: i32| 0)?;
    l.func_wrap(
        WASI,
        "environ_sizes_get",
        |mut c: Caller<'_, ()>, a: i32, b: i32| {
            let zero = [0; 4];
            let status = write(&mut c, a, &zero);
            status | write(&mut c, b, &zero)
        },
    )?;
    l.func_wrap(
        WASI,
        "clock_time_get",
        |mut c: Caller<'_, ()>, _: i32, _: i64, p: i32| {
            let n = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos() as u64;
            write(&mut c, p, &n.to_le_bytes())
        },
    )?;
    l.func_wrap(WASI, "fd_close", |_: i32| 8)?;
    l.func_wrap(WASI, "fd_fdstat_get", |_: i32, _: i32| 8)?;
    l.func_wrap(WASI, "fd_seek", |_: i32, _: i64, _: i32, _: i32| 8)?;
    l.func_wrap(WASI, "fd_write", |_: i32, _: i32, _: i32, _: i32| 8)?;
    l.func_wrap(WASI, "poll_oneoff", |_: i32, _: i32, _: i32, _: i32| 52)?;
    l.func_wrap(
        WASI,
        "proc_exit",
        |_: i32| -> std::result::Result<(), wasmi::Error> {
            Err(wasmi::Error::new("engine stopped"))
        },
    )?;
    Ok(l)
}

fn worker() -> Result<()> {
    let mut config = Config::default();
    config.consume_fuel(true).set_max_stack_height(2 << 20);
    let engine = Engine::new(&config);
    let module = Module::new(&engine, ENGINE)?;
    let mut store = Store::new(&engine, ());
    store.set_fuel(1_000_000_000)?;
    let instance = bindings(&engine)?.instantiate_and_start(&mut store, &module)?;
    instance
        .get_typed_func::<(), ()>(&store, "_initialize")?
        .call(&mut store, ())?;
    let memory = instance.get_memory(&store, "memory").ok_or("memory")?;
    let alloc = instance.get_typed_func::<i32, i32>(&store, "malloc")?;
    let input = |store: &mut Store<()>, data: &[u8]| -> Result<i32> {
        let p = alloc.call(&mut *store, (data.len() + 1) as i32)?;
        if p == 0 {
            return Err("memory".into());
        }
        memory.write(&mut *store, p as usize, data)?;
        memory.write(store, p as usize + data.len(), &[0])?;
        Ok(p)
    };
    let modules = input(&mut store, MODULES)?;
    let p = input(&mut store, LIBRARY)?;
    if instance
        .get_typed_func::<(i32, i32), i32>(&store, "boot")?
        .call(&mut store, (p, modules))?
        != 1
    {
        return Err("boot".into());
    }
    let phase = instance.get_typed_func::<i32, i32>(&store, "phase")?;

    // Pre-request, post-response and (only on an explicit retry) a final post-response.
    let mut phases = 0;
    while phases < 3 {
        let mut line = Vec::new();
        if io::stdin()
            .lock()
            .take(MAX + 1)
            .read_until(b'\n', &mut line)?
            == 0
        {
            break;
        }
        if line.len() as u64 > MAX {
            return Err("input".into());
        }
        if !line.starts_with(br#"{"stream":"#) {
            phases += 1;
        }
        store.set_fuel(200_000_000_000_000)?;
        let p = input(&mut store, &line)?;
        let addr = phase.call(&mut store, p)?;
        if addr == 0 {
            return Err("script".into());
        }
        let result = memory.data(&store).get(addr as usize..).ok_or("pointer")?;
        let end = result.iter().position(|&b| b == 0).ok_or("output")?;
        // User JavaScript may replace JSON.stringify. Keep messages strictly framed.
        if result.starts_with(b"@") || end as u64 > MAX || result[..end].contains(&b'\n') {
            return Err("output".into());
        }
        let mut out = io::stdout().lock();
        out.write_all(&result[..end])?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}
pub fn run() {
    if worker().is_err() {
        let _ = writeln!(
            io::stdout(),
            r#"{{"failure":"Script stopped. Check memory, computation, and recursion limits."}}"#
        );
    }
}
