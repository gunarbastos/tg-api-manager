import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { activeJson, jsonComments } from "../dist/api/common/api/json.js";
import { validPicture } from "../dist/api/common/api/images.js";
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, watch: null, ws: false, hmr: false },
  appType: "custom",
  optimizeDeps: { noDiscovery: true },
});
after(() => server.close());
globalThis.window = { setInterval, addEventListener() {} };
const load = (n) => server.ssrLoadModule("/apps/web/src/edit/" + n + ".ts");
const { projection, tableAction, clipboard, safeUrl, imageURL } =
  await load("projection");
const { Journal, sourceOffset, viewOffset } = await load("journal");
const { jsonLayout, diagnostics } = await load("language");
test("account preferences preserve independent changes and reset missing fields", async () => {
  const { accountValues, preferenceChanges } = await load(
    "../account-preferences",
  );
  const original = accountValues({ warnCancel: false, timeout: 12 });
  assert.equal(original.warnCancel, false);
  assert.equal(original.warnDiscard, true);
  assert.equal(original.timeout, 12);
  assert.equal(accountValues({}).timeout, 30);
  assert.equal(
    accountValues({ originalHistory: true }).historyHeaders,
    "Filtered",
  );
  assert.equal(
    accountValues({ originalHistory: true }).historyBody,
    "Original",
  );
  assert.equal(
    accountValues({ originalHistory: true, historyBody: "Masked" }).historyBody,
    "Masked",
  );
  assert.deepEqual(
    preferenceChanges(original, { ...original, warnDiscard: false }),
    { warnDiscard: false },
  );
});
test("source mapping preserves CRLF, astral text, indentation, reference definitions and unknown blocks", () => {
  const raw = [
    "## 📚 API",
    "",
    "- **Book**",
    "    - _Child_",
    "",
    "| A | B |",
    "| --- | --- |",
    "| price | 3 |",
    "",
    "<foo x=1>Y</foo>",
    "",
    "[ref]: https://example.invalid",
    "",
  ].join("\r\n");
  const p = projection(raw),
    i = raw.indexOf("price"),
    a = p.map(i, false);
  assert.equal(p.map(a, true), i);
  assert.equal(p.map(a + 5, true, -1), i + 5);
  const journal = new Journal(raw);
  journal.select(i, i + 5);
  journal.change(
    raw.slice(0, p.map(a, true)) + "cost" + raw.slice(p.map(a + 5, true, -1)),
    [i, i + 4],
  );
  assert.equal(journal.text, raw.replace("price", "cost"));
  journal.travel(true);
  assert.equal(journal.text, raw);
  assert.deepEqual(journal.selection, [i, i + 5]);
  journal.travel(false);
  assert.equal(journal.text, raw.replace("price", "cost"));
  assert.equal(sourceOffset(raw, viewOffset(raw, i)), i);
  assert.match(tableAction(raw, i, "Right").text, /\| ---: \| --- \|\r\n/);
  assert.match(tableAction(raw, i, "→").text, /\| 3 \| price \|/);
  assert.equal(p.doc.child(2).type.name, "table");
  assert.equal(p.doc.child(p.doc.childCount - 2).type.name, "source");
});
test("Markdown and clipboard never create executable HTML or resolve remote images", () => {
  const h = clipboard(
    '<p><b>Book</b><img src="file:///etc/passwd"><script>evil()</script><a href="javascript:alert(1)">oops</a></p>',
  );
  assert.equal(h.loss, true);
  assert.equal(h.text, "**Book**oops");
  for (const u of [
    "javascript:alert(1)",
    "data:text/html,evil",
    "file:///etc/passwd",
    "https://u:p@host",
    "//example.invalid",
  ])
    assert.equal(safeUrl(u), "");
  assert.equal(imageURL("https://example.invalid/a.png", {}), "");
  assert.equal(imageURL("data:image/svg+xml;base64,PHN2Zz4=", {}), "");
  assert.equal(
    validPicture("../../test.png", { type: "image/png", data: "AA==" }),
    false,
  );
  assert.equal(
    projection("```rust\nlet unfinished = 1;").doc.firstChild.type.name,
    "source",
  );
  assert.equal(
    projection("<script>alert(1)</script>").doc.firstChild.type.name,
    "source",
  );
});
test("JSON comments survive formatting, disabled variables and escaped string literals survive scanning", () => {
  const sample =
    '/* {"inactive":"{{missing}}"} */\r\n{"n":1e+04,// x\r\n"n":1234567890123456789,"link":"https://a/*b*/","q":"\\"//"}';
  assert.equal(JSON.parse(activeJson(sample)).link, "https://a/*b*/");
  assert.equal(activeJson("1/* x */2"), "1 2");
  assert.equal(jsonComments(sample).ranges.length, 2);
  assert.throws(() => activeJson("/*oops"));
  for (const compact of [true, false]) {
    const formatted = jsonLayout(sample, "  ", compact);
    assert.match(formatted, /1234567890123456789/);
    assert.match(formatted, /1e\+04/);
    assert.equal(jsonComments(formatted).ranges.length, 2);
    assert.equal(diagnostics(formatted, "JSON", undefined, [], true).length, 1);
  }
  assert.throws(() => jsonLayout('{"bad":', "  "));
  assert.ok(
    diagnostics("tgam.response.json()", "JavaScript", "pre", [], false).length,
  );
});
test("long drafts retain the final byte and bound journal entries", () => {
  const j = new Journal("A".repeat(360000));
  const start = performance.now();
  for (let i = 0; i < 510; i++)
    j.change(String(i) + j.text.slice(-360000), [1, 1]);
  assert.ok(j.undo.length <= 500);
  assert.equal(j.text.at(-1), "A");
  assert.ok(performance.now() - start < 10000);
});

test("unfinished JSON comments reach the active review channel before any automated QUERY", async () => {
  const { send } = await server.ssrLoadModule("/apps/web/src/send.ts");
  const request = {
    method: "QUERY",
    mode: "JSON",
    stripComments: true,
    body: "/* unfinished",
  };
  const tab = { item: { request }, files: new Map(), next: new Map() };
  const calls = [];
  const client = {
    environmentFor: () => null,
    automation: {
      review: async (message) => {
        calls.push(message);
        throw Error("Rejected or expired.");
      },
    },
    patch: (t, p) => Object.assign(t, p),
    call: async (path, _, method) => {
      if (method !== "DELETE") calls.push(path);
    },
  };
  await assert.rejects(
    send(client, tab, new AbortController(), false),
    /Rejected or expired/,
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0], /Unclosed JSON block comment/);
  assert.equal(tab.sent.request.body, "/* unfinished");
  assert.equal(request.stripComments, true);
  assert.equal(tab.filePrompt, undefined);
});

test("response view honors known MIME, then confident detection, then the fallback", async () => {
  const { responseLanguage } = await load("language");
  assert.equal(
    responseLanguage("application/problem+json; charset=UTF-8", "broken"),
    "JSON",
  );
  assert.equal(responseLanguage("text/plain", '{"x":1}'), "Text");
  assert.equal(responseLanguage("", '{"x":1}'), "JSON");
  assert.equal(
    responseLanguage("application/unknown", "<!DOCTYPE html>"),
    "HTML",
  );
  assert.equal(responseLanguage("", "[invalid"), undefined);
  assert.equal(responseLanguage("", "not a known format"), undefined);
  assert.equal(
    responseLanguage("application/yaml", "key: value", true),
    "YAML",
  );
  assert.equal(responseLanguage("application/unknown", "[1,2]", true), "JSON");
  assert.equal(responseLanguage("", "<?xml version='1.0'?><a/>"), "XML");
  assert.equal(
    responseLanguage("application/unknown", "unrecognized", true),
    undefined,
  );
  assert.equal(responseLanguage("application/octet-stream", "{}", true), "Hex");
  assert.equal(responseLanguage("", "a\0b", true), "Hex");
});

test("new tabs use the account timeout and method-specific starting pane", async (t) => {
  t.mock.method(globalThis, "BroadcastChannel", function () {
    return {};
  });
  const { makeTab } = await load("../client");
  const { account } = await load("../account-preferences");
  const original = { ...account };
  try {
    Object.assign(account, { timeout: 19, containerTab: "Docs" });
    const tab = (method) =>
      makeTab({ kind: "request", request: { method } }, false);
    assert.equal(tab("GET").pane, "Params");
    assert.equal(tab("DELETE").pane, "Params");
    assert.equal(tab("POST").pane, "Body");
    assert.equal(tab("QUERY").timeout, 19);
    assert.equal(makeTab({ kind: "collection" }, false).pane, "Docs");
    account.getTab = "Headers";
    assert.equal(tab("GET").pane, "Headers");
  } finally {
    Object.assign(account, original);
  }
});

test("override drafts stay out of definitions and snapshots and keep the initial revision", async (t) => {
  t.mock.method(globalThis, "BroadcastChannel", function () {
    return {};
  });
  const { Client, makeTab } = await load("../client");
  const c = new Client("workspace", "user");
  const item = {
    kind: "environment",
    id: "test",
    revision: 1,
    name: "Test",
    settings: {
      auth: { mode: "Inherit" },
      variables: [{ key: "token", value: "shared" }],
    },
  };
  const tab = makeTab(item, false);
  c.tabs.push(tab);
  c.library.personal = [{ key: "token", environment: "test", revision: 1 }];
  c.editOverride(tab, "token", "private-one");
  c.library.personal[0].revision = 2;
  c.editOverride(tab, "token", "private-two");
  assert.equal(tab.modified, true);
  assert.equal(
    JSON.stringify(c.snapshotContext(true)).includes("private-two"),
    false,
  );
  assert.equal(JSON.stringify(tab).includes("private-two"), false);
  c.locked = () => false;
  c.refresh = async () => {};
  c.call = async (path, payload) => {
    assert.equal(path, "/environment-values");
    assert.deepEqual(payload, {
      environment: { id: "test", revision: 1 },
      overrides: [{ key: "token", revision: 1, value: "private-two" }],
    });
    return item;
  };
  await c.save(tab);
  assert.equal(c.overrideDraft(tab, "token"), "");
  assert.equal(tab.modified, false);
  c.editOverride(tab, "token", "unsaved");
  c.edit(tab, { name: "Renamed" });
  assert.equal(
    JSON.stringify(c.snapshotContext(true)).includes("unsaved"),
    false,
  );
  c.replace(tab, item);
  assert.equal(c.overrideDraft(tab, "token"), "");
});

test("variable overrides follow the tab scope and keep their original destination until saved or cleared", async (t) => {
  t.mock.method(globalThis, "BroadcastChannel", function () {
    return {};
  });
  const { Client, makeTab, pathName } = await load("../client");
  const c = new Client("workspace", "user");
  const api = { kind: "collection", name: "Store", id: "api", parent: null };
  const folder = {
    kind: "folder",
    name: "Products",
    id: "folder",
    parent: "api",
  };
  const env = {
    kind: "environment",
    name: "Staging",
    id: "stage",
    parent: "api",
  };
  c.library.entries = [api, folder, env];
  assert.equal(pathName(c.library.entries, env.id), "Store / Staging");
  c.library.personal = [
    { key: "token", environment: "stage", revision: 3 },
    { key: "token", environment: null, revision: 1 },
  ];
  c.locked = () => false;
  c.refresh = async () => {};
  for (const owner of [
    api,
    folder,
    {
      kind: "workspace",
      name: "Workspace variables",
      id: "workspace",
      parent: null,
    },
  ]) {
    const item = {
      ...owner,
      revision: 2,
      settings: {
        auth: { mode: "Inherit" },
        variables: [{ key: "token", value: "shared" }],
      },
    };
    const tab = makeTab(item, false);
    c.tabs.push(tab);
    c.choices = { api: "stage" };
    const target = owner.kind === "workspace" ? null : "stage";
    assert.equal(c.overrideTarget(tab), target);
    c.editOverride(tab, "token", "secret");
    c.choices = {};
    assert.equal(c.overrideTarget(tab), target);
    assert.equal(c.snapshotContext(true).tabs.at(-1).draft, undefined);
    c.call = async (path, payload) => {
      assert.equal(path, "/environment-values");
      assert.deepEqual(payload, {
        source: { id: item.id, revision: 2 },
        target,
        overrides: [
          { key: "token", value: "secret", revision: target ? 3 : 1 },
        ],
      });
      return item;
    };
    await c.save(tab);
    assert.equal(c.overrideTarget(tab), null);
    assert.equal(tab.modified, false);
    c.editOverride(tab, "token", "private");
    c.choices = { api: "stage" };
    assert.equal(c.overrideTarget(tab), null);
    c.editOverride(tab, "token", "");
    assert.equal(c.overrideTarget(tab), target);
    assert.equal(tab.modified, false);
    c.editOverride(tab, "token", "private");
    c.edit(tab, { settings: { ...item.settings, variables: [] } });
    assert.equal(c.overrideDraft(tab, "token"), "");
  }
});

test("operations preserve per-item drafts, inheritance and unrelated edits", async (t) => {
  t.mock.method(globalThis, "BroadcastChannel", function () {
    return {};
  });
  const { Client, makeTab } = await load("../client");
  const { branch, overlay, publicationDrafts } = await load(
    "../exchange/publication",
  );
  const c = new Client("workspace", "u");
  const items = ["collection", "folder", "request"].map((kind, i) => ({
    id: String(i + 1),
    parent: i ? String(i) : null,
    kind,
    name: kind,
    request: { method: "GET" },
    revision: 1,
    settings: {
      variables:
        i === 1
          ? [{ key: "id", value: "protected-preview", secure: true }]
          : [],
      book: {
        publish: { included: i !== 1, ...(i === 0 ? { prefix: "/v1" } : {}) },
      },
    },
  }));
  c.library.entries = items;
  const [root, folder, request] = (c.tabs = items.map((item) =>
    makeTab(item, false),
  ));
  root.pane = "Swagger UI";
  const snapshot = { items };
  assert.equal(branch(items, "1")[1].blocked, "folder");
  c.include(folder, true);
  const result = branch(
    overlay(snapshot, publicationDrafts(c, "1")).items,
    "1",
  );
  assert.equal(result[1].blocked, "");
  assert.ok(
    !JSON.stringify(overlay(snapshot, publicationDrafts(c, "1"))).includes(
      "protected-preview",
    ),
  );
  assert.equal(folder.item.settings.variables[0].value, "protected-preview");
  assert.equal(result[1].prefix, "/v1");
  assert.equal(items[1].settings.book.publish.included, false);
  assert.deepEqual(c.publicationSaves(root), [folder]);
  c.edit(request, { name: "Unrelated" });
  c.include(request, false);
  assert.deepEqual(c.publicationSaves(root), [folder]);
  c.include(folder, false);
  assert.equal(folder.modified, false);
  assert.deepEqual(c.publicationSaves(root), []);
});

test("cascading Swagger changes stage together and preserve siblings and unrelated edits", async (t) => {
  t.mock.method(globalThis, "BroadcastChannel", function () {
    return {};
  });
  const { Client, makeTab } = await load("../client");
  const { cascade, overlay, publicationDrafts } = await load(
    "../exchange/publication",
  );
  const { newItem } = await import("../dist/api/common/api/rest.js");
  const items = [
    ["collection", null],
    ["folder", "0"],
    ["folder", "1"],
    ["request", "2"],
    ["request", "1"],
    ["request", "0"],
  ].map(([kind, parent], i) => ({
    ...newItem(kind, parent, "Item " + String(i)),
    id: String(i),
    position: i,
    revision: 1,
  }));
  const c = new Client("workspace", "u");
  c.library.entries = items;
  c.library.version = 4;
  const folder = { ...items[1] };
  delete folder.position;
  const t1 = makeTab(folder, false);
  t1.pane = "Swagger UI";
  c.tabs.push(t1);
  const change = cascade(items, "1", true);
  assert.deepEqual([...change.keys()].sort(), ["0", "1", "2", "3", "4"]);
  await assert.rejects(
    c.stagePublication(items, 3, change),
    /selection changed/,
  );
  await assert.rejects(
    c.stagePublication(items, 4, change, () => false),
    /selection changed/,
  );
  assert.equal(t1.modified, false);
  assert.equal(c.tabs.length, 1);
  await c.stagePublication(items, 4, change);
  assert.equal(c.tabs.length, 5);
  assert.equal(c.publicationSaves(t1).length, 4);
  assert.equal(items[1].settings.book, undefined);
  const draft = overlay({ items }, publicationDrafts(c, "0")).items;
  await c.stagePublication(draft, 4, cascade(draft, "2", false));
  assert.deepEqual(
    publicationDrafts(c, "0")
      .map((t) => t.item.id)
      .sort(),
    ["0", "1", "4"],
  );
  const current = overlay({ items }, publicationDrafts(c, "0")).items;
  c.edit(t1, { name: "Unsaved" });
  await assert.rejects(
    c.stagePublication(current, 4, cascade(current, "1", false)),
    /selection changed/,
  );
  assert.equal(t1.item.settings.book.publish.included, true);
});

test("Swagger preview reuses an API tab and waits for image review without sending", async (t) => {
  globalThis.history = { replaceState() {} };
  t.after(() => {
    delete globalThis.history;
  });
  t.mock.method(globalThis, "BroadcastChannel", function () {
    return {};
  });
  const { Client } = await load("../client");
  const { preparePreview, presentPreview } = await load(
    "../exchange/openPreview",
  );
  const { newItem } = await import("../dist/api/common/api/rest.js");
  const c = new Client("ws", "u");
  c.call = () => assert.fail("unexpected server request");
  const items = ["collection", "request"].map((kind, i) => ({
    ...newItem(kind, i ? "0" : null, "Example"),
    id: String(i),
    position: i,
  }));
  for (const item of items)
    item.settings.book = {
      publish: { included: true, path: "/products", tryIt: true },
    };
  const info = preparePreview({ items }, "0", "Example", "1", true);
  assert.equal(info.operations[0].id, "1");
  assert.equal(presentPreview(c, info), false);
  const tab = c.active;
  assert.equal(presentPreview(c, { ...info, saved: false }), false);
  assert.equal(c.tabs.length, 1);
  assert.equal(c.active, tab);
  assert.equal(c.active.preview.saved, false);
  assert.equal(presentPreview(c, { ...info, embedded: ["review"] }), true);
  assert.equal(c.pendingPreview.root, "0");
  assert.equal(c.active.preview.saved, false);
});

test("Japanese UI with English scripting assistance, then follow app", async () => {
  const i18n = await load("../i18n");
  const { help } = await load("assist");
  const original = i18n.languageState().configured;
  try {
    i18n.applyLanguages({
      applicationLanguage: "ja-JP",
      scriptingLanguage: "en-US",
    });
    assert.equal(i18n.tr("Send"), "送信");
    assert.match(help("tgam.response.json"), /Parse JSON or throw/);
    i18n.applyLanguages({
      applicationLanguage: "ja-JP",
      scriptingLanguage: "application",
    });
    assert.match(help("tgam.response.json"), /JSONを解析/);
    i18n.applyLanguages({
      applicationLanguage: "pt-BR",
      scriptingLanguage: "application",
    });
    assert.equal(i18n.tr("Send"), "Enviar");
    assert.equal(i18n.formatNumber(1234.5), "1.234,5");
    assert.equal(i18n.quantity("suggestions", 2), "2 sugestões");
    assert.equal(
      i18n.notice("Send · JSON comments retained."),
      "Send · Os comentários em JSON são mantidos.",
    );
    assert.equal(
      i18n.notice("Missing variable: Send"),
      i18n.tr("Missing variable:") + " Send",
    );
  } finally {
    i18n.applyLanguages(original);
  }
});

test("a skipped Send commits once or rolls back without target traffic or post scripts", async () => {
  const { send } = await server.ssrLoadModule("/apps/web/src/send.ts");
  const { newItem } = await import("../dist/api/common/api/rest.js");
  const { run } = await import("./lib/guest.mjs");
  for (const rollback of [false, true]) {
    const item = newItem("request", null, "Skip");
    item.settings.scripts = {
      pre: {
        enabled: true,
        inheritance: {},
        code: `
    tgam.session.set("from","pre");
    tgam.workspace.set("saved","yes");
    tgam.request.skip("no change",{rollback:${rollback}});`,
      },
    };
    const tab = {
      item,
      files: new Map(),
      next: new Map(),
      timeout: 30,
      verify: true,
    };
    const root = newItem("workspace", null, "Root");
    root.id = "root";
    const writes = [];
    const client = {
      workspace: "w",
      environmentFor: () => null,
      sessions: new Map(),
      tls: { overrides: {}, verify: true },
      refresh: async () => {},
      commit: async (fn) => fn(),
      patch: (t, patch) => Object.assign(t, patch),
      call: async (path, body, method) => {
        if (method === "DELETE") return;
        if (path === "?settings=1")
          return { entries: [root], version: 1, tls: {}, personal: [] };
        if (path === "/scripts" && body.start)
          return run(body.start.item.settings.scripts.pre.code, "", (p) =>
            Object.assign(p, body.start),
          )[0];
        if (path === "/variables") {
          writes.push(body);
          return;
        }
        assert.fail("Unexpected call " + path);
      },
    };
    await send(client, tab, new AbortController(), false);
    assert.equal(tab.report.phase, "Skipped");
    assert.equal(tab.report.skipped.reason, "no change");
    assert.equal(writes.length, rollback ? 0 : 1);
    assert.equal(
      client.sessions.get(null)?.[0][1],
      rollback ? undefined : "pre",
    );
    assert.equal(tab.report.http, undefined);
    assert.equal(tab.report.post, undefined);
  }
});

test("the editor only diagnoses unresolved literal library calls and accepts await", async () => {
  const { libraryReferences } = await load("language");
  const { parse } = await import("acorn");
  const vars = Object.assign([], {
    libraries: [
      { name: "client", kind: "collection", id: "near", owner: "Test" },
      { name: "client", kind: "workspace", id: "root", owner: "Home" },
    ],
  });
  const code =
    '/*tgam.library("missing")*/ tgam.library("client"); tgam.library("client","root"); tgam.library("other"); tgam.library(someName);';
  const imports = libraryReferences(
    parse(code, { ecmaVersion: "latest" }),
    vars,
  );
  assert.equal(imports.length, 3);
  assert.deepEqual(imports.map((x) => x.library?.id).sort(), [
    "near",
    "root",
    undefined,
  ]);
  assert.equal(
    diagnostics(
      "await tgam.sleep(1);setTimeout(()=>{},1)",
      "JavaScript",
      "pre",
      vars,
      false,
    ).length,
    0,
  );
  assert.equal(diagnostics(code, "JavaScript", "pre", vars, false).length, 1);
});

test("test preview keeps collection paths without copying saved request or response data", async () => {
  const { sourceFor } = await load("../testing/sources");
  const entries = [
    { kind: "collection", id: "c", name: "Store", parent: null },
    { kind: "folder", id: "f", name: "Products", parent: "c" },
    {
      kind: "request",
      id: "r",
      name: "List",
      parent: "f",
      method: "GET",
      settings: { token: "private input" },
      exampleNames: [
        { id: "ex", name: "Empty", status: 204, body: "private output" },
      ],
    },
    {
      kind: "request",
      id: "other",
      parent: "c",
      name: "Buy",
      method: "POST",
      settings: {},
    },
  ];
  const expected = {
    id: "r",
    name: "List",
    method: "GET",
    path: "Store / Products / List",
  };
  assert.deepEqual(sourceFor(entries, "r", "ex"), {
    name: "Empty",
    example: "Empty",
    status: 204,
    targets: [expected],
  });
  assert.deepEqual(sourceFor(entries, "f").targets, [expected]);
  assert.deepEqual(
    sourceFor(entries, "c").targets.map((t) => t.id),
    ["r", "other"],
  );
});
