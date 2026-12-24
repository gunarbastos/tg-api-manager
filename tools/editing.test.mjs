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
globalThis.window = { setInterval };
const load = (n) => server.ssrLoadModule("/apps/web/src/edit/" + n + ".ts");
const { projection, tableAction, clipboard, safeUrl, imageURL } =
  await load("projection");
const { Journal, sourceOffset, viewOffset } = await load("journal");
const { jsonLayout, diagnostics } = await load("language");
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
