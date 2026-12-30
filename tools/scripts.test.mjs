import { createHash } from "node:crypto";
import { scriptWorkers } from "../dist/api/apps/api/src/scripts.js";
import { scriptClock } from "../dist/api/apps/api/src/script-clock.js";
import { run } from "./lib/guest.mjs";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { field, newItem } from "../dist/api/common/api/rest.js";
import { mergeSession } from "../dist/api/common/api/scripts.js";
import {
  prepare,
  referencedTemporary,
} from "../dist/api/common/api/prepare.js";

const hook = (code, inheritance = {}) => ({ code, enabled: true, inheritance });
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
    for(const k of ["fetch","window","document","process","Deno","require","WebSocket","__TAURI_INTERNALS__","std","os","WebAssembly"])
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

test("guest rejects orphaned work and bounds memory, recursion and console output", () => {
  for (const script of [
    "Promise.reject(Error())",
    "return new Promise(()=>{})",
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
      (i) =>
        i.module ===
          (["next_tick", "exchange", "receive", "wait_ms"].includes(i.name)
            ? "tgam"
            : "wasi_snapshot_preview1") && i.kind === "function",
    ),
  );
  assert.deepEqual(imports.map((i) => i.name).sort(), [
    "clock_time_get",
    "environ_get",
    "environ_sizes_get",
    "exchange",
    "fd_close",
    "fd_fdstat_get",
    "fd_seek",
    "fd_write",
    "next_tick",
    "poll_oneoff",
    "proc_exit",
    "random_get",
    "receive",
    "wait_ms",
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

test("zero and extended script retry limits change the accepted attempts", () => {
  const code = "tgam.request.retry()";
  const [, disabled] = run("", code, (p) => {
    p.retries = 0;
  });
  assert.equal(disabled.retry, false);
  const [, first, second] = run(
    "",
    code,
    (p) => {
      p.retries = 2;
    },
    { response: { status: 401, headers: [], body: "{}" }, error: null },
  );
  assert.equal(first.retry, true);
  assert.equal(second.retry, true);
});
test("default of one explicit retry, preserving the run and re-resolving staged variables", () => {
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

test("existing scripts read and update a variable across conversion", () => {
  for (const secure of [false, true]) {
    const [pre, post] = run(
      'tgam.assert(tgam.variables.get("sample")==="before");tgam.workspace.set("sample","after");',
      'tgam.assert(tgam.workspace.get("sample")==="after");',
      (p) => {
        p.parents[0].settings.variables.push({
          ...field("sample", "before"),
          secure,
        });
      },
    );
    assert.equal(pre.failure, undefined);
    assert.equal(post.failure, undefined);
    assert.equal(post.changes[0].after.secure, secure);
    assert.equal(post.changes[0].after.value, "after");
  }
});

test("source identity distinguishes same-name ancestors and test counts reset on each hook and retry", () => {
  const [pre, first, last] = run(
    `
 tgam.assert(tgam.execution.source.kind==="request");
 tgam.assert(tgam.execution.source.id===null);
 tgam.assert(tgam.execution.source.path.map(s=>s.name).join("/")==="Home/Same/Same/Example");
 tgam.assert(tgam.request.description==="**sample**");
 tgam.assert(tgam.execution.testCount===0);
 tgam.test("count",()=>tgam.assert(tgam.execution.testCount===1));
 tgam.test.skip("later","no data");
 tgam.test.pass("direct");
 tgam.assert(tgam.execution.testCount===3);
 `,
    `
 tgam.assert(tgam.execution.testCount===0);
 tgam.test.skip("retry check");
 tgam.assert(tgam.execution.testCount===1);
 if(tgam.execution.attempt===1)tgam.request.retry();
 `,
    (p) => {
      p.item.description = "**sample**";
      for (const id of ["a", "b"]) {
        const folder = newItem("folder", null, "Same");
        folder.id = id;
        folder.settings.scripts = {
          pre: hook(`
  const loc=tgam.execution.source;
  tgam.assert(loc.id==="${id}" && loc.kind==="folder" && loc.path.at(-1).id===loc.id);
  tgam.assert(tgam.execution.request==="Example" && tgam.execution.testCount===0);
  tgam.test.pass("start");`),
        };
        p.parents.push(folder);
      }
    },
    {
      response: { status: 200, headers: [], body: "", bytes: 0, elapsed: 3 },
      error: null,
    },
  );
  for (const out of [pre, first, last]) {
    assert.equal(out.failure, undefined);
    assert.equal(out.events.filter((e) => e.kind === "skipped").length, 1);
    assert.ok(!out.events.some((e) => e.kind === "fail"));
  }
  assert.deepEqual(
    pre.events.filter((e) => e.message === "start").map((e) => e.sourceId),
    ["a", "b"],
  );
  assert.equal(first.retry, true);
  assert.equal(last.verdict.status, "success");
});

test("request skip stops nested callbacks and the rest of the chain, respecting rollback", () => {
  for (const rollback of [false, true]) {
    const [out] = run('throw Error("unexpected child")', "", (p) => {
      p.session = [["saved", "before"]];
      p.parents[0].settings.scripts = {
        pre: hook(`
    tgam.session.set("saved","after");
    tgam.workspace.set("remember",true);
    console.log("before");
    tgam.test.pass("completed");
    tgam.test("inside",()=>{
     try{tgam.request.skip("condition",{rollback:${rollback}})}
     catch {throw Error("caught")}
    });
    throw Error("continued");`),
      };
    });
    assert.deepEqual(out.skipped, { reason: "condition", rollback });
    assert.equal(out.failure, undefined);
    assert.deepEqual(out.session, [["saved", rollback ? "before" : "after"]]);
    assert.equal(out.changes.length, rollback ? 0 : 1);
    assert.deepEqual(
      out.events.map((e) => e.message),
      ["before", "completed"],
    );
  }
  assert.match(run("", "tgam.request.skip()")[1].failure, /read-only/);
  assert.match(
    run('tgam.request.skip("",{rollback:42})')[0].failure,
    /boolean/,
  );
});

test("indexed edits preserve neighboring raw values, metadata and disabled rows", () => {
  const [pre] = run(
    `
 const r=tgam.request;
 r.url="https://example.test/p?a=x+y&a=%2f&bare";
 r.params.insert(1,"other",null);
 r.params.move(2,0);
 r.params.renameAt(3,"empty");
 r.headers.insert(0,"X-Test","new");
 r.headers.renameAt(1,"X-A");
 r.headers.move(1,0);
 r.body.form.insert(0,"a","one");
 r.body.form.insert(1,"a","two");
 r.body.form.move(1,0);
 `,
    "",
    (p) => {
      p.item.settings.headers.push({
        ...field("X-Old", "keep"),
        enabled: false,
        description: "note",
      });
    },
  );
  assert.equal(pre.failure, undefined);
  assert.equal(pre.request.params[0].raw, "a=%2f");
  assert.equal(pre.request.params[1].raw, "a=x+y");
  assert.equal(pre.request.params[3].bare, true);
  assert.equal(pre.headers[0].description, "note");
  assert.equal(pre.headers[0].enabled, false);
  assert.equal(pre.request.form[0].value, "two");
  assert.match(
    run('tgam.request.params.insert(-1,"a","x")')[0].failure,
    /index/,
  );
  assert.match(
    run("", "tgam.request.params.move(0,1)")[1].failure,
    /read-only/,
  );
});

test("JSONP extracts callback and data without evaluating either", () => {
  const [, post] = run(
    "",
    `
 const r=tgam.response.clone();
 r.body='  app . $receive ( {"ok":true,"v":")"} ) ; ';
 const parsed=r.jsonp();
 tgam.assert(parsed.callback==="app.$receive" && parsed.data.ok && parsed.data.v===")");
 for(const s of ["f(1,2)", "f(1); other()", "f(globalThis.ran=true)", "/*x*/alert(1)","f({bad})"]){
   r.body=s;
   let failed=false;
   try{r.jsonp()}catch{failed=true}
   tgam.assert(failed && !globalThis.ran,s);
 }
 `,
  );
  assert.equal(post.failure, undefined);
});

test("custom lookup order, nested single-pass resolution and private references", () => {
  const [out] = run(
    `
 tgam.session.set("region","session");
 tgam.local.set("region","local");
 const order=["environment","workspace"];
 tgam.assert(tgam.variables.get("region",order)==="west");
 tgam.assert(tgam.variables.get("region",["workspace"])==="root");
 tgam.assert(tgam.variables.get("region")==="local");
 tgam.assert(tgam.variables.source("password")==="personal");
 const data={x:["{{region}}",10,null],y:"{{missing}}",z:"{{password}}"};
 const resolved=tgam.resolve(data,{preserveUnresolved:true});
 tgam.assert(data.x[0]==="{{region}}" && resolved.x[0]==="local");
 tgam.assert(resolved.y==="{{missing}}" && resolved.z==="{{password}}");
 tgam.assert(tgam.resolve(data.x,{scopes:order})[0]==="west");
 tgam.assert(tgam.resolve("{{nested}}")==="{{region}}");
 `,
    "",
    (p) => {
      p.environment = newItem("environment", null, "Test");
      p.environment.id = "other";
      p.environment.settings.variables = [field("region", "west")];
      p.parents[0].settings.variables.push(
        field("region", "root"),
        field("nested", "{{region}}"),
        field("password", "default"),
      );
    },
  );
  assert.equal(out.failure, undefined);
  assert.match(
    run('tgam.resolve("{{bad}}",{scopes:["bogus"]})')[0].failure,
    /Unknown variable scope/,
  );
  assert.match(
    run('tgam.resolve({token:["{{password}}"]})')[0].failure,
    /Private variable/,
  );
});

test("bulk variable changes and history isolate snapshots and distinguish net from transient edits", () => {
  const [pre, post] = run(
    `
 const w=tgam.workspace;
 w.setMany({token:"new",id:"001"});
 w.disableMany(["token","id"]);
 tgam.assert(!w.has("token"));
 w.enableMany(["token","id"]);
 tgam.assert(w.toObject().id==="001");
 w.deleteMany(["id"]);
 tgam.local.setMany({sample:{a:2},n:0});
 tgam.local.toObject().sample.a=10;
 tgam.assert(tgam.local.get("sample").a===2);
 tgam.local.clear();
 tgam.assert(tgam.variables.changes().length===1);
 tgam.assert(tgam.variables.history().some(x=>x.operation==="disable"));
 tgam.variables.history()[0].after.value="wrong";
 `,
    `
 const changes=tgam.variables.changes();
 tgam.assert(changes[0].key==="token"&&changes[0].after.value==="new");
 tgam.assert(tgam.variables.history()[0].after.value==="new");
 tgam.workspace.set("token","old");
 tgam.assert(tgam.variables.changes().length===0);
 tgam.assert(tgam.variables.history().at(-1).phase==="post");
 `,
    (p) =>
      p.parents[0].settings.variables.push({
        ...field("token", "old"),
        secure: true,
      }),
  );
  assert.equal(pre.failure, undefined);
  assert.equal(pre.changes[0].after.secure, true);
  assert.equal(post.failure, undefined);
  assert.deepEqual(post.changes, []);
});

test("URL components preserve raw query spelling, duplicate path bindings and template resolution", () => {
  const [before, after] = run(
    String.raw`
    const r=tgam.request;
    r.url="http://user:pw@[::1]:81/a//{id}/{id}/{raw}/?foo=one+two&foo=%2f#old";
    tgam.assert(r.hostname==="[::1]" && r.port==="81" && r.protocol==="http");
    r.protocol="https"; r.hostname="api.local"; r.port="";
    r.fragment="new"; r.setSegment(0,"a/b");
    tgam.assert(r.segments[1]==="" && r.pathParams.has("id"));
    r.pathParams.set("id","{{value}}"); r.pathParams.set("raw","a/b",{encode:false});
    tgam.local.set("value","c/d");
    r.pathParams.unset("id");
    tgam.assert(r.pathParams.get("id")===undefined);
    r.pathParams.set("id","{{value}}");
  `,
    `
    const r=tgam.request;
    tgam.assert(r.pathParams.get("id")==="c/d" && r.fragment==="new");
    tgam.assert(r.url==="https://user:pw@api.local/a%2Fb//c%2Fd/c%2Fd/a/b/?foo=one+two&foo=%2f#new",r.url);
  `,
  );
  assert.equal(before.failure, undefined);
  assert.equal(after.failure, undefined);
  assert.match(run("tgam.request.hostname='x'")[0].failure, /authority/);
  assert.match(
    run("", "tgam.request.pathParams.unset('id')")[1].failure,
    /read-only/,
  );
});

test("cookie edits target one enabled occurrence and preserve malformed neighbors", () => {
  const [pre, post] = run(
    `
    const {headers:h,cookies:c}=tgam.request;
    h.append("Cookie","bad; id=a=b; id=a; other=three");
    h.append("cookie","id=b");
    tgam.assert(c.get("id")==="a=b" && c.get("id",2)==="b");
    c.set("id","new",1); c.delete("id",2); c.append("tag","t");
    tgam.assert(h.getAll("cookie").length===1);
    tgam.assert(h.get("Cookie")==="bad; id=a=b; id=new; other=three; tag=t");
    tgam.assert(c.entries()[0].raw==="bad");
  `,
    `
    tgam.assert(tgam.response.cookies()[0].raw==="hidden");
    const copy=tgam.response.clone();
    copy.headers.set("Set-Cookie","id=one==; Path=/; Expires=Thu, 01 Jan 2099 00:00:00 GMT; Secure; Other");
    copy.headers.append("Set-Cookie","id=two; Path=/two; SameSite=Lax; HttpOnly");
    const [a,b]=copy.cookies();
    tgam.assert(a.value==="one==" && a.attributes[1].value.includes(","));
    tgam.assert(a.attributes[2].name==="Secure" && a.attributes[2].value===undefined);
    tgam.assert(b.name==="id" && b.attributes[0].value==="/two");
  `,
  );
  assert.equal(pre.failure, undefined);
  assert.equal(post.failure, undefined);
  assert.match(
    run("", 'tgam.request.cookies.set("id","b")')[1].failure,
    /read-only/,
  );
});

test("media detection and download names stay independent from declared headers", () => {
  const [, post, last] = run(
    "",
    `
    const r=tgam.response;
    if(tgam.execution.attempt===1) {
      tgam.assert(r.media().format==="json" && !r.disposition().filename);
      tgam.request.retry();
    } else {
      const m=r.media(),d=r.disposition();
      tgam.assert(m.format==="png" && m.mime==="application/problem+json" && m.charset==="utf-8" && m.suffix==="json");
      tgam.assert(d.filename==="a;b.txt" && d.decoded==="résumé.exe" && d.suggested==="résumé.exe.bin");
      const copy=r.clone();
      copy.headers.set("Content-Disposition","custom; filename=test.txt; filename*=UTF-8''%zz");
      tgam.assert(copy.disposition().suggested==="test.txt");
    }
  `,
    undefined,
    {
      response: {
        status: 200,
        headers: [
          ["Content-Type", "application/problem+json; charset=utf-8"],
          [
            "Content-Disposition",
            `inline; filename="a;b.txt"; filename*=UTF-8'fr'r%C3%A9sum%C3%A9.exe`,
          ],
        ],
        raw: "iVBORw0KGgo=",
        body: "",
        bytes: 8,
        elapsed: 1,
      },
      error: null,
    },
  );
  assert.equal(post.failure, undefined);
  assert.equal(last.failure, undefined);
});

test("on-demand UUID versions and UTF-8 names round-trip across attempts", () => {
  const [pre, post, retry] = run(
    `
    const uuid=tgam.uuid, dns="6ba7b810-9dad-11d1-80b4-00c04fd430c8";
    tgam.assert(uuid(3,dns,"www.widgets.com")==="3d813cbb-47fb-32ba-91df-831e1593ac29");
    tgam.assert(uuid(5,dns,"www.widgets.com")==="21f7f8de-8051-5b89-8680-0195ef798b6a");
    for(const v of [1,3,4,5,6,7]){
      const id=uuid(v,dns,"🍎".repeat(100));
      tgam.assert(uuid.validate(id) && uuid.version(id)===v && uuid.stringify(uuid.parse(id))===id);
      if(v===3||v===5)tgam.session.set("v"+v,id);
    }
    tgam.run.ids=new Set(Array.from({length:50},()=>uuid()));
  `,
    `
    const id=tgam.uuid();
    tgam.assert(tgam.uuid.version(id)===4);
    tgam.run.ids.add(id);
    tgam.assert(tgam.run.ids.size===50+tgam.execution.attempt);
    if(tgam.execution.attempt===1)tgam.request.retry();
  `,
    undefined,
    { response: null, error: { message: "example" } },
  );
  for (const out of [pre, post, retry]) assert.equal(out.failure, undefined);
  for (const [key, id] of pre.session) {
    const bytes = createHash(key === "v3" ? "md5" : "sha1")
      .update(Buffer.from("6ba7b8109dad11d180b400c04fd430c8", "hex"))
      .update("🍎".repeat(100))
      .digest();
    bytes[6] = (bytes[6] & 15) | (Number(key[1]) << 4);
    bytes[8] = (bytes[8] & 63) | 128;
    assert.equal(id.replaceAll("-", ""), bytes.subarray(0, 16).toString("hex"));
  }
});

test("UTF-8 decoding streams split BOMs, codepoints and malformed input", () => {
  const [pre] = run(`
    const u=tgam.utf8, bytes=u.encode("\ufeffø東京🌊"),d=u.decoder();
    let result="";
    for(const b of bytes)result+=d.decode(Uint8Array.of(b),{stream:true});
    tgam.assert(result+d.decode()==="ø東京🌊");
    tgam.assert(u.decode(bytes,{ignoreBOM:true})==="\ufeffø東京🌊");
    tgam.assert(u.decode(Uint8Array.of(0xe2,0x80))==="�");
    tgam.assert(u.decode(Uint8Array.of(0xed,0xa0,0x80,65))==="���A");
    const strict=u.decoder({fatal:true});
    strict.decode(Uint8Array.of(0xf0,0x9f),{stream:true});
    let failed=false;
    try{strict.decode()}catch{failed=true}
    tgam.assert(failed);
  `);
  assert.equal(pre.failure, undefined);
});

test("Snowflake sequence rolls over only with time and reports rollback", () => {
  let time = 100;
  const tick = scriptClock(() => time);
  for (let n = 0n; n < 4096n; n++) assert.equal(tick(), 409600n + n);
  assert.equal(tick(), null);
  time--;
  assert.equal(tick(), -1n);
  time += 2;
  assert.equal(tick(), 413696n);
});

test("concurrent workers share Snowflake allocation and preserve decimal precision", async () => {
  const pool = scriptWorkers();
  async function send() {
    const item = newItem("request", null, "IDs");
    const id = crypto.randomUUID();
    item.settings.scripts = { post: hook("") };
    item.settings.scripts.pre = hook(`
      const ids=Array.from({length:48},()=>tgam.snowflake({node:19}));
      tgam.session.set("ids",JSON.parse(JSON.stringify(ids)));
      tgam.request.skip();
    `);
    const out = await pool.phase(
      "session",
      "workspace",
      {
        id,
        seconds: 5,
        start: {
          id,
          item,
          parents: [newItem("workspace", null, "root")],
          session: [],
          personal: [],
          oauth: [],
          environment: null,
          verify: true,
          timeout: 30,
        },
      },
      new AbortController().signal,
    );
    assert.equal(out.failure, undefined);
    const ids = out.session[0][1];
    for (const [i, value] of ids.entries()) {
      assert.equal(typeof value, "string");
      assert.ok(BigInt(value) > BigInt(Number.MAX_SAFE_INTEGER));
      assert.equal((BigInt(value) >> 12n) & 1023n, 19n);
      if (i) assert.ok(BigInt(value) > BigInt(ids[i - 1]));
    }
    return ids;
  }
  try {
    const ids = (await Promise.all([send(), send(), send()])).flat();
    assert.equal(new Set(ids).size, 144);
  } finally {
    pool.clear();
  }
});

test("built-in data helpers query, merge and group JSON without prototype or code evaluation", () => {
  const [out] = run(`
    const {get,merge,groupBy,query}=tgam.data;
    const input={limit:10,rows:[{a:"x",v:7},{a:"x",v:12},{a:"__proto__",v:13,ignore:false}]};
    tgam.expect(query(input,"$.rows[?(@.v >= $.limit && !@.ignore)].v")).toDeepEqual([12]);
    tgam.expect(query(input,"$.rows[?@.a == 'x'].v")).toDeepEqual([7,12]);
    tgam.expect(query(input,"$..v")).toDeepEqual([7,12,13]);
    tgam.expect(query(input,"$['rows'][::-1].v")).toDeepEqual([13,12,7]);
    tgam.expect(query(input,"$.rows[0,-1]['v','a']")).toDeepEqual([7,"x",13,"__proto__"]);
    tgam.assert(get(input,"rows.1.v")===12 && get(input,["rows",0,"v"])===7);
    tgam.assert(get(input,"toString","missing")==="missing");
    const groups=groupBy(input.rows,"a");
    tgam.assert(groups.x.length===2 && groups.__proto__[0].v===13);
    const merged=merge({deep:{x:1},rows:[0,1]},{deep:{a:2},rows:[3]},JSON.parse('{"__proto__":{"polluted":true}}'));
    tgam.expect(merged.deep).toDeepEqual({x:1,a:2});
    tgam.assert(!({}).polluted && merged.__proto__.polluted && merged.rows.length===1);
    let caught=false;
    try{query(input,'$.rows[?(@.v > (tgam.run.sideEffect=true))]')}catch{caught=true}
    tgam.assert(caught && !tgam.run.sideEffect);
  `);
  assert.equal(out.failure, undefined);
});

test("microtasks, timers and async tests settle before the next source and phase", () => {
  const [pre, post] = run(
    `
    tgam.assert(tgam.run.ready && tgam.run.order==="ab",tgam.run.order);
    const id=setImmediate(()=>{throw Error("cancelled")});
    clearImmediate(id);
    const timeout=setTimeout(()=>{throw Error("cancelled")},25);
    clearTimeout(timeout);
    let count=0;
    const interval=setInterval(()=>{if(++count===2){clearInterval(interval);tgam.run.count=count}},1);
    await tgam.test("async pass",async()=>{await tgam.sleep(2); tgam.assert(true)});
    tgam.test("async fail",async()=>{await Promise.resolve();throw Error("rejected test")});
    tgam.run.results=await Promise.all([Promise.resolve(42),new Promise(resolve=>setTimeout(resolve,1,"ok"))]);
  `,
    `
    tgam.assert(tgam.run.count===2);
    tgam.expect(tgam.run.results).toDeepEqual([42,"ok"]);
    await tgam.sleep(1);
    tgam.test("post", async()=>await Promise.resolve());
  `,
    (p) => {
      p.parents[0].settings.scripts = {
        pre: hook(`
      tgam.run.order="";
      setImmediate(()=>{tgam.run.order+="b"});
      Promise.resolve().then(()=>{tgam.run.order+="a"});
      setTimeout(async()=>{await tgam.sleep(1); tgam.run.ready=true;},1);
    `),
      };
    },
  );
  assert.equal(pre.failure, undefined);
  assert.equal(post.failure, undefined);
  assert.deepEqual(
    pre.events.map((e) => e.kind),
    ["done", "pass", "fail", "done"],
  );
  assert.match(pre.events[2].message, /rejected test/);
  assert.equal(post.events[0].kind, "pass");
});

test("async skip, exceptions and unhandled rejections preserve normal phase semantics", () => {
  for (const code of [
    'await tgam.sleep(1); tgam.request.skip("later")',
    'setImmediate(()=>tgam.request.skip("later"))',
    'Promise.resolve().then(()=>tgam.request.skip("later"))',
  ]) {
    const [out] = run(code);
    assert.equal(out.skipped?.reason, "later", out.failure);
  }
  for (const code of [
    'await tgam.sleep(1); throw Error("boom")',
    'setTimeout(()=>{throw Error("boom")},1)',
    'Promise.resolve().then(()=>{throw Error("boom")})',
  ])
    assert.match(run(code)[0].failure, /boom/);
  assert.equal(
    run('Promise.reject(Error("caught")).catch(()=>{})')[0].failure,
    undefined,
  );
});

test("cancelling a pending timer disposes the worker", async () => {
  const pool = scriptWorkers(),
    controller = new AbortController(),
    id = crypto.randomUUID();
  const item = newItem("request", null, "wait");
  item.settings.scripts = {
    pre: hook("await tgam.sleep(20000)"),
    post: hook(""),
  };
  const job = pool.phase(
    "s",
    "w",
    {
      id,
      seconds: 61,
      start: {
        id,
        item,
        parents: [],
        session: [],
        personal: [],
        oauth: [],
        environment: null,
        verify: true,
        timeout: 30,
      },
    },
    controller.signal,
  );
  setTimeout(() => controller.abort(), 150);
  await assert.rejects(job, /cancelled/);
  assert.throws(() => pool.reserve("s", "w", id), /expired/);
});

test("response IDs identify each redirect and retry independently of server wording", () => {
  const [, one, two] = run(
    "",
    `
    const r=tgam.response, info=r.statusInfo();
    if(tgam.execution.attempt===1){
      tgam.assert(info.code===422 && info.received===undefined && info.name==="Unprocessable Content");
      tgam.assert(r.id==="one.1.0" && r.responses[0].requestId==="saved");
      tgam.request.retry();
    }else{
      tgam.assert(info.name==="Not Found" && info.received==="User Not Found" && info.category==="client error");
      tgam.assert(r.id==="one.2.2" && r.responses[1].id==="one.2.1" && r.responses[0].status===307);
      const copy=r.clone(); copy.status=599;
      tgam.assert(copy.statusInfo().name===undefined && copy.statusInfo().category==="server error");
    }
  `,
    (p) => {
      p.item.id = "saved";
    },
    {
      response: {
        status: 404,
        statusText: "User Not Found",
        headers: [],
        redirectStatuses: [307, 301, 404],
        body: "",
        elapsed: 5,
        bytes: 0,
      },
      error: null,
    },
  );
  assert.equal(one.failure, undefined);
  assert.equal(two.failure, undefined);
});

test("script libraries are lazy, nearest first, explicitly selectable and cached for one Send", () => {
  for (let send = 0; send < 2; send++) {
    const [pre, post] = run(
      `
      const local=tgam.library("format");
      tgam.assert(local===tgam.library("format","collection"));
      tgam.assert(local!==tgam.library("format","root"));
      tgam.assert(new local.Value().n===10);
      tgam.assert(await local.run()==="root:local");
      tgam.assert(tgam.run.initializations===1);
      tgam.run.module=local;
    `,
      `
      tgam.assert(tgam.library("format")===tgam.run.module);
      tgam.assert(tgam.run.initializations===1);
      tgam.assert(await tgam.run.module.run()==="root:local");
    `,
      (p) => {
        p.parents[0].settings.libraries = [
          { name: "format", code: 'exports.prefix="root:"' },
          { name: "unused", code: 'throw Error("must never run")' },
        ];
        const collection = newItem("collection", null, "scope");
        collection.id = "collection-id";
        collection.settings.libraries = [
          {
            name: "format",
            code: `
        const root=tgam.library("format","workspace");
        tgam.run.initializations=(tgam.run.initializations??0)+1;
        exports.Value=class { n=10 };
        exports.run=async()=>{await tgam.sleep(1);return root.prefix+"local"};
      `,
          },
        ];
        p.parents.push(collection);
      },
    );
    assert.equal(pre.failure, undefined);
    assert.equal(post.failure, undefined);
  }
  assert.match(
    run('tgam.library("missing")')[0].failure,
    /Unknown script library/,
  );
  assert.match(
    run('tgam.library("one")', "", (p) => {
      p.parents[0].settings.libraries = [
        { name: "one", code: 'tgam.library("two")' },
        { name: "two", code: 'tgam.library("one")' },
      ];
    })[0].failure,
    /Circular script library/,
  );
});

test("complex assertions retain mismatch paths and duplicate cardinality", () => {
  const [pre] = run(`
   const actual={orders:[{price:1,qty:7},{price:2},{price:3}],other:true};
   tgam.test("partial",()=>tgam.expect(actual).toMatchObject({orders:[{price:1},{price:2},{price:3}]}));
   tgam.test("price",()=>tgam.expect(actual,"receipt").toMatchObject({orders:[{},{},{price:4}]}));
   tgam.test("unordered",()=>tgam.expect([{x:1},2,2]).toHaveMembers([2,{x:1},2]));
   tgam.test("duplicates",()=>tgam.expect([1,1,2]).toHaveMembers([1,2,2]));
   tgam.test("ordered",()=>tgam.expect([1,2]).toHaveMembers([2,1],{ordered:true}));
   tgam.test("strict",()=>tgam.expect(1).toBe("1"));
 `);
  assert.equal(pre.failure, undefined);
  assert.deepEqual(
    pre.events.map((e) => e.kind),
    ["pass", "fail", "pass", "fail", "fail", "fail", "done"],
  );
  assert.match(
    pre.events[1].message,
    /receipt.*orders\[2\]\.price: expected 4, received 3/,
  );
});

test("scripts create and convert Secure rows without changing disabled state or writing plaintext first", () => {
  const [pre, post] = run(
    `
    tgam.workspace.secure("old");
    tgam.workspace.setSecure("token","opaque");
    tgam.assert(!tgam.workspace.has("old"));
    tgam.assert(tgam.variables.changes()[0].after.secure);
  `,
    `
    tgam.workspace.set("token","updated");
    tgam.workspace.setSecure("response",tgam.response.json().id);
  `,
    (p) =>
      p.parents[0].settings.variables.push({
        ...field("old", "prior"),
        enabled: false,
        raw: "prior",
      }),
  );
  assert.equal(pre.failure, undefined);
  assert.equal(post.failure, undefined);
  const rows = post.changes.map((c) => c.after);
  assert.ok(rows.every((row) => row.secure && row.raw === undefined));
  assert.deepEqual(
    rows.map((row) => row.value),
    ["prior", "updated", "42"],
  );
  assert.equal(rows[0].enabled, false);
  assert.match(
    run('tgam.workspace.secure("absent")')[0].failure,
    /Missing variable/,
  );
});

test("datasets resolve with library precedence, stay mutable for one Send and never change stored rows", () => {
  for (let send = 0; send < 2; send++) {
    const [pre, post] = run(
      `
   const rows=tgam.dataset("orders");
   tgam.assert(rows.length===2&&rows===tgam.dataset("orders","folder-id"));
   const filtered=rows.filter(r=>r.price>10);
   tgam.assert(filtered.length===1 && filtered[0].id==="002");
   tgam.assert(tgam.dataset("orders","workspace")[0].id==="origin");
   rows.push({id:"003",price:10});
  `,
      `
   const rows=tgam.dataset("orders");
   tgam.assert(rows.length===3&&rows[2].id==="003");
  `,
      (p) => {
        p.parents[0].settings.datasets = [
          { name: "orders", json: '[{"id":"origin"}]' },
        ];
        const folder = newItem("folder", null, "Example");
        folder.id = "folder-id";
        folder.settings.datasets = [
          {
            name: "orders",
            json: '[{"id":"001","price":1},{"id":"002","price":30}]',
          },
        ];
        p.parents.push(folder);
      },
    );
    assert.equal(pre.failure, undefined);
    assert.deepEqual(pre.changes, []);
    assert.equal(post.failure, undefined);
  }
  assert.match(run('tgam.dataset("unknown")')[0].failure, /Unknown dataset/);
});

test("CSV preserves string IDs, embedded delimiters, multiline fields and final empties", () => {
  const [out] = run(String.raw`
   const {parse,stringify}=tgam.csv;
   const rows=parse('id,note,more\r\n001,"a ""record""\nline two",\r\n');
   tgam.expect(rows).toDeepEqual([{id:"001",note:'a "record"\nline two',more:""}]);
   tgam.expect(parse(stringify(rows))).toDeepEqual(rows);
   const options={headers:false,separator:";",quote:"'"};
   const grid=parse("009;'a;''b';",options);
   tgam.expect(grid).toDeepEqual([["009","a;'b",""]]);
   tgam.expect(parse(stringify(grid,options),options)).toDeepEqual(grid);
   tgam.assert(parse("id,qty\n005,26",{convert:(v,k)=>k==="qty"?Number(v):v})[0].qty===26);
 `);
  assert.equal(out.failure, undefined);
  assert.match(
    run(String.raw`tgam.csv.parse('a,b\nx,"unfinished')`)[0].failure,
    /CSV row 2/,
  );
});

test("seeded sample data is reproducible and dynamic values can be reused explicitly", () => {
  const [out] = run(`
   const generate=r=>[r.name("pt-BR"),r.email(),r.address("ja-JP"),r.timestamp(),r.number(-5,20),r.boolean(),r.string(8)];
   tgam.expect(generate(tgam.random.seed("suite"))).toDeepEqual(generate(tgam.random.seed("suite")));
   const independent=tgam.resolve(["{{$uuid}}","{{$uuid}}"]);
   tgam.assert(independent[0]!==independent[1] && tgam.uuid.validate(independent[1]));
   tgam.local.set("id",independent[0]);
   const reused=tgam.resolve({header:"{{id}}",body:"{{id}}"});
   tgam.assert(reused.header===reused.body && reused.header===independent[0]);
   tgam.local.set("$uuid","my value");
   tgam.assert(tgam.resolve("{{$uuid}}")==="my value");
   tgam.assert(tgam.resolve("{{$string}}",{scopes:["local"],preserveUnresolved:true})==="{{$string}}");
 `);
  assert.equal(out.failure, undefined);
});

test("named results snapshot types and rows, distinguish gaps and record retries", () => {
  const [pre, first, second] = run(
    `
    const r=tgam.result, rows=[{id:"001",count:2},{id:"002",count:0}];
    r.text("literal","<b>literal</b>");
    r.json("identifier","001");
    r.table("inferred",rows);
    r.table("declared",[[1,"a"]],[{key:"id",label:"ID"},"name"]);
    rows[0].count=5;
    tgam.assert(tgam.execution.testCount===0);`,
    `
    tgam.result.chart("latency",{type:"line",labels:[1,2,3],unit:"ms",series:[{name:"a",values:[0,null,1]}]});
    if(tgam.execution.attempt===1)tgam.request.retry();
    `,
    () => {},
    {
      response: { status: 200, headers: [], body: "", bytes: 0, elapsed: 1 },
      error: null,
    },
  );
  for (const out of [pre, first, second]) assert.equal(out.failure, undefined);
  const results = pre.events
    .filter((e) => e.kind === "result")
    .map((e) => e.result);
  assert.equal(results[0].value, "<b>literal</b>");
  assert.equal(results[1].value, "001");
  assert.deepEqual(results[2].columns, ["id", "count"]);
  assert.deepEqual(results[2].rows[0], { id: "001", count: 2 });
  assert.equal(results[3].columns[0].label, "ID");
  for (const [i, out] of [first, second].entries()) {
    const event = out.events.find((e) => e.kind === "result");
    assert.equal(event.attempt, i + 1);
    assert.equal(event.phase, "post");
    assert.deepEqual(event.result.chart.series[0].values, [0, null, 1]);
  }
});
test("named results validate chart dimensions, JSON values and bounded output", () => {
  const [pre] = run(`
    const r=tgam.result;
    for(const f of [()=>r.text("a",123),()=>r.json("a",NaN),()=>r.table("a",[[1,2]],["one"]),
      ()=>r.chart("a",{type:"pie",labels:["x"],series:[{name:"p",values:[-1]}]}),
      ()=>r.chart("a",{type:"scatter",labels:["x"],series:[{name:"p",values:[2]}]}),
      ()=>r.chart("a",{type:"bar",labels:["x"],series:[{name:"p",values:[]}]})]) {
        let rejected=false;
        try{f()}catch{rejected=true}
        tgam.assert(rejected);
    }
    r.text("excessive","x".repeat(90000));
  `);
  assert.equal(pre.failure, undefined);
  assert.equal(pre.events.length, 1);
  assert.equal(pre.events[0].message, "Output truncated");
});

test("inert HTML parsing recovers incomplete forms, selects, edits and serializes", () => {
  const [pre, post] = run(
    `
    const doc=tgam.html.parse('<form id="one"><div class="a b"><input type=hidden value="a&amp;b"><img src="https://example.invalid"><script>throw 1</script>');
    const field=doc.find('#one > div.b input[type="hidden"]');
    tgam.assert(field.get('value')==="a&b");
    field.set("value",'<ok>"&');
    tgam.assert(doc.all("form input[value], img[src^=https]").length===2);
    tgam.assert(doc.find("script").text==="throw 1");
    doc.find("img").remove();
    tgam.assert(!doc.find("img"));
    tgam.assert(tgam.html.parse(doc.serialize()).find("input").get("value")==='<ok>"&');
    tgam.run.doc=doc;
    `,
    `
    const div=tgam.run.doc.find("div");
    div.html="<p>hello<p>bye";
    div.delete("class");
    tgam.assert(div.all("p").length===2 && div.text==="hellobye");
    div.find("p").text="<b>";
    tgam.assert(div.serialize()==="<div><p>&lt;b&gt;</p><p>bye</p></div>");
    const f=tgam.html.fragment("<i>Hi</i>");
    tgam.assert(f.serialize()==="<i>Hi</i>" && f.find("i").tag==="i");
    let rejected=false;try{f.find("i:invalid")}catch{rejected=true}
    tgam.assert(rejected);
  `,
  );
  assert.equal(pre.failure, undefined);
  assert.equal(post.failure, undefined);
});

test("byte counts distinguish a visible template, each transfer, Content-Length and preview", () => {
  const base = {
    status: 302,
    sentHeaders: 122,
    sentBody: 4,
    estimatedUpload: false,
    receivedHeaders: 74,
    estimatedHeaders: true,
    receivedBody: 0,
    declared: null,
    incomplete: false,
    encoded: false,
  };
  const [pre, post, last] = run(
    `
    const req=tgam.request;
    req.body.setText("aあ");
    tgam.assert(req.size().body.bytes===4 && req.size().total.accuracy==="estimated");
    req.body.setForm([["a","a ~"]]);
    tgam.assert(req.size().body.bytes===7);
    req.body.setHex("00 ff aa 01");
    tgam.assert(req.size().body.bytes===4);
    `,
    `
    const req=tgam.request,r=tgam.response;
    if(tgam.execution.attempt===1){
      tgam.assert(r.size().body.bytes===9 && r.size().headers.accuracy==="unavailable");
      req.retry();
    }else{
      const first=r.size(0),last=r.size();
      tgam.assert(first.total.bytes===74 && first.total.accuracy==="estimated" && first.declared===null);
      tgam.assert(r.responses[0].status===302 && r.responses[1].status===200);
      tgam.assert(last.body.bytes===4096 && last.declared===5000 && last.incomplete);
      tgam.assert(last.decoded.accuracy==="unavailable" && last.ratio===null);
      tgam.assert(req.size(0).total.bytes===126 && req.size().total.bytes===156);
      let failed=false;
      try{ r.size(2) }catch{failed=true;}
      tgam.assert(failed);
    }`,
    () => {},
    {
      response: {
        status: 200,
        headers: [],
        body: "limited",
        bytes: 4096,
        truncated: true,
        incomplete: true,
        transfers: [
          base,
          {
            ...base,
            status: 200,
            sentHeaders: 152,
            receivedBody: 4096,
            declared: 5000,
            incomplete: true,
            encoded: true,
          },
        ],
      },
      error: null,
    },
  );
  for (const result of [pre, post, last])
    assert.equal(result.failure, undefined);
});

test("personal writes are staged by explicit scope with fallback and no plaintext getter", () => {
  const [pre, post] = run(
    `
  tgam.personal.set("token","secret","environment");
  tgam.assert(tgam.personal.has("token","environment"));
  tgam.assert(tgam.variables.get("token")===undefined);
  tgam.personal.set("token","shared fallback","all");
 `,
    `
  tgam.personal.delete("token","environment");
  tgam.assert(!tgam.personal.has("token","environment"));
  tgam.assert(tgam.variables.source("token")==="personal");
 `,
    (p) => {
      p.selectedEnvironment = "env";
      p.overrides = [{ key: "token", environment: "env", revision: 3 }];
    },
  );
  assert.equal(pre.failure, undefined);
  assert.equal(post.failure, undefined);
  assert.equal(pre.personalChanges[0].value, "secret");
  assert.deepEqual(post.personalChanges, [
    { key: "token", environment: "env", revision: 3, value: null },
    { key: "token", environment: null, revision: 0, value: "shared fallback" },
  ]);
  assert.match(
    run('tgam.personal.set("key","value","environment")')[0].failure,
    /Select an environment/,
  );
  assert.match(run('tgam.personal.delete("key")')[0].failure, /explicitly/);
});

test("schema dialects, independent XML namespaces and time zone folds in the actual sandbox", () => {
  for (const draft of ["04", "06", "07", "2019-09", "2020-12"]) {
    const [out] =
      run(`const r=tgam.validate({n:"2"},{properties:{n:{type:"integer"}}},{draft:"${draft}"});
   tgam.assert(!r.valid&&r.kind==="data"&&r.errors[0].instancePath==="/n");`);
    assert.equal(out.failure, undefined);
  }
  const [pre] = run(`
  const xml=tgam.xml,doc=xml.parse('<root xmlns:a="urn:one"><a:x>1</a:x><x>2</x></root>');
  tgam.assert(xml.query(doc,"string(//a:x)",{a:"urn:one"})==="1");
  tgam.assert(xml.query(doc,"string(//x)")==="2");
  tgam.assert(tgam.date("2024-01-31").add(1,"month").format("YYYY-MM-DD")==="2024-02-29");
  const fold=disambiguation=>tgam.date("2026-11-01T01:30",{zone:"America/New_York",disambiguation}).valueOf();
  tgam.assert(fold("later")-fold("earlier")===3600000);
 `);
  assert.equal(pre.failure, undefined);
});

function scriptedWorker(pre, post = "") {
  const pool = scriptWorkers(),
    id = crypto.randomUUID(),
    item = newItem("request", null, "Worker");
  item.settings.scripts = { pre: hook(pre), post: hook(post) };
  const signal = new AbortController().signal;
  const phase = (msg) =>
    pool.phase("s", "w", { id, seconds: 6, ...msg }, signal);
  return {
    phase,
    signal,
    reserve: () => pool.reserve("s", "w", id),
    clear: () => pool.clear(),
    start: () =>
      phase({
        start: {
          id,
          item,
          parents: [],
          session: [],
          personal: [],
          oauth: [],
          environment: null,
          verify: true,
          timeout: 30,
        },
      }),
  };
}
test("a suspended worker batches calls, validates single-use resumes and continues with its own state", async (t) => {
  const w = scriptedWorker(`
 tgam.session.set("initial",1);
 const r=await Promise.all([tgam.send("first"),tgam.send({url:"https://example.org",method:"QUERY"})]);
 tgam.assert(r[0].status===204&&r[1].status===201);
 tgam.session.set("finished",true);
 `);
  t.after(w.clear);
  const request = await w.start();
  assert.equal(request.call.op, "requests");
  assert.equal(request.call.payload.requests[1].item.request.method, "QUERY");
  assert.throws(w.reserve, /already used/);
  const result = {
    value: [204, 201].map((status) => ({
      response: { status, headers: [], bytes: 0, elapsed: 1, body: "" },
    })),
  };
  await assert.rejects(
    w.phase({ resume: { token: "wrong", result } }),
    /continuation/,
  );
  const resume = { token: request.token, result };
  const out = await w.phase({ resume });
  assert.equal(out.failure, undefined);
  assert.deepEqual(out.session, [
    ["initial", 1],
    ["finished", true],
  ]);
  await assert.rejects(w.phase({ resume }), /continuation/);
});

test("stream callbacks provide backpressure before post and ranges read the captured download without replay", async (t) => {
  const w = scriptedWorker(
    `
 let count=0;
 tgam.onChunk("download",async e=>{
   await tgam.sleep(2);
   if(e.done)tgam.run.total=count;
   else count+=e.bytes.length;
 });
 `,
    `
 tgam.assert(tgam.run.total===300000);
 tgam.assert(tgam.response.range(-2,2,"hex")==="aabb");
 for(const format of ["gzip","zlib","raw","br","zstd"]){
   const compressed=tgam.compress(format,"test");
   tgam.assert(tgam.utf8.decode(tgam.decompress(format,compressed))==="test");
 }
 `,
  );
  t.after(w.clear);
  assert.equal((await w.start()).failure, undefined);
  const capture = w.reserve();
  await capture.stream("download", Buffer.alloc(300000), w.signal);
  capture(
    {
      status: 200,
      body: "",
      headers: [],
      truncated: true,
      elapsed: 1,
      bytes: 300000,
    },
    async (offset, length) => {
      assert.deepEqual([offset, length], [299998, 2]);
      return "qrs=";
    },
  );
  const out = await w.phase({ end: { error: null } });
  assert.equal(out.failure, undefined);
});

test("HTTP streaming observes the request and response, the original compressed bytes survive decoding", async (t) => {
  const { createServer } = await import("node:http");
  const { gzipSync } = await import("node:zlib");
  const { execute } = await import("../dist/api/apps/api/src/execute.js");
  const { Job } = await import("../dist/api/apps/api/src/transfers.js");
  const { decodePreview } =
    await import("../dist/api/apps/api/src/script-codec.js");
  const compressed = gzipSync('{"ok":true}');
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.headers["accept-encoding"]);
    req.resume();
    res.writeHead(200, { "Content-Encoding": "gzip" });
    res.end(compressed);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const host = "127.0.0.1:" + server.address().port;
  const job = new Job();
  t.after(() => job.close());
  const w = scriptedWorker(
    `
  tgam.run.upload=0;tgam.run.download=0;
  for(const direction of ["upload","download"])tgam.onChunk(direction,e=>{
    if(e.error)throw Error(e.error);
    tgam.run[direction]+=e.bytes.length;
  });
 `,
    `
   const r=tgam.response;
   tgam.assert(tgam.run.upload===3&&tgam.run.download===r.bytes);
   tgam.assert(r.encoding().detected==="gzip");
   tgam.assert(r.read("base64")==="${compressed.toString("base64")}");
   tgam.assert(r.json().ok&&r.decoded("json").ok);
 `,
  );
  t.after(w.clear);
  assert.equal((await w.start()).failure, undefined);
  const capture = w.reserve();
  job.stream = capture.stream;
  const result = await execute(
    {
      address: "http://" + host,
      method: "POST",
      body: "abc",
      headers: [["accept-encoding", "gzip, br"]],
    },
    5,
    w.signal,
    { public: false, privateTargets: [host] },
    true,
    true,
    job,
    { files: {}, id: crypto.randomUUID() },
  );
  assert.deepEqual(requests, ["gzip, br"]);
  const invalid = { ...result, raw: "AQI=", body: "original" };
  decodePreview(invalid);
  assert.equal(invalid.decoding, "failed");
  assert.equal(invalid.body, "original");
  decodePreview(result);
  assert.equal(result.decoding, "decoded");
  capture(result);
  assert.equal((await w.phase({ end: { error: null } })).failure, undefined);
});
test("a listener can interrupt the transport and gets a terminal error without replay", async (t) => {
  const w = scriptedWorker(
    `
 tgam.onChunk("download", e=>{if(!e.done)return false;tgam.run.message=e.error;});
 `,
    `tgam.assert(tgam.run.message==="Interrupted");`,
  );
  t.after(w.clear);
  await w.start();
  const capture = w.reserve();
  await assert.rejects(
    capture.stream("download", Buffer.alloc(32), w.signal),
    /cancelled/,
  );
  const out = await w.phase({
    end: {
      error: {
        type: "Transfer",
        code: "cancel",
        message: "Interrupted",
        elapsed: 0,
      },
    },
  });
  assert.equal(out.failure, undefined);
});
test("Server schema and XML resolution never fetch external resources", () => {
  const [out] = run(`
  const xml='<!DOCTYPE x [<!ENTITY ext SYSTEM "http://example.org/record">]><x>&ext;</x>';
  let reason="";
  try{await tgam.xml.parseAsync(xml,{external:true});}catch(e){reason=e.message;}
  tgam.assert(reason.includes("Desktop"));
  const result=await tgam.validateAsync(42,{$ref:"https://example.org/schema"},{external:true});
  tgam.assert(!result.valid&&result.kind==="reference"&&result.errors[0].message.includes("Desktop"));
 `);
  assert.equal(out.failure, undefined);
});
test("GraphQL request JSON, operation selection and detached request copies", () => {
  const [pre] = run(`
  const r=tgam.request;
  r.body.setGraphql("query X { a }",{n:1},"X");
  const copy=r.clone();
  copy.body="invalid";
  tgam.assert(r.body.graphql().operationName==="X");
 `);
  assert.equal(pre.failure, undefined);
  assert.equal(pre.request.mode, "GraphQL");
  const item = newItem("request");
  item.request = pre.request;
  const wire = prepare(item, [], [field("base", "https://example.org")], []);
  assert.ok(
    wire.headers.some(
      ([k, v]) =>
        k.toLowerCase() === "content-type" && v === "application/json",
    ),
  );
  assert.equal(JSON.parse(wire.body).variables.n, 1);
});

test("Vault templates stay opaque across synchronous phases and setSecure stores a response", () => {
  const [before, after] = run(
    'tgam.request.headers.set("X-Proof",tgam.resolve("{{vault:proof}}"));',
    'tgam.assert(tgam.request.headers.get("X-Proof")==="[redacted]"); tgam.workspace.setSecure("captured",tgam.response.json().id);',
    (p) => {
      p.parents[0].settings.variables.push({
        ...field("proof", "disposable"),
        secure: true,
      });
    },
  );
  assert.equal(before.failure, undefined);
  assert.equal(
    before.headers.find((h) => h.key === "X-Proof").value,
    "{{vault:proof}}",
  );
  assert.equal(after.failure, undefined);
  assert.equal(after.changes[0].after.secure, true);
  assert.equal(after.changes[0].after.value, "42");
});
