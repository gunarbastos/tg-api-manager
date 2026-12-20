// One disposable process per Send. Only the bundled engine is a Wasm module.
// Input from a workspace is always source text, never bytecode or Wasm.
use std::{
    io::{self, BufRead, Read, Write},
    time::{SystemTime, UNIX_EPOCH},
};
use wasmi::{Caller, Config, Engine, Linker, Module, Store};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const ENGINE: &[u8] = include_bytes!("../../../dist/scripts/engine.wasm");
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

fn bindings(engine: &Engine) -> Result<Linker<()>> {
    let mut l = Linker::new(engine);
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
    let p = input(&mut store, LIBRARY)?;
    if instance
        .get_typed_func::<i32, i32>(&store, "boot")?
        .call(&mut store, p)?
        != 1
    {
        return Err("boot".into());
    }
    let phase = instance.get_typed_func::<i32, i32>(&store, "phase")?;
    let mut stdin = io::stdin().lock();
    // Pre-request, post-response and (only on an explicit retry) a final post-response.
    for _ in 0..3 {
        let mut line = Vec::new();
        if stdin.by_ref().take(MAX + 1).read_until(b'\n', &mut line)? == 0 {
            break;
        }
        if line.len() as u64 > MAX {
            return Err("input".into());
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
        if end as u64 > MAX || result[..end].contains(&b'\n') {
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
            r#"{{"failure":"Script stopped. Check memory, computation, recursion and asynchronous work limits."}}"#
        );
    }
}
