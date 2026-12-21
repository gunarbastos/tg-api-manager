import type { PoolClient } from "pg";
import { newItem, field } from "../../../common/api/rest.js";
import { save } from "./library.js";
export async function editingLab(
  db: PoolClient,
  w: string,
  user: string,
  base: string,
) {
  const lab = newItem("collection", null, "Advanced Editing Lab");
  lab.settings.variables = [field("editingBase", base)];
  lab.settings.book = {
    publish: {
      included: true,
      title: "Store reference",
      version: "1.0",
      description: "Offline example for API developers.",
      servers: JSON.stringify([{ url: base }]),
    },
  };
  const root = await save(db, w, user, lab);
  const path = "assets/50ed558f-2839-42b8-93ad-ad38a40fe887.gif";
  const docs = [
    "# Product search",
    "",
    "Keep **this** and _that_ exactly as typed.  ",
    "A [local link](#search) and a reference [guide][manual].",
    "",
    "- Parent",
    "    - Nested",
    "    - [ ] Check response",
    "",
    "| Field | Type |",
    "| :--- | ---: |",
    "| price | number |",
    "",
    "```rust",
    "let count = 42;",
    "```",
    "",
    "[manual]: https://example.invalid/guide",
    "",
    "<custom data-keep='yes'>untouched</custom>",
    "",
    "![Pixel](" + path + ")",
    "",
    "![Remote](https://example.invalid/never-load.png)",
    "",
  ].join("\r\n");
  const req = newItem("request", root.id, "Commented QUERY");
  req.settings.headers = [field("Content-Type", "application/json")];
  req.request = {
    ...req.request,
    method: "QUERY",
    base: "{{editingBase}}/products",
    mode: "JSON",
    stripComments: true,
    body: '/* {"disabled":"{{neverResolve}}"} */\n{\n  // "category": "tools",\n  "category": "books",\n  "url": "https://example.invalid/a/*literal*/"\n}',
  };
  req.settings.book = {
    docs,
    assets: {
      [path]: {
        type: "image/gif",
        data: "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
      },
    },
    publish: {
      included: true,
      path: "/products",
      summary: "Query products",
      description:
        "## Search\n\nSend a **category**.\n\n![Pixel](" + path + ")",
    },
    examples: [
      {
        id: "books",
        name: "Books",
        description: "One **category**.",
        publication: "Full",
        input: {
          request: { ...req.request, body: '{"category":"books"}' },
          headers: req.settings.headers,
        },
        output: {
          status: 200,
          reason: "Found",
          headers: req.settings.headers,
          body: '{"count":1}',
        },
      },
    ],
  };
  await save(db, w, user, req);
  for (const [name, mode, body] of [
    [
      "Intentionally broken JSON",
      "JSON",
      '{"duplicate":1,"duplicate":2,"unfinished":',
    ],
    ["Incomplete XML", "XML", "<order><name>Draft</name>"],
    ["Large source", "Text", "repeat 0123456789\n".repeat(20000) + "last line"],
  ] as const) {
    const x = newItem("request", root.id, name);
    x.request = {
      ...x.request,
      base: "{{editingBase}}/echo",
      method: "QUERY",
      mode,
      body,
    };
    x.settings.book = {
      docs:
        name === "Large source"
          ? body
          : "Raw HTML stays inert.\n\n<script>alert('inert')</script>\n\n[Blocked](javascript:alert(1))",
    };
    await save(db, w, user, x);
  }
}
