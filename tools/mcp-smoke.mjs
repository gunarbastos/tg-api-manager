// End-to-end check against the private Desktop fixture. No database shortcuts.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { readEnvironment } from "./lib/config.mjs";
const file = process.argv[2];
if (
  !file?.endsWith(".smoke/mcp-session.json") ||
  !["test", "assisted", "observer", "limits", "original"].includes(
    process.env.TGAM_MCP_TEST,
  )
)
  throw Error("Requires the disposable MCP fixture.");
const port = (await readEnvironment(process.env.TGAM_TEST_ENV ?? ".env"))
  .TGAM_ECHO_PORT;
const base = "http://127.0.0.1:" + port;
// Exercise an inherited registration and the legacy default against the same fixture.
const descriptor =
  process.env.TGAM_MCP_TEST === "observer"
    ? file.replace(/mcp-session\.json$/, "mcp-codex.json")
    : file;
const proc = spawn(
  process.platform === "win32"
    ? "./tgam-mcp.exe"
    : "apps/desktop/src-tauri/target/debug/tgam-mcp",
  [descriptor],
  {
    stdio: ["pipe", "pipe", "inherit"],
    windowsHide: true,
  },
);
let seq = 0;
const output = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
async function rpc(method, params = {}) {
  const id = ++seq;
  proc.stdin.write(
    JSON.stringify({ jsonrpc: "2.0", method, params, id }) + "\n",
  );
  const timer = setTimeout(() => proc.kill(), 20000);
  try {
    for (;;) {
      const msg = JSON.parse((await output.next()).value);
      if (!msg.id) continue;
      assert.equal(msg.id, id);
      assert.ok(!msg.error, JSON.stringify(msg.error));
      return msg.result;
    }
  } finally {
    clearTimeout(timer);
  }
}
let workspace;
async function call(name, args = {}, fail = false) {
  const r = await rpc("tools/call", {
    name,
    arguments: workspace ? { workspace, ...args } : args,
  });
  const result = JSON.parse(r.content[0].text);
  assert.equal(
    r.isError,
    fail,
    name + " " + (result.error ?? "unexpected status"),
  );
  return result;
}
try {
  const init = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "QA", version: "1" },
  });
  assert.equal(init.protocolVersion, "2025-06-18");
  proc.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const { tools } = await rpc("tools/list");
  assert.ok(tools.some((t) => t.name === "get_language_preferences"));
  assert.equal(
    tools.some((t) => t.name === "set_language_preferences"),
    process.env.TGAM_MCP_TEST !== "observer",
  );
  for (const method of [
    "create_secure_variable",
    "secure_variable",
    "set_secure_variable",
    "undo_secure_variable",
  ])
    assert.equal(
      tools.some((t) => t.name === method),
      process.env.TGAM_MCP_TEST !== "observer",
    );
  if (process.env.TGAM_MCP_TEST === "test") {
    const before = await call("get_language_preferences");
    assert.deepEqual(before.supported, ["en-US", "pt-BR", "ja-JP"]);
    await call(
      "set_language_preferences",
      { applicationLanguage: "invalid" },
      true,
    );
    await call("set_language_preferences", { timeout: 1 }, true);
    try {
      const changed = await call("set_language_preferences", {
        applicationLanguage: "ja-JP",
        scriptingLanguage: "en-US",
      });
      assert.equal(changed.preferredContentLanguage, "ja-JP");
      assert.equal(changed.effective.scriptingLanguage, "en-US");
      await call("set_language_preferences", { applicationLanguage: "pt-BR" });
      const saved = await call("get_language_preferences");
      assert.deepEqual(saved.configured, {
        applicationLanguage: "pt-BR",
        scriptingLanguage: "en-US",
      });
    } finally {
      await call("set_language_preferences", before.configured);
    }
  }
  if (process.env.TGAM_MCP_TEST === "original") {
    const available = await call("list_workspaces");
    workspace = available[0].id;
    const start = await call("send_request", {
      patch: { request: { base: base + "/payload/large" } },
      background: true,
    });
    let bytes;
    for (let i = 0; i < 60; i++) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      const res = await rpc("tools/call", {
        name: "read_response",
        arguments: {
          workspace,
          run: start.run,
          offset: 8388600,
          limit: 24,
          encoding: "hex",
        },
      });
      if (!res.isError) {
        bytes = JSON.parse(res.content[0].text);
        break;
      }
    }
    assert.equal(bytes?.source, "original bytes");
    assert.equal(bytes.total, 8388608);
    assert.equal(bytes.data, "ab".repeat(8));
    workspace = available.find((w) => w.name === "Shared Workspace").id;
    const scope = (
      await call("list_items", { search: "Development", kind: "environment" })
    ).items[0];
    const key = "proof-" + Date.now();
    const value = "vault-echo-" + crypto.randomUUID();
    await call("create_secure_variable", {
      id: scope.id,
      revision: scope.revision,
      key,
      value,
    });
    const send = {
      environment: scope.id,
      patch: {
        request: { base: base + "/echo" },
        settings: {
          headers: [
            {
              key: "X-Proof",
              value: "{{vault:" + key + "}}",
              enabled: true,
              description: "",
            },
          ],
        },
      },
    };
    assert.ok(
      !JSON.stringify(await call("preview_request", send)).includes(value),
    );
    const echo = await call("send_request", send);
    assert.equal(echo.response?.status, 200, echo.failure);
    assert.equal(JSON.parse(echo.response.body).headers["x-proof"], value);
    const preview = await call("read_response", { run: echo.run });
    assert.equal(preview.source, "original bytes");
    assert.equal(JSON.parse(preview.data).headers["x-proof"], value);
    console.log("TGAM MCP original range and explicitly enabled echo passed.");
  } else if (process.env.TGAM_MCP_TEST === "assisted") {
    workspace = (await call("list_workspaces")).find(
      (w) => w.name === "Shared Workspace",
    ).id;
    const { id, revision } = (
      await call("list_items", { search: "Development", kind: "environment" })
    ).items[0];
    const converted = await call("secure_variable", {
      id,
      revision,
      key: "token",
    });
    await call("undo_secure_variable", { ...converted, key: "token" }, true);
    const changed = await call("undo_secure_variable", {
      ...converted,
      key: "token",
    });
    assert.equal(changed.revision, revision + 2);
    console.log(
      "TGAM MCP Assisted conversion and populated undo rejection and approval passed.",
    );
  } else if (process.env.TGAM_MCP_TEST === "observer") {
    assert.ok(!tools.some((t) => t.name === "send_request"));
    assert.ok(!tools.some((t) => t.name === "stage_swagger_setup"));
    assert.ok(!tools.some((t) => t.name === "dismiss_swagger_finding"));
    for (const name of [
      "get_swagger_configuration",
      "validate_swagger",
      "open_swagger_preview",
      "preview_swagger_setup",
    ])
      assert.ok(tools.some((t) => t.name === name));
    assert.deepEqual(await call("list_workspaces"), []);
    assert.match(
      (await call("send_request", { workspace: "x" }, true)).error,
      /authorized/,
    );
    assert.ok((await call("list_workspaces", {}, true)).retryAfterSeconds > 0);
    console.log("TGAM MCP Observer, None and shared operation rate passed.");
  } else if (process.env.TGAM_MCP_TEST === "limits") {
    workspace = (await call("list_workspaces"))[0].id;
    const args = { patch: { request: { base: base + "/inventory/products" } } };
    const first = await call("send_request", args);
    assert.equal(first.response?.status, 200, first.failure);
    assert.equal(first.response.body, undefined);
    assert.ok((await call("send_request", args)).retryAfterSeconds > 0);
    console.log("TGAM MCP metadata only and HTTP rate passed.");
  } else {
    assert.ok(tools.some((t) => t.name === "send_request"));
    assert.ok(!tools.some((t) => /reveal|approve|read_file/.test(t.name)));
    workspace = (await call("list_workspaces")).find(
      (w) => w.name === "Shared Workspace",
    ).id;
    await call(
      "get_item",
      { workspace: "00000000-0000-0000-0000-000000000000", id: workspace },
      true,
    );
    await call("read_file", { path: "/etc/hosts" }, true);
    const env = (
      await call("list_items", { search: "Development", kind: "environment" })
    ).items[0];
    const regular = { id: env.id, key: "token", revision: env.revision };
    const secured = await call("secure_variable", regular);
    assert.deepEqual(Object.keys(secured).sort(), ["id", "revision"]);
    const undone = await call("undo_secure_variable", {
      ...secured,
      key: "token",
    });
    const scoped = { ...undone, key: "qa-" + Date.now() };
    const added = await call("create_secure_variable", scoped);
    const args = { ...added, key: scoped.key };
    await call("undo_secure_variable", args, true);
    const direct = await call("set_secure_variable", {
      ...args,
      value: "qa-stored-value",
    });
    const get = async () =>
      JSON.stringify(await call("get_item", { id: env.id }));
    assert.ok(!(await get()).includes("qa-stored-value"));
    const entered = await call("set_secure_variable", {
      ...direct,
      key: args.key,
    });
    assert.ok(!(await get()).includes("only-entered-in-tgam"));
    const reviewed = await call("set_secure_variable", {
      ...entered,
      key: args.key,
      value: "reviewed-test",
    });
    await call(
      "set_secure_variable",
      { ...entered, key: args.key, value: "stale" },
      true,
    );
    await call(
      "preview_changes",
      {
        version: (await call("list_items")).version,
        changes: [
          { op: "update", ...reviewed, patch: { settings: { variables: [] } } },
        ],
      },
      true,
    );
    const protectedDraft = await call("create_draft", { id: env.id });
    assert.ok(
      !JSON.stringify(
        await call("get_draft", { draft: protectedDraft.draft }),
      ).includes("reviewed-test"),
    );
    await call("discard_draft", {
      draft: protectedDraft.draft,
      revision: protectedDraft.revision,
    });
    const list = await call("list_items", { search: "Search inventory" });
    const { id, revision, parent } = list.items[0];
    const saved = await call("get_item", { id });
    assert.equal(saved.item.request.method, "QUERY");
    assert.equal((await call("preview_request", { id })).method, "QUERY");
    const initial = await call("send_request", { id });
    assert.equal(initial.response?.status, 422, initial.failure);
    assert.equal(initial.scripts.verdict.status, "failure");
    const body = '{"inStock":true}';
    const run = await call("send_request", {
      id,
      patch: { request: { body } },
      skipScripts: true,
    });
    assert.equal(JSON.parse(run.response.body).method, "QUERY");
    assert.equal(
      (await call("read_response", { run: run.run, pointer: "/bytes" })).value,
      body.length,
    );
    const note = await call("send_request", {
      patch: { request: { base: base + "/inventory/untrusted" } },
    });
    assert.ok(!JSON.stringify(note).includes("example-sensitive"));
    const draft = await call("create_draft", { id });
    const edit = await call("update_draft", {
      draft: draft.draft,
      revision: draft.revision,
      patch: { request: { body: "{" } },
    });
    await call(
      "update_draft",
      {
        draft: draft.draft,
        revision: draft.revision,
        patch: { name: "stale" },
      },
      true,
    );
    assert.equal(
      (
        await call("send_request", {
          draft: draft.draft,
          revision: edit.revision,
          skipScripts: true,
        })
      ).response.status,
      400,
    );
    const restored = await call("undo_draft", {
      draft: draft.draft,
      revision: edit.revision,
    });
    assert.equal(
      (await call("get_draft", { draft: draft.draft })).item.request.body,
      saved.item.request.body,
    );
    await call("discard_draft", {
      draft: draft.draft,
      revision: restored.revision,
    });
    const payload = {
      parts: [],
      source: "File",
      hex: "",
      content: "Automatic",
      boundary: "",
      custom: false,
    };
    const binary = {
      patch: {
        request: {
          base: base + "/payload/307",
          method: "QUERY",
          mode: "Binary",
          payload,
        },
      },
    };
    assert.deepEqual((await call("send_request", binary, true)).missing, [
      "binary",
    ]);
    for (const hex of ["", "00ff410080fe0d0a"]) {
      const bytes = await call("send_request", {
        ...binary,
        attachments: [
          {
            slot: "binary",
            name: "filter.bin",
            base64: Buffer.from(hex, "hex").toString("base64"),
          },
        ],
      });
      assert.equal(bytes.response?.status, 200, bytes.failure);
      assert.equal(JSON.parse(bytes.response.body).hex, hex);
      assert.equal(bytes.response.trace.length, 2);
    }
    const filePart = {
      id: "photo",
      key: "file",
      kind: "File",
      value: "",
      enabled: true,
      description: "",
      filename: "Selected",
      name: "",
      media: "Automatic",
      mime: "",
      override: false,
      headers: [],
    };
    const multipart = await call("send_request", {
      patch: {
        request: {
          method: "QUERY",
          base: base + "/payload/307",
          mode: "Multipart",
          payload: {
            ...payload,
            parts: [filePart, { ...filePart, id: "extra" }],
          },
        },
      },
      attachments: [
        { slot: "photo", name: "binary.dat", base64: "AP9BAID+DQo=" },
        { slot: "extra", name: "blank.txt", text: "" },
      ],
    });
    assert.equal(multipart.response?.status, 200, multipart.failure);
    const wire = JSON.parse(multipart.response.body);
    assert.equal(wire.method, "QUERY");
    assert.deepEqual(
      wire.parts.map((p) => p.hex),
      ["00ff410080fe0d0a", ""],
    );
    await call(
      "send_request",
      {
        ...binary,
        attachments: [
          {
            slot: "binary",
            name: "untouched",
            path: "/tmp/forbidden",
            text: "",
          },
        ],
      },
      true,
    );
    const slow = await call("send_request", {
      patch: { request: { base: base + "/slow" } },
      background: true,
    });
    await call("cancel_request", { run: slow.run });
    const preview = await call("preview_changes", {
      version: list.version,
      changes: [
        {
          op: "update",
          id,
          revision,
          patch: { settings: { book: { docs: "# QA\n" } } },
        },
        {
          op: "create",
          kind: "request",
          parent,
          patch: {
            name: "MCP atomic smoke",
            request: { body, method: "QUERY", mode: "JSON" },
          },
        },
      ],
    });
    const applied = await call("apply_changes", { proposal: preview.proposal });
    assert.equal(
      (await call("get_item", { id })).item.settings.book.docs,
      "# QA\n",
    );
    await call("apply_changes", { proposal: preview.proposal }, true);
    assert.equal((await call("list_changes"))[0].version, applied.version);
    await call("undo_changes", { version: applied.version });
    assert.deepEqual(
      (await call("get_item", { id })).item.settings.book,
      saved.item.settings.book,
    );
    const {
      items: [commented],
    } = await call("list_items", { search: "Commented QUERY" });
    const ids = [commented.id, commented.parent];
    for (const format of ["Swagger UI ZIP", "OpenAPI 3.2.0"]) {
      const blocked = await call("export_definitions", { ids, format }, true);
      assert.match(blocked.error, /Review images in the TGAM export dialog/);
    }
    const native = await call("export_definitions", { ids });
    const packet = JSON.parse(native.content);
    assert.equal(packet.format, "TGAM");
    assert.equal(packet.version, "1.3");
    const {
      items: [create],
    } = await call("list_items", { search: "1 · Create a product" });
    const vendor = await call("export_definitions", {
      ids: [create.id, create.parent],
      format: "Postman Collection 2.1",
      options: { translate: true },
    });
    assert.match(vendor.content, /pm\.request\.body\.update/);
    assert.ok(
      vendor.scripts.some(
        (x) =>
          x.id === create.id && x.phase === "pre" && x.action === "Translate",
      ),
    );
    const retired = await call(
      "export_definitions",
      { ids, format: "TGAM Native JSON 1.2" },
      true,
    );
    assert.match(retired.error, /Unsupported export format/);
    assert.match(native.content, /neverResolve/);
    const exported = await call("export_definitions", { ids: [id, parent] });
    assert.match(exported.content, /QUERY/);
    for (const version of ["1.0", "1.1", "1.2", "1.3"]) {
      const content = JSON.stringify({
        ...JSON.parse(exported.content),
        version,
      });
      const parsed = await call("preview_import", {
        sources: [{ name: "check.json", content }],
      });
      assert.ok(parsed.details?.length || parsed.page);
    }
    assert.ok(
      (await call("list_history")).items.some((h) => h.mcp === run.run),
    );
    const config = await call("get_swagger_configuration", { id: parent });
    assert.equal(config.coverage.included, 0);
    const manual = await call("preview_changes", {
      version: config.version,
      changes: [
        {
          op: "update",
          id,
          revision: config.items.find((i) => i.id === id).revision,
          patch: { swagger: { summary: "Find products" } },
        },
      ],
    });
    assert.equal(manual.changes[0].swagger.summary, "Find products");
    const savedSetup = await call("preview_swagger_setup", {
      id: parent,
      source: "saved",
    });
    assert.equal(savedSetup.blocked, false);
    await call("stage_swagger_setup", { proposal: savedSetup.proposal }, true);
    const committed = await call("apply_changes", {
      proposal: savedSetup.proposal,
    });
    assert.equal((await call("validate_swagger", { id })).operations, 4);
    assert.equal(
      (await call("validate_swagger", { id, format: "OpenAPI 3.1.0" })).valid,
      false,
    );
    assert.equal(
      (await call("preview_swagger_setup", { id: parent, source: "saved" }))
        .selected,
      0,
    );
    const findings = await call("validate_swagger", {
      id,
      severity: "suggestion",
    });
    const mark = {
      id,
      version: findings.version,
      key: findings.diagnostics[0].key,
      dismiss: true,
    };
    await call("dismiss_swagger_finding", mark, true);
    await call("dismiss_swagger_finding", { ...mark, requestedByUser: true });
    assert.ok(
      !(await call("validate_swagger", { id })).diagnostics.some(
        (d) => d.key === mark.key,
      ),
    );
    assert.ok(
      (
        await call("validate_swagger", { id, includeDismissed: true })
      ).diagnostics.some((d) => d.key === mark.key && d.dismissed),
    );
    await call("dismiss_swagger_finding", {
      ...mark,
      dismiss: false,
      requestedByUser: true,
    });
    await call("undo_changes", { version: committed.version });
    const firstSetup = await call("preview_swagger_setup", { id });
    const path = firstSetup.suggestions.find((s) => s.area === "paths");
    const next = await call("preview_swagger_setup", {
      proposal: firstSetup.proposal,
      choices: { [path.key]: { value: "/items/{id}" } },
    });
    await call("stage_swagger_setup", { proposal: firstSetup.proposal }, true);
    await call("apply_changes", { proposal: next.proposal }, true);
    const staged = await call("stage_swagger_setup", {
      proposal: next.proposal,
    });
    const local = staged.staged.find((t) => t.id === id);
    assert.equal(staged.staged.length, 2);
    assert.equal((await call("validate_swagger", { id })).valid, false);
    assert.equal(
      (await call("validate_swagger", { id, source: "draft" })).valid,
      true,
    );
    const current = await call("get_swagger_configuration", {
      draft: local.draft,
      revision: local.revision,
    });
    assert.equal(current.item.publicPath, "/items/{id}");
    const unchanged = await call("preview_swagger_setup", {
      draft: local.draft,
    });
    const stale = await call("preview_swagger_setup", {
      proposal: unchanged.proposal,
      choices: {
        [unchanged.suggestions.find((s) => s.area === "paths").key]: true,
      },
    });
    assert.ok(stale.selected > 0);
    const adjusted = await call("update_draft", {
      draft: local.draft,
      revision: local.revision,
      patch: { swagger: { summary: "Find products" } },
    });
    assert.equal(
      (await call("get_swagger_configuration", { draft: local.draft })).item
        .effective.summary,
      "Find products",
    );
    assert.match(
      (await call("stage_swagger_setup", { proposal: stale.proposal }, true))
        .error,
      /changed/,
    );
    const beforeHistory = (await call("list_history")).total;
    for (const reused of [false, true]) {
      const preview = await call("open_swagger_preview", {
        draft: local.draft,
        revision: adjusted.revision,
      });
      assert.equal(preview.focused, true);
      assert.equal(preview.reused, reused);
    }
    assert.equal((await call("list_history")).total, beforeHistory);
    for (const t of staged.staged)
      await call("discard_draft", {
        draft: t.draft,
        revision: t.id === id ? adjusted.revision : t.revision,
      });
    const images = await call("open_swagger_preview", { id: commented.id });
    assert.equal(images.imageReview, true);
    assert.equal(images.opened, false);
    console.log(
      "TGAM MCP Swagger saved and draft setup, validation, focused preview and image review passed.",
    );
    console.log(
      "TGAM MCP tools, isolation, revisions, atomic undo, drafts, scripts, file bytes, masking, history and interchange passed.",
    );
    if (process.env.TGAM_TEST_CODEX === "1") {
      const { execFileSync } = await import("node:child_process");
      execFileSync(process.execPath, ["tools/mcp-codex.mjs", file], {
        stdio: "inherit",
      });
    }
  }
} finally {
  proc.stdin.end();
  proc.kill();
}
