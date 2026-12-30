import { createServer } from "node:net";
import { Job } from "../transfers.js";
import {
  changedAccess,
  effectiveAccess,
  defaults,
} from "../../../../common/api/mcp.js";
import { spawn } from "node:child_process";
import { formatJson } from "../../../../common/api/json.js";
import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import {
  editUrl,
  urlText,
  prepare,
  type Prepared,
} from "../../../../common/api/prepare.js";
import {
  field,
  methods,
  newItem,
  type Entry,
} from "../../../../common/api/rest.js";
import { allowed, execute } from "../execute.js";
import { echoService } from "../fixture.js";

void test("URL editing retains duplicate metadata, disabled rows and raw spelling", () => {
  const url =
    "https://example.test/?q=one+two&q=%2f&flag&empty=&=&x=a=b#section";
  const d = editUrl(newItem("request").request, url);
  assert.equal(urlText(d), url);
  const first = d.params[0];
  assert.ok(first);
  first.description = "first";
  d.params.splice(1, 0, { ...field("missing", "{{missing}}"), enabled: false });
  const edited = editUrl(d, url.replace("one+two", "new"));
  assert.equal(edited.params[0]?.description, "first");
  assert.equal(edited.params[1]?.enabled, false);
  const second = edited.params[2];
  assert.ok(second);
  assert.equal(second.value, "/");
  second.value = "a & b";
  const item = newItem("request");
  item.request = edited;
  assert.equal(
    prepare(item, [], [], []).address,
    "https://example.test/?q=new&q=a%20%26%20b&flag&empty=&=&x=a=b",
  );
});
void test("inheritance, auth priority, parameter encoding and literal draft preservation", () => {
  const layer = (name: string): Entry => ({
    ...newItem("folder", null, name),
    method: "GET",
  });
  const root = layer("root"),
    folder = layer("products");
  root.settings.headers = [
    field("Accept", "old"),
    field("Remove", "test"),
    field("Authorization", "old"),
  ];
  root.settings.variables = [
    field("base", "https://example.test"),
    field("v", "outer"),
  ];
  root.settings.auth = {
    mode: "Bearer token",
    key: "",
    value: "{{v}}",
    query: false,
  };
  folder.settings.variables = [field("v", "inner")];
  folder.settings.headers = [field("ACCEPT", "a"), field("Accept", "b")];
  const item = newItem("request");
  item.settings.headers = [{ ...field("remove"), suppress: true }];
  item.request = {
    ...editUrl(item.request, "{{base}}?q={{v}}"),
    mode: "JSON",
    method: "QUERY",
    body: '{"v":"{{v}}"}',
  };
  const run = (env: string[], privateValues: string[] = []) =>
    prepare(
      item,
      [root, folder],
      env.map((v) => field("v", v)),
      privateValues.map((v) => field("v", v)),
    );
  assert.deepEqual(run(["shared"], ["a&b"]), {
    method: "QUERY",
    address: "https://example.test?q=a%26b",
    body: '{"v":"a&b"}',
    headers: [
      ["ACCEPT", "a"],
      ["Accept", "b"],
      ["Authorization", "Bearer a&b"],
    ],
  });
  assert.equal(run([]).body, '{"v":"inner"}');
  assert.equal(run(["shared"]).body, '{"v":"shared"}');
  assert.equal(item.request.body, '{"v":"{{v}}"}');
  root.settings.headers.pop();
  item.settings.auth.mode = "No Auth";
  assert.equal(run([]).headers.length, 2);
  item.settings.auth = {
    mode: "Basic",
    key: "ü",
    value: "{{v}}",
    query: false,
  };
  assert.deepEqual(run([]).headers.at(-1), [
    "Authorization",
    "Basic " + Buffer.from("ü:inner").toString("base64"),
  ]);
  item.settings.auth = { mode: "API key", key: "q", value: "a b", query: true };
  assert.equal(run([]).address, "https://example.test?q=a%20b");
  item.settings.auth.query = false;
  assert.deepEqual(run([]).headers.at(-1), ["q", "a b"]);
  item.request.mode = "Form";
  item.request.form = [field("a", "a b"), field("a", "{{v}}")];
  assert.equal(run([]).body, "a=a+b&a=inner");
  item.request.form.push(field("z", "{{unknown}}"));
  assert.throws(() => run([]), /Missing variable: unknown/);
  item.request.mode = "Text";
  item.request.body = "{{v}}".repeat(40);
  assert.throws(() => run(["x".repeat(65536)]), /size limit/);
});
void test("network policy checks IP family, metadata, exact grants and public opt-out", () => {
  const config = { public: true, privateTargets: ["granted:443"] };
  for (const ip of [
    "169.254.169.254",
    "::ffff:169.254.169.254",
    "100.100.100.200",
    "fe80::1",
    "fd00:ec2::254",
    "0.0.0.0",
    "invalid",
  ])
    assert.equal(allowed(ip, "granted:443", config), false, ip);
  for (const ip of [
    "127.0.0.1",
    "::ffff:127.0.0.1",
    "10.1.2.3",
    "172.17.1.2",
    "192.168.0.1",
    "fd12::12",
  ]) {
    assert.equal(allowed(ip, "granted:80", config), false, ip);
    assert.equal(allowed(ip, "granted:443", config), true, ip);
  }
  assert.ok(allowed("8.8.8.8", "other:80", config));
  assert.ok(!allowed("8.8.8.8", "other:80", { ...config, public: false }));
});
void test("real method bytes, response limits, redirects, managed headers and cancellation", async (t) => {
  const server = echoService().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const info = server.address();
  assert.ok(info && typeof info !== "string");
  const authority = "127.0.0.1:" + String(info.port);
  const config = { public: false, privateTargets: [authority] };
  const base = "http://" + authority;
  const input: Prepared = {
    address: base + "/echo",
    method: "GET",
    headers: [
      ["X-Test", "one"],
      ["X-Test", "two"],
    ],
    body: "",
  };
  const run = (
    path: string,
    patch: Partial<Prepared> = {},
    timeout = 2,
    signal = new AbortController().signal,
  ) =>
    execute(
      { ...input, address: base + path, ...patch },
      timeout,
      signal,
      config,
    );
  for (const method of methods) {
    const body = method === "HEAD" ? "" : "São Paulo";
    const result = await run("/echo", { method, body });
    assert.equal(result.status, 200);
    if (method === "HEAD") {
      assert.equal(result.bytes, 0);
      continue;
    }
    const echoed = JSON.parse(result.body) as {
      method: string;
      body: string;
      rawHeaders: string[];
    };
    assert.equal(echoed.method, method);
    assert.equal(echoed.body, body);
    assert.equal(echoed.rawHeaders.filter((k) => k === "X-Test").length, 2);
  }
  assert.equal((await run("/error")).status, 422);
  assert.match(
    (await run("/redirect", { method: "QUERY", body: "abc" })).body,
    /"method":"QUERY"/,
  );
  assert.equal((await run("/blocked")).status, 307);
  await assert.rejects(
    run("/echo", { headers: [["Host", "other"]] }),
    /transport-managed/,
  );
  await assert.rejects(
    run("/echo", { headers: [["name", "line\r\nvalue"]] }),
    /Invalid header/,
  );
  await assert.rejects(
    run("/echo", { body: "a".repeat(1048577) }),
    /size limit/,
  );
  await assert.rejects(
    run("/echo", { body: '"'.repeat(1048576) }),
    /Response exceeds/,
  );
  await assert.rejects(
    run("/echo", { address: "file:///tmp/example" }),
    /HTTP or HTTPS/,
  );
  await assert.rejects(run("/slow", {}, 0.05), /timed out/);
  const cancel = new AbortController();
  const pending = run("/slow", {}, 2, cancel.signal);
  await once(server, "request");
  cancel.abort();
  await assert.rejects(pending, /cancelled/);
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  await assert.rejects(run("/echo"), /Transport failed/);
});

void test("formatting JSON preserves exact numbers, duplicated keys and quoted punctuation", () => {
  assert.equal(
    formatJson('{"id":9007199254740993,"id":[{},-1.0e3," x, ] "]}'),
    `{
  "id": 9007199254740993,
  "id": [
    {},
    -1.0e3,
    " x, ] "
  ]
}`,
  );
  assert.equal(formatJson("["), null);
});

void test(
  "target TLS bypass is per execution and verification is restored",
  { skip: process.platform !== "linux" },
  async (t) => {
    const fixture = spawn("node", ["tools/tls-fixture.mjs"]);
    t.after(() => {
      fixture.stdin.end();
    });
    const [data] = (await once(fixture.stdout, "data")) as [Buffer];
    const url = new URL(data.toString().trim());
    const run = (verify?: boolean) =>
      execute(
        { address: url.href, method: "QUERY", body: "test", headers: [] },
        3,
        new AbortController().signal,
        { public: false, privateTargets: [url.host] },
        verify,
      );
    await assert.rejects(run(), /TLS certificate/);
    assert.equal((await run(false)).body, "QUERY");
    await assert.rejects(run(), /TLS certificate/);
  },
);

import {
  emptyPayload,
  part,
  buildPayload,
  compactHex,
  validPayload,
} from "../../../../common/api/payload.js";
void test("Ordered multipart bytes preserve empty fields, duplicates and deliberate header overrides", () => {
  const d = newItem("request").request;
  const p = emptyPayload();
  d.mode = "Multipart";
  d.payload = p;
  p.parts = [
    part("Text", ""),
    { ...part("Text", "tag"), value: "one\ntwo" },
    { ...part("File", "skip"), enabled: false },
    {
      ...part("Text", "tag"),
      override: true,
      headers: [field("X-Key", "one"), field("X-Key", "two")],
    },
    part("File", "pdf", "pdf"),
  ];
  const h: [string, string][] = [
    ["content-type", "multipart/form-data; boundary=fixed"],
  ];
  const build = () => buildPayload(d, h, false, (s) => s);
  const result = build();
  assert.equal(result.boundary, "fixed");
  assert.deepEqual(result.warnings, []);
  const wire = result.segments
    .map((x) =>
      "text" in x ? x.text : "file" in x ? "<bytes>" : "invoice.pdf",
    )
    .join("");
  assert.equal(
    wire,
    '--fixed\r\nContent-Disposition: form-data; name=""\r\n\r\n\r\n--fixed\r\nContent-Disposition: form-data; name="tag"\r\n\r\none\ntwo\r\n--fixed\r\nX-Key: one\r\nX-Key: two\r\n\r\n\r\n--fixed\r\nContent-Disposition: form-data; name="pdf"; filename="invoice.pdf"\r\nContent-Type: application/octet-stream\r\n\r\n<bytes>\r\n--fixed--\r\n',
  );
  p.custom = true;
  p.boundary = "different";
  assert.match(build().warnings.join(), /disagree/);
  p.boundary = "bad\r\n";
  assert.throws(build, /Line breaks/);
  p.parts.push(part("Text", "tag", "pdf"));
  assert.equal(
    validPayload(d, () => true),
    false,
  );
  assert.throws(() => compactHex("ff f"));
  assert.throws(() => compactHex("{{name}}"));
});

void test("registration overrides inherit later changes to unrelated settings and tools", () => {
  const base = defaults();
  const o = changedAccess(base, {
    ...base,
    enabled: true,
    methods: base.methods.slice(1),
  });
  const updated = { ...base, calls: 20, methods: [...base.methods, "future"] };
  const result = effectiveAccess(updated, o);
  assert.equal(result.calls, 20);
  assert.equal(result.enabled, true);
  assert.equal(result.methods.includes(base.methods[0] ?? ""), false);
  assert.equal(result.methods.includes("future"), true);
  assert.deepEqual(effectiveAccess(updated, {}), updated);
});
void test("URL credentials, manual values, missing placeholders and custom verbs", () => {
  const item = newItem("request");
  item.request.method = "PROPFIND";
  item.request.base = "https://a:b%2Bc@example.test/{{absent}}";
  item.request.transport = { missing: true };
  const result = prepare(item, [], [], []);
  assert.equal(result.address, "https://example.test/{{absent}}");
  assert.equal(result.method, "PROPFIND");
  assert.deepEqual(result.headers, [
    ["Authorization", "Basic " + Buffer.from("a:b+c").toString("base64")],
  ]);
  assert.ok(item.request.base.includes("a:b%2Bc@"));
  item.settings.headers = [field("Authorization", "manual")];
  assert.deepEqual(prepare(item, [], [], []).headers, [
    ["Authorization", "manual"],
  ]);
});
void test("HTTP capture includes exact custom method and raw duplicate headers on the checked socket", async (t) => {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const host = "127.0.0.1:" + String(addr.port);
  let received = "";
  const reply =
    "HTTP/1.1 302 Found\r\nLocation: /stop\r\nX-V:  a\r\nX-V:b\r\nContent-Length: 2\r\n\r\nok";
  server.on("connection", (socket) => {
    socket.on("data", (chunk: Buffer) => {
      received += chunk.toString();
      if (received.includes("\r\n\r\n")) socket.end(reply);
    });
  });
  const job = new Job();
  t.after(() => {
    server.close();
    job.close();
  });
  const result = await execute(
    {
      method: "PROPFIND",
      address: "http://" + host + "/path",
      transport: { wire: true, manual: true, follow: false },
      headers: [
        ["Host", "virtual.test"],
        ["User-Agent", "test"],
      ],
      body: "",
    },
    3,
    new AbortController().signal,
    { public: false, privateTargets: [host] },
    true,
    true,
    job,
    { id: "sample", files: {} },
  );
  const wire = result.trace?.[0]?.wire;
  assert.ok(wire);
  assert.equal(result.status, 302);
  assert.match(received, /^PROPFIND \/path HTTP\/1.1/);
  assert.ok(received.includes("Host: virtual.test"));
  assert.equal(Buffer.from(wire.sent, "base64").toString(), received);
  assert.equal(Buffer.from(wire.received, "base64").toString(), reply);
  assert.equal(wire.truncated, false);
});
