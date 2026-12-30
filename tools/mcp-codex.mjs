// Exercise the installed Codex app server without an account or a model call.
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
const descriptor = process.argv[2];
if (!descriptor?.endsWith(".smoke/mcp-session.json"))
  throw Error("Use a disposable Desktop smoke profile.");
const home = await mkdtemp(join(tmpdir(), "tgam-codex-"));
const bin = resolve("apps/desktop/src-tauri/target/debug/tgam-mcp");
await writeFile(
  join(home, "config.toml"),
  "[mcp_servers.tgam]\ncommand = " +
    JSON.stringify(bin) +
    "\nargs = [" +
    JSON.stringify(descriptor) +
    "]\nrequired = true\n",
  { mode: 0o600 },
);
const cp = spawn("codex", ["app-server"], {
  env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: home },
  cwd: home,
  stdio: ["pipe", "pipe", "ignore"],
});
let serial = 0;
const pending = new Map();
const out = createInterface({ input: cp.stdout });
out.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method) return;
  pending.get(msg.id)?.(msg);
});
function rpc(method, params, notify = false) {
  const id = notify ? undefined : ++serial;
  cp.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params, id }) + "\n");
  if (notify) return;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error("Timed out: " + method)),
      30000,
    );
    pending.set(id, (msg) => {
      clearTimeout(timer);
      if (msg.error) reject(Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    });
  });
}
try {
  await rpc("initialize", {
    clientInfo: { name: "tgamsmoke", title: "TGAM smoke", version: "1.0.0" },
    capabilities: { experimentalApi: true },
  });
  rpc("initialized", {}, true);
  const { thread } = await rpc("thread/start", { cwd: home, ephemeral: true });
  const inventory = await rpc("mcpServerStatus/list", { threadId: thread.id });
  const server = inventory.data.find((x) => x.name === "tgam");
  assert.ok(server?.tools?.list_workspaces, "Tool discovery failed");
  const call = async (tool, args = {}) => {
    const reply = await rpc("mcpServer/tool/call", {
      threadId: thread.id,
      server: "tgam",
      tool,
      arguments: args,
    });
    assert.equal(reply.isError, false, reply.content[0]?.text?.slice(0, 160));
    return JSON.parse(reply.content[0].text);
  };
  const list = await call("list_workspaces");
  const workspace = list.find((w) => w.name === "Shared Workspace").id;
  const { items } = await call("list_items", {
    workspace,
    search: "Search inventory",
  });
  const configuration = await call("get_swagger_configuration", {
    workspace,
    id: items[0].id,
  });
  assert.equal(configuration.item.method, "QUERY");
  const check = await call("validate_swagger", { workspace, id: items[0].id });
  assert.equal(check.valid, false);
  const run = await call("send_request", {
    workspace,
    id: items[0].id,
    patch: { request: { body: '{"inStock":true}' } },
    skipScripts: true,
  });
  assert.equal(run.response.status, 200);
  assert.equal(JSON.parse(run.response.body).method, "QUERY");
  console.log(
    "Codex app server discovered",
    Object.keys(server.tools).length,
    "tools and ran native QUERY.",
  );
} finally {
  cp.stdin.end();
  cp.kill();
  await rm(home, { recursive: true, force: true });
}
