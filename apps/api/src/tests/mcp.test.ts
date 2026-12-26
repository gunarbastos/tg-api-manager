import assert from "node:assert/strict";
import test from "node:test";
import {
  allowed,
  batch,
  defaults,
  masked,
  patch,
  permitted,
  tools,
  validateArgs,
} from "../../../../common/api/mcp.js";
import { safe } from "../../../../common/api/mcp-mask.js";
import { newItem } from "../../../../common/api/rest.js";

void test("MCP discovery and runtime enforce the same independent controls", () => {
  const a = defaults();
  assert.equal(permitted(a, "get_item"), false);
  a.enabled = true;
  assert.ok(allowed(a, "a") && allowed(a, "b"));
  a.scope = "None";
  assert.ok(!allowed(a, "a"));
  a.scope = "Selected";
  a.selected = ["b"];
  assert.ok(allowed(a, "b") && !allowed(a, "a"));
  a.mode = "Observer";
  for (const t of tools) assert.equal(permitted(a, t.name), !t.write);
  assert.throws(() => {
    validateArgs(a, "send_request", { workspace: "b" });
  });
  a.mode = "Full access";
  a.methods = a.methods.filter((k) => k !== "get_item");
  assert.throws(() => {
    validateArgs(a, "get_item", { workspace: "b", id: "q" });
  });
  for (const args of [
    {},
    { workspace: "b", path: "/tmp" },
    { workspace: "b", timeout: -1 },
    { workspace: "b", patch: JSON.parse('{"__proto__":{}}') as unknown },
  ]) {
    assert.throws(() => {
      validateArgs(a, "send_request", args);
    });
  }
  validateArgs(a, "send_request", {
    workspace: "b",
    patch: { request: { method: "QUERY", body: "{" } },
  });
});

void test("MCP plans retain identities, invalid wire text and revision guards across atomic edits", () => {
  const a = defaults();
  const request = { ...newItem("request"), id: "q", revision: 4, position: 1 };
  request.request.method = "QUERY";
  request.request.body = "  {bad json\n";
  const snapshot = { version: 6, links: [], items: [request] };
  const edit = {
    op: "update",
    id: "q",
    revision: 4,
    patch: { settings: { book: { docs: "# New" } } },
  };
  const run = (...changes: unknown[]) =>
    batch(a, snapshot, { version: 6, changes });
  const plan = run(
    edit,
    {
      op: "create",
      kind: "collection",
      alias: "pets",
      patch: { name: "Group" },
    },
    { op: "duplicate", id: "q", revision: 4, parent: "$pets" },
  );
  const [after, parent, copy] = plan.changes;
  assert.equal(after?.id, "q");
  assert.equal(after.settings.book?.docs, "# New");
  assert.deepEqual(copy?.request, request.request);
  assert.notEqual(copy.id, "q");
  assert.equal(copy.parent, parent?.id);
  assert.equal(request.settings.book, undefined);
  assert.throws(() => batch(a, snapshot, { version: 5, changes: [edit] }));
  assert.throws(() => run(edit, { ...edit, revision: 3 }));
  assert.throws(() => patch(request, { id: "other" }));
  assert.throws(() => patch(request, { name: masked }));
  a.methods = a.methods.filter(
    (k) => !["documentation", "scripts", "variables", "delete"].includes(k),
  );
  assert.throws(() => run(edit));
  const assets = {
    "assets/00000000-0000-0000-0000-000000000001.gif": {
      type: "image/gif",
      data: "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
    },
  };
  const attach = { ...edit, patch: { settings: { book: { assets } } } };
  assert.throws(() => run(attach), /Permission required: documentation/);
  a.methods.push("documentation");
  assert.deepEqual(run(attach).changes[0]?.settings.book?.assets, assets);
  assert.throws(() =>
    run({
      ...edit,
      patch: { settings: { scripts: { pre: { enabled: true } } } },
    }),
  );
  assert.throws(() =>
    run({ ...edit, patch: { settings: { variables: [{}] } } }),
  );
  assert.throws(() => run({ ...edit, op: "delete" }));
});
void test("MCP masks nested credentials before slicing, preserves references and ordinary body spelling", () => {
  const value = "fixture-sensitive-value";
  const plain = '{ "id": 1.00, "id": 2 }';
  const output = safe({
    variables: [{ key: "password", value }],
    headers: [["Authorization", value]],
    rawHeaders: ["X-ID", "one", "Cookie", value],
    auth: { mode: "API key", value },
    preview: JSON.stringify({ api_key: value }),
    url: "https://user:" + value + "@example.org/?secret=" + value,
    body: plain,
  });
  assert.ok(!JSON.stringify(output).includes(value));
  assert.deepEqual(safe({ body: plain, token: "{{personal}}" }), {
    body: plain,
    token: "{{personal}}",
  });
});

void test("structured Swagger patches preserve unrelated values, identities and field permissions", () => {
  const item = { ...newItem("request"), id: "q", revision: 1, position: 0 };
  item.settings.book = {
    docs: "Private",
    publish: { responses: '{"404":{"description":"Absent"}}' },
    schemas: [{ id: "keep", name: "Product", source: "{}" }],
    examples: [
      {
        id: "demo",
        name: "example",
        description: "",
        publication: "None",
        output: { body: "{}", reason: "OK", status: 200, headers: [] },
      },
    ],
  };
  const swagger = {
    schemas: { Product: { type: "object" } },
    parameters: [{ in: "path", name: "id", type: "integer" }],
    examples: { demo: "Response Only" },
    responses: { 200: { description: "Found" } },
    description: "Public",
  };
  const changed = patch(item, { swagger });
  const book = changed.settings.book;
  assert.equal(book?.schemas?.[0]?.id, "keep");
  assert.equal(book.examples?.[0]?.publication, "Response Only");
  assert.equal(book.publish?.params?.[0]?.required, true);
  assert.equal(book.docs, "Private");
  assert.deepEqual(JSON.parse(book.publish.responses ?? ""), {
    200: { description: "Found" },
    404: { description: "Absent" },
  });
  const removed = patch(changed, {
    swagger: {
      parameters: [{ in: "path", name: "id", remove: true }],
      schemas: { Product: null },
    },
  });
  assert.deepEqual(removed.settings.book?.publish?.params, []);
  assert.deepEqual(removed.settings.book.schemas, []);
  assert.equal(item.settings.book.examples?.[0]?.publication, "None");
  assert.throws(() => patch(item, { swagger: { examples: { demo: "Full" } } }));
  assert.throws(() => patch(item, { swagger: { summary: masked } }));
  assert.throws(() => patch(item, { swagger, settings: { book: {} } }));
  const a = defaults();
  for (const k of ["documentation", "examples"]) {
    assert.throws(
      () =>
        batch(
          { ...a, methods: a.methods.filter((v) => v !== k) },
          { items: [item], links: [], version: 1 },
          {
            version: 1,
            changes: [
              { id: "q", revision: 1, op: "update", patch: { swagger } },
            ],
          },
        ),
      new RegExp(k),
    );
  }
});

void test("MCP masks secure rows independently of names, value syntax and plaintext conversion drafts", () => {
  for (const secure of [true, false]) {
    const row = {
      secure,
      secureId: "identity",
      key: "ordinary",
      value: "{{private}}",
      raw: "private",
    };
    assert.deepEqual(safe(row), { ...row, value: masked, raw: masked });
  }
});
