import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { smoke } from "./smoke-ui.mjs";
import { readEnvironment } from "./lib/config.mjs";
const config = await readEnvironment(".env");
if (config.TGAM_ENV !== "development" || config.TGAM_FIXTURE !== "multi-user")
  throw Error("Requires multi-user development stack.");
const url = "http://127.0.0.1:" + config.WEB_PORT;
const password = execFileSync(
  "docker",
  ["compose", "exec", "-T", "api", "cat", "/var/lib/tgam/fixture-users"],
  { encoding: "utf8" },
).match(/^alice (\S+)/m)?.[1];
if (!password) throw Error("No fixture account");
const profile = await mkdtemp(path.join(tmpdir(), "tgam-"));
const child = spawn(
  process.env.CHROMIUM ?? "chromium",
  [
    "--headless",
    "--disable-gpu",
    "--window-size=1360,860",
    "--remote-debugging-pipe",
    "--user-data-dir=" + profile,
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] },
);
let serial = 0,
  buffer = "",
  sessionId;
const pending = new Map();
child.stdio[4].setEncoding("utf8").on("data", (chunk) => {
  buffer += chunk;
  while (buffer.includes("\0")) {
    const pos = buffer.indexOf("\0");
    const msg = JSON.parse(buffer.slice(0, pos));
    buffer = buffer.slice(pos + 1);
    const cb = pending.get(msg.id);
    if (cb) {
      pending.delete(msg.id);
      cb(msg);
    }
  }
});
function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const timeout = setTimeout(
      () => reject(Error("Timed out " + method)),
      20000,
    );
    pending.set(id, (msg) => {
      clearTimeout(timeout);
      if (msg.error) reject(Error(msg.error.message));
      else resolve(msg.result);
    });
    child.stdio[3].write(
      JSON.stringify({ method, params, id, sessionId }) + "\0",
    );
  });
}
try {
  await once(child, "spawn");
  const { targetId } = await command("Target.createTarget", {
    url: "about:blank",
  });
  ({ sessionId } = await command("Target.attachToTarget", {
    targetId,
    flatten: true,
  }));
  await command("Page.enable");
  await command("Page.navigate", { url });
  let resume = false;
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 850));
    const { result, exceptionDetails } = await command("Runtime.evaluate", {
      expression:
        "(" +
        smoke.toString() +
        ")(" +
        JSON.stringify({ url, password, expected: "server", resume }) +
        ")",
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails)
      throw Error(
        exceptionDetails.exception?.description ?? "Browser smoke failed",
      );
    if (result.value === "pass") {
      console.log(
        "Browser QUERY, headers, environment, cancellation and timeout verified on server",
      );
      await command("Network.clearBrowserCookies");
      resume = true;
    } else if (result.value === "resumed") {
      console.log("Draft preserved through reauthentication");
      break;
    }
    if (i === 4) throw Error("Too many navigations");
  }
} finally {
  if (child.pid && child.exitCode === null) {
    child.kill();
    await once(child, "exit");
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
