import { samples } from "./interchange-lab.mjs";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { smoke } from "./smoke-ui.mjs";
import { readEnvironment } from "./lib/config.mjs";
const envFile = process.env.TGAM_TEST_ENV ?? ".env";
const config = await readEnvironment(envFile);
if (config.TGAM_ENV !== "development" || config.TGAM_FIXTURE !== "multi-user")
  throw Error("Requires multi-user development stack.");
const origin = "http://127.0.0.1:" + config.WEB_PORT;
const url = origin + (config.TGAM_WEB_PREFIX ?? "/");
const password = execFileSync(
  "docker",
  [
    "compose",
    "--env-file",
    envFile,
    "exec",
    "-T",
    "api",
    "cat",
    "/var/lib/tgam/fixture-users",
  ],
  { encoding: "utf8" },
).match(/^alice (\S+)/m)?.[1];
if (!password) throw Error("No fixture account");
const profile = await mkdtemp(path.join(tmpdir(), "tgam-"));
const child = spawn(
  process.env.CHROMIUM ?? "chromium",
  [
    "--headless",
    "--disable-popup-blocking",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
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
function command(method, params = {}, session = sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const timeout = setTimeout(
      () => reject(Error("Timed out " + method)),
      method === "Runtime.evaluate" ? 120000 : 55000,
    );
    pending.set(id, (msg) => {
      clearTimeout(timeout);
      if (msg.error) reject(Error(msg.error.message));
      else resolve(msg.result);
    });
    child.stdio[3].write(
      JSON.stringify({ method, params, id, sessionId: session ?? undefined }) +
        "\0",
    );
  });
}
const seen = new Set();
let checking = false;
async function consent() {
  if (checking || !sessionId || !config.TGAM_OAUTH_PASSWORD) return;
  checking = true;
  try {
    const { targetInfos } = await command("Target.getTargets", {}, null);
    for (const tab of targetInfos) {
      const provider = "http://localhost:" + config.TGAM_CONSENT_PORT;
      const device = tab.url === provider + "/activate";
      if (
        (!device && !tab.url.startsWith(provider + "/authorize?")) ||
        seen.has(tab.targetId)
      )
        continue;
      const code = device
        ? (
            await command("Runtime.evaluate", {
              expression:
                "document.querySelector('.oauth strong')?.textContent",
              returnByValue: true,
            })
          ).result.value
        : "";
      if (device && !code) continue;
      const { sessionId: id } = await command(
        "Target.attachToTarget",
        { targetId: tab.targetId, flatten: true },
        null,
      );
      const { result } = await command(
        "Runtime.evaluate",
        {
          expression: `(()=>{const f=document.querySelector('form'); if(!f||location.origin!=="http://localhost:${config.TGAM_CONSENT_PORT}")return false;if(f.elements.code)f.elements.code.value=${JSON.stringify(code)};f.elements.username.value="olivia";f.elements.password.value=${JSON.stringify(config.TGAM_OAUTH_PASSWORD)};f.querySelector('button').click();return true})()`,
          returnByValue: true,
        },
        id,
      );
      if (result.value) {
        seen.add(tab.targetId);
        // Background tabs can suspend native dialog close events after consent.
        await command("Page.bringToFront");
      }
    }
  } finally {
    checking = false;
  }
}
const watch = setInterval(() => {
  void consent().catch(() => undefined);
}, 250);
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
        JSON.stringify({
          url: origin,
          password,
          lab: samples(config.TGAM_ECHO_PORT)["01-lab.tgam.json"],
          expected: "server",
          resume,
          oauth: config.TGAM_OAUTH_PASSWORD,
          consentPort: config.TGAM_CONSENT_PORT,
        }) +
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
        "Browser interchange, Swagger UI, scripts, QUERY, OAuth (when configured), headers, environment, cancellation and timeout verified on server",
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
  clearInterval(watch);
  // A distribution wrapper may own the child PID while Chromium holds the pipe.
  if (sessionId && child.exitCode === null && !child.signalCode)
    await command("Browser.close", {}, null).catch(() => undefined);
  if (child.pid && child.exitCode === null && !child.signalCode) {
    const exited = once(child, "exit");
    child.kill();
    await exited;
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
