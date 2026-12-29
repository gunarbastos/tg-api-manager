import assert from "node:assert/strict";
import test from "node:test";
import { bundle, prepare } from "../dist/api/apps/api/src/package-builder.js";
import {
  packageCalls,
  requiredPackages,
} from "../dist/api/common/api/packages.js";
import { newItem } from "../dist/api/common/api/rest.js";
import { run } from "./lib/guest.mjs";

function module(code, deps = []) {
  return {
    descriptor: { main: "index.js" },
    files: new Map([["index.js", code]]),
    deps: new Map(deps),
  };
}
test("workspace packages include locked transitive modules without sharing script privileges", async () => {
  const source = await bundle(
    "demo",
    new Map([
      [
        "demo",
        module(
          'const add=require("leaf"); let count=0; module.exports={test: {add},next:()=>++count,env:()=>[typeof tgam,typeof process,typeof fetch,typeof secret]};',
          [["leaf", "leaf@1"]],
        ),
      ],
      ["leaf@1", module("module.exports=(a,b)=>a+b;")],
    ]),
  );
  const [pre, post] = run(
    'globalThis.secret=123; const d=tgam.package("demo"); tgam.assert(d.test.add(1,2)===3 && d.next()===1);tgam.assert(d.env().every(v=>v==="undefined"));',
    'tgam.assert(tgam.package("demo").next()===2)',
    (p) => (p.packages = { demo: source }),
  );
  assert.equal(pre.failure, undefined);
  assert.equal(post.failure, undefined);
});
test("unsupported native modules and non-exact package versions fail preparation", async () => {
  await assert.rejects(
    bundle(
      "bad",
      new Map([["bad", module('module.exports=require("node:fs")')]]),
    ),
    /Unavailable module/,
  );
  await assert.rejects(
    prepare({ manifest: { demo: { version: "^1.0.0", locked: true } } }),
    /exact version/,
  );
  await assert.rejects(
    prepare({ manifest: { "../local": { version: "1.0.0", locked: false } } }),
    /exact version/,
  );
  await assert.rejects(
    prepare({ manifest: {}, importing: true, lock: { extra: {} } }),
    /unrelated/,
  );
});
test("package detection follows inherited scripts and libraries in both phases", () => {
  const root = newItem("workspace", null, "root");
  root.id = "root";
  const item = newItem("request", null, "example");
  const hook = (code, enabled = true) => ({ code, enabled, inheritance: {} });
  root.settings.scripts = {
    pre: hook('tgam.package("inherited")'),
    post: hook('tgam.package("disabled")', false),
  };
  item.settings.scripts = {
    post: hook('tgam.library("math"); tgam.package("post")'),
  };
  root.settings.libraries = [
    { name: "math", code: 'tgam.package("indirect")' },
  ];
  assert.deepEqual(requiredPackages({ parents: [root], item }).sort(), [
    "indirect",
    "inherited",
    "post",
  ]);
  assert.deepEqual(
    packageCalls('// tgam.package("unused")\n "tgam.package()"'),
    [],
  );
  item.settings.scripts.post.code = "tgam.package(name)";
  assert.equal(requiredPackages({ parents: [root], item }), null);
});
test("visualization templates and data travel unchanged as typed script results", () => {
  const [pre, post] = run(
    'tgam.result.visualize("pre","<p>{{id}}</p>",{id:"001"})',
    'tgam.result.visualize("post","{{name}}",{name:"ok"})',
  );
  assert.deepEqual(pre.events[0].result, {
    type: "visualize",
    template: "<p>{{id}}</p>",
    data: { id: "001" },
  });
  assert.equal(post.events[0].result.data.name, "ok");
});

import { ConsoleLog } from "../apps/web/src/console-log.ts";
test("console storage is scoped and opt-in, omits result payloads and honors retention and size", () => {
  const data = new Map();
  const storage = {
    getItem: (k) => data.get(k),
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  };
  const log = new ConsoleLog("user/workspace", storage);
  const emit = (message) =>
    log.record("send", "id", "name", "dev", {
      source: "parent",
      kind: "result",
      message,
      phase: "post",
      result: { type: "text", value: "private" },
    });
  emit("first");
  assert.equal(data.size, 0);
  log.configure({ persist: true, days: 1, kib: 1 });
  assert.equal(new ConsoleLog("other/workspace", storage).rows.length, 0);
  assert.equal(
    new ConsoleLog("user/workspace", storage).rows[0].message,
    "first",
  );
  assert.equal(data.get("user/workspace").includes("private"), false);
  for (let i = 0; i < 20; i++) emit(String(i));
  assert.equal(log.rows.at(-1).message, "19");
  assert.ok(log.rows.length < 20);
  for (const row of log.rows) row.at -= 86400001;
  log.prune();
  assert.equal(log.rows.length, 0);
  emit("example");
  log.clear();
  assert.equal(new ConsoleLog("user/workspace", storage).rows.length, 0);
  log.configure({ persist: false, days: 1, kib: 1 });
  assert.equal(data.size, 0);
});

import { checkBundle } from "../dist/api/apps/api/src/packages.js";
test("package preparation rejects unavailable initialization APIs before activation", async () => {
  await checkBundle("demo", "var TGAM_PACKAGE={test:()=>true}");
  await assert.rejects(
    checkBundle("bad", "var TGAM_PACKAGE=window.location"),
    /missing runtime API/,
  );
});

test("original console output remains independent from persistence and export after reopening", () => {
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k),
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  const log = new ConsoleLog("log", storage);
  const raw = {
    message: "original-value",
    kind: "log",
    phase: "post",
    source: "send",
  };
  const masked = { ...raw, message: "[redacted]" };
  log.record("send", "request", "test", null, raw, masked, raw);
  log.configure({ persist: true, days: 1, kib: 2 });
  assert.equal(store.get("log").includes("original-value"), false);
  assert.equal(log.output(log.rows, true)[0].message, raw.message);
  log.configure({ ...log.options, original: true });
  const restored = new ConsoleLog("log", storage);
  assert.equal(restored.output(restored.rows)[0].message, masked.message);
  assert.equal(restored.output(restored.rows, true)[0].message, raw.message);
  restored.configure({ ...restored.options, original: false });
  assert.equal(store.get("log").includes("original-value"), false);
});
