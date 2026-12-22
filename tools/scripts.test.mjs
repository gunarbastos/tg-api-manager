import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { field, newItem } from "../dist/api/common/api/rest.js";
import { mergeSession } from "../dist/api/common/api/scripts.js";
import {
  prepare,
  referencedTemporary,
} from "../dist/api/common/api/prepare.js";

const hook = (code, inheritance = {}) => ({ code, enabled: true, inheritance });
function run(pre, post = "", setup = () => {}, second) {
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

test("real guest edits QUERY, retains duplicate parameters, protects references and shares closures", () => {
  const [before, after] = run(
    `
  tgam.assert(tgam.variables.source("password")==="personal");
  tgam.assert(tgam.variables.get("password")===undefined);
  tgam.run.fn=()=>42;
  tgam.local.set("n",42);
  tgam.session.set("stored",{x:true});
  const r=tgam.request;
  r.path="/item/{{n}}";
  r.params.append("tag","a b");r.params.append("tag","c");r.params.set("bare",null);
  r.headers.set("X-Private","{{password}}");
  r.body.setJson({n:"{{n}}"},{resolve:false});
  r.auth.oauth("Test");
  `,
    `
  tgam.assert(tgam.request.headers.get("x-private")==="[redacted]");
  tgam.assert(tgam.response.headers.get("Set-Cookie")==="hidden");
  tgam.assert(tgam.response.json().id===tgam.run.fn());
  const copy=tgam.response.clone();copy.body="null";copy.headers.delete("X-Test");
  tgam.assert(tgam.response.headers.has("x-test") && tgam.response.json().id===42);
  tgam.test("wrong",()=>tgam.expect(tgam.response.ok).toBe(true));
  tgam.test("right",()=>tgam.expect(tgam.response.status).toBe(422));
  tgam.workspace.set("saved",42);
  `,
    (p) => {
      p.oauth = [{ name: "Test", id: "oauth" }];
    },
  );
  assert.equal(before.failure, undefined);
  assert.equal(before.auth.key, "oauth");
  const req = newItem("request");
  req.request = before.request;
  req.settings.headers = before.headers;
  const active = referencedTemporary(req, [], before.literal, before.temporary);
  assert.deepEqual(
    active.map((r) => r.key),
    ["n"],
  );
  const wire = prepare(
    req,
    [],
    before.shared,
    [field("password", "private"), ...active],
    before.literal,
  );
  assert.equal(wire.address, "http://test/item/42?tag=a%20b&tag=c&bare");
  assert.equal(wire.body, '{"n":"{{n}}"}');
  assert.equal(wire.method, "QUERY");
  assert.equal(after.failure, undefined);
  assert.deepEqual(
    after.events.map((e) => e.kind),
    ["fail", "pass", "done"],
  );
  assert.equal(after.changes[0].after.value, "42");
  assert.deepEqual(after.session, [["stored", { x: true }]]);
});

test("no host interfaces, no leaks between Sends, accurate error locations", () => {
  const [out] = run(`
    for(const k of ["fetch","window","document","process","Deno","require","WebSocket","setTimeout","__TAURI_INTERNALS__","std","os","WebAssembly"])
      tgam.assert(typeof globalThis[k]==="undefined",k);
    globalThis.leak=1;
    console.warn("before");
    throw Error("stop");`);
  assert.match(out.failure, /stop.*line 6/);
  assert.equal(out.events[0].kind, "warn");
  assert.equal(run("tgam.assert(!globalThis.leak)")[0].failure, undefined);
  assert.match(run("const invalid = ;")[0].failure, /SyntaxError.*line 1/);
  assert.match(
    run('tgam.resolve("{{password}}")')[0].failure,
    /Private variable/,
  );
  assert.match(run("", 'tgam.request.method="POST"')[1].failure, /read-only/);
});

test("guest rejects async work and bounds memory, recursion and console output", () => {
  for (const script of [
    "Promise.resolve().then(()=>1)",
    "return Promise.resolve(1)",
    "new Uint8Array(100000000)",
    "function f(){return 1+f()} f()",
  ])
    assert.ok(run(script)[0].failure, script);
  assert.equal(
    run('console.log("a".repeat(100000))')[0].events[0].message,
    "Output truncated",
  );
});

test("restore a suppressed ancestor independently by phase and read explicit scopes", () => {
  const [a, b] = run(
    'tgam.assert(tgam.collection.get("key")==="A" && tgam.variables.get("key")==="B")',
    "",
    (p) => {
      p.parents[0].settings.scripts = {
        pre: hook('console.log("root")'),
        post: hook('console.log("root")'),
      };
      const c = newItem("collection");
      c.id = "collection";
      c.settings.variables = [field("key", "A")];
      c.settings.scripts = {
        pre: hook("", { root: false }),
        post: hook("", { root: false }),
      };
      p.parents.push(c);
      p.item.settings.scripts.pre.inheritance.root = true;
      p.environment = newItem("environment");
      p.environment.settings.variables = [field("key", "B")];
    },
  );
  assert.equal(a.failure, undefined);
  assert.equal(a.events[0].message, "root");
  assert.deepEqual(b.events, []);
});

test("session conflicts compare touched keys only", () => {
  const original = [["one", 1]];
  assert.deepEqual(
    mergeSession(original, [["one", 2]], [...original, ["two", true]]),
    [
      ["one", 2],
      ["two", true],
    ],
  );
  assert.throws(() => mergeSession(original, [], [["one", 3]]), /changed/);
});

test("embedded Wasm has only the reviewed function imports", () => {
  const module = new WebAssembly.Module(
    readFileSync("dist/scripts/engine.wasm"),
  );
  const imports = WebAssembly.Module.imports(module);
  assert.ok(
    imports.every(
      (i) => i.module === "wasi_snapshot_preview1" && i.kind === "function",
    ),
  );
  assert.deepEqual(imports.map((i) => i.name).sort(), [
    "clock_time_get",
    "environ_get",
    "environ_sizes_get",
    "fd_close",
    "fd_fdstat_get",
    "fd_seek",
    "fd_write",
    "poll_oneoff",
    "proc_exit",
  ]);
});

test("temporary authentication, TLS and form edits preserve raw and disabled rows", () => {
  const [pre] = run(
    `
    const r=tgam.request;
    r.auth.bearer("bad");
    r.auth.reset();
    tgam.assert(r.auth.mode==="No Auth");
    r.auth.apiKey("X-Key", "{{password}}");
    r.headers.append("X-Tag","first");r.headers.append("x-tag","second");
    r.headers.disableAt(0);
    tgam.assert(r.headers.get("X-Tag")==="second");
    r.verifyTLS=false;r.timeout=2;
    r.body.setForm([["q","{{raw}}"],["q","a b"]],{resolve:false});
    r.body.form.setAt(1,"c d");
    r.params.append("ignore","{{unused}}");r.params.disable("ignore");
  `,
    "",
    (p) => {
      p.item.settings.auth.mode = "No Auth";
      p.session = [
        ["raw", "private"],
        ["unused", 42],
      ];
    },
  );
  assert.equal(pre.failure, undefined);
  const request = newItem("request");
  request.settings.headers = pre.headers;
  request.settings.auth = pre.auth;
  request.request = pre.request;
  assert.equal(pre.verify, false);
  assert.equal(pre.timeout, 2);
  assert.deepEqual(
    referencedTemporary(request, [], pre.literal, pre.temporary),
    [],
  );
  const wire = prepare(
    request,
    [],
    pre.shared,
    [field("password", "example")],
    pre.literal,
  );
  assert.equal(wire.body, "q=%7B%7Braw%7D%7D&q=c+d");
  assert.deepEqual(wire.headers, [
    ["x-tag", "second"],
    ["X-Key", "example"],
  ]);
});

test("explicit outcomes record once, preserve failures and continue the phase", () => {
  const [pre, post] = run(
    'tgam.test.pass("setup")',
    `
    tgam.test.pass("negative case", "422 expected");
    tgam.test.fail("schema", "missing name");
    tgam.test("validation", result => {
      result.fail("missing item");
      result.pass("cannot override failure");
    });
    tgam.test("explicit", ({pass})=>pass("accepted"));
    tgam.test("late error", result=>{result.pass();throw Error("still failed")});
    tgam.test("implicit", ()=>tgam.assert(true));
    tgam.session.set("continued",true);
  `,
  );
  assert.equal(pre.events[0].kind, "pass");
  assert.deepEqual(
    post.events.map((e) => e.kind),
    ["pass", "fail", "fail", "pass", "fail", "pass", "done"],
  );
  assert.equal(post.events[0].message, "negative case — 422 expected");
  assert.equal(post.events[1].message, "schema — missing name");
  assert.equal(post.events[2].message, "validation — missing item");
  assert.equal(post.events[3].message, "explicit — accepted");
  assert.match(post.events[4].message, /still failed/);
  assert.deepEqual(post.session, [["continued", true]]);
});

test("a request verdict is independent of HTTP status, tests and staged variables", () => {
  const [, pass] = run(
    "",
    `
    tgam.test.fail("an independent failure");
    tgam.request.pass("expected rejection");
    tgam.assert(tgam.response.status===422 && !tgam.response.ok);
    tgam.assert(tgam.request.outcome==="success");
 `,
  );
  assert.deepEqual(pass.verdict, {
    status: "success",
    reason: "expected rejection",
  });
  assert.equal(pass.retry, false);
  const [, fail] = run(
    "",
    'tgam.test.pass("named");tgam.request.fail("final");',
  );
  assert.deepEqual(fail.verdict, { status: "failure", reason: "final" });
  assert.equal(fail.events[0].kind, "pass");
  assert.match(run("tgam.request.retry()")[0].failure, /after Send/);
});

test("only one explicit retry, preserving the run and re-resolving staged variables", () => {
  const [pre, first, last] = run(
    `
   tgam.run.calls=0;
   tgam.request.headers.set("X-Token","{{token}}");
   tgam.local.set("token","expired");
 `,
    `
   tgam.assert(++tgam.run.calls===tgam.execution.attempt);
   if(tgam.execution.attempt===1) {
     tgam.assert(tgam.request.headers.get("X-Token")==="expired");
     tgam.local.set("token","new");
     tgam.environment.set("jwt","ey.123.token");
     return tgam.request.retry("expired");
   }
   tgam.assert(tgam.request.headers.get("X-Token")==="new");
   tgam.assert(!tgam.request.retry());
   tgam.request.fail("still rejected");
 `,
    (p) => {
      p.environment = newItem("environment");
      p.environment.id = "env";
    },
    { response: { status: 401, headers: [], body: "{}" }, error: null },
  );
  assert.equal(pre.failure, undefined);
  assert.equal(first.retry, true);
  assert.equal(last.retry, false);
  assert.deepEqual(last.verdict, {
    status: "failure",
    reason: "still rejected",
  });
  assert.equal(last.changes[0].after.value, "ey.123.token");
  assert.equal(last.changes[0].before, null);
  assert.equal(last.events[0].kind, "warn");
});

test("binary and multipart operations stay in the guest, typed bytes and truncation are explicit", () => {
  const [pre, post, again] = run(
    'tgam.request.body.multipart.addText("tag","v");tgam.request.body.multipart.update(0,{value:"two",contentType:"text/plain"})',
    'if(tgam.execution.attempt===1)return tgam.request.retry();tgam.assert(tgam.response.hex(0,3)==="00ff41");let blocked=false;try{tgam.response.json()}catch{blocked=true}tgam.assert(blocked)',
    undefined,
    {
      response: {
        headers: [],
        status: 200,
        body: "{}",
        raw: "AP9B",
        bytes: 8,
        truncated: true,
      },
      error: null,
    },
  );
  assert.equal(pre.request.payload.parts[0].value, "two");
  assert.equal(post.retry, true);
  assert.equal(again.failure, undefined);
  const [hex] = run('tgam.request.body.setHex("00 ff")');
  assert.equal(hex.request.payload.hex, "00ff");
});
