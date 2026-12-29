// The host runs this bootstrap from the private share, outside the disposable
// directory, so it can remove even the copied node.exe after the tests exit.
import { execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { relay } from "./windows-relay.ts";

const share = import.meta.dirname;
const file = (name: string) => join(share, name);
const tag = basename(share);
if (
  process.platform !== "win32" ||
  !/^tgamrc[a-f0-9]{24}$/.test(tag) ||
  !share.startsWith("\\\\")
) {
  throw Error("Requires a disposable Windows RC share");
}
const mac = readFileSync(file("mac"), "utf8");
if (
  !Object.values(networkInterfaces())
    .flat()
    .some((i) => i?.mac === mac)
)
  throw Error("Wrong guest network adapter");
writeFileSync(file("started"), "");
const port = Number(process.argv[2]);
const log = (line: string | Buffer) => {
  appendFileSync(file("output"), line);
};

function clearLauncher() {
  // Remove just the test's Run entry, preserving other commands and their order.
  execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      String.raw`
    $ErrorActionPreference='Stop'
    $key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\RunMRU'
    if(Test-Path -LiteralPath $key) {
      $values=Get-ItemProperty -LiteralPath $key
      $order=$values.MRUList
      foreach($entry in $values.PSObject.Properties) {
        if($entry.Name -match '^[a-z]$' -and $entry.Value -like 'powershell -nop -w hidden -c *${tag}*') {
          Remove-ItemProperty -LiteralPath $key -Name $entry.Name
          $order=$order.Replace($entry.Name,'')
        }
      }
      if($order -ne $values.MRUList){Set-ItemProperty -LiteralPath $key -Name MRUList -Value $order}
    }`,
    ],
    { windowsHide: true, timeout: 30000 },
  );
}

async function run(cwd: string, signal: AbortSignal) {
  const copy = (path: string, name: string) => {
    copyFileSync(path, join(cwd, name));
  };
  copy(process.execPath, "node.exe");
  for (const name of readdirSync(file("payload"))) {
    if (signal.aborted || existsSync(file("abort"))) throw Error("Cancelled");
    copy(join(share, "payload", name), name);
  }
  const child = spawn(join(cwd, "node.exe"), ["run.ts"], {
    cwd,
    env: { ...process.env, HOME: cwd },
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  child.stdout?.on("data", log);
  child.stderr?.on("data", log);
  let fallback: NodeJS.Timeout | undefined;
  function stop() {
    if (child.connected) child.send("abort", () => {});
    fallback = setTimeout(() => {
      if (child.exitCode === null && child.pid) {
        try {
          execFileSync(
            "taskkill.exe",
            ["/PID", String(child.pid), "/T", "/F"],
            { windowsHide: true, timeout: 15000 },
          );
        } catch {
          child.kill();
        }
      }
    }, 45000);
  }
  signal.addEventListener("abort", stop, { once: true });
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    return code === 0 && !signal.aborted;
  } finally {
    signal.removeEventListener("abort", stop);
    clearTimeout(fallback);
  }
}

const cancel = new AbortController();
const watch = setInterval(() => {
  if (existsSync(file("abort"))) cancel.abort();
}, 500);
const cwd = mkdtempSync(join(tmpdir(), tag));
let success = false;
let close: (() => void) | undefined;
try {
  close = await relay(share, port, true, (error) => {
    const { code, syscall } = error as NodeJS.ErrnoException;
    log(
      "Guest web relay failed (" +
        (syscall ?? "unknown") +
        " " +
        (code ?? error.name) +
        ").\n",
    );
    cancel.abort();
  });
  success = await run(cwd, cancel.signal);
} catch {
  log("Windows guest could not run the RC checks.\n");
} finally {
  clearInterval(watch);
  close?.();
  try {
    rmSync(cwd, {
      recursive: true,
      force: true,
      maxRetries: 12,
      retryDelay: 300,
    });
    clearLauncher();
  } catch {
    success = false;
    log("Windows RC cleanup failed in " + cwd + "\n");
  }
  writeFileSync(file("status.part"), success ? "pass" : "fail");
  renameSync(file("status.part"), file("status"));
  execFileSync("shutdown.exe", ["/s", "/t", "0"], { windowsHide: true });
}
