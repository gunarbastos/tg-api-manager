import { run } from "./lib/guest.mjs";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { samples } from "./interchange-lab.mjs";
import { plan, pack } from "../dist/api/common/api/merge.js";
import { newItem, field } from "../dist/api/common/api/rest.js";
import { resolveBase, urlText } from "../dist/api/common/api/prepare.js";
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  appType: "custom",
  optimizeDeps: { noDiscovery: true },
});
after(() => server.close());
const load = (n) => server.ssrLoadModule("/apps/web/src/exchange/" + n + ".ts");
const { read } = await load("read");
const { refreshAnalysis, reviewList } = await load("analysis");
const { defaults } = await load("data");
const { translate, validate } = await load("convert");
const { scan, applyReview } = await load("review");
globalThis.window = { addEventListener() {} };
const { generate, initial, download, formats } = await load("write");
const setup = await load("setup");
const swagger = await load("../mcp/swagger");
const { reviewSetup, assertFresh, checkDraftPlan } = await load(
  "../mcp/swagger-setup",
);
test("export prompts before packaging and never downloads after cancellation or write failure", async (t) => {
  t.after(() => {
    delete globalThis.window.showSaveFilePicker;
  });
  globalThis.window.showSaveFilePicker = async () => {
    throw new DOMException("Cancelled", "AbortError");
  };
  assert.equal(
    await download("test.zip", () => assert.fail("built cancelled ZIP")),
    false,
  );
  const steps = [];
  globalThis.window.showSaveFilePicker = async ({ suggestedName }) => {
    steps.push(suggestedName);
    return {
      createWritable: async () => ({
        write: async (bytes) => {
          steps.push([...bytes]);
        },
        close: async () => {
          steps.push("closed");
        },
      }),
    };
  };
  assert.equal(
    await download("test.zip", async () => {
      steps.push("build");
      return new Uint8Array([0, 255, 5]);
    }),
    true,
  );
  assert.deepEqual(steps, ["test.zip", "build", [0, 255, 5], "closed"]);
  globalThis.window.showSaveFilePicker = async () => ({
    createWritable: async () => ({
      write: async () => {
        throw Error("Disk full");
      },
      abort: async () => {
        steps.push("aborted");
      },
    }),
  });
  await assert.rejects(
    download("test.json", () => "{}"),
    /Disk full/,
  );
  assert.equal(steps.at(-1), "aborted");
});
const files = samples();
const study = (...names) =>
  read(
    names.map((name) => ({ name, content: files[name] })),
    defaults,
  );
const native = study("01-lab.tgam.json");
const blank = {
  items: [
    {
      ...newItem("workspace", null, "Workspace variables"),
      position: 0,
      id: "ws",
    },
  ],

  version: 0,
};
const sent = plan(blank, native, {}, new Map());
const snapshot = {
  items: [...blank.items, ...sent.output.changes],

  version: 1,
};
const ids = new Set(snapshot.items.map((x) => x.id));
const output = (format, extra = {}) =>
  generate(snapshot, ids, { ...initial, format, ...extra });
test("native export has a single current format in the app and MCP", async () => {
  const { output: exportDefinitions } = await load("../mcp/exchange");
  const format = "TGAM Native JSON";
  assert.deepEqual(
    formats.filter((f) => f.startsWith("TGAM")),
    [format],
  );
  assert.equal(initial.format, format);
  for (const args of [{}, { format }]) {
    const result = await exportDefinitions(snapshot, args);
    const doc = JSON.parse(result.content);
    assert.equal(result.extension, "tgam.json");
    assert.equal(doc.format, "TGAM");
    assert.equal(doc.version, "1.3");
  }
  for (const version of ["1.0", "1.1", "1.2"]) {
    const retired = format + " " + version;
    assert.throws(() => output(retired), /Unsupported export format/);
    await assert.rejects(
      exportDefinitions(snapshot, { format: retired }),
      /Unsupported export format/,
    );
  }
});

test("native imports detect versions 1.0 through 1.3 and always re-export as 1.3", () => {
  const sample = JSON.parse(files["01-lab.tgam.json"]);
  const parse = (version) =>
    read(
      [
        {
          name: "collection.json",
          content: JSON.stringify({ ...sample, version }),
        },
      ],
      defaults,
    );
  for (const version of ["1.0", "1.1", "1.2", "1.3"]) {
    const batch = parse(version);
    assert.equal(batch.source, sample.source);
    assert.deepEqual(
      batch.items,
      sample.items.map((i) => ({ ...i, externalId: "tgam-" + i.id })),
    );
    const { output: imported } = plan(blank, batch, {}, new Map());
    const items = [...blank.items, ...imported.changes];
    const result = generate(
      { ...blank, items },
      new Set(items.map((i) => i.id)),
      initial,
    );
    const doc = JSON.parse(result.source);
    assert.equal(doc.format, "TGAM");
    assert.equal(doc.version, "1.3");
    assert.equal(doc.items.length, items.length);
    assert.deepEqual(
      read([{ name: "roundtrip.tgam.json", content: result.source }], defaults)
        .items,
      doc.items.map((i) => ({ ...i, externalId: "tgam-" + i.id })),
    );
  }
  for (const version of [undefined, 1.3, "1.4"]) {
    const batch = parse(version);
    assert.equal(batch.items.length, 0);
    assert.match(batch.issues.join(" "), /Unsupported TGAM document/);
  }
});
test("preview links and path fixes identify the right request even when names match", async () => {
  const { OperationError } = await load("spec");
  const items = ["collection", "request", "request"].map((kind, i) => ({
    ...newItem(kind, i ? "root" : null, i ? "Find" : "Store"),
    id: ["root", "first", "second"][i],
    position: i,
  }));
  const [root, first, second] = items;
  root.settings.book = { publish: { included: true, prefix: "/v1" } };
  first.settings.book = { publish: { included: true, path: "/products" } };
  second.settings.book = { publish: { included: true } };
  const build = () =>
    generate({ items, version: 1 }, new Set(items.map((x) => x.id)), {
      ...initial,
      format: "OpenAPI 3.2.0",
    });
  const failsAt = (section) =>
    assert.throws(
      build,
      (e) =>
        e instanceof OperationError &&
        e.id === "second" &&
        e.section === section,
    );
  failsAt("General");
  second.settings.book.publish.path = "/products";
  failsAt("General");
  second.settings.book.publish.path = "/products/{id}";
  assert.equal(
    build().diagnostics.find((d) => d.code === "missing_path_parameter").id,
    "second",
  );
  second.settings.book.publish.path = "/orders";
  const result = build();
  assert.deepEqual(result.operations, [
    { id: "first", method: "get", path: "/v1/products" },
    { id: "second", method: "get", path: "/v1/orders" },
  ]);
  assert.equal(result.source.includes('"second"'), false);
});
test("export review tracks dependencies and excludes private operations from public output", () => {
  const secured = snapshot.items.at(-1);
  const oauth = snapshot.items.find((item) => item.kind === "oauth");
  const branch = generate(snapshot, new Set([secured.id]), initial);
  assert.ok(branch.included.has(secured.id));
  assert.ok(branch.included.has(oauth.id));
  assert.ok(branch.included.has(secured.parent));
  assert.ok(branch.included.has("ws"));
  const spec = output("OpenAPI 3.2.0");
  assert.ok(spec.included.has(snapshot.items[3].id));
  assert.ok(!spec.included.has(secured.id));
  assert.ok(!spec.included.has(oauth.id));
  assert.ok(!spec.included.has("ws"));
});
test("native round trip remaps OAuth, preserves QUERY and respects explicit activation policy", () => {
  assert.doesNotMatch(native.issues.join(" "), /disabled by default/);
  assert.ok(sent.rows.every((x) => !x.blocked));
  const a = sent.output.changes.find((x) => x.kind === "oauth");
  assert.equal(sent.output.changes.at(-1).settings.auth.key, a.id);
  const q = sent.output.changes[2];
  assert.equal(q.request.method, "QUERY");
  assert.equal(q.settings.scripts.pre.enabled, false);
  assert.equal(
    resolveBase(q.request, (s) => s),
    "{{labUrl}}/products/a%2Fb",
  );
  assert.equal(q.request.params[2].bare, true);
  assert.equal(q.request.params.at(-1).enabled, false);
  const repeated = plan(snapshot, native, {}, new Map());
  assert.deepEqual(repeated.output.changes, []);
  assert.ok(!("links" in repeated.output));
  const again = pack(snapshot, ids);
  assert.equal(again.items.at(-1).settings.auth.key, a.id);
  assert.equal(again.items[3].settings.book.examples[0].publication, "Full");
  assert.ok(
    !output(initial.format, { omit: ["OAuth", "Scripts"] }).source.includes(
      "client_secret_basic",
    ),
  );
});
test("two-way review requires explicit choices and leaves local-only requests untouched", () => {
  const incoming = study("02-changes.tgam.json");
  const local = structuredClone(snapshot);
  local.items[3].description = "local";
  local.items[3].request.body = "local";
  const first = plan(local, incoming, {}, new Map());
  assert.ok(first.rows.find((x) => x.uid === "find").blocked);
  assert.deepEqual(first.output.remove, []);
  const next = plan(
    local,
    incoming,
    {
      find: {
        fields: {
          "request.body": "incoming",
          "settings.book.examples": "local",
          name: "incoming",
          description: "local",
        },
      },
    },
    new Map(),
  );
  assert.ok(
    next.rows.every((r) => !r.blocked),
    JSON.stringify(
      next.rows
        .filter((r) => r.blocked)
        .map((r) => [r.uid, r.blocked, r.diff.map((d) => d.path)]),
    ),
  );
  const changed = next.output.changes.find(
    (u) => u.name === "Find matching products",
  );
  assert.equal(changed.description, "local");
  assert.match(changed.request.body, /tools/);
  assert.equal(next.output.remove.length, 0);
});
test("publication respects audience and preserves method, paths and schema closure", () => {
  const { source, data } = output("OpenAPI 3.2.0");
  assert.ok(data.paths["/products/{region}"].query);
  assert.ok(data.components.schemas.Filter);
  assert.match(source, /Books/);
  assert.doesNotMatch(
    source,
    /Internal search|Private response|X-Lab|client_secret|Requires private/,
  );
  assert.throws(() => output("OpenAPI 3.1.0"), /QUERY/);
  const rq = output("Requestly Collection 1.0.0", { registration: "Web" });
  assert.ok(rq.issues.some((i) => i.includes("QUERY")));
  assert.match(rq.source, /"method": "QUERY"/);
  const pm = output("Postman Collection 2.1", { registration: "Web" });
  assert.match(pm.source, /"method": "QUERY"/);
  assert.match(pm.source, /X-Lab/);
  const yaml = output("OpenAPI 3.2.0", { yaml: true });
  const restored = read([{ name: "api.yaml", content: yaml.source }], defaults);
  assert.ok(restored.items.some((i) => i.request.method === "QUERY"));
});
test("vendor import separates scripts, URL choices, unsupported bodies and credentials", () => {
  const b = study("03-postman.json", "04-requestly.json", "07-env.json");
  assert.equal(b.mismatches.length, 1);
  assert.equal(b.items[1].settings.scripts.post.enabled, true);
  assert.match(
    b.items[1].settings.scripts.post.code,
    /\/\/ pm.sessionUnsupported/,
  );
  assert.match(b.items[1].settings.scripts.post.code, /tgam.environment.set/);
  assert.equal(b.items[2].settings.book?.originalBody, undefined);
  assert.equal(b.items[2].request.payload.parts[0].kind, "File");
  assert.equal(b.items[2].request.mode, "Multipart");
  assert.equal(b.items[4].request.body, "hello");
  assert.match(JSON.stringify(b), /EXCLUDE-ME/);
  const findings = scan(b.items);
  assert.equal(findings.length, 1);
  const [finding] = findings;
  assert.match(finding.label, /headers.*Authorization/);
  assert.doesNotMatch(
    JSON.stringify(
      applyReview(
        b.items,
        findings,
        new Map([[finding.id, { action: "Clear", value: finding.value }]]),
      ),
    ),
    /DEMO-ONLY/,
  );
});
test("references stay local and bad inputs produce diagnostics", () => {
  const s = study("05-api.yaml", "model.yaml", "06-broken.yaml");
  assert.equal(s.items[0].settings.book.schemas.length, 1);
  assert.equal(s.items[1].request.method, "QUERY");
  assert.equal(s.items[1].settings.book.examples[0].publication, "None");
  assert.doesNotMatch(s.items[1].settings.book.publish.body, /hello/);
  assert.match(s.issues.join(" "), /broken/);
  const remote = read(
    [
      {
        name: "x.yaml",
        content: files["05-api.yaml"].replace(
          "./model.yaml",
          "https://example.invalid/test",
        ),
      },
    ],
    defaults,
  );
  assert.deepEqual(remote.remote, ["https://example.invalid/test"]);
  assert.throws(() => study("05-api.yaml", "05-api.yaml"), /Duplicate/);
  assert.ok(
    read([{ name: "x.yaml", content: "a: &x [*x]" }], defaults).issues.length,
  );
});

test("reimport cannot enable edited code and skip leaves the request alone", () => {
  const local = structuredClone(snapshot);
  const incoming = structuredClone(native);
  local.items[3].settings.scripts.pre.enabled = true;
  incoming.items[2].settings.scripts.pre.code = "throw new Error('edited')";
  const updated = plan(
    local,
    incoming,
    { find: { mode: "replace" } },
    new Map(),
  );
  assert.equal(
    updated.rows.find((x) => x.uid === "find").result.settings.scripts.pre
      .enabled,
    false,
  );
  const skipped = plan(local, incoming, { find: { mode: "skip" } }, new Map());
  assert.equal(skipped.output.changes.length, 0);
  assert.ok(!("links" in skipped.output));
  assert.ok(
    plan(blank, native, {}, new Map(), true).output.changes[2].settings.scripts
      .pre.enabled,
  );
});
test("export and reimport of environment files and supported Requestly records", () => {
  const b = study("04-requestly.json", "07-env.json");
  const items = b.items;
  const picked = new Set(items.map((x) => x.id));
  for (const format of [
    "Requestly Collection 1.0.0",
    "Requestly Collection 1.1.0",
    "Requestly 1.1.0 Environment",
    "Postman Environment",
    "Requestly Environment",
  ]) {
    const exp = generate({ items }, picked, { ...initial, format });
    assert.deepEqual(
      exp.included,
      new Set(
        items
          .filter((item) =>
            format.includes("Environment")
              ? item.kind === "environment"
              : ["request", "collection", "folder"].includes(item.kind),
          )
          .map((item) => item.id),
      ),
    );
    const after = read(
      [{ name: "vendor.json", content: exp.source }],
      defaults,
    );
    if (format.includes("Environment")) {
      assert.equal(after.items[0].settings.variables[1].value, "");
      assert.ok(after.items[0].settings.variables[1].secure);
    }
    if (format.includes("Collection")) {
      assert.equal(after.items[1].request.method, "POST");
      assert.equal(after.items[1].request.body, "hello");
    } else
      assert.equal(
        after.items[0].settings.variables[0].value,
        "http://127.0.0.1:9081",
      );
  }
});
test("older operation and collection formats, unsupported versions and unsafe keys", () => {
  for (const head of [
    { swagger: "2.0", host: "example.invalid" },
    { openapi: "3.0.3" },
    { openapi: "3.1.1" },
  ]) {
    const content = JSON.stringify({
      ...head,
      info: { title: "Legacy" },
      paths: {
        "/test": {
          post: { summary: "Input", responses: { 200: { description: "OK" } } },
        },
      },
    });
    assert.equal(
      read([{ name: "legacy.json", content }], defaults).items[1].request
        .method,
      "POST",
    );
  }
  const older = files["03-postman.json"].replace("v2.1.0", "v2.0.0");
  assert.equal(
    read([{ name: "c.json", content: older }], defaults).items[1].request
      .method,
    "QUERY",
  );
  for (const content of [
    '{"__proto__":{"polluted":1}}',
    '{"format":"TGAM","version":"999","items":[]}',
    '{"openapi":"4.0.0"}',
  ]) {
    const result = read([{ name: "bad.json", content }], defaults);
    assert.ok(result.issues.length);
    assert.equal(result.items.length, 0);
  }
});
test("multipart interchange keeps duplicate slots without granting a file binding", async () => {
  const { promote, schemaFor, specPayload } = await load("payload");
  const { items } = study("04-requestly.json");
  const u = items[1];
  u.request = promote(
    JSON.stringify({
      mode: "formdata",
      formdata: [
        { key: "tag", value: "one" },
        { key: "attachment", type: "file", src: "/private/local.pdf" },
        { key: "tag", value: "two" },
      ],
    }),
    u.request,
  );
  const packet = { items: [...blank.items, ...items], version: 1 },
    selected = new Set(items.map((x) => x.id));
  const write = (format) => generate(packet, selected, { ...initial, format });
  for (const format of [
    "TGAM Native JSON",
    "Postman Collection 2.1",
    "Requestly Collection 1.0.0",
  ]) {
    const result = write(format);
    assert.doesNotMatch(result.source, /local\.pdf|private/);
    if (format === "TGAM Native JSON") assert.equal(result.data.version, "1.3");
    const imported = read(
      [{ name: "test.json", content: result.source }],
      defaults,
    );
    const d = imported.items.find((x) => x.kind === "request").request;
    assert.equal(d.mode, "Multipart", format);
    assert.deepEqual(
      d.payload.parts.map((x) => [x.key, x.kind, x.value]),
      [
        ["tag", "Text", "one"],
        ["attachment", "File", ""],
        ["tag", "Text", "two"],
      ],
    );
  }
  const media = "multipart/form-data",
    schema = schemaFor(u.request, "3.2.0").content[media];
  const restored = specPayload(media, schema, newItem("request").request);
  assert.deepEqual(
    restored.payload.parts.map((p) => p.key),
    ["tag", "attachment", "tag"],
  );
  assert.equal(
    promote('{"mode":"file","file":{"content":"abc"}}', u.request),
    null,
  );
});

test("Native JSON preserves comments and image identity, public ZIP contains only referenced images", async () => {
  const copy = structuredClone(snapshot);
  const request = copy.items[3];
  const image = "assets/00000000-0000-0000-0000-000000000001.gif",
    privateImage = image.replace("1.gif", "2.gif");
  const picture = {
    type: "image/gif",
    data: "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
  };
  const book = request.settings.book;
  book.assets = { [image]: picture, [privateImage]: picture };
  book.docs = "![private](" + privateImage + ")";
  book.publish.description = "![public](" + image + ")";
  request.request.stripComments = true;
  request.request.body = '/* disabled */ {"v":1}';
  const write = (format, extra = {}) =>
    generate(copy, ids, { ...initial, format, ...extra });
  const native = write("TGAM Native JSON");
  const imported = read(
    [{ name: "editing.tgam.json", content: native.source }],
    defaults,
  ).items.find((i) => i.name === request.name);
  assert.equal(imported.request.stripComments, true);
  assert.deepEqual(imported.settings.book.assets, book.assets);
  const out = write("OpenAPI 3.2.0", { assetZip: true });
  assert.deepEqual(Object.keys(out.assets), [image]);
  assert.ok(!out.source.includes(privateImage));
  const { portable } = await load("write");
  const { unzipSync } = await import("fflate");
  const archive = unzipSync(await portable(out.source, out.assets, false));
  assert.deepEqual(Object.keys(archive).sort(), [image, "openapi.json"]);
  assert.equal(Buffer.from(archive[image]).toString("base64"), picture.data);
  assert.match(request.request.body, /disabled/);
});

test("automation exports image-free OpenAPI ZIPs and defers embedded image review to the GUI", async () => {
  const { output: exportDefinitions } = await server.ssrLoadModule(
    "/apps/web/src/mcp/exchange.ts",
  );
  const { unzipSync } = await import("fflate");
  const args = {
    format: "OpenAPI 3.2.0",
    yaml: true,
    options: { assetZip: true },
  };
  const { content } = await exportDefinitions(snapshot, args);
  const archive = unzipSync(Buffer.from(content, "base64"));
  assert.deepEqual(Object.keys(archive), ["openapi.yaml"]);
  assert.match(Buffer.from(archive["openapi.yaml"]).toString(), /query:/);
  const copy = structuredClone(snapshot);
  copy.items[3].settings.book.publish.description =
    "![Pixel](data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==)";
  await assert.rejects(
    exportDefinitions(copy, args),
    /Review images in the TGAM export dialog/,
  );
});

test("Requestly 1.1 bulk import preserves parents, typed HTTP inputs and example ownership", () => {
  const collection = {
    id: "root",
    name: "Collection",
    type: "collection",
    data: {},
  };
  const folder = {
    ...collection,
    id: "folder",
    name: "Folder",
    parentId: "root",
  };
  const api = (id, body, auth, extra = {}) => ({
    id,
    name: id,
    parentId: "folder",
    type: "api",
    data: {
      type: "http",
      request: { url: "{{url}}", method: "POST", body, ...extra },
      auth,
    },
  });
  const login = api(
    "login",
    {
      contentType: "form",
      formUrlEncoded: [
        { key: "grant_type", value: "client_credentials", isEnabled: true },
      ],
    },
    { type: "basic_auth", username: "{{client}}", password: "{{secret}}" },
  );
  login.data.scripts = {
    postResponse:
      'rq.environment.set("token", rq.response.json().access_token)',
  };
  const info = api(
    "info",
    { contentType: "none" },
    { type: "bearer_token", token: "{{token}}" },
  );
  const sample = {
    ...api("ex", { contentType: "json", raw: "{}" }),
    type: "example",
    parentId: "info",
  };
  const upload = api(
    "upload",
    {
      contentType: "multipart/form-data",
      formData: [
        { type: "file", key: "f", value: [{ path: "/private/file" }] },
      ],
    },
    { type: "api_key", key: "X-Key", value: "{{key}}", placement: "header" },
  );
  const raw = api(
    "raw",
    { contentType: "raw", rawContentType: "application/xml", raw: "<x/>" },
    null,
    {
      headers: [{ key: "", value: "unused" }],
      queryParams: [{ key: "q", value: "abc", description: "b".repeat(1001) }],
    },
  );
  raw.description = "a".repeat(4001);
  const bulk = {
    meta: { version: "1.1.0" },
    records: [
      sample,
      login,
      folder,
      info,
      collection,
      upload,
      raw,
      { ...info, deleted: true },
    ],
  };
  const b = read(
    [{ name: "example.json", content: JSON.stringify(bulk) }],
    defaults,
  );
  const item = (id) => b.items.find((i) => i.id === "rq:" + id);
  assert.equal(b.items.length, 6);
  assert.equal(item("folder").kind, "folder");
  assert.equal(item("login").parent, item("folder").id);
  assert.equal(item("login").request.mode, "Form");
  assert.equal(item("login").request.form[0].value, "client_credentials");
  assert.equal(item("login").settings.auth.mode, "Basic");
  assert.equal(item("login").settings.auth.value, "{{secret}}");
  assert.equal(item("login").settings.scripts.post.enabled, true);
  assert.match(
    item("login").settings.scripts.post.code,
    /tgam\.environment\.set/,
  );
  assert.equal(item("info").request.mode, "None");
  assert.equal(item("info").settings.auth.value, "{{token}}");
  assert.equal(item("info").settings.book.examples[0].publication, "None");
  assert.equal(
    item("info").settings.book.examples[0].input.request.mode,
    "JSON",
  );
  assert.equal(item("upload").request.payload.parts[0].kind, "File");
  assert.equal(item("upload").settings.auth.mode, "API key");
  assert.ok(!JSON.stringify(b).includes("/private/file"));
  assert.equal(item("raw").request.mode, "XML");
  assert.ok(item("raw").settings.book.docs.includes(raw.description));
  assert.ok(item("raw").settings.book.docs.includes("b".repeat(1001)));
  assert.ok(b.issues.some((i) => i.includes("without a name")));
  assert.ok(plan(blank, b, {}, new Map()).rows.every((x) => !x.blocked));
});

test("Requestly 1.1 environments preserve shared secrets and exclude machine-local values", () => {
  const env = {
    meta: { version: "1.1.0" },
    environments: [
      {
        name: "Testing",
        id: "env",
        variables: {
          key: { type: "secret", syncValue: "sensitive" },
          url: { isEnabled: false, syncValue: "shared", localValue: "private" },
        },
      },
    ],
  };
  const parse = () =>
    read([{ name: "env.json", content: JSON.stringify(env) }], defaults);
  const b = parse();
  assert.equal(b.items[0].kind, "environment");
  assert.deepEqual(
    b.items[0].settings.variables.map((v) => [v.value, v.enabled]),
    [
      ["sensitive", true],
      ["shared", false],
    ],
  );
  assert.doesNotMatch(JSON.stringify(b), /private/);
  env.meta.version = "9.0.0";
  assert.equal(parse().items.length, 0);
});

for (const [prefix, format] of [
  ["rq", "Requestly"],
  ["pm", "Postman"],
]) {
  test(format + " script conversion executes against the real guest", () => {
    const convert = (code, phase) => {
      const result = translate(
        code.replaceAll("vendor.", prefix + "."),
        format,
        phase,
      );
      assert.deepEqual(result.warnings, []);
      return result.code;
    };
    const before = convert(
      [
        'const moment=require("moment"), uuid=require("uuid");',
        'vendor.request.body.raw = JSON.stringify({date:moment().format("DD/MM/YYYY HH:mm:ss"), id:uuid.v4(), method:vendor.request.method});',
        'vendor.environment.set("saved", "one");',
        'vendor.collectionVariables.set("collection",vendor.environment.get("saved"));',
        'vendor.globals.set("root",vendor.collectionVariables.get("collection"));',
        'vendor.variables.set("local",vendor.globals.get("root"));',
        'tgam.assert(vendor.variables.has("local") && vendor.variables.get("local")==="one");',
        'vendor.variables.unset("local");vendor.environment.unset("saved");',
        'vendor.setEnvironmentVariable("legacy","a");vendor.environment.setEnvironmentVariable("legacy2","b");',
        'postman.setEnvironmentVariable("legacy3","c");',
      ].join("\n"),
      "pre",
    );
    const after = convert(
      [
        'vendor.test("example",()=>{',
        "vendor.response.to.have.status(422);",
        "vendor.expect(vendor.response.statusCode).to.equal(vendor.response.code);",
        'vendor.expect(vendor.response.text()).is.to.include("id","message");',
        'vendor.expect(vendor.response.json()).to.have.property("id");',
        "vendor.expect(vendor.response.json().id).to.be.oneOf([42,43]);",
        "vendor.expect(vendor.response.json().id).to.below(43);",
        "vendor.expect(vendor.response.json().id).to.above(41);",
        "vendor.expect(vendor.response.json()).to.not.eql(null);",
        "vendor.expect(vendor.response.json()).to.not.eql();",
        "vendor.expect({a:1,b:2}).to.deep.equal({b:2,a:1});",
        'vendor.expect(JSON.parse(vendor.request.body.raw).method).to.eql("QUERY");',
        'vendor.expect(JSON.parse(vendor.request.body).method).to.equal("QUERY");',
        'vendor.environment.set("result", vendor.response.json().id);',
        "});",
      ].join("\n"),
      "post",
    );
    const [pre, post] = run(before, after, (p) => {
      p.parents.push({
        ...newItem("collection", null, "Collection"),
        id: "col",
      });
      p.environment = {
        ...newItem("environment", null, "Environment"),
        id: "env",
      };
    });
    assert.equal(pre.failure, undefined);
    assert.equal(post.failure, undefined);
    assert.match(
      JSON.parse(pre.request.body).id,
      /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/,
    );
    assert.match(
      JSON.parse(pre.request.body).date,
      /^\d\d\/\d\d\/\d{4} \d\d:\d\d:\d\d$/,
    );
    assert.deepEqual(
      post.events.map((x) => x.kind),
      ["pass", "done"],
      JSON.stringify(post.events),
    );
    assert.deepEqual(post.session, []);
    assert.deepEqual(
      post.changes.map((x) => [x.id, x.key, x.after.value]),
      [
        ["root", "root", "one"],
        ["col", "collection", "one"],
        ["env", "legacy", "a"],
        ["env", "legacy2", "b"],
        ["env", "legacy3", "c"],
        ["env", "result", "42"],
      ],
    );
  });
}
test("conversion diagnostics distinguish comments, literals, invalid syntax and unavailable operations", () => {
  const ok = translate(
    '/* pm.foo */ const x="rq.expect(1).to.equal(2)";',
    "Postman",
  );
  assert.deepEqual(ok.warnings, []);
  assert.match(ok.code, /"rq.expect\(1\).to.equal\(2\)";$/);
  for (const input of [
    "pm.sendRequest('test')",
    "rq.response.json(",
    "with({}){}",
    "require('fs')",
    "moment().add(1)",
    "rq.request.body.raw='x'",
    "pm.expect(0).to.satisfy(x=>x)",
  ])
    assert.ok(translate(input, "Postman").warnings.length, input);
  assert.ok(validate("tgam.request.body.unknown()", "pre").length);
  assert.ok(validate("tgam.response.json()", "pre").length);
});
test("URL and qryParams merge when separate, disabled or equivalent, and disagree only on conflicting values", () => {
  const parse = (url, query) => {
    const data = JSON.parse(files["03-postman.json"]);
    data.item[0].request.url = { raw: "https://example.test" + url, query };
    return read(
      [{ name: "postman.json", content: JSON.stringify(data) }],
      defaults,
    );
  };
  const params = [
    { key: "a", value: "a b" },
    { key: "x", value: "1", disabled: true },
    { key: "a", value: "" },
  ];
  for (const address of ["/", "/?a=a%20b&a", "/?a=a%20b&x=1&a="]) {
    const b = parse(address, params);
    assert.equal(b.mismatches.length, 0);
    assert.deepEqual(
      b.items[1].request.params.map((p) => [p.key, p.value, p.enabled]),
      [
        ["a", "a b", true],
        ["x", "1", false],
        ["a", "", true],
      ],
    );
  }
  assert.equal(parse("/?a=1", []).items[1].request.params[0].value, "1");
  assert.equal(parse("/?a=1", [{ key: "a", value: "2" }]).mismatches.length, 1);
});
test("Requestly encoded qryParams keep the original wire URL, including spaces and colons", () => {
  const url =
    "http://{{device_ip}}/cgi-bin/global.cgi?action=setCurrentTime&time=2025-04-10%2015:41:30&x%20y=a%2Bb&x%20y=a+b&literal=%ZZ";
  const queryParams = [
    { key: "action", value: "setCurrentTime" },
    { key: "time", value: "2025-04-10%2015:41:30", description: "clock" },
    { key: "x%20y", value: "a+b" },
    { key: "x y", value: "a+b" },
    { key: "literal", value: "%ZZ" },
  ];
  const parse = () =>
    read(
      [
        {
          name: "clock.json",
          content: JSON.stringify({
            meta: { version: "1.1.0" },
            records: [
              { id: "camera", type: "collection", name: "Camera" },
              {
                id: "clock",
                parentId: "camera",
                type: "api",
                name: "Clock",
                data: {
                  type: "http",
                  request: { method: "GET", url, queryParams },
                },
              },
            ],
          }),
        },
      ],
      defaults,
    );
  const b = parse();
  assert.deepEqual(b.mismatches, []);
  const request = b.items.find((i) => i.kind === "request").request;
  assert.equal(urlText(request), url);
  assert.equal(request.params[1].value, "2025-04-10 15:41:30");
  assert.equal(request.params[1].description, "clock");
  assert.deepEqual(
    request.params.slice(2).map((p) => p.value),
    ["a+b", "a b", "%ZZ"],
  );
  queryParams[1].value = "2025-04-10%2015:41:31";
  assert.equal(parse().mismatches.length, 1);
});

test("option refresh keeps edits and URL decisions unless a new URL policy overrides them", () => {
  const data = JSON.parse(files["03-postman.json"]);
  delete data.info._postman_id;
  delete data.item[0].id;
  data.item[0].request.url = {
    raw: "https://example.test/?a=1",
    query: [{ key: "a", value: "2" }],
  };
  const source = [{ name: "input.json", content: JSON.stringify(data) }];
  const ids = new Map();
  const parse = (url) =>
    read(source, { ...defaults, url }, structuredClone(ids));
  const original = read(source, defaults, ids);
  const current = structuredClone(original);
  const request = current.items[1];
  request.request.params = current.mismatches.shift().rawRows;
  request.request.body = "manual";
  const choices = { [request.id]: { name: "Manual name" } };
  const again = refreshAnalysis(original, current, parse("Ask"), choices);
  assert.deepEqual(again.choices, choices);
  assert.deepEqual(again.batch.mismatches, []);
  assert.equal(again.batch.items[1].request.params[0].value, "1");
  const overridden = refreshAnalysis(
    original,
    current,
    parse("Structured"),
    choices,
  );
  assert.equal(overridden.batch.items[1].request.params[0].value, "2");
  assert.equal(overridden.batch.items[1].request.body, "manual");
  assert.notEqual(read(source, defaults).items[1].id, request.id);
});

test("script warnings count affected items independently of mandatory URL choices", () => {
  const data = JSON.parse(files["03-postman.json"]);
  data.item[0].event = ["prerequest", "test"].map((listen) => ({
    listen,
    script: { exec: ["fetch(url)"] },
  }));
  const batch = read(
    [{ name: "case.json", content: JSON.stringify(data) }],
    defaults,
  );
  const uid = batch.items[1].id;
  const list = (choices) =>
    reviewList(
      plan(blank, batch, choices, new Map()).rows,
      batch,
      choices,
      new Set(),
      () => "Workspace",
    );
  const initial = list({});
  assert.equal(initial.counts.get("Script warnings"), 1);
  assert.equal(initial.unresolved, 1);
  const issueRow = initial.entries.find((e) => e.id === uid);
  assert.equal(issueRow.status, "Needs review");
  assert.deepEqual(issueRow.issues.map((i) => i.phase).sort(), ["post", "pre"]);
  assert.ok(
    issueRow.issues.every(
      (i) => i.expression === "fetch(…)" && i.message.includes("unavailable"),
    ),
  );
  const skipped = list({ [uid]: { mode: "skip" } });
  assert.equal(skipped.unresolved, 0);
  assert.equal(skipped.counts.get("Script warnings"), 1);
  batch.mismatches = [];
  assert.equal(list({}).unresolved, 0);
});

test("value review keeps definitions and references, targets each literal once, and reverses edits", () => {
  const items = study("03-postman.json").items;
  const [collection, request] = items;
  collection.settings.variables = [
    { key: "imported_password", value: "existing", enabled: true },
  ];
  request.settings.headers.push(
    { key: "X-API-Key", value: "{{api-key}}" },
    { key: "Authorization", value: "Bearer {{token}}" },
  );
  request.request.body =
    '{"password":"DEMO-ONLY", "token":"{{token}}","password":"other","id":9007199254740993}';
  request.request.params = [
    { key: "token", value: "DEMO-ONLY", raw: "token=DEMO-ONLY", enabled: true },
  ];
  const findings = scan(items);
  assert.equal(findings.length, 4);
  const choices = new Map(
    findings.map((f) => [
      f.id,
      { action: "Extract to variable", value: f.value },
    ]),
  );
  const [c, r] = applyReview(items, findings, choices);
  assert.equal(c.settings.variables.length, 3);
  const vars = new Map(c.settings.variables.map((f) => [f.key, f.value]));
  const resolve = (s) =>
    s.replace(/\{\{(.*?)\}\}/g, (m, k) => vars.get(k) ?? m);
  assert.equal(resolve(r.request.body), request.request.body);
  assert.equal(resolve(r.settings.headers[0].value), "Bearer DEMO-ONLY");
  assert.equal(r.request.params[0].raw, undefined);
  assert.equal(resolve(r.request.params[0].value), "DEMO-ONLY");
  for (const d of choices.values()) d.action = "Clear";
  assert.equal(
    applyReview(items, findings, choices)[1].request.body,
    '{"password":"", "token":"{{token}}","password":"","id":9007199254740993}',
  );
  for (const d of choices.values()) d.action = "Keep";
  assert.deepEqual(applyReview(items, findings, choices), items);
});
test("Postman preserves activation and exports current scripts as written by default", () => {
  const data = JSON.parse(files["03-postman.json"]);
  data.item[0].event.push({
    listen: "prerequest",
    disabled: true,
    script: { exec: ["pm.environment.set('x','y')"] },
  });
  const b = read(
    [{ name: "test.json", content: JSON.stringify(data) }],
    defaults,
  );
  const exported = generate(
    { items: b.items },
    new Set(b.items.map((i) => i.id)),
    { ...initial, format: "Postman Collection 2.1" },
  );
  const again = read(
    [{ name: "again.json", content: exported.source }],
    defaults,
  );
  assert.equal(again.items[1].settings.scripts.pre.enabled, false);
  assert.equal(again.items[1].settings.scripts.post.enabled, true);
  assert.equal(again.items[1].settings.book?.foreign, undefined);
});

test("mixed Postman events preserve disabled code without running it", () => {
  const data = JSON.parse(files["03-postman.json"]);
  data.item[0].event = [
    { listen: "test", script: { exec: ["pm.test('enabled',()=>{});"] } },
    {
      listen: "test",
      disabled: true,
      script: { exec: ["throw Error('disabled')"] },
    },
  ];
  const b = read(
    [{ name: "events.json", content: JSON.stringify(data) }],
    defaults,
  );
  const hook = b.items[1].settings.scripts.post;
  assert.equal(hook.enabled, true);
  assert.match(hook.code, /\/\/ throw Error/);
  assert.equal(run("", hook.code).at(-1).failure, undefined);
  const exported = generate(
    { items: b.items },
    new Set(b.items.map((i) => i.id)),
    { ...initial, format: "Postman Collection 2.1" },
  );
  const events = exported.data.item[0].event;
  assert.equal(events.length, 1);
  assert.equal(events[0].disabled, false);
  assert.equal(events[0].script.exec.join("\n"), hook.code);
});
test("opt-in extraction on export stores the value once and keeps the saved source intact", () => {
  const items = study("03-postman.json").items;
  const snapshot = { items: [blank.items[0], ...items] };
  const ids = new Set(items.map((i) => i.id));
  const source = JSON.stringify(items);
  for (const format of ["TGAM Native JSON", "Postman Collection 2.1"]) {
    const result = generate(snapshot, ids, { ...initial, format }, (units) => {
      const findings = scan(units);
      return applyReview(
        units,
        findings,
        new Map(
          findings.map((f) => [
            f.id,
            { value: f.value, action: "Extract to variable" },
          ]),
        ),
      );
    });
    const after = read(
      [{ name: "collection.json", content: result.source }],
      defaults,
    );
    const variable = after.items
      .find((i) => i.kind === "collection")
      .settings.variables.find((v) => v.value === "DEMO-ONLY");
    assert.ok(variable?.enabled);
    assert.equal(
      after.items.find((i) => i.kind === "request").settings.headers[0].value,
      "Bearer {{" + variable.key + "}}",
    );
    assert.equal(JSON.stringify(items), source);
  }
});

test("scoped environments match only under the resolved parent", () => {
  const unit = (kind, id, parent = null) => ({
    ...newItem(kind, parent, id),
    id,
    position: 0,
  });
  const a = unit("folder", "a", "root"),
    b = unit("folder", "b", "root");
  const env = unit("environment", "env", a.id);
  const items = [...blank.items, unit("collection", "root"), a, b, env];
  const s = { ...blank, items };
  const selection = new Set([env.id]);
  const exported = generate(s, selection, initial);
  assert.equal(exported.data.version, "1.3");
  assert.deepEqual(exported.included, new Set(["ws", "root", "a", "env"]));
  assert.deepEqual(
    exported.data.items.map((i) => i.id),
    ["ws", "root", "a", "env"],
  );
  const older = read(
    [
      {
        name: "older.json",
        content: JSON.stringify({ ...exported.data, version: "1.2" }),
      },
    ],
    defaults,
  );
  assert.equal(older.items.length, 0);
  assert.match(older.issues.join(" "), /Invalid native definition/);
  const foreign = generate(s, selection, {
    ...initial,
    format: "Postman Collection 2.1",
  });
  assert.match(foreign.issues.join(" "), /scoped environment/);
  assert.deepEqual(foreign.data.item[0].item, []);
  const packet = pack(s, new Set(items.map((i) => i.id)));
  const parsed = read(
    [{ name: "in.json", content: JSON.stringify(packet) }],
    defaults,
  );
  const result = plan(blank, parsed, {}, new Map());
  assert.ok(result.rows.every((r) => !r.blocked));
  const local = {
    items: [...blank.items, ...result.output.changes],

    version: 1,
  };
  const byId = (uid) => local.items.find((i) => i.externalId === "tgam-" + uid);
  const saved = byId(env.id);
  assert.equal(saved.parent, byId(a.id).id);
  assert.equal(plan(local, parsed, {}, new Map()).output.changes.length, 0);
  saved.description = "local edit";
  const incoming = parsed.items.find((i) => i.id === env.id);
  incoming.parent = b.id;
  const merged = plan(local, parsed, {}, new Map());
  const moved = merged.output.changes.find((i) => i.name === env.name);
  assert.notEqual(moved.id, saved.id);
  assert.equal(moved.parent, byId(b.id).id);
  assert.equal(saved.description, "local edit");
  assert.deepEqual(merged.output.remove, []);
});

test("external imports use the single folder, collection or reviewed destination", () => {
  const parse = (data, options = defaults) =>
    read([{ name: "import.json", content: JSON.stringify(data) }], options);
  const data = {
    schema_version: "1.0.0",
    records: [
      { id: "api", type: "collection", name: "API" },
      {
        id: "child",
        collectionId: "api",
        type: "collection",
        name: "Only folder",
      },
    ],
    environments: [{ id: "e", name: "Test", variables: {} }],
  };
  const environment = (p) => p.items.find((i) => i.kind === "environment");
  assert.equal(environment(parse(data)).parent, "rq:child");
  data.records.push({
    id: "two",
    collectionId: "api",
    type: "collection",
    name: "Other",
  });
  assert.equal(environment(parse(data)).parent, "rq:api");
  data.records = [];
  const existing = {
    ...blank,
    items: [
      ...blank.items,
      { ...newItem("collection", null, "A"), id: "existing", position: 0 },
    ],
  };
  const imported = parse(data);
  assert.equal(
    plan(existing, imported, {}, new Map(), false, "existing").output.changes[0]
      .parent,
    "existing",
  );
  assert.equal(
    plan(
      existing,
      imported,
      { "rq:e": { environmentParent: null } },
      new Map(),
      false,
      "existing",
    ).output.changes[0].parent,
    null,
  );
  const api = {
    openapi: "3.1.0",
    info: { title: "API" },
    servers: [
      { url: "https://test.invalid/", description: "Test" },
      { url: "https://prod.invalid", description: "Production" },
    ],
    paths: { "/hello": { get: { tags: ["Greetings"], responses: {} } } },
  };
  assert.equal(environment(parse(api)), undefined);
  const spec = parse(api, { ...defaults, serverEnvironments: true });
  const envs = spec.items.filter((i) => i.kind === "environment");
  assert.deepEqual(
    envs.map((i) => i.settings.variables[0].value),
    ["https://test.invalid", "https://prod.invalid"],
  );
  assert.ok(
    envs.every(
      (e) => e.parent === spec.items.find((i) => i.kind === "folder").id,
    ),
  );
  assert.deepEqual(spec.items[0].settings.variables, []);
});

test("refresh preserves environment placement and searchable paths for a collection with separate environment files", () => {
  const source = [
    {
      name: "collection.json",
      content: JSON.stringify({
        meta: { version: "1.1.0" },
        records: [{ id: "api", type: "collection", name: "Example" }],
      }),
    },
    ...["Dev", "Staging", "Production"].map((name) => ({
      name: name + ".json",
      content: JSON.stringify({
        meta: { version: "1.1.0" },
        environments: [{ id: name, name, variables: {} }],
      }),
    })),
  ];
  const original = read(source, defaults);
  const choices = {
    "rq:Dev": { environmentParent: null },
    "rq:api": { name: "Renamed" },
  };
  const fresh = read(source, { ...defaults, implicit: false });
  const refreshed = refreshAnalysis(original, original, fresh, choices);
  const planned = plan(blank, refreshed.batch, refreshed.choices, new Map());
  const names = new Map(planned.output.changes.map((i) => [i.id, i.name]));
  const listing = reviewList(
    planned.rows,
    refreshed.batch,
    refreshed.choices,
    new Set(),
    (id) => names.get(id) ?? "Workspace",
  );
  assert.equal(listing.unresolved, 0);
  assert.deepEqual(
    listing.entries.map((e) => e.name),
    ["Renamed", "Workspace / Dev", "Renamed / Staging", "Renamed / Production"],
  );
});

test("generated OpenAPI server environments keep their decisions on option refresh", () => {
  const source = [
    {
      name: "api.json",
      content: JSON.stringify({
        openapi: "3.1.0",
        info: { title: "Example" },
        servers: [{ url: "https://example.test" }],
        paths: {},
      }),
    },
  ];
  const generated = new Map();
  const options = { ...defaults, serverEnvironments: true };
  const original = read(source, options, generated);
  const env = original.items.find((i) => i.kind === "environment");
  const choices = { [env.id]: { name: "Sandbox", environmentParent: null } };
  const fresh = read(
    source,
    { ...options, media: false },
    structuredClone(generated),
  );
  const refreshed = refreshAnalysis(original, original, fresh, choices);
  assert.deepEqual(refreshed.choices, choices);
});

test("remote Markdown images require consent by default and denied domains take precedence", async () => {
  const { imagePolicy, domains } = await server.ssrLoadModule(
    "/apps/web/src/edit/remote.ts",
  );
  const options = {
    loadRemote: false,
    allow: "Docs.Example.org, cdn.example.org",
    block: "private.docs.example.org",
  };
  const check = imagePolicy(options);
  assert.equal(check("https://example.org/a.png"), "ask");
  assert.equal(check("https://notdocs.example.org/a.png"), "ask");
  assert.equal(check("https://a.docs.example.org./a.png"), "load");
  assert.equal(check("https://private.docs.example.org/a.png"), "block");
  const all = imagePolicy({ ...options, loadRemote: true });
  assert.equal(all("https://any.example/a.png"), "load");
  assert.equal(all("https://x.private.docs.example.org/a.png"), "block");
  assert.equal(domains("https://bad.example/path"), null);
  assert.equal(domains("credentials@host"), null);
  assert.equal(
    imagePolicy({ ...options, block: "https://host", loadRemote: true })(
      "https://host/",
    ),
    "block",
  );
});

test("disabled Requestly scripts stay inert, stored originals never replace current code", () => {
  const root = { ...newItem("collection", null, "Services"), id: "root" };
  const request = { ...newItem("request", "root", "Account"), id: "account" };
  request.request.method = "GET";
  request.settings.scripts = {
    pre: { code: "private-pre", enabled: false, inheritance: {} },
    post: { code: "private-post", enabled: false, inheritance: {} },
  };
  request.settings.book = {
    foreign: {
      pre: { source: "raw", converted: "private-pre", format: "Requestly" },
    },
  };
  const packet = { items: [root, request] };
  const write = (extra = {}) =>
    generate(packet, new Set(["account"]), {
      ...initial,
      format: "Requestly Collection 1.0.0",
      ...extra,
    });
  assert.deepEqual(write().data.records[1].data.scripts, {
    preRequest: "// private-pre",
    postResponse: "// private-post",
  });
  assert.equal(write({ omit: ["Scripts"] }).scriptPreviews.length, 0);
  assert.doesNotMatch(write({ omit: ["Scripts"] }).source, /private-/);
  assert.doesNotMatch(JSON.stringify(write().issues), /private-/);
  request.request.method = "QUERY";
  request.settings.book.unsupportedAuth = "unsupported";
  assert.doesNotMatch(write().source, /unsupported/);
});

function setupFixture() {
  const [api, folder, request] = ["collection", "folder", "request"].map(
    (kind, i) => ({
      ...newItem(
        kind,
        i ? String(i - 1) : null,
        ["Store", "Products", "Find products"][i],
      ),
      id: String(i),
      position: i,
    }),
  );
  api.settings.book = { publish: { prefix: "/v1" } };
  request.request = {
    ...request.request,
    method: "QUERY",
    base: "{{base}}/v1/products/:sku",
    mode: "JSON",
    stripComments: true,
    body: '{/*note*/"name":"private","quantity":42}',
    params: [
      { enabled: true, key: "page", value: "3" },
      { enabled: false, key: "disabled", value: "secret" },
    ],
  };
  request.settings.book = {
    examples: [
      {
        id: "demo",
        name: "Example",
        publication: "None",
        output: {
          status: 200,
          reason: "Found",
          headers: [],
          body: '{"total":2,"original":"never"}',
        },
        publicOutput: {
          status: 200,
          reason: "OK",
          headers: [],
          body: '{"total":4}',
        },
      },
    ],
  };
  return [api, folder, request];
}
function stage(
  items,
  plans,
  sections = new Set(setup.areas),
  names = new Map(),
) {
  const changes = setup.setupChanges(items, plans, sections, names);
  return items.map((i) =>
    changes.has(i.id)
      ? { ...i, settings: { ...i.settings, book: changes.get(i.id) } }
      : i,
  );
}
test("Swagger setup prepares a publishable draft from templates, JSON and public examples without copying values", () => {
  const items = setupFixture();
  const original = structuredClone(items);
  const plans = setup.proposals(items, "0", "1"),
    all = new Set(setup.areas);
  const body = plans[0].changes.find((x) => x.area === "Request body").target;
  const response = plans[0].changes.find((x) => x.area === "Responses").target;
  assert.match(
    setup.setupError(items, "0", plans, all, new Map([[body, response.name]])),
    /already exists/,
  );
  const names = new Map([[body, "Search"]]);
  assert.equal(setup.setupError(items, "0", plans, all, names), "");
  const next = stage(items, plans, all, names);
  assert.deepEqual(items, original);
  assert(next.every((i) => i.settings.book.publish.included));
  const out = generate({ items: next, version: 0 }, new Set(["2"]), {
    ...initial,
    format: "OpenAPI 3.2.0",
  });
  const doc = out.data,
    op = doc.paths["/v1/products/{sku}"].query;
  assert.deepEqual(
    op.parameters.map((p) => [p.name, p.in, p.required, p.schema.type]),
    [
      ["sku", "path", true, "string"],
      ["page", "query", false, "integer"],
    ],
  );
  assert.equal(
    op.requestBody.content["application/json"].schema.$ref,
    "#/components/schemas/Search",
  );
  assert.equal(
    doc.components.schemas.Search.properties.quantity.type,
    "integer",
  );
  assert.equal(
    op.responses[200].content["application/json"].schema.$ref,
    "#/components/schemas/" + response.name,
  );
  assert(!/original|disabled|private|secret|never|note|42/.test(out.source));
  const rerun = setup.proposals(next, "0", "1");
  assert.deepEqual(setup.selectedChanges(rerun[0], all), []);
  assert.equal(setup.setupChanges(next, rerun, all, names).size, 0);
});
test("Swagger reseeding only changes selected parts, preserving existing fields, types, paths and examples", () => {
  const seed = setupFixture();
  const items = stage(seed, setup.proposals(seed, "0", "0"));
  const request = items[2],
    book = request.settings.book;
  book.publish.path = "/custom/{sku}";
  request.request.body = '{"quantity":3.4,"added":true}';
  request.request.params.push({ enabled: true, key: "status", value: "ok" });
  book.examples[0].publicOutput.body = '{"total":2,"more":true}';
  const plans = setup.proposals(items, "0", "0");
  const params = stage(items, plans, new Set(["Query parameters"]))[2].settings
    .book;
  assert.equal(params.publish.params.at(-1).key, "status");
  assert.deepEqual(params.schemas, book.schemas);
  const next = stage(items, plans)[2].settings.book;
  assert.equal(next.publish.path, book.publish.path);
  const props = JSON.parse(next.schemas[0].source).properties;
  assert.equal(props.quantity.type, "integer");
  assert.equal(props.name.type, "string");
  assert.equal(props.added.type, "boolean");
  assert.equal(
    JSON.parse(next.schemas[1].source).properties.more.type,
    "boolean",
  );
  assert.equal(next.examples[0].publication, "None");
  const quantity = plans[0].changes.find((c) => c.name === "quantity");
  quantity.selected = true;
  assert.equal(
    JSON.parse(stage(items, plans)[2].settings.book.schemas[0].source)
      .properties.quantity.type,
    "number",
  );
});
test("edited public paths suggest matching required parameters and keep manual choices", () => {
  const items = setupFixture();
  const [plan] = setup.proposals(items, "0", "1");
  const path = plan.changes.find((c) => c.area === "Public paths");
  const sku = plan.changes.find((c) => c.name === "sku");
  sku.value = "integer";
  path.value = "/orders/{orderId}/{sku}";
  const edited = setup.syncPath(plan, true);
  const params = stage(items, [edited])[2].settings.book.publish.params;
  assert.deepEqual(
    params
      .filter((p) => p.location === "path")
      .map((p) => [p.key, p.type, p.required]),
    [
      ["orderId", "string", true],
      ["sku", "integer", true],
    ],
  );
  assert(
    !setup
      .syncPath(edited, false)
      .changes.some((c) => c.area === "Path parameters"),
  );
  path.value = "/orders/{orderId}";
  assert(!setup.syncPath(edited, true).changes.some((c) => c.name === "sku"));
});

test("single-request setup checks siblings exposed by its ancestors", () => {
  const items = setupFixture();
  const sibling = structuredClone(items[2]);
  sibling.id = "3";
  sibling.settings.book.publish = { included: true, path: "/products/{sku}" };
  items.push(sibling);
  const plans = setup.proposals(items, "0", "2");
  assert.deepEqual(
    plans.map((p) => p.unit.id),
    ["2"],
  );
  assert.match(
    setup.setupError(items, "0", plans, new Set(setup.areas), new Map()),
    /Duplicate operation/,
  );
  sibling.settings.book.publish.included = false;
  assert.equal(
    setup.setupError(items, "0", plans, new Set(setup.areas), new Map()),
    "",
  );
});

function swaggerContext(items, scope = "2") {
  const snapshot = { items, version: 1 };
  return {
    snapshot,
    saved: snapshot,
    root: "0",
    scope,
    source: "saved",
    drafts: [],
  };
}
test("Swagger inspection traces inheritance, blockers, overrides and example sources", () => {
  const items = setupFixture();
  const [api, folder, request] = items;
  api.settings.book.publish = {
    included: true,
    prefix: "/v1",
    responses: '{"400":{"description":"Bad"}}',
    schemes: '{"auth":{"type":"http"}}',
    tags: "store",
  };
  folder.settings.book = {
    publish: { tags: "items", security: '[{"auth":[]}]' },
  };
  request.settings.book.publish = { included: true, path: "/products/{sku}" };
  const ctx = swaggerContext(items);
  const inspect = (visibility) =>
    swagger.configuration(ctx, { detail: "full" }, visibility).item;
  const item = inspect("Metadata only");
  assert.equal(item.effectiveInclusion, false);
  assert.equal(item.blockedBy[0].id, "1");
  assert.equal(item.publicPath, "/v1/products/{sku}");
  assert.equal(item.origins["response:400"], "0");
  assert.equal(item.origins.security, "1");
  assert.deepEqual(item.effective.tags, ["store", "items"]);
  assert.equal(item.examples[0].response.source, "public");
  assert.equal(item.examples[0].response.body, undefined);
  assert.equal(
    inspect("Masked content").examples[0].response.body,
    '{"total":4}',
  );
  assert.equal(
    swagger.configuration(
      swaggerContext(items, "0"),
      { limit: 1 },
      "Masked content",
    ).items.length,
    1,
  );
});

test("Swagger validation uses exporter rules, including omissions and version differences", () => {
  const seed = setupFixture();
  const items = stage(seed, setup.proposals(seed, "0", "0"));
  const ctx = swaggerContext(items);
  const pub = items[2].settings.book.publish;
  const run = (format = "OpenAPI 3.2.0") => {
    const result = swagger.validateSwagger(ctx, format);
    const output = () =>
      generate(ctx.snapshot, new Set(["0", "1", "2"]), { ...initial, format });
    if (result.valid) assert.doesNotThrow(output);
    else assert.throws(output);
    return result;
  };
  assert.equal(run().valid, true);
  assert.equal(run("OpenAPI 3.1.0").diagnostics[0].code, "unsupported_method");
  pub.body =
    '{"content":{"application/json":{"schema":{"type":"unrecognized"}}}}';
  pub.security = '[{"missing":[]}]';
  assert.equal(run().valid, true);
  pub.body = '{"$ref":"#/components/schemas/Missing"}';
  assert.equal(run().diagnostics[0].id, "2");
  pub.path = "/products/{missing}";
  assert.equal(run().diagnostics[0].code, "missing_path_parameter");
  delete pub.path;
  assert.equal(run().diagnostics[0].code, "invalid_path");
  pub.included = false;
  assert.equal(run().diagnostics[0].code, "no_operations");
});
test("Swagger validation collects independent errors across the owning API", () => {
  const items = setupFixture();
  for (const i of items) (i.settings.book ??= {}).publish = { included: true };
  const extra = structuredClone(items[2]);
  extra.id = "3";
  extra.settings.book.publish.path = "/other?bad";
  items.push(extra);
  const result = swagger.validateSwagger(swaggerContext(items));
  assert.deepEqual(
    result.diagnostics.filter((d) => d.severity === "error").map((d) => d.id),
    ["2", "3"],
  );
  assert.equal(result.errors, 2);
});

test("Swagger setup revisions preserve manual paths, resync parameters and require explicit example choices", () => {
  const items = setupFixture();
  const ctx = swaggerContext(items, "0");
  const before = structuredClone(items);
  const args = {
    ids: ["1"],
    areas: ["paths", "inclusion", "pathParameters", "examples"],
  };
  const first = reviewSetup(ctx, args);
  assert.deepEqual(items, before);
  assert.equal(first.plan.changes.length, 3);
  const rows = first.result.suggestions;
  const sample = rows.find((s) => s.example),
    path = rows.find((s) => s.area === "paths");
  assert.equal(sample.selected, false);
  assert.throws(() =>
    reviewSetup(
      ctx,
      { ...args, choices: { [sample.key]: true } },
      first.review,
    ),
  );
  const next = reviewSetup(
    ctx,
    {
      ...args,
      choices: {
        [sample.key]: { value: "Response Only" },
        [path.key]: { value: "/items/{item}" },
      },
    },
    first.review,
  );
  const book = next.plan.changes.find((u) => u.id === "2").settings.book;
  assert.equal(book.examples[0].publication, "Response Only");
  assert.deepEqual(
    book.publish.params.map((p) => p.key),
    ["item"],
  );
  assert.equal(book.publish.path, "/items/{item}");
  assert.throws(() => reviewSetup(ctx, { ids: ["outside"] }));
  assert.throws(() => assertFresh({ ...ctx, source: "draft" }, first.review));
  assert.equal(JSON.stringify(next.result).includes("never"), false);
});
test("Swagger incremental setup keeps exclusions and shows conflicts with indirectly included siblings", () => {
  const items = setupFixture();
  const sibling = structuredClone(items[2]);
  sibling.id = "3";
  sibling.settings.book.publish = { included: true, path: "/products/{sku}" };
  items.push(sibling);
  const ctx = swaggerContext(items);
  const review = reviewSetup(ctx, { mode: "initial" });
  assert.equal(review.result.blocked, true);
  assert.equal(review.result.indirect[0].id, "3");
  const incremental = reviewSetup(ctx, { mode: "incremental" });
  assert.equal(incremental.plan.changes.length, 1);
  assert.equal(
    incremental.plan.changes[0].settings.book.publish.included,
    undefined,
  );
  sibling.settings.book.publish.path = "/other";
  assert.equal(
    reviewSetup(ctx, { mode: "initial" }).result.indirect[0].id,
    "3",
  );
});

test("Swagger draft staging enforces field and tab permissions and rejects stale reviews", () => {
  const ctx = {
    ...swaggerContext(setupFixture()),
    source: "draft",
    client: { tabs: [] },
  };
  const { plan, review } = reviewSetup(ctx, {});
  const required = [
    "get_draft",
    "create_draft",
    "update_draft",
    "documentation",
    "examples",
  ];
  for (const k of required)
    assert.throws(
      () =>
        checkDraftPlan(ctx, plan, { methods: required.filter((x) => x !== k) }),
      new RegExp(k),
    );
  assert.equal(checkDraftPlan(ctx, plan, { methods: required }).books.size, 3);
  ctx.client.tabs.push({
    item: ctx.saved.items[2],
    key: "request-draft",
    generation: 0,
  });
  assert.throws(() => assertFresh(ctx, review), /changed/);
  const next = reviewSetup(ctx, {}).review;
  ctx.client.tabs[0].generation++;
  assert.throws(() => assertFresh(ctx, next), /changed/);
});

test("revising a path retires obsolete choices and a renamed model stays consistent", () => {
  const ctx = swaggerContext(setupFixture());
  const first = reviewSetup(ctx, {});
  const path = first.result.suggestions.find((s) => s.area === "paths");
  const sku = first.result.suggestions.find((s) => s.name === "sku");
  const quantity = first.result.suggestions.find((s) => s.name === "quantity");
  const choices = {
    [sku.key]: { value: "integer" },
    [quantity.key]: { schemaName: "Product" },
  };
  const second = reviewSetup(ctx, { choices }, first.review);
  const third = reviewSetup(
    ctx,
    { choices: { ...choices, [path.key]: { value: "/items/{id}" } } },
    second.review,
  );
  assert.equal(third.review.args.choices[sku.key], undefined);
  assert.equal(
    third.result.suggestions.find((s) => s.name === "name").schemaName,
    "Product",
  );
  assert.equal(
    third.plan.changes
      .find((i) => i.id === "2")
      .settings.book.publish.params.find((p) => p.location === "path").key,
    "id",
  );
  assert.throws(() =>
    reviewSetup(ctx, { choices: { unknown: true } }, first.review),
  );
});

test("Swagger draft reads select one workspace context and include live example edits", async () => {
  const items = setupFixture(),
    api = { call: async () => ({ items, version: 2 }) };
  const example = structuredClone(items[2]);
  example.settings.book.examples[0].publication = "Response Only";
  const client = {
    library: { entries: items },
    visible: true,
    tabs: [
      {
        key: "local",
        generation: 3,
        item: example,
        modified: true,
        example: "demo",
      },
    ],
  };
  const a = { methods: ["get_draft"] };
  const read = (args, access = a) =>
    swagger.swaggerContext(api, [client], access, args);
  await assert.rejects(
    read({ id: "2", source: "draft" }, { methods: [] }),
    /get_draft/,
  );
  await assert.rejects(read({ draft: "local", revision: 2 }), /changed/);
  const draft = await read({ draft: "local", revision: 3 });
  assert.equal(
    draft.snapshot.items[2].settings.book.examples[0].publication,
    "Response Only",
  );
  assert.equal(
    (await read({ id: "2" })).snapshot.items[2].settings.book.examples[0]
      .publication,
    "None",
  );
  const { review, result } = reviewSetup(draft, {});
  assert.ok(result.preserved.some((s) => s.reason.includes("open example")));
  client.tabs.push({
    key: "new",
    item: { ...items[2], id: "" },
    modified: true,
  });
  assert.throws(() => assertFresh(draft, review), /changed/);
});
test("Swagger export filters shared, direct and file warnings by request ID without changing the output", async () => {
  const { exportWarnings } = await load("exportWarnings");
  const items = setupFixture();
  const [api, folder, first] = items;
  api.settings.book.publish.included = true;
  folder.settings.book = {
    publish: { included: true, security: '[{"unknown":[]}]' },
  };
  first.settings.book = { publish: { included: true, path: "/one/{id}" } };
  const second = structuredClone(first);
  second.id = "other";
  second.settings.book.publish.path = "/two";
  const image = "assets/ff510bed-aec1-4e3b-9c1b-d6d6ec2df26f.gif";
  second.settings.book.publish.description = "![Missing](" + image + ")";
  const clean = structuredClone(first);
  clean.id = "clean";
  clean.parent = api.id;
  clean.settings.book.publish.path = "/clean";
  items.push(second, clean);
  for (const format of ["Swagger UI ZIP", "OpenAPI 3.2.0"]) {
    const output = generate(
      swaggerContext(items).snapshot,
      new Set(items.map((u) => u.id)),
      { ...initial, format },
    );
    const source = output.source;
    const review = (id, hidden = []) =>
      exportWarnings(output.diagnostics, hidden, output, [], id);
    const all = review("");
    assert.equal(all.total, 3);
    assert.equal(all.counts.get(first.id), 2);
    assert.equal(all.counts.get(second.id), 2);
    assert.ok(!all.counts.has(clean.id));
    assert.deepEqual(review(first.id).issues, []);
    assert.deepEqual(review(second.id).issues, [
      "Missing managed image " + image,
    ]);
    assert.deepEqual(
      review(first.id)
        .findings.map((d) => d.code)
        .sort(),
      ["missing_path_parameter", "missing_scheme"],
    );
    const shared = review(second.id).findings[0];
    assert.equal(shared.id, folder.id);
    assert.deepEqual(shared.affected, [first.id, second.id]);
    const dismissed = review("", [shared.key]);
    assert.equal(dismissed.total, 2);
    assert.equal(dismissed.counts.get(first.id), 1);
    assert.equal(dismissed.counts.get(second.id), 1);
    assert.equal(output.source, source);
  }
});
test("Swagger diagnoses inherited problems once, with owner and exact schema location", () => {
  const seed = setupFixture(),
    items = stage(seed, setup.proposals(seed, "0", "0"));
  const folder = items[1].settings.book.publish;
  folder.security = '[{"secret":[]}]';
  folder.schemes = '{"bad":{"type":"apiKey","in":"bad"}}';
  folder.responses =
    '{"999":{"content":{"bad type":{"schema":{"properties":{"x":{"type":"bad"}}}}}}}';
  const other = structuredClone(items[2]);
  other.id = "second";
  other.settings.book.publish.path = "/another/{sku}";
  items.push(other);
  const run = () => swagger.validateSwagger(swaggerContext(items));
  const result = run();
  for (const code of [
    "invalid_status",
    "invalid_scheme",
    "invalid_response",
    "invalid_media",
    "invalid_schema",
    "missing_scheme",
  ]) {
    const found = result.diagnostics.filter((d) => d.code === code);
    assert.equal(found.length, 1, code);
    assert.equal(found[0].id, "1");
    assert.deepEqual(found[0].affected, ["2", "second"]);
  }
  assert.equal(result.valid, true);
  folder.security = "[";
  folder.responses = "{";
  assert.equal(
    run().diagnostics.filter((d) => d.code === "invalid_json").length,
    2,
  );
});
test("Swagger recovers missing path parameters, keeps local references and blocks collisions", () => {
  const seed = setupFixture(),
    items = stage(seed, setup.proposals(seed, "0", "0"));
  const p = items[2].settings.book.publish;
  p.path = "/a/{new}";
  p.body =
    '{"content":{"application/json":{"schema":{"$ref":"#/components/schemas/Unknown"}}}}';
  const ctx = swaggerContext(items),
    output = () =>
      generate(ctx.snapshot, new Set(["0", "1", "2", "other"]), {
        ...initial,
        format: "OpenAPI 3.2.0",
      });
  const result = output();
  assert.ok(
    result.data.paths["/v1/a/{new}"].query.parameters.some(
      (f) => f.name === "new" && f.required,
    ),
  );
  assert.ok(result.diagnostics.some((d) => d.code === "missing_schema"));
  const other = structuredClone(items[2]);
  other.id = "other";
  other.settings.book.publish.path = "/a/{id}";
  items.push(other);
  assert.throws(output, /same operation/);
  assert.equal(swagger.validateSwagger(ctx).valid, false);
});
test("Swagger consistency sync preserves host and private values and refuses authority changes", async () => {
  const { pathChange, compareRequest } = await load("consistency");
  const seed = setupFixture(),
    items = stage(seed, setup.proposals(seed, "0", "0"));
  const u = items[2],
    q = u.request;
  u.settings.book.publish.path = "/new/{id}";
  q.params.push({ enabled: true, key: "foo", value: "private" });
  const result = compareRequest(items, u);
  assert.equal(result.request.base, "{{base}}/v1/new/{id}");
  assert.equal(result.request.paths[0].unset, true);
  assert.deepEqual(result.inDocs, ["foo"]);
  assert.equal(q.base, "{{base}}/v1/products/:sku");
  assert.equal(pathChange(q, "//other.example"), undefined);
  assert.equal(pathChange(q, "/a?token=bad"), undefined);
  assert.equal(
    pathChange({ ...q, base: "https://api.example/old" }, "/new").base,
    "https://api.example/new",
  );
});
test("Swagger export resolutions preserve saved documents and can restore omitted operations", async () => {
  const { resolved, emptyReview } = await server.ssrLoadModule(
    "/apps/web/src/exchange/Resolutions.tsx",
  );
  const seed = setupFixture(),
    items = stage(seed, setup.proposals(seed, "0", "0"));
  const copy = structuredClone(items[2]);
  copy.id = "second";
  items.push(copy);
  const before = structuredClone(items),
    ctx = swaggerContext(items);
  const plan = emptyReview();
  const run = () =>
    generate(
      resolved(ctx.snapshot, plan),
      new Set(items.filter((u) => !plan.omitted.has(u.id)).map((u) => u.id)),
      { ...initial, format: "OpenAPI 3.2.0" },
    );
  assert.throws(run, /Duplicate/);
  plan.omitted.add(copy.id);
  assert.equal(run().operations.length, 1);
  plan.omitted.clear();
  plan.books.set(copy.id, {
    ...copy.settings.book,
    publish: { ...copy.settings.book.publish, path: "/new/{sku}" },
  });
  assert.equal(run().operations.length, 2);
  assert.deepEqual(items, before);
});
test("Swagger isolates example failures and recognizes schema combinations, cycles and bounds", () => {
  const seed = setupFixture(),
    items = stage(seed, setup.proposals(seed, "0", "0"));
  const book = items[2].settings.book;
  book.schemas = [
    {
      name: "Pet",
      id: "pet",
      source: JSON.stringify({
        type: "object",
        properties: { child: { $ref: "#/components/schemas/Pet" } },
      }),
    },
  ];
  book.publish.body = JSON.stringify({
    content: {
      "application/json": { schema: { $ref: "#/components/schemas/Pet" } },
    },
  });
  book.publish.responses = '{"200":{"description":"OK"}}';
  const example = book.examples[0];
  example.publication = "Response Only";
  const run = () => swagger.validateSwagger(swaggerContext(items));
  assert.equal(
    run().diagnostics.some((d) => d.code === "missing_schema"),
    false,
  );
  example.publicOutput.headers = [
    { key: "Content-Type", value: "application/json", enabled: true },
  ];
  example.publicOutput.body = '{"bad":';
  book.schemas[0].source = '{"oneOf":"bad"}';
  const invalid = run();
  assert.ok(
    invalid.diagnostics.some(
      (d) => d.code === "invalid_example" && d.severity === "error",
    ),
  );
  assert.ok(
    invalid.diagnostics.some(
      (d) => d.code === "invalid_schema" && d.field.includes("oneOf"),
    ),
  );
  example.publication = "None";
  book.schemas[0].source = '{"type":"integer","minimum":5,"maximum":4}';
  assert.ok(run().diagnostics.some((d) => d.code === "schema_bounds"));
  assert.equal(run().valid, true);
  book.schemas[0].source =
    '{"type":["integer","null"],"minimum":0,"maximum":5}';
  assert.ok(
    !run().diagnostics.some((d) =>
      ["schema_bounds", "invalid_schema"].includes(d.code),
    ),
  );
});
test("Swagger filtering keeps global counts and honors dismissal only for nonblocking findings", () => {
  const seed = setupFixture(),
    items = stage(seed, setup.proposals(seed, "0", "0")),
    ctx = swaggerContext(items);
  items[2].settings.book.publish.security = '[{"Missing":[]}]';
  const run = (options) =>
    swagger.validateSwagger(ctx, "OpenAPI 3.1.0", options);
  const first = run({});
  const key = first.diagnostics.find((d) => d.code === "missing_scheme").key;
  ctx.snapshot.dismissed = [
    key,
    first.diagnostics.find((d) => d.severity === "error").key,
  ];
  const filtered = run({ severity: "warning" });
  assert.equal(filtered.valid, false);
  assert.equal(filtered.errors, first.errors);
  assert.ok(!filtered.diagnostics.some((d) => d.key === key));
  assert.equal(
    run({ includeDismissed: true }).diagnostics.find((d) => d.key === key)
      .dismissed,
    true,
  );
});

const oauthFile = (data, name = "oauth.json") => ({
  name,
  content: JSON.stringify(data),
});
const pmFile = (values) =>
  oauthFile({
    info: {
      name: "OAuth",
      _postman_id: "auth",
      schema:
        "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    auth: {
      type: "oauth2",
      oauth2: Object.entries(values).map(([key, value]) => ({
        key,
        value,
        type: Array.isArray(value) ? "array" : "string",
      })),
    },
    item: [
      {
        id: "get",
        name: "List",
        request: { method: "GET", url: "{{host}}/items" },
      },
    ],
  });
const asSnapshot = (batch) => {
  const result = plan(blank, batch, {}, new Map());
  assert.deepEqual(
    result.rows.filter((r) => r.blocked).map((r) => r.blocked),
    [],
  );
  return {
    items: [...blank.items, ...result.output.changes],

    version: 1,
  };
};
const roundTrip = (batch, format, options = {}) => {
  const s = asSnapshot(batch);
  const out = generate(s, new Set(s.items.map((x) => x.id)), {
    ...initial,
    format,
    ...options,
  });
  return read([{ name: "result.json", content: out.source }], defaults);
};
test("Requestly typed OAuth settings, scoped environment, inherited auth and private fields", () => {
  const auth = {
    type: "oauth_2",
    config: {
      grantType: "authorization_code_pkce",
      clientId: "{{client}}",
      clientSecret: "private-marker",
      authUrl: "{{issuer}}/authorize",
      tokenUrl: "{{issuer}}/token",
      callbackUrl: "https://vendor.example/callback",
      scope: "read",
      state: "{{state}}",
      challengeMethod: "S256",
    },
    headerPrefix: "",
    tokenSelection: "id",
    customAuthParams: [{ key: "prompt", value: "login", isEnabled: false }],
    customTokenParams: [
      { key: "audience", value: "{{resource}}", isEnabled: true },
    ],
    customRefreshParams: [{ key: "audience", value: "renew", isEnabled: true }],
  };
  const req = (id, type) => ({
    id,
    type: "api",
    name: id,
    parentId: "c",
    data: {
      type: "http",
      auth: { type },
      request: {
        method: "GET",
        url: "{{host}}/items",
        body: { contentType: "none" },
      },
    },
  });
  const b = read(
    [
      oauthFile({
        meta: { version: "1.1.0" },
        records: [
          { type: "collection", name: "Store", id: "c", data: { auth } },
          req("list", "inherit"),
          req("public", "no_auth"),
        ],
        environments: [
          {
            id: "env",
            name: "QA",
            variables: {
              client: { syncValue: "qa-client", localValue: "private-marker" },
            },
          },
        ],
      }),
    ],
    defaults,
  );
  const c = b.items.find((x) => x.oauth).oauth;
  assert.equal(c.web.client, "{{client}}");
  assert.equal(c.desktop.auth, "client_secret_basic");
  assert.equal(c.headerPrefix, "");
  assert.equal(c.tokenSelection, "id");
  assert.equal(c.authorizationParams[0].enabled, false);
  assert.equal(c.refreshParams[0].value, "renew");
  assert.equal(
    b.items.find((x) => x.name === "list").settings.auth.mode,
    "Inherit",
  );
  assert.equal(
    b.items.find((x) => x.name === "public").settings.auth.mode,
    "No Auth",
  );
  assert.equal(b.items.find((x) => x.kind === "environment").parent, "rq:c");
  assert.doesNotMatch(JSON.stringify(b.items), /private-marker|vendor.example/);
  assert.ok(b.overrides.some((x) => x.value === "private-marker"));
  for (const format of [
    initial.format,
    "Requestly Collection 1.0.0",
    "Requestly Collection 1.1.0",
    "Postman Collection 2.1",
  ]) {
    const back = roundTrip(b, format).items.find((x) => x.oauth).oauth;
    for (const key of [
      "grant",
      "token",
      "scope",
      "headerPrefix",
      "tokenSelection",
      "state",
      "authorizationParams",
      "tokenParams",
      "refreshParams",
    ])
      assert.deepEqual(back[key], c[key], key);
  }
});
test("Postman uses the selected registration, preserves distinct parameter locations and omits secrets", () => {
  const b = read(
    [
      pmFile({
        grant_type: "authorization_code_with_pkce",
        client_authentication: "body",
        clientId: "app",
        clientSecret: "private-marker",
        accessToken: "private-marker",
        codeVerifier: "private-marker",
        authUrl: "https://web.example/auth",
        accessTokenUrl: "https://server.example/token",
        refreshTokenUrl: "https://server.example/refresh",
        headerPrefix: "Token",
        tokenRequestParams: [
          { key: "X-Exchange", value: "hello", addTo: "header" },
          { key: "resourceHint", value: "1", addTo: "queryParams" },
          { key: "resourceHint", value: "2", addTo: "queryParams" },
          { key: "client_secret", value: "private-marker", addTo: "body" },
        ],
        refreshRequestParams: [
          { key: "X-Refresh", value: "hello", addTo: "header" },
        ],
      }),
    ],
    defaults,
  );
  assert.doesNotMatch(JSON.stringify(b.items), /private-marker/);
  const c = b.items.find((x) => x.oauth).oauth;
  assert.equal(c.web.auth, "client_secret_post");
  c.desktopAuthorization = "https://desktop.example/auth";
  c.desktop.client = "native";
  const d = roundTrip(b, "Postman Collection 2.1", {
    registration: "Desktop",
  }).items.find((x) => x.oauth).oauth;
  assert.equal(d.authorization, c.desktopAuthorization);
  assert.equal(d.web.client, "native");
  assert.equal(d.desktop.auth, "client_secret_post");
  assert.equal(d.refreshUrl, c.refreshUrl);
  assert.deepEqual(
    d.tokenQuery.map((x) => x.value),
    ["1", "2"],
  );
  assert.equal(d.exchangeHeaders[0].key, "X-Exchange");
  assert.equal(d.refreshHeaders[0].key, "X-Refresh");
});
test("unsupported OAuth review never retains nested credentials, including legacy Native exports", () => {
  const b = read(
    [
      pmFile({
        grant_type: "unknown",
        username: "private-marker",
        state: "private-marker",
        tokenRequestParams: [{ key: "client_secret", value: "private-marker" }],
      }),
    ],
    defaults,
  );
  assert.doesNotMatch(JSON.stringify(b.items), /private-marker/);
  const container = b.items.find((x) => x.kind === "collection");
  assert.equal(container.settings.book?.unsupportedAuth, undefined);
  container.settings.book ??= {};
  container.settings.book.unsupportedAuth = JSON.stringify({
    type: "oauth2",
    options: { tokenRequestParams: "private-marker" },
  });
  for (const omit of [[], ["OAuth"]])
    assert.doesNotMatch(
      JSON.stringify(roundTrip(b, initial.format, { omit })),
      /private-marker/,
    );
});
test("OpenAPI OAuth uses required scopes, shares identical configurations and preserves alternatives", async () => {
  const { publicOAuth } = await load("oauth");
  const get = (security) => ({
    get: { security, responses: { 200: { description: "OK" } } },
  });
  const flow = {
    deviceAuthorizationUrl: "https://example.org/device",
    tokenUrl: "https://example.org/token",
    refreshUrl: "https://example.org/refresh",
    scopes: { read: "Read", write: "Write" },
  };
  const b = read(
    [
      oauthFile({
        openapi: "3.2.0",
        info: { title: "Store", version: "1" },
        components: {
          securitySchemes: {
            Login: { type: "oauth2", flows: { deviceAuthorization: flow } },
          },
        },
        security: [{ Login: ["read"] }],
        paths: {
          "/a": get(),
          "/b": get(),
          "/c": get([{ Login: ["write"] }]),
          "/d": get([]),
          "/e": get([{}, { Login: ["read"] }]),
        },
      }),
    ],
    defaults,
  );
  assert.deepEqual(
    b.items.filter((x) => x.oauth).map((x) => x.oauth.scope),
    ["read", "write"],
  );
  const requests = b.items.filter((x) => x.kind === "request");
  assert.equal(requests[0].settings.auth.key, requests[1].settings.auth.key);
  assert.equal(requests[3].settings.auth.mode, "No Auth");
  assert.equal(requests[4].settings.book?.unsupportedAuth, undefined);
  assert.equal(requests[4].settings.auth.mode, "No Auth");
  const c = b.items.find((x) => x.oauth).oauth;
  assert.equal(c.grant, "Device Authorization");
  c.desktop.client = "private-marker";
  assert.deepEqual(publicOAuth(c), {
    scheme: {
      type: "oauth2",
      flows: { deviceAuthorization: { ...flow, scopes: { read: "" } } },
    },
    scopes: ["read"],
  });
  asSnapshot(b);
});

test("Legacy grants retain behavior in Native and vendor round trips", () => {
  for (const [grant_type, expected] of [
    ["authorization_code", "Authorization Code"],
    ["authorization_code_with_pkce", "Authorization Code (PKCE)"],
    ["implicit", "Implicit"],
    ["password", "Password Credentials"],
  ]) {
    const b = read(
      [
        pmFile({
          grant_type,
          clientId: "{{app}}",
          authUrl: "{{issuer}}/login",
          ...(grant_type === "implicit"
            ? {}
            : { accessTokenUrl: "{{issuer}}/token" }),
          challengeAlgorithm: "plain",
          codeVerifier: "private-marker",
          username: "private-marker",
          password: "private-marker",
          state: "{{custom_state}}",
          scope: "read",
          addTokenTo: "queryParams",
        }),
      ],
      defaults,
    );
    const c = b.items.find((x) => x.oauth).oauth;
    assert.equal(c.grant, expected);
    assert.equal(c.placement, "query");
    assert.equal(
      c.challengeMethod,
      grant_type.endsWith("pkce") ? "plain" : "S256",
    );
    assert.doesNotMatch(JSON.stringify(b.items), /private-marker/);
    for (const format of [
      initial.format,
      "Postman Collection 2.1",
      "Requestly Collection 1.0.0",
    ]) {
      if (format.startsWith("Requestly")) c.placement = "header";
      const back = roundTrip(b, format).items.find((x) => x.oauth).oauth;
      for (const k of [
        "grant",
        "placement",
        "challengeMethod",
        "state",
        "scope",
        "token",
        "web",
        "desktop",
      ])
        assert.deepEqual(back[k], c[k], format + " " + k);
    }
  }
});
test("OpenAPI and Swagger OAuth password and implicit require their own endpoints", async () => {
  const { openApiOAuth, publicOAuth } = await load("oauth");
  for (const key of ["implicit", "password"]) {
    const f =
      key === "implicit"
        ? { authorizationUrl: "https://issuer/login" }
        : { tokenUrl: "https://issuer/token" };
    const scheme = {
      type: "oauth2",
      flows: { [key]: { ...f, scopes: { read: "" } } },
    };
    for (const version of ["2.0", "3.0.4", "3.1.1", "3.2.0"]) {
      const config = openApiOAuth(
        version === "2.0" ? { type: "oauth2", flow: key, ...f } : scheme,
        ["read"],
        "Login",
        version,
      );
      assert.equal(
        config.grant,
        key === "implicit" ? "Implicit" : "Password Credentials",
      );
      assert.deepEqual(publicOAuth(config), { scheme, scopes: ["read"] });
    }
    assert.equal(
      openApiOAuth(
        { type: "oauth2", flows: { [key]: {} } },
        [],
        "Login",
        "3.2.0",
      ),
      undefined,
    );
  }
});

test("Credential references retain authored names without copying literal values", () => {
  for (const [properties, expected] of [
    [{ accessToken: "{{access}}" }, { manualToken: "{{access}}" }],
    [
      {
        grant_type: "password",
        username: "{{who}}",
        password: "{{login}}",
        clientSecret: "{{service}}",
      },
      {
        username: "{{who}}",
        password: "{{login}}",
        clientSecret: "{{service}}",
      },
    ],
    [
      {
        grant_type: "authorization_code_with_pkce",
        codeVerifier: "{{proof}}",
        clientSecret: "private-marker",
      },
      { codeVerifier: "{{proof}}" },
    ],
  ]) {
    const b = read([pmFile(properties)], defaults);
    assert.doesNotMatch(JSON.stringify(b.items), /private-marker/);
    for (const format of [
      initial.format,
      "Postman Collection 2.1",
      "Requestly Collection 1.0.0",
    ]) {
      if (expected.codeVerifier && format.startsWith("Requestly")) continue;
      const back = roundTrip(b, format).items.find((x) => x.oauth).oauth;
      if (expected.codeVerifier) {
        assert.ok(b.overrides.some((x) => x.value === "private-marker"));
        assert.match(back.credentialRefs.clientSecret, /^\{\{oauth_/);
        delete back.credentialRefs.clientSecret;
      }
      assert.deepEqual(back.credentialRefs, expected);
    }
  }
});

test("native round trips scoped library code and omitting scripts removes libraries", () => {
  const { items } = study("04-requestly.json");
  const owner = items.find((row) => row.kind === "collection");
  owner.settings.datasets = [
    { name: "cases", json: `[{"label":"dataset entry"}]` },
  ];
  owner.settings.libraries = [
    { name: "helpers", code: 'exports.greet = () => "hi";' },
  ];
  const packet = { items: [...blank.items, ...items], version: 1 };
  const selected = new Set(items.map((x) => x.id));
  const exportData = (omit = []) =>
    generate(packet, selected, { ...initial, format: "TGAM Native JSON", omit })
      .source;
  const restore = (content) =>
    read([{ name: "scripts.json", content }], defaults);
  const restored = restore(exportData());
  assert.deepEqual(
    restored.items.find((x) => x.kind === "collection").settings.libraries,
    owner.settings.libraries,
  );
  assert.deepEqual(
    restored.items.find((x) => x.kind === "collection").settings.datasets,
    owner.settings.datasets,
  );
  assert.doesNotMatch(exportData(["Scripts"]), /exports.greet|dataset entry/);
  const bad = JSON.parse(exportData());
  const libs = bad.items.find((row) => row.kind === "collection").settings
    .libraries;
  libs.push(libs[0]);
  assert.equal(restore(JSON.stringify(bad)).items.length, 0);
});

test("SOAP exports preserve native settings and materialize HTTP headers for raw XML", () => {
  const collection = {
    ...newItem("collection", null, "Store"),
    id: "store",
    position: 0,
  };
  const request = {
    ...newItem("request", collection.id, "Lookup"),
    id: "lookup",
    position: 0,
  };
  collection.settings.protocol = "SOAP";
  Object.assign(request.request, {
    mode: "SOAP",
    method: "POST",
    base: "https://example.org/soap",
    body: "<env/>",
    soap: { version: "1.1", action: "urn:Lookup" },
  });
  const source = {
    items: [blank.items[0], collection, request],

    version: 1,
  };
  const selected = new Set(source.items.map((i) => i.id));
  const native = generate(source, selected, initial);
  const loaded = read(
    [{ name: "soap.tgam.json", content: native.source }],
    defaults,
  );
  assert.deepEqual(
    loaded.items.find((i) => i.kind === "request").request.soap,
    request.request.soap,
  );
  const postman = () =>
    generate(source, selected, { ...initial, format: "Postman Collection 2.1" })
      .data.item[0].request;
  assert.equal(postman().body.raw, "<env/>");
  assert.equal(
    postman().header.find((h) => h.key === "SOAPAction").value,
    '"urn:Lookup"',
  );
  collection.settings.headers.push({
    key: "soapaction",
    value: "explicit",
    enabled: true,
    description: "",
  });
  assert.equal(
    postman().header.find((h) => h.key === "soapaction").value,
    "explicit",
  );
});

test("WSDL exchange creates SOAP containers with no Swagger publication", async () => {
  const { sampleWsdl } = await import("../dist/api/apps/api/src/soap-lab.js");
  const packet = read(
    [{ name: "sample.wsdl", content: sampleWsdl("http://localhost:8011") }],
    defaults,
  );
  assert.equal(packet.items.filter((i) => i.kind === "request").length, 2);
  assert.ok(
    packet.items.every((i) =>
      i.kind === "request"
        ? i.request.mode === "SOAP"
        : i.settings.protocol === "SOAP",
    ),
  );
  const all = new Set(packet.items.map((i) => i.id));
  const snapshot = { version: 0, items: packet.items };
  assert.throws(
    () => generate(snapshot, all, { ...initial, format: "Swagger UI ZIP" }),
    /REST collection/,
  );
  const planned = plan({ version: 0, items: [] }, packet, {}, new Map());
  assert.equal(planned.rows.filter((r) => r.blocked).length, 0);
  assert.equal(planned.output.changes.length, 5);
  const repeat = plan(
    { version: 1, items: planned.output.changes },
    packet,
    {},
    new Map(),
  );
  assert.ok(repeat.rows.every((r) => !r.local));
  assert.deepEqual(repeat.output.remove, []);
  assert.ok(
    repeat.rows.every((r) => r.item.externalId === "tgam-" + r.item.id),
  );
});

test("WSDL Web publishes both SOAP versions and round-trips public documentation", async () => {
  const { sampleWsdl } = await import("../dist/api/apps/api/src/soap-lab.js");
  const { items } = read(
    [{ name: "store.wsdl", content: sampleWsdl("https://store.test") }],
    defaults,
  );
  const snapshot = { version: 0, items };
  const ids = new Set(items.map((i) => i.id));
  const root = items[0];
  root.settings.book.wsdl.description = "Store & catalogue";
  items[1].settings.book.wsdl.description = "Primary";
  const req = items[2];
  const book = req.settings.book;
  assert.equal(book.wsdl.input, "{urn:tgam:lab}Lookup");
  assert.equal(book.wsdl.output, "{urn:tgam:lab}Product");
  Object.assign(book.wsdl, {
    tryIt: true,
    description: "Look <up>",
    authentication: "Token",
    faults: "Failure {urn:tgam:lab}Product",
  });
  req.request.body = "PRIVATE ENVELOPE";
  book.examples = [
    {
      id: "1",
      name: "Sample",
      description: "Public description",
      publication: "Full",
      input: { request: req.request, headers: [] },
      publicInput: {
        request: { ...req.request, body: "<example/>" },
        headers: [],
      },
      output: { status: 500, body: "<fault/>", headers: [], reason: "" },
    },
    { id: "2", name: "PRIVATE EXAMPLE", publication: "None" },
  ];
  const file = generate(snapshot, ids, { ...initial, format: "WSDL" });
  assert.doesNotMatch(file.source, /PRIVATE/);
  assert.match(file.source, /soap12:binding/);
  assert.equal(file.operations.length, 2);
  assert.equal(
    generate(snapshot, ids, { ...initial, format: "WSDL Web ZIP" }).source,
    file.source,
  );
  const nativeFile = generate(
    { ...snapshot, items: [...blank.items, ...items] },
    ids,
    initial,
  );
  const restoredNative = read(
    [{ name: "service.tgam.json", content: nativeFile.source }],
    defaults,
  );
  assert.deepEqual(
    restoredNative.items.find((i) => i.id === req.id).settings.book.wsdl,
    book.wsdl,
  );
  const legacy = structuredClone(snapshot);
  legacy.items[2].externalId = "requestly-old";
  legacy.items[2].settings.book.originalBody = "old vendor body";
  for (const format of ["WSDL", "WSDL Web ZIP"])
    assert.equal(
      generate(legacy, ids, { ...initial, format }).source,
      file.source,
    );
  const next = read(
    [{ name: "roundtrip.wsdl", content: file.source }],
    defaults,
  );
  assert.equal(next.items.length, 5, JSON.stringify(next.issues));
  assert.equal(
    next.items[0].settings.book.wsdl.description,
    "Store & catalogue",
  );
  assert.equal(next.items[1].settings.book.wsdl.description, "Primary");
  const restored = next.items[2].settings.book;
  for (const k of [
    "description",
    "authentication",
    "faults",
    "tryIt",
    "action",
    "operation",
    "input",
    "output",
  ])
    assert.equal(restored.wsdl[k], book.wsdl[k], k);
  assert.equal(restored.examples.length, 1);
  assert.equal(restored.examples[0].input.request.body, "<example/>");
  assert.equal(restored.examples[0].output.status, 500);
  assert.equal(restored.examples[0].output.body, "<fault/>");
  assert.equal(restored.examples[0].description, "Public description");
  items[1].settings.book.wsdl.included = false;
  const single = generate(snapshot, ids, { ...initial, format: "WSDL" });
  assert.equal(single.operations.length, 1);
  assert.doesNotMatch(single.source, /example|Primary/);
});

test("WSDL Web setup infers a contract from SOAP structure, reports conflicts and respects exclusions", async () => {
  const { suggestWsdl, publishWsdl } =
    await import("../dist/api/common/api/wsdl-publication.js");
  const { envelope } = await import("../dist/api/common/api/soap.js");
  const root = {
    ...newItem("collection", null, "Shop"),
    id: "shop",
    position: 0,
  };
  root.settings.protocol = "SOAP";
  root.settings.book = { wsdl: { included: true } };
  const req = {
    ...newItem("request", "shop", "Create"),
    id: "op",
    position: 1,
  };
  const xml = (body) => envelope("1.1", body);
  Object.assign(req.request, {
    mode: "SOAP",
    soap: { version: "1.1", action: "urn:create" },
    body: xml(
      '<Order xmlns="urn:shop"><product>PRIVATE</product><product>two</product></Order>',
    ),
  });
  req.settings.book = {
    examples: ["<Receipt/>", "<Fault><detail><Invalid/></detail></Fault>"].map(
      (body) => ({ publication: "None", output: { body: xml(body) } }),
    ),
  };
  const values = suggestWsdl(req);
  assert.equal(values.input, "{urn:shop}Order");
  assert.equal(values.output, "{}Receipt");
  assert.equal(values.faults, "Invalid {}Invalid");
  assert.match(values.schemas, /maxOccurs="unbounded"/);
  req.settings.book.wsdl = {
    ...values,
    endpoint: "https://store.test",
    included: true,
  };
  const compile = (...more) => publishWsdl([root, req, ...more], root.id);
  assert.doesNotMatch(compile().data, /PRIVATE/);
  assert.deepEqual(
    compile().diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  assert.ok(
    compile({ ...req, id: "duplicate" }).diagnostics.some((d) =>
      /Duplicate operation/.test(d.message),
    ),
  );
  req.settings.book.wsdl.schemas = "<bad>";
  assert.ok(
    compile().diagnostics.some(
      (d) => d.section === "Schemas" && d.severity === "error",
    ),
  );
  root.settings.book.wsdl.included = false;
  assert.equal(compile().operations.length, 0);
});

test("browser WSDL retrieval is direct, bounded, credential-isolated and never retried on the API", async (t) => {
  const { retrieve } = await load("../wsdl-client");
  const target = "https://example.test/private?wsdl";
  const { sampleWsdl } = await import("../dist/api/apps/api/src/soap-lab.js");
  const xml = sampleWsdl("https://example.test").replace(
    "<types>",
    '<import namespace="urn:other" location="https://example.test/referenced"/><types>',
  );
  const seen = [];
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  globalThis.fetch = async (url, options) => {
    seen.push(String(url));
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Basic demo");
    if (seen.length === 2) throw Error("CORS");
    return new Response(seen.length === 1 ? xml : " ".repeat(2097153));
  };
  const source = await retrieve(target, "Basic demo");
  const parsed = read([{ name: "contract.wsdl", content: source }], defaults);
  assert.deepEqual(parsed.remote, []);
  assert.doesNotMatch(JSON.stringify(parsed.items), /referenced|Basic demo/);
  await assert.rejects(retrieve(target, "Basic demo"), /Browser access failed/);
  await assert.rejects(retrieve(target, "Basic demo"), /import limit/);
  await assert.rejects(retrieve("file:///contract.wsdl", ""), /HTTP/);
  assert.deepEqual(seen, [target, target, target]);
});

test("Vault exports omit stored values and import mapping pins a chosen definition", async () => {
  const { variableReview } = await load("variableReview");
  const { prepare } = await import("../dist/api/common/api/prepare.js");
  const { field } = await import("../dist/api/common/api/rest.js");
  const u = {
    ...newItem("collection", null, "Orders"),
    id: crypto.randomUUID(),
    position: 0,
  };
  const row = {
    ...field("apiKey", "disposable-vault-value"),
    secureId: crypto.randomUUID(),
    secure: true,
  };
  u.settings.variables = [row];
  u.settings.headers = [field("X-Api", "{{apiKey}}")];
  const req = {
    ...newItem("request", u.id, "Query"),
    id: crypto.randomUUID(),
    position: 0,
  };
  req.request.base = "https://api.example.org/echo";
  req.request.method = "POST";
  req.request.mode = "Text";
  req.request.body = "{{vault:apiKey}}";
  const shadow = field(row.key, "local");
  assert.equal(
    prepare(req, [], [row], [], false, undefined, undefined, false, [shadow])
      .body,
    row.value,
  );
  for (const format of [
    initial.format,
    "Postman Collection 2.1",
    "Requestly Collection 1.0.0",
  ]) {
    const file = generate(
      {
        items: [
          {
            ...newItem("workspace", null, "Shared"),
            id: crypto.randomUUID(),
            position: 0,
          },
          u,
          req,
        ],

        version: 0,
      },
      new Set([u.id, req.id]),
      { ...initial, format },
    );
    assert.ok(
      !file.source.includes(row.value) && !file.source.includes(row.secureId),
    );
    assert.match(file.source, /vault:apiKey/);
    const batch = read(
      [{ name: "input.json", content: file.source }],
      defaults,
    );
    const incoming = batch.items.find((x) => x.kind === "request");
    assert.ok(incoming, JSON.stringify(batch.issues));
    const snap = { version: 0, items: [] };
    const group = variableReview(batch, snap, {}, new Map()).groups[0];
    const pending = group.rows.find((r) => r.n.key === "apiKey");
    assert.ok(pending.n.explicit);
    assert.throws(
      () => prepare(incoming, [], [row], [field(row.key, "private")]),
      /Unresolved Vault/,
    );
    const mapped = variableReview(
      batch,
      snap,
      {},
      new Map([[pending.id, { target: "pin:" + row.secureId }]]),
    ).units.find((u) => u.kind === "request");
    assert.equal(prepare(mapped, [], [row], []).body, row.value);
    assert.equal(
      prepare(mapped, [], [row], [field(row.key, "different")]).body,
      row.value,
    );
    assert.throws(
      () =>
        prepare(mapped, [], [{ ...row, secureId: crypto.randomUUID() }], []),
      /Unresolved Vault/,
    );
  }
  for (const prefix of ["pm", "rq"])
    assert.ok(
      validate(prefix + '.vault.get("a")', "pre").some((w) =>
        w.message.includes("Vault operations"),
      ),
    );
});

test("Variables review builds Model, merges classifications and tracks script writes without values", async () => {
  const { variableReview, importPlan } = await load("variableReview");
  const f = (name, doc) => ({ name, content: JSON.stringify(doc) });
  const src = [
    f("orders.json", {
      info: {
        name: "Orders",
        _postman_id: "orders",
        schema:
          "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
      },
      item: [
        {
          name: "Read",
          id: "read-orders",
          request: {
            method: "GET",
            url: "{{baseUrl}}/orders",
            header: [
              { key: "X-Key", value: "{{vault:token}}" },
              { key: "X-Ordinary", value: "{{token}}" },
            ],
          },
          event: [
            {
              listen: "test",
              script: { exec: ['pm.environment.set("nextToken", "new")'] },
            },
          ],
        },
      ],
    }),
    ...["Dev", "Prod"].map((name, i) =>
      f(name + ".json", {
        _postman_variable_scope: "environment",
        id: name,
        name,
        values: [
          { key: "baseUrl", value: "https://" + name + ".test" },
          {
            key: "token",
            value: "disposable-" + name,
            type: i ? "secret" : "default",
          },
        ],
      }),
    ),
  ];
  const packet = read(src, defaults);
  const snap = { version: 0, items: [] },
    ids = new Map();
  const review = variableReview(packet, snap, {}, new Map());
  const g = review.groups[0];
  assert.equal(g.model.parent, g.root.id);
  assert.equal(
    g.model.settings.variables.find((v) => v.key === "token").secure,
    true,
  );
  assert.ok(g.model.settings.variables.every((v) => v.value === ""));
  assert.ok(g.rows.find((r) => r.n.key === "nextToken").n.writers.size);
  const { output } = importPlan(
    packet,
    snap,
    {},
    new Map(),
    ids,
    "",
    [],
    review,
  );
  assert.ok(!JSON.stringify(output.changes).includes("disposable-Prod"));
  assert.ok(output.variableEdits.some((v) => v.value === "disposable-Prod"));
  assert.deepEqual(
    output.changes
      .find((u) => u.kind === "request")
      .settings.headers.map((v) => v.value),
    ["{{vault:token}}", "{{token}}"],
  );
  const previous = {
    version: 1,
    items: structuredClone(output.changes),
  };
  const model = previous.items.find((i) => i.settings.model);
  model.settings.variables.find((v) => v.key === "baseUrl").value = "custom";
  const next = variableReview(packet, previous, {}, new Map());
  assert.equal(
    next.groups[0].model.settings.variables.find((v) => v.key === "baseUrl")
      .value,
    "custom",
  );
  const again = importPlan(
    packet,
    previous,
    {},
    new Map(),
    new Map(),
    "",
    [],
    next,
  );
  assert.equal(again.rows.filter((r) => r.blocked).length, 0);
  assert.ok(!again.output.variableEdits?.length);
  const alone = variableReview(read([src[0]], defaults), snap, {}, new Map());
  assert.equal(
    alone.groups[0].model.settings.variables.find((v) => v.key === "token")
      .secure,
    true,
  );
  const token = g.rows.find((r) => r.n.key === "token");
  const split = variableReview(
    packet,
    snap,
    {},
    new Map([[token.id, { name: "protectedToken" }]]),
  );
  assert.deepEqual(
    split.units
      .find((u) => u.kind === "request")
      .settings.headers.map((h) => h.value),
    ["{{vault:protectedToken}}", "{{token}}"],
  );
  assert.equal(
    split.groups[0].model.settings.variables.find(
      (v) => v.key === "protectedToken",
    ).secure,
    true,
  );
  assert.ok(
    !split.groups[0].model.settings.variables.find((v) => v.key === "token")
      .secure,
  );
  const clone = structuredClone(model);
  clone.id = crypto.randomUUID();
  clone.name = "Local";
  delete clone.settings.model;
  clone.settings.variables = [];
  const withClone = { ...previous, items: [...previous.items, clone] };
  const route = new Map([[token.id, { target: "existing:" + clone.id }]]);
  const collectionOnly = read([src[0]], defaults);
  const req = collectionOnly.items.find((i) => i.kind === "request");
  const base = alone.groups[0].rows.find((r) => r.n.key === "baseUrl");
  const toRequest = new Map([
    [base.id, { target: req.id, value: "https://local.test" }],
  ]);
  const placed = importPlan(
    collectionOnly,
    snap,
    {},
    toRequest,
    new Map(),
    "",
    [],
    variableReview(collectionOnly, snap, {}, toRequest),
  ).output;
  const repeat = variableReview(
    collectionOnly,
    { version: 1, items: placed.changes },
    {},
    new Map(),
  );
  assert.equal(
    repeat.units
      .find((u) => u.id === req.id)
      .settings.variables.find((v) => v.key === "baseUrl").value,
    "https://local.test",
  );
  assert.ok(
    !repeat.groups[0].model.settings.variables.some((v) => v.key === "baseUrl"),
  );
  const reviewClone = variableReview(collectionOnly, withClone, {}, route);
  const update = importPlan(
    collectionOnly,
    withClone,
    {},
    route,
    new Map(),
    "",
    [],
    reviewClone,
  );
  assert.ok(
    update.output.variableEdits.some(
      (v) => v.id === clone.id && v.key === "token" && v.secure,
    ),
  );
  assert.ok(!("links" in update.output));
  assert.equal(clone.settings.variables.length, 0);
  const off = variableReview(
    packet,
    snap,
    {},
    new Map([[g.modelId, { enabled: false }]]),
  );
  assert.ok(!off.units.some((u) => u.settings.model));
});

test("Export opt-ins separate native personal values and overlay vendor environments", () => {
  const env = {
    ...newItem("environment", null, "Local"),
    id: crypto.randomUUID(),
    position: 0,
  };
  env.settings.variables = [
    {
      key: "token",
      description: "",
      enabled: true,
      secure: true,
      value: "shared-credential",
      secureId: crypto.randomUUID(),
    },
  ];
  const workspace = {
    ...newItem("workspace", null, "Home"),
    id: crypto.randomUUID(),
    position: 0,
  };
  const input = {
    version: 0,
    owner: true,

    items: [workspace, env],
    overrides: [
      { environment: env.id, key: "token", value: "personal-credential" },
    ],
  };
  const ids = new Set([env.id]);
  for (const format of [
    initial.format,
    "Postman Environment",
    "Requestly Environment",
  ]) {
    const options = { ...initial, format };
    assert.doesNotMatch(generate(input, ids, options).source, /credential/);
    assert.doesNotMatch(
      generate({ ...input, owner: false }, ids, { ...options, secure: true })
        .source,
      /credential/,
    );
    assert.match(
      generate(input, ids, { ...options, secure: true }).source,
      /shared-credential/,
    );
    const out = generate(input, ids, {
      ...options,
      secure: true,
      overrides: true,
    });
    assert.match(out.source, /personal-credential/);
    if (format === initial.format) {
      assert.match(out.source, /shared-credential/);
      const again = read(
        [{ name: "file.json", content: out.source }],
        defaults,
      );
      assert.deepEqual(again.overrides, input.overrides);
    } else assert.doesNotMatch(out.source, /shared-credential/);
  }
});

test("Vault declarations keep protection and scope without retaining vendor metadata", async () => {
  const { variableReview } = await load("variableReview");
  const { prepare } = await import("../dist/api/common/api/prepare.js");
  const source = {
    provider: "postman",
    postman: { type: "cloud", secretId: "ref-1", vaultId: "store-2" },
  };
  const packet = read(
    [
      {
        name: "sample.json",
        content: JSON.stringify({
          info: {
            name: "Accounts",
            _postman_id: "acc",
            schema:
              "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
          },
          item: [
            {
              name: "First",
              variable: [{ key: "password", value: "", source }],
              request: {
                method: "GET",
                url: "https://example.com/check",
                header: [{ key: "X-Key", value: "{{password}}" }],
              },
            },
          ],
        }),
      },
    ],
    defaults,
  );
  const snap = { version: 0, items: [] };
  const review = variableReview(packet, snap, {}, new Map());
  const item = review.units.find((u) => u.kind === "request");
  assert.ok(item.settings.variables[0].secure);
  item.settings.variables[0].value = "private-credential";
  assert.equal(
    prepare(item, [], [], []).headers.find(([k]) => k === "X-Key")[1],
    "private-credential",
  );
  const out = generate(
    { ...snap, items: review.units },
    new Set(review.units.map((i) => i.id)),
    { ...initial, format: "Postman Collection 2.1" },
  );
  assert.equal(out.data.info._postman_id, review.units[0].id);
  assert.equal(out.data.item[0].variable[0].source, undefined);
  assert.equal(out.data.item[0].request.header[0].value, "{{password}}");
  assert.ok(!out.source.includes("private-credential"));
});

test("Secure literal data stays opaque and standalone references require a local declaration", () => {
  const [env] = read(
    [
      {
        name: "env.json",
        content: JSON.stringify({
          id: "postman-test",
          name: "Standalone",
          _postman_variable_scope: "environment",
          values: [
            { key: "token", type: "secret", value: "{{vault:literal}}" },
            { key: "header", value: "Bearer {{vault:token}}" },
            { key: "unknown", value: "{{vault:missing}}" },
          ],
        }),
      },
    ],
    defaults,
  ).items;
  assert.equal(env.settings.variables[0].value, "{{vault:literal}}");
  return load("variableReview").then(({ variableReview }) => {
    const { units } = variableReview(
      { items: [env] },
      { items: [], version: 0 },
      {},
      new Map(),
    );
    const rows = units[0].settings.variables;
    assert.equal(rows[0].value, "");
    assert.equal(rows[1].value, "Bearer {{vault:token}}");
    assert.equal(rows[2].value, "{{vault?:missing}}");
  });
});

const pmFormat = "Postman Collection 2.1",
  rqFormat = "Requestly Collection 1.1.0";
const { reverse } = await load("reverse");
const hook = (code, enabled = true, inheritance = {}) => ({
  code,
  enabled,
  inheritance,
});
function vendorFixture() {
  const group = { ...newItem("collection", null, "Accounts"), id: "group" };
  const folder = { ...newItem("folder", "group", "Public"), id: "folder" };
  const login = { ...newItem("request", "folder", "Login"), id: "login" };
  login.request.base = "https://example.invalid/login";
  login.request.method = "POST";
  const orders = { ...newItem("request", "folder", "Orders"), id: "orders" };
  orders.request.base = "https://example.invalid/orders/{id}";
  orders.request.paths = [
    { key: "id", value: "42", enabled: true, description: "" },
  ];
  orders.request.method = "GET";
  const workspace = structuredClone(blank.items[0]);
  const items = [workspace, group, folder, login, orders];
  const write = (format, opts = {}) =>
    generate({ items }, new Set(items.map((x) => x.id)), {
      ...initial,
      format,
      ...opts,
    });
  return { items, group, folder, login, orders, workspace, write };
}
const again = (doc) =>
  read([{ name: "round.json", content: doc.source }], defaults);
test("Postman materializes headers, Requestly keeps hierarchy, exclusions never activate parent scripts", () => {
  const { group, folder, login, orders, write } = vendorFixture();
  const row = (key, value) => ({ key, value, enabled: true, description: "" });
  group.settings.headers = [
    row("X-Client", "test"),
    row("Accept-Language", "en"),
  ];
  folder.settings.headers = [row("X-Folder", "public")];
  orders.settings.headers = [row("accept-language", "pt")];
  group.settings.scripts = { pre: hook("tgam.environment.set('token','new')") };
  login.settings.scripts = { pre: hook("", true, { group: false }) };
  orders.settings.scripts = { post: hook("tgam.test('ok',()=>{})") };
  for (const format of [pmFormat, rqFormat, "Requestly Collection 1.0.0"]) {
    const doc = write(format, { translate: true });
    assert.deepEqual(doc.issues, []);
    const [root, sub, a, b] = again(doc).items;
    assert.equal(root.settings.scripts?.pre, undefined);
    assert.equal(a.settings.scripts?.pre, undefined);
    assert.match(b.settings.scripts.pre.code, /tgam.environment.set/);
    assert.equal(b.request.paths[0].value, "42");
    if (format === pmFormat) {
      assert.deepEqual(
        b.settings.headers.map((h) => h.value),
        ["test", "public", "pt"],
      );
      assert.deepEqual(
        a.settings.headers.map((h) => h.value),
        ["test", "en", "public"],
      );
    } else {
      assert.equal(root.settings.headers.length, 2);
      assert.equal(sub.settings.headers.length, 1);
      assert.deepEqual(
        b.settings.headers.map((h) => h.value),
        ["pt"],
      );
    }
  }
});
test("multiple Postman events isolate declarations, return, await and disabled code in the real guest", () => {
  const data = JSON.parse(files["03-postman.json"]);
  data.item[0].event = [
    "const id=1; return;",
    "throw Error('disabled');",
    "const id=await Promise.resolve(2); pm.test('second',()=>pm.expect(id).to.equal(2));",
  ].map((code, i) => ({
    listen: "test",
    disabled: i === 1,
    script: { exec: [code] },
  }));
  const b = again({ source: JSON.stringify(data) });
  assert.deepEqual(b.scriptIssues, []);
  const r = run("", b.items[1].settings.scripts.post.code).at(-1);
  assert.equal(r.failure, undefined);
  assert.deepEqual(
    r.events.map((e) => e.kind),
    ["pass", "done"],
  );
});
test("Requestly runtime values survive sends in session, Postman locals expire and skip is distinct", () => {
  for (const [api, format] of [
    ["rq", "Requestly"],
    ["pm", "Postman"],
  ]) {
    const p = translate(
      api +
        '.variables.set("id",123); ' +
        api +
        '.test.skip("inactive",()=>{throw Error()})',
      format,
      "pre",
    );
    assert.deepEqual(p.warnings, []);
    const end = run(p.code);
    assert.ok(end.flatMap((x) => x.events).some((e) => e.kind === "skipped"));
    assert.equal(
      JSON.stringify(end.at(-1).session).includes("id"),
      api === "rq",
    );
  }
});
test("current code wins, choices are export-only and MCP uses the same conversion", async () => {
  const { items, orders, write } = vendorFixture();
  const code = 'tgam.environment.set("region","US");';
  orders.settings.scripts = {
    pre: hook(code),
    post: hook('tgam.database.query("unavailable","select 1");'),
  };
  orders.settings.book = {
    foreign: {
      pre: { format: "Postman", source: "oldValue", converted: code },
    },
  };
  assert.doesNotMatch(write(pmFormat).source, /oldValue/);
  assert.match(write(pmFormat).source, /tgam.environment.set/);
  const translated = write(pmFormat, { translate: true });
  assert.match(translated.source, /pm.environment.set/);
  assert.match(
    translated.issues.join(" "),
    /Orders .*Post-response .*tgam.database.query/,
  );
  const options = {
    translate: true,
    scriptChoices: {
      "orders:pre": { action: "Translate", code: "edited()" },
      "orders:post": { action: "Omit" },
    },
  };
  const edited = write(pmFormat, options);
  assert.deepEqual(edited.issues, []);
  assert.match(edited.source, /edited\(\)/);
  assert.doesNotMatch(edited.source, /database|oldValue/);
  assert.equal(orders.settings.scripts.pre.code, code);
  const { output: exportDefs } = await load("../mcp/exchange");
  const out = await exportDefs(
    { items },
    { format: rqFormat, options: { translate: true } },
  );
  assert.match(out.content, /rq.environment.set/);
  assert.equal(
    out.scripts.find((x) => x.phase === "post").warnings[0].expression,
    "tgam.database.query",
  );
});
test("global files, scoped variables and 1.1 request and response examples", () => {
  const { workspace, orders, write } = vendorFixture();
  workspace.settings.variables = [
    { key: "host", value: "sample", enabled: true, description: "" },
    {
      key: "secret",
      value: "private-marker",
      secure: true,
      enabled: true,
      description: "",
    },
  ];
  for (const format of ["Postman Globals", "Requestly Globals"]) {
    const result = write(format);
    assert.doesNotMatch(result.source, /private-marker/);
    const [globals] = again(result).items;
    assert.equal(globals.kind, "workspace");
    assert.equal(globals.settings.variables[0].value, "sample");
  }
  orders.settings.book = {
    examples: [
      {
        id: "sample",
        name: "A",
        description: "Example",
        input: { request: orders.request, headers: [] },
        output: { status: 201, reason: "Created", body: "{}", headers: [] },
        publication: "None",
      },
    ],
  };
  for (const format of [pmFormat, rqFormat]) {
    const e = again(write(format)).items.find((i) => i.name === "Orders")
      .settings.book.examples[0];
    assert.equal(e.output.status, 201);
    assert.equal(e.output.body, "{}");
    assert.equal(e.description, "Example");
    assert.equal(e.input.request.paths[0].value, "42");
  }
});
test("both vendor directions execute translated hooks with equivalent changes and assertions", async () => {
  const { runInNewContext } = await import("node:vm");
  for (const [from, to] of [
    ["pm", "rq"],
    ["rq", "pm"],
  ]) {
    const before = translate(
      from +
        '.request.body.raw = JSON.stringify({name:"Ω"}); ' +
        from +
        '.environment.set("page","2");',
      from === "pm" ? "Postman" : "Requestly",
      "pre",
    );
    const after = translate(
      from +
        '.test("status",()=>' +
        from +
        ".expect(" +
        from +
        ".response.code).to.equal(422))",
      from === "pm" ? "Postman" : "Requestly",
    );
    const result = run(before.code, after.code, (p) => {
      p.environment = { ...newItem("environment", null, "E"), id: "env" };
    });
    const effects = {},
      api = {
        request: {
          body: {
            update(value) {
              effects.body = value;
            },
          },
        },
        environment: {
          set(k, v) {
            effects[k] = v;
          },
        },
        response: { code: 422 },
        test(name, cb) {
          cb();
          effects.passed = true;
        },
        expect(v) {
          return {
            to: {
              equal(expected) {
                assert.equal(v, expected);
              },
            },
          };
        },
      };
    for (const input of [before, after]) {
      const output = reverse(input.code, to === "rq");
      assert.ok(
        !output.warnings.some((w) => w.message.includes("No automatic")),
      );
      runInNewContext(output.code, { [to]: api }, { timeout: 500 });
    }
    assert.equal(effects.body, result[0].request.body);
    assert.equal(effects.page, result.at(-1).changes[0].after.value);
    assert.equal(
      effects.passed,
      result.at(-1).events.some((e) => e.kind === "pass"),
    );
  }
});
test(
  "Postman official draft-07 schema accepts exported collection",
  { skip: !process.env.TGAM_POSTMAN_SCHEMA },
  async () => {
    const { default: Ajv } = await import("ajv");
    const { readFileSync } = await import("node:fs");
    const validate = new Ajv({ strict: false, allErrors: true }).compile(
      JSON.parse(readFileSync(process.env.TGAM_POSTMAN_SCHEMA, "utf8")),
    );
    for (const doc of [
      output(pmFormat, { registration: "Web", translate: true }),
      vendorFixture().write(pmFormat),
    ]) {
      assert.ok(
        validate(JSON.parse(doc.source)),
        JSON.stringify(validate.errors)?.slice(0, 2200),
      );
    }
  },
);

test("Requestly keeps duplicate query and header semantics when importing", () => {
  const translated = translate(
    `
    rq.request.headers.add({ key:"X-Key", value:"first" });
    rq.request.headers.add({ key:"x-key", value:"second" });
    rq.request.headers.upsert({ key:"X-Key", value:"changed" });
    rq.request.url.query.add({ key:"tag", value:"A" });
    rq.request.url.query.add({ key:"tag", value:"B" });
    rq.test("duplicate handling", () => {
      rq.expect(rq.request.headers.get("X-Key")).to.equal("changed");
      rq.expect(rq.request.url.query.get("tag")).to.equal("B");
      rq.expect((1, 2)).to.equal(2);
    });`,
    "Requestly",
    "pre",
  );
  assert.deepEqual(translated.warnings, []);
  const [pre] = run(translated.code);
  assert.equal(pre.failure, undefined);
  assert.ok(
    pre.events.some((e) => e.kind === "pass"),
    JSON.stringify(pre.events),
  );
  assert.match(JSON.stringify(pre), /second/);
});

test("generated helpers preserve statement boundaries and defined assertions", async () => {
  const { runInNewContext } = await import("node:vm");
  for (const rq of [false, true]) {
    const api = rq ? "rq" : "pm";
    const format = rq ? "Requestly" : "Postman";
    const src =
      'const value = "ok"\n' + api + '.request.headers.add({key:"X",value})';
    const input = translate(src, format, "pre");
    assert.deepEqual(input.warnings, []);
    assert.equal(run(input.code)[0].failure, undefined);
    const output = reverse(
      'const value = "ok"\ntgam.request.headers.append("X",value)',
      rq,
    );
    const values = [];
    runInNewContext(
      output.code,
      {
        [api]: {
          request: {
            headers: {
              add(row) {
                values.push(row.value);
              },
            },
          },
        },
      },
      { timeout: 500 },
    );
    assert.deepEqual(values, ["ok"]);
    const check = reverse("tgam.expect(42).toBeDefined()", rq);
    const back = translate(check.code, format);
    assert.deepEqual(back.warnings, []);
    assert.match(back.code, /toBeDefined/);
  }
});
test("workspace header suppression survives both export strategies", () => {
  const { workspace, group, login, write } = vendorFixture();
  const h = { enabled: true, key: "X-Team", value: "shared", description: "" };
  workspace.settings.headers = [h];
  group.settings.headers = [{ ...h, key: "X-Group" }];
  login.settings.headers = [{ ...h, suppress: true }];
  for (const format of [pmFormat, rqFormat])
    for (const strategy of ["Flatten", "Preserve hierarchy"]) {
      const [root, , a, b] = again(write(format, { strategy })).items;
      assert.ok(!a.settings.headers.some((row) => row.key === "X-Team"));
      assert.ok(!root.settings.headers.some((row) => row.key === "X-Team"));
      assert.equal(
        b.settings.headers.filter((row) => row.key === "X-Team").length,
        1,
      );
      const owner = format === rqFormat && strategy !== "Flatten" ? root : a;
      assert.ok(owner.settings.headers.some((row) => row.key === "X-Group"));
    }
});

const parseDoc = (doc, options = {}) =>
  read([{ name: "test.json", content: JSON.stringify(doc) }], {
    ...defaults,
    ...options,
  });
const postmanDoc = (item) => ({
  info: JSON.parse(files["03-postman.json"]).info,
  item,
});
const pmItem = (id) => ({
  id,
  name: "Get",
  request: { method: "GET", url: "https://example.invalid" },
});
const imported = (batch, base = blank, destination = "") => {
  const first = plan(base, batch, {}, new Map(), true, destination);
  assert.deepEqual(
    first.rows.filter((row) => row.blocked).map((row) => row.blocked),
    [],
  );
  return { version: 1, items: [...base.items, ...first.output.changes] };
};
test("request IDs follow the destination path, including repeated vendor IDs in neighboring folders", () => {
  const batch = parseDoc(
    postmanDoc(["A", "B"].map((name) => ({ name, item: [pmItem("same-id")] }))),
  );
  const roots = ["west", "east"].map((id) => ({
    ...newItem("collection", null, id),
    id,
    position: 0,
  }));
  const base = { ...blank, items: [...blank.items, ...roots] };
  const state = imported(batch, base, "west");
  const again = plan(state, batch, {}, new Map(), true, "west");
  const matches = again.rows.filter((r) => r.item.kind === "request");
  assert.equal(matches.length, 2);
  assert.equal(matches[0].local.externalId, "postman-same-id");
  assert.notEqual(matches[0].local.id, matches[1].local.id);
  assert.ok(again.rows.every((r) => r.status === "Unchanged"));
  assert.ok(
    plan(state, batch, {}, new Map(), true, "east").rows.every((r) => !r.local),
  );
  const clash = structuredClone(matches[0].local);
  clash.id = "another";
  state.items.push(clash);
  assert.match(
    plan(state, batch, {}, new Map(), true, "west").rows.find(
      (r) => r.uid === matches[0].uid,
    ).blocked,
    /Multiple matches/,
  );
  const copy = plan(
    state,
    batch,
    { [matches[0].uid]: { mode: "copy" } },
    new Map(),
    true,
    "west",
  ).output.changes[0];
  assert.equal(copy.externalId, "tgam-" + copy.id);
  assert.throws(
    () => pack(state, new Set(state.items.map((i) => i.id)), true),
    /duplicate export ID/,
  );
});
test("blank vendor IDs get local identities, never name or content matches", () => {
  const batch = parseDoc(
    postmanDoc([
      pmItem(null),
      pmItem(undefined),
      pmItem("  "),
      { ...pmItem(""), _postman_id: "secondary-id" },
    ]),
  );
  const state = imported(batch);
  const rows = plan(state, batch, {}, new Map(), true).rows.filter(
    (r) => r.item.kind === "request",
  );
  assert.equal(rows.length, 4);
  for (const r of rows.slice(0, 3)) {
    assert.equal(r.local, undefined);
    assert.equal(r.result.externalId, "tgam-" + r.result.id);
  }
  assert.equal(rows[3].local.externalId, "postman-secondary-id");
  const duplicate = parseDoc(postmanDoc([pmItem("a"), pmItem("a")]));
  assert.ok(
    plan(blank, duplicate, {}, new Map()).rows.some((r) =>
      r.blocked.includes("Multiple inputs"),
    ),
  );
});
test("record IDs change only on request, with remapped parents and no original content", () => {
  const state = imported(study("04-requestly.json"));
  const u = state.items.find((i) => i.kind === "request");
  assert.equal(u.externalId, "requestly-example");
  u.settings.book = {
    foreign: { pre: { source: "old-code", format: "Postman" } },
    originalBody: "old-body",
    unsupportedAuth: "old-auth",
  };
  const selection = new Set(state.items.map((i) => i.id));
  function emit(format, externalIds) {
    const x = generate(state, selection, { ...initial, format, externalIds });
    assert.doesNotMatch(
      x.source,
      /old-code|old-body|old-auth|externalId|requestly-example/,
    );
    return JSON.parse(x.source);
  }
  for (const external of [false, true]) {
    const expected = external ? "example" : u.id;
    const parent = external ? "group" : u.parent;
    assert.equal(emit("Postman Collection 2.1", external).item[0].id, expected);
    const request = emit("Requestly Collection 1.1.0", external).records.find(
      (r) => r.type === "api",
    );
    assert.equal(request.id, expected);
    assert.equal(request.parentId, parent);
    const doc = emit("TGAM Native JSON", external);
    const item = doc.items.find((i) => i.kind === "request");
    assert.equal(item.id, expected);
    assert.equal(item.parent, parent);
    assert.equal(
      parseDoc(doc).items.find((i) => i.kind === "request").externalId,
      "tgam-" + expected,
    );
  }
});
test("Swagger and OpenAPI require explicit merge and nonempty operation IDs", () => {
  for (const header of [
    { swagger: "2.0" },
    { openapi: "3.0.3" },
    { openapi: "3.1.1" },
    { openapi: "3.2.0" },
  ]) {
    const doc = {
      ...header,
      info: { title: "Regional" },
      paths: {
        "/a": { get: { operationId: "get-users" } },
        "/b": { get: { operationId: " " } },
      },
    };
    const batch = parseDoc(doc);
    const state = imported(batch);
    assert.ok(plan(state, batch, {}, new Map()).rows.every((r) => !r.local));
    const again = plan(
      state,
      parseDoc(doc, { mergeSpec: true }),
      {},
      new Map(),
    ).rows.filter((r) => r.item.kind === "request");
    assert.equal(
      again[0].local.externalId,
      (header.swagger ? "swagger" : "openapi") + "-get-users",
    );
    assert.equal(again[1].local, undefined);
    assert.equal(again[0].item.settings.book.publish.operationId, "get-users");
  }
});
test("review keeps each script, body and ordered list intact and resolves variables by key", () => {
  const batch = parseDoc(postmanDoc([pmItem("one")]));
  const state = imported(batch);
  const q = batch.items[1],
    local = state.items.at(-1);
  const variable = (key, value) => ({
    key,
    value,
    description: "",
    enabled: true,
  });
  local.settings.variables = [
    variable("region", "here"),
    variable("token", "local"),
  ];
  q.settings.variables = [
    variable("region", "there"),
    variable("token", "other"),
  ];
  q.settings.headers = [variable("A", "first"), variable("A", "second")];
  q.settings.scripts = {
    pre: { code: "console.log(1)", enabled: true, inheritance: {} },
  };
  Object.assign(q.request, {
    mode: "Form",
    form: [variable("a", "b")],
    body: "draft",
  });
  const fields = {
    'settings.variables["region"]': "incoming",
    'settings.variables["token"]': "local",
    "settings.headers": "incoming",
    "settings.scripts.pre": "local",
    "request.body": "incoming",
  };
  const row = plan(
    state,
    batch,
    { [q.id]: { fields } },
    new Map(),
    true,
  ).rows.at(-1);
  assert.deepEqual(
    row.diff.map((d) => d.path).sort(),
    Object.keys(fields).sort(),
  );
  assert.equal(row.blocked, "");
  assert.deepEqual(
    row.result.settings.variables.map((v) => v.value),
    ["there", "local"],
  );
  assert.equal(row.result.settings.scripts, undefined);
  assert.deepEqual(row.result.request.form, q.request.form);
  assert.deepEqual(row.result.settings.headers, q.settings.headers);
});

test("a dangling file parent cannot silently redirect a match to another local folder", () => {
  const batch = parseDoc(postmanDoc([pmItem("same")]));
  const state = imported(batch);
  const outside = state.items.at(-1).parent;
  const request = batch.items[1];
  request.parent = outside;
  const row = plan(state, batch, {}, new Map(), true, "other").rows.at(-1);
  assert.equal(row.local, undefined);
  assert.ok(row.blocked);
});
test("Native import reports discarded references and never trusts embedded adapter identities", () => {
  const packet = JSON.parse(files["01-lab.tgam.json"]);
  const q = packet.items.find((i) => i.kind === "request");
  q.externalId = "postman-override";
  q.settings.book = {
    ...q.settings.book,
    media: "discard",
    originalBody: "discard",
    unsupportedAuth: "discard",
    foreign: { pre: { source: "discard", format: "Postman" } },
  };
  q.request.original = "discard";
  const reviewed = parseDoc(packet);
  const clean = reviewed.items.find((i) => i.id === q.id);
  assert.equal(clean.externalId, "tgam-" + q.id);
  assert.doesNotMatch(JSON.stringify(clean), /discard/);
  assert.match(reviewed.issues.join(" "), /metadata omitted/);
});

test("saved edits drive preparation and every export equally with or without legacy originals", async () => {
  const { prepare } = await import("../dist/api/common/api/prepare.js");
  const unit = (kind, parent, id) => ({
    ...newItem(kind, parent, id),
    position: 0,
    id,
    externalId: "tgam-" + id,
  });
  const root = unit("workspace", null, "workspace"),
    collection = unit("collection", null, "Products"),
    request = unit("request", "Products", "Search"),
    environment = unit("environment", null, "Stage");
  collection.settings.book = {
    publish: {
      title: "Products",
      version: "1.0",
      included: true,
      servers: '[{"url":"https://api.example.invalid"}]',
    },
  };
  root.settings.variables = [field("region", "EU")];
  environment.settings.variables = [field("host", "api.example.invalid")];
  Object.assign(request.request, {
    method: "POST",
    base: "https://api.example.invalid/search",
    body: '{"edited":true}',
    mode: "JSON",
  });
  request.settings.book = {
    publish: {
      included: true,
      operationId: "publicSearch",
      path: "/search",
      summary: "Edited",
      responses: '{"200":{"description":"OK"}}',
    },
  };
  request.settings.headers = [field("Accept", "application/json")];
  request.settings.scripts = {
    pre: { enabled: true, code: "console.log('edited')", inheritance: {} },
  };
  const state = { version: 1, items: [root, collection, request, environment] },
    sel = new Set(state.items.map((i) => i.id));
  const before = structuredClone(state),
    legacy = before.items[2];
  legacy.externalId = "postman-very-different-id";
  Object.assign(legacy.settings.book, {
    unsupportedAuth: "old vendor auth",
    originalBody: "old vendor body",
    foreign: { pre: { source: "old vendor hook", format: "Postman" } },
  });
  assert.deepEqual(
    prepare(legacy, [root, collection], [], []),
    prepare(request, [root, collection], [], []),
  );

  for (const format of formats) {
    // The WSDL Web test covers SOAP-only outputs with a SOAP collection.
    if (format.startsWith("WSDL")) continue;
    const exportFrom = (s) => generate(s, sel, { ...initial, format });
    const a = exportFrom(state),
      b = exportFrom(before);
    assert.deepEqual(a.data, b.data, format);
    assert.deepEqual(a.issues, b.issues, format);
    if (format.startsWith("OpenAPI") || format === "Swagger UI ZIP")
      assert.equal(b.data.paths["/search"].post.operationId, "publicSearch");
  }
});
