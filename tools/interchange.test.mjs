import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { samples } from "./interchange-lab.mjs";
import { plan, pack } from "../dist/api/common/api/merge.js";
import { newItem } from "../dist/api/common/api/rest.js";
import { resolveBase } from "../dist/api/common/api/prepare.js";
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  appType: "custom",
  optimizeDeps: { noDiscovery: true },
});
after(() => server.close());
const load = (n) => server.ssrLoadModule("/apps/web/src/exchange/" + n + ".ts");
const { read } = await load("read");
const { defaults } = await load("data");
const { scan, replace } = await load("review");
globalThis.window = {};
const { generate, initial } = await load("write");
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
  links: [],
  version: 0,
};
const sent = plan(blank, native, {}, new Map());
const snapshot = {
  items: [...blank.items, ...sent.output.changes],
  links: sent.output.links,
  version: 1,
};
const ids = new Set(snapshot.items.map((x) => x.id));
const output = (format, extra = {}) =>
  generate(snapshot, ids, { ...initial, format, ...extra });
test("native round trip remaps OAuth, preserves QUERY and does not activate scripts", () => {
  assert.match(native.issues.join(" "), /disabled by default/);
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
  assert.deepEqual(repeated.output.links, []);
  const again = pack(snapshot, ids);
  assert.equal(again.items.at(-1).settings.auth.key, "oauth");
  assert.equal(again.items[3].settings.book.examples[0].publication, "Full");
  assert.ok(
    !output(initial.format, { omit: ["OAuth", "Scripts"] }).source.includes(
      "client_secret_basic",
    ),
  );
});
test("independent changes merge and conflicts require choices, absence never silently deletes", () => {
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
      find: { fields: { "request.body": "incoming" } },
      ping: { mode: "delete" },
    },
    new Map(),
  );
  assert.ok(next.rows.every((r) => !r.blocked));
  const changed = next.output.changes.find(
    (u) => u.name === "Find matching products",
  );
  assert.equal(changed.description, "local");
  assert.match(changed.request.body, /tools/);
  assert.equal(next.output.remove.length, 1);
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
  assert.throws(() => output("Requestly Collection 1.0.0"), /QUERY/);
  const pm = output("Postman Collection 2.1", { registration: "Web" });
  assert.match(pm.source, /"method": "QUERY"/);
  assert.doesNotMatch(pm.source, /X-Lab/);
  const yaml = output("OpenAPI 3.2.0", { yaml: true });
  const restored = read([{ name: "api.yaml", content: yaml.source }], defaults);
  assert.ok(restored.items.some((i) => i.request.method === "QUERY"));
});
test("vendor import separates scripts, URL choices, unsupported bodies and credentials", () => {
  const b = study("03-postman.json", "04-requestly.json", "07-env.json");
  assert.equal(b.mismatches.length, 1);
  assert.equal(b.items[1].settings.scripts.post.enabled, false);
  assert.match(
    b.items[1].settings.scripts.post.code,
    /\/\/ pm.sessionUnsupported/,
  );
  assert.match(b.items[1].settings.scripts.post.code, /tgam.session.set/);
  assert.match(b.items[2].settings.book.originalBody, /placeholder.txt/);
  assert.equal(b.items[2].request.mode, "Multipart");
  assert.equal(b.items[4].request.body, "hello");
  assert.doesNotMatch(JSON.stringify(b), /EXCLUDE-ME/);
  const finding = scan(b.items).find((f) =>
    f.label.endsWith("headers / 0 / value"),
  );
  assert.ok(finding);
  assert.doesNotMatch(
    JSON.stringify(replace(b.items, finding.path, "{{API_KEY}}")),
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

test("reimport cannot enable edited code, and a skipped item has no base update", () => {
  const local = structuredClone(snapshot);
  const incoming = structuredClone(native);
  local.items[3].settings.scripts.pre.enabled = true;
  incoming.items[2].settings.scripts.pre.code = "throw new Error('edited')";
  const updated = plan(local, incoming, {}, new Map());
  assert.equal(
    updated.rows.find((x) => x.uid === "find").result.settings.scripts.pre
      .enabled,
    false,
  );
  const skipped = plan(local, incoming, { find: { mode: "skip" } }, new Map());
  assert.equal(skipped.output.changes.length, 0);
  assert.equal(skipped.output.links.length, 0);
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
    "Postman Environment",
    "Requestly Environment",
  ]) {
    const exp = generate({ items, links: [] }, picked, { ...initial, format });
    const after = read(
      [{ name: "vendor.json", content: exp.source }],
      defaults,
    );
    assert.doesNotMatch(exp.source, /EXCLUDE-ME/);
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
  const packet = { items: [...blank.items, ...items], links: [], version: 1 },
    selected = new Set(items.map((x) => x.id));
  const write = (format) => generate(packet, selected, { ...initial, format });
  assert.throws(() => write("TGAM Native JSON 1.0"), /1.1/);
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

test("Native 1.2 preserves JSON comments and image identity, public ZIP contains only referenced images", async () => {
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
  assert.throws(() => write("TGAM Native JSON 1.1"), /1.2/);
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
  assert.equal(item("login").settings.scripts.post.enabled, false);
  assert.match(item("login").settings.scripts.post.code, /tgam\.session\.set/);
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

test("Requestly 1.1 environments exclude secret and machine-local values", () => {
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
      ["", false],
      ["shared", false],
    ],
  );
  assert.doesNotMatch(JSON.stringify(b), /sensitive|private/);
  env.meta.version = "9.0.0";
  assert.equal(parse().items.length, 0);
});

test("scoped environments retain identity and merge moves independently of edits", () => {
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
  assert.deepEqual(
    exported.data.items.map((i) => i.id),
    ["ws", "root", "a", "env"],
  );
  assert.throws(
    () =>
      generate(s, selection, { ...initial, format: "TGAM Native JSON 1.2" }),
    /1.3/,
  );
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
    links: result.output.links,
    version: 1,
  };
  const byId = (uid) =>
    local.items.find((i) => i.id === local.links.find((l) => l.uid === uid).id);
  const saved = byId(env.id);
  assert.equal(saved.parent, byId(a.id).id);
  assert.equal(plan(local, parsed, {}, new Map()).output.changes.length, 0);
  saved.description = "local edit";
  const incoming = parsed.items.find((i) => i.id === env.id);
  incoming.parent = b.id;
  const merged = plan(local, parsed, {}, new Map());
  const moved = merged.output.changes.find((i) => i.id === saved.id);
  assert.equal(moved.parent, byId(b.id).id);
  assert.equal(moved.description, "local edit");
  saved.parent = null;
  const conflict = plan(local, parsed, {}, new Map()).rows.find(
    (r) => r.uid === env.id,
  );
  assert.ok(conflict.blocked);
  assert.equal(conflict.diff[0].path, "parent");
  const resolved = plan(
    local,
    parsed,
    { env: { fields: { parent: "incoming" } } },
    new Map(),
  );
  assert.equal(
    resolved.output.changes.find((i) => i.id === saved.id).parent,
    byId(b.id).id,
  );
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
