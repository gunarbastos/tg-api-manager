import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { field, newItem } from "../../dist/api/common/api/rest.js";
const hook = (code) => ({ code, enabled: true, inheritance: {} });
export function run(pre, post = "", setup = () => {}, second, transmit) {
  const item = newItem("request", null, "Example");
  item.request.base = "{{base}}/products";
  item.request.method = "QUERY";
  item.settings.scripts = { pre: hook(pre), post: hook(post) };
  const root = newItem("workspace", null, "Home");
  root.id = "root";
  root.settings.variables = [field("base", "http://test")];
  const input = {
    id: "one",
    parents: [root],
    item,
    session: [],
    oauth: [],
    environment: null,
    personal: ["password"],
    verify: true,
    timeout: 30,
    location: "server",
  };
  setup(input);
  const end = {
    response: {
      status: 422,
      headers: [
        ["Set-Cookie", "hidden"],
        ["X-Test", "ok"],
      ],
      body: '{"id":42}',
      bytes: 9,
      elapsed: 8,
    },
    error: null,
  };
  const child = spawnSync("common/engine/target/release/tgam-script", [], {
    input:
      JSON.stringify(input) +
      "\n" +
      (transmit ? JSON.stringify({ transmit }) + "\n" : "") +
      JSON.stringify(end) +
      "\n" +
      (second ? JSON.stringify(second) + "\n" : ""),
    timeout: 6000,
    encoding: "utf8",
    env: { SECRET: "hidden" },
  });
  assert.equal(child.status, 0, String(child.error ?? child.stderr));
  return child.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}
