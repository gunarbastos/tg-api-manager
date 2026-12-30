// Copied as run.ts into a new guest directory by windows-bootstrap.ts.
import assert from "node:assert/strict";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

assert.equal(process.platform, "win32");
const { project, version, web, echo, password, oauth } = JSON.parse(
  readFileSync("fixture.json", "utf8"),
) as {
  project: string;
  version: string;
  web: number;
  echo: number;
  password: string;
  oauth: string;
};
assert.match(project, /^tgam-rc-[a-f0-9]{16}$/);
const id = "com.gunarbastos.tg-api-manager.dev." + project + ".smoke";
const profiles = [process.env.APPDATA, process.env.LOCALAPPDATA].map((base) => {
  assert.ok(base);
  return join(base, id);
});
const cancel = new AbortController();
process.on("message", (msg) => {
  if (msg === "abort") cancel.abort();
});
process.channel?.unref();
const options = {
  windowsHide: true,
  timeout: 30000,
  encoding: "utf8" as const,
  stdio: "pipe" as const,
};
function credentials() {
  const lines = execFileSync("cmdkey.exe", ["/list"], options).split(/\r?\n/);
  return lines
    .map((line) => line.trim())
    .filter((line) => line.endsWith("." + id))
    .map((line) => {
      const target = line.split("=").pop();
      assert.ok(target && /^[a-zA-Z0-9.-]+$/.test(target));
      return target;
    });
}

function release() {
  for (const name of ["tgam", "tgam-mcp"]) {
    const exe = resolve(name.replace("tgam", "release") + ".exe");
    assert.equal(
      execFileSync(exe, ["--version"], options).trim(),
      name + " " + version,
    );
  }
  const xml = (value: string) =>
    execFileSync(resolve("release.exe"), ["--xml"], {
      ...options,
      input:
        "validate\0<value>" +
        value +
        '</value>\0<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="value" type="xs:int"/></xs:schema>',
    });
  assert.equal(xml("3"), "");
  assert.ok(xml("bad").trim());
  execFileSync(resolve("release.exe"), ["--script-worker"], {
    ...options,
    input: "",
  });
  const input = ["initialize", "ping", "tools/list"]
    .map(
      (method, i) =>
        JSON.stringify({
          jsonrpc: "2.0",
          method,
          id: i + 1,
          params: { protocolVersion: "2025-06-18" },
        }) + "\n",
    )
    .join("");
  const replies = execFileSync(
    resolve("release-mcp.exe"),
    ["missing-session.json"],
    { ...options, input },
  )
    .trim()
    .split(/\r?\n/)
    .map(
      (line) =>
        JSON.parse(line) as {
          id: number;
          result?: { serverInfo?: { version: string } };
        },
    );
  assert.deepEqual(
    replies.map((r) => r.id),
    [1, 2, 3],
  );
  assert.equal(replies[0]?.result?.serverInfo?.version, version);
  assert.deepEqual(replies[1]?.result, {});
  assert.deepEqual(replies[2]?.result, { tools: [] });
  console.log(
    "Windows candidate versions, XML, worker and MCP startup passed.",
  );
}
async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid)
    return;
  const done = once(child, "close");
  child.kill();
  await done;
}
// WebView2 can briefly keep its cache open after the window process exits.
// Windows also marks some cache files read-only, which recursive rm can reject.
async function clearProfile() {
  for (const target of credentials())
    execFileSync("cmdkey.exe", ["/delete:" + target], options);
  for (const dir of profiles) {
    for (let attempt = 0; existsSync(dir); attempt++) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch (error) {
        if (attempt >= 10) throw error;
        if (attempt === 2) {
          execFileSync(
            "powershell.exe",
            [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              "Remove-Item -LiteralPath $env:TGAM_RC_PROFILE -Recurse -Force -ErrorAction SilentlyContinue; exit 0",
            ],
            { ...options, env: { ...process.env, TGAM_RC_PROFILE: dir } },
          );
        }
        await sleep(600);
      }
    }
  }
  assert.ok(!credentials().length, "Windows credential cleanup failed");
}
async function smoke(mode?: string) {
  const primary = {
    url: "http://127.0.0.1:" + String(web),
    port: String(echo),
    password,
    oauth,
    expected: "windows",
    mcp: mode,
  };
  const env = {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-gpu --disable-backgrounding-occluded-windows --lang=en-US",
    TGAM_SMOKE: JSON.stringify({ primary }),
    TGAM_MCP_TEST: mode,
    TGAM_TEST_CODEX: "0",
    TGAM_TEST_ENV: resolve(".env"),
  };
  assert.ok(
    profiles.every((dir) => !existsSync(dir)) && !credentials().length,
    "Existing Windows RC profile",
  );
  writeFileSync("output", "");
  const app = spawn(resolve("tgam.exe"), [], {
    windowsHide: true,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const collect = (chunk: Buffer) => {
    output += chunk.toString();
    writeFileSync("output", output);
  };
  app.stdout.on("data", collect);
  app.stderr.on("data", collect);
  try {
    const deadline = Date.now() + 300000;
    while (!/^TGAM-smoke-pass\r?$/m.test(output)) {
      cancel.signal.throwIfAborted();
      const failure = /^TGAM-smoke-failed(.*)/m.exec(output);
      if (failure) {
        // Emit just the test step, without appended UI or response content.
        const step = failure[1]?.match(/^[- a-zA-Z0-9.,()]{1,64}/)?.[0];
        if (step && !step.includes(password) && !step.includes(oauth))
          console.error("Smoke failure", step);
        throw Error("WebView2 check failed");
      }
      assert.ok(
        Date.now() < deadline && app.exitCode === null,
        "WebView2 stopped or timed out",
      );
      await sleep(250);
    }
    if (mode) {
      const descriptor = join(profiles[0] ?? "", "mcp-session.json").replaceAll(
        "\\",
        "/",
      );
      assert.ok(existsSync(descriptor));
      const mcp = spawn(process.execPath, ["mcp-smoke.mjs", descriptor], {
        env,
        windowsHide: true,
        timeout: 180000,
        stdio: "ignore",
        signal: cancel.signal,
      });
      const [code] = (await once(mcp, "close")) as [number | null];
      assert.equal(code, 0);
    } else assert.equal(readFileSync("callback", "utf8"), "200");
  } catch (error) {
    console.error(
      "Windows smoke stopped",
      app.exitCode,
      error instanceof Error
        ? error.stack?.match(/run\.ts:[0-9]+:[0-9]+/)?.[0]
        : "",
    );
    throw error;
  } finally {
    await stop(app);
    await sleep(2000);
    await clearProfile();
  }
}

let stage = "candidate startup";
try {
  release();
  stage = "native tests";
  const native = execFileSync(
    resolve("native-tests.exe"),
    ["--test-threads=3"],
    { ...options, timeout: 180000 },
  );
  assert.match(native, /accepted_stream_waits_for_the_call_after_proof ... ok/);
  const summary =
    /test result: ok\. [1-9]\d* passed; 0 failed; 0 ignored;/.exec(native);
  assert.ok(summary);
  console.log("Windows", summary[0]);
  stage = "desktop fixture";
  writeFileSync("test.bin", Buffer.from("00ff410080fe0d0a", "hex"));
  writeFileSync(".env", "TGAM_ECHO_PORT=" + String(echo) + "\n");
  Object.assign(process.env, {
    TGAM_ENV: "development",
    TGAM_FIXTURE: "multi-user",
    TGAM_ECHO_PORT: String(echo),
    TGAM_OAUTH_PASSWORD: oauth,
  });
  const fixture = "./desktop-echo.mjs";
  const { server } = (await import(fixture)) as {
    server: import("node:http").Server;
  };
  try {
    if (!server.listening) await once(server, "listening");
    stage = "guest loopback checks";
    const probe = async (port: number, path: string) => {
      const reply = await fetch("http://127.0.0.1:" + String(port) + path, {
        signal: AbortSignal.timeout(20000),
        redirect: "error",
      });
      assert.equal(reply.status, 200);
      return (await reply.json()) as { executionHost?: string };
    };
    assert.equal((await probe(echo, "/echo")).executionHost, "windows");
    await probe(web, "/api/health");
    console.log("Windows loopback checks passed.");
    for (const mode of [
      undefined,
      "test",
      "assisted",
      "observer",
      "limits",
      "original",
    ]) {
      cancel.signal.throwIfAborted();
      stage = mode ? "MCP " + mode : "WebView2 with OAuth and visualization";
      console.log("Checking Windows", stage);
      await smoke(mode);
      console.log("Passed Windows", stage);
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
} catch (error) {
  // Child output may contain disposable credentials and callback URLs.
  const code =
    error instanceof Error && "code" in error ? String(error.code) : "UNKNOWN";
  console.error(
    "Failed Windows",
    stage,
    /^[A-Z0-9_]+$/.test(code) ? code : "UNKNOWN",
    error instanceof Error
      ? error.stack?.match(/run\.ts:[0-9]+:[0-9]+/)?.[0]
      : "",
  );
  process.exitCode = 1;
}
