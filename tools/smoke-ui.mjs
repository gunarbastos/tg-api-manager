/* global document, window, HTMLInputElement, KeyboardEvent */
// Serialized into a clean browser profile or the opt-in debug smoke build.
// Only exercise the multi-user development fixture.
export async function smoke({
  url,
  lab,
  password,
  expected,
  mcp,
  second,
  recovery,
  port,
  resume,
  oauth,
}) {
  const wait = async (find, description) => {
    for (let i = 0; i < 140; i++) {
      const el = find();
      if (el) return el;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(
      "Missing " +
        description +
        (document.querySelector(".mcp-button")?.textContent ?? "") +
        (document.querySelector(".mcp-panel [role=alert]")?.textContent ?? "") +
        (document.querySelector(".x-preview")?.dataset.stage ?? "") +
        (document.querySelector(".exchange .warning")?.textContent ?? "") +
        " " +
        (document.querySelector(".exchange .tag")?.textContent ?? "") +
        " " +
        (document.querySelector(".exchange footer")?.textContent ?? "").slice(
          0,
          28,
        ) +
        " " +
        (document.querySelector(".exchange [role=alert]")?.textContent ?? "") +
        " " +
        (document.querySelector(".oauth [role=alert]")?.textContent ?? ""),
    );
  };
  const el = (s) => document.querySelector(s);
  const key = (node, key, extra = {}) =>
    node.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...extra,
      }),
    );
  function selectAll(node) {
    node.focus();
    key(node, "a", { ctrlKey: true });
  }
  function readCode(node) {
    if (!node) return;
    const clipboardData = new window.DataTransfer();
    selectAll(node);
    node.dispatchEvent(
      new window.ClipboardEvent("copy", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
    return clipboardData.getData("text/plain");
  }
  const response = () => {
    const node = el(".response .cm-content,.response .hex-grid");
    return (
      node && {
        textContent: node.classList.contains("hex-grid")
          ? node.textContent
          : readCode(node),
      }
    );
  };
  function replaceCode(node, value) {
    const clipboardData = new window.DataTransfer();
    clipboardData.setData("text/plain", value);
    selectAll(node);
    node.dispatchEvent(
      new window.ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  }
  const button = (name) =>
    [...document.querySelectorAll("button")].find(
      (b) => b.textContent.trim() === name && b.getClientRects().length,
    );
  const input = (s, value) => {
    const field = el(s);
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const desktop = expected !== "server";
  const click = async (s) => (await wait(() => el(s), s)).click();
  if (window.location.origin !== url && !desktop)
    throw Error("Unexpected location");
  await wait(
    () => el(".auth,.list,.studio") || button("Connect"),
    "initial screen",
  );
  if (resume) {
    await wait(() => el(".locked .auth"), "session lock");
    input('[name="username"]', "alice");
    input('[name="password"]', password);
    el(".locked form").requestSubmit();
    await wait(() => !el(".locked"), "reauthentication");
    if (!el('[aria-label="Request URL"]').value.endsWith("/retained"))
      throw Error("Lost pending draft");
    return "resumed";
  }
  if (button("Connect")) {
    input('[placeholder="Home"]', "Smoke");
    input('[placeholder="https://tgam.example.com"]', url);
    button("Connect").click();
    return "navigation";
  }
  if (el(".auth")) {
    if (recovery === "restore") throw Error("Session missing");
    if (el('[name="remember"]').checked !== desktop)
      throw Error("Wrong Remember me default");
    input('[name="username"]', "alice");
    input('[name="password"]', password);
    el(".auth form").requestSubmit();
    return "navigation";
  }
  if (mcp && desktop) {
    (await wait(() => button("MCP"), "MCP control")).click();
    await wait(() => button("Enable MCP"), "Access");
    if (mcp === "test") {
      button("Agents").click();
      await wait(
        () => el(".mcp-panel section") && button("Install"),
        "sandbox registrations",
      );
      if (!el(".mcp-panel").textContent.includes("Development profile"))
        throw Error("Expected sandbox");
      for (const action of ["install", "remove", "install"]) {
        const label = action === "install" ? "Install" : "Remove";
        for (let i = 0; i < 3; i++) {
          const buttons = () =>
            [...document.querySelectorAll(".mcp-panel section button")].filter(
              (b) => b.textContent === label,
            );
          (await wait(() => buttons().find((b) => !b.disabled), label)).click();
          (
            await wait(() => button("Confirm " + action), "confirmation")
          ).click();
          await wait(() => buttons().length === 2 - i, "saved " + label);
        }
      }
      button("Access").click();
      await wait(() => button("Enable MCP"), "Access");
    }
    if (mcp === "qa") {
      el(".mcp-panel details").open = true;
      el(".mcp-panel details input[type=checkbox]").click();
      const origins = await wait(
        () => el(".mcp-panel textarea"),
        "trusted origins",
      );
      Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      ).set.call(origins, "http://127.0.0.1:" + port);
      origins.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (mcp === "original") {
      const select = document.querySelectorAll(".mcp-grid select")[1];
      select.value = "Original content";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (mcp === "observer" || mcp === "limits") {
      const select = (element, value) => {
        element.value = value;
        element.dispatchEvent(new Event("change", { bubbles: true }));
      };
      const render = () => new Promise((resolve) => setTimeout(resolve, 100));
      el(".mcp-panel details").open = true;
      if (mcp === "observer") {
        el(".mcp-modes button").click();
        await render();
        select(el(".mcp-grid select"), "None");
        await render();
        input(".mcp-panel input[type=number]", "2");
        await render();
        button("Enable MCP").click();
        await wait(() => button("MCP · Observer"), "Observer");
        return "pass";
      }
      select(document.querySelectorAll(".mcp-grid select")[1], "Metadata only");
      await render();
      input(".mcp-panel details .mcp-grid label:nth-child(2) input", "1");
      await render();
    }
    document.querySelector(".mcp-modes button:last-child").click();
    await wait(
      () =>
        document.querySelector(
          '.mcp-modes button:last-child[aria-pressed="true"]',
        ),
      "selected Full access",
    );
    button("Enable MCP").click();
    await wait(() => button("MCP · Full access"), "Active MCP");
    // Only enabled in the disposable debug fixture. Never approve a real user session.
    if (mcp === "test")
      window.setInterval(() => button("Allow once")?.click(), 100);
    return "pass";
  }
  if (recovery === "restore") {
    (await wait(() => button("Restore selected"), "crash recovery")).click();
    await wait(
      () => el('[aria-label="Request URL"]')?.value.endsWith("/smoke-draft"),
      "recovered URL",
    );
    if (!el('[aria-label="Top and bottom"][aria-pressed="true"]'))
      throw Error("Layout missing");
    return "restored";
  }
  if (!el(".studio")) {
    const row = await wait(
      () =>
        [...document.querySelectorAll(".row")].find((r) =>
          r.textContent.includes("Shared Workspace"),
        ),
      "workspace",
    );
    row.click();
    if (!desktop) return "navigation";
  }
  const originalSkin = document.documentElement.dataset.skin;
  await click('[aria-label="Choose app skin"]');
  const skins = document.querySelectorAll("#skins .skin-grid button");
  if (skins.length !== 36) throw Error("Missing skins");
  const preview = originalSkin === "nord" ? "Dracula" : "Nord";
  (await wait(() => button(preview), "skin picker")).click();
  await wait(
    () => document.documentElement.dataset.skin === preview.toLowerCase(),
    "skin preview",
  );
  await click('#skins [popovertargetaction="hide"]');
  await wait(
    () => document.documentElement.dataset.skin === originalSkin,
    "restore skin",
  );
  await click('.tree-link[title="Find products"]');
  const method = await wait(
    () => el('[aria-label="HTTP method"]'),
    "request editor",
  );
  if (
    method.value !== "QUERY" ||
    el(".execution small").textContent.trim() !==
      (desktop ? "Desktop" : "Server")
  )
    throw Error("Wrong method or location");
  const activeEnv = () => el('[aria-label="Active environment"]');
  const setEnv = async (value) => {
    const select = await wait(
      () => !activeEnv()?.disabled && activeEnv(),
      "environment selector",
    );
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(
      () => !activeEnv().disabled && activeEnv().value === value,
      "saved selection",
    );
  };
  if (activeEnv().value) await setEnv("");
  await click('[aria-label="Top and bottom"]');
  await wait(
    () => el('[aria-label="Top and bottom"][aria-pressed="true"]'),
    "stacked view",
  );
  document.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      ctrlKey: true,
      bubbles: true,
    }),
  );
  const pre = await wait(() => response(), "response");
  const data = JSON.parse(pre.textContent);
  if (
    data.executionHost !== expected ||
    (port && data.headers.host !== "127.0.0.1:" + port) ||
    data.method !== "QUERY" ||
    !data.body.includes("books") ||
    data.headers["content-type"] !== "application/json" ||
    data.headers["x-region"] !== "south" ||
    data.headers.authorization !== "Bearer demo-only" ||
    data.headers.cookie ||
    data.headers.origin
  )
    throw Error("Wrong wire result");
  if (!recovery) {
    const openLab = async (name) => {
      await click('.tree-link[title="' + name + '"]');
      await wait(() => el(".crumb .rename")?.textContent.includes(name), name);
    };
    const runLab = async (name) => {
      await openLab(name);
      const previous = button("Send");
      previous.click();
      await wait(
        () => !previous.isConnected && button("Send") && el(".response"),
        name + " completed",
      );
      if (el(".execution [role=alert]")?.textContent)
        throw Error(
          "Lab failure: " + el(".execution [role=alert]").textContent,
        );
      const result = JSON.parse(response().textContent);
      if (result.executionHost !== expected) throw Error("Wrong lab transport");
      return result;
    };
    const comment = await runLab("Commented QUERY");
    if (
      comment.method !== "QUERY" ||
      comment.body.includes("disabled") ||
      comment.body.includes("tools") ||
      JSON.parse(comment.body).url !== "https://example.invalid/a/*literal*/"
    )
      throw Error("Unsafe JSON comment substitution");
    button("Body").click();
    await wait(
      () => el('[aria-label="Request body"] .tg-muted'),
      "highlighted comments",
    );
    const body = el('[aria-label="Request body"]');
    const authored = readCode(body);
    if (!authored.includes("disabled")) throw Error("Comments lost from draft");
    for (const [open, close] of [
      ["{", "}"],
      ["(", ")"],
      ["[", "]"],
      ["<", ">"],
      ['"', '"'],
      ["'", "'"],
      ["\x60", "\x60"],
    ]) {
      selectAll(body);
      key(body, open);
      if (readCode(body) !== open + authored + close)
        throw Error("Surround selection failed for " + open);
      key(body, "z", { ctrlKey: true });
      if (readCode(body) !== authored) throw Error("Surround undo failed");
    }
    key(body, "/", { ctrlKey: true });
    await wait(() => readCode(body)?.startsWith("//"), "JSON comment shortcut");
    key(body, "z", { ctrlKey: true });
    await wait(() => readCode(body) === authored, "comment undo");
    key(body, "f", { ctrlKey: true });
    await wait(() => el(".configuration .cm-search"), "source search");
    key(el(".configuration .cm-search input"), "Escape");
    const expand = el('.configuration [aria-label="Expand or restore editor"]');
    expand.click();
    await wait(
      () =>
        el(".configuration .full-editor")?.getBoundingClientRect().width >
        window.innerWidth * 0.8,
      "expanded source",
    );
    expand.click();
    await wait(() => !el(".configuration .full-editor"), "restore source");
    const before = el(".command").getBoundingClientRect().top;
    replaceCode(body, '{"unfinished":');
    await wait(
      () => el(".crumb")?.textContent.includes("Unsaved"),
      "invalid draft",
    );
    await wait(
      () => el(".configuration .cm-lintRange-error"),
      "nonblocking diagnostics",
    );
    if (el(".command").getBoundingClientRect().top !== before)
      throw Error("Diagnostic moved a control");
    key(body, "z", { ctrlKey: true });
    await wait(
      () => !el(".crumb")?.textContent.includes("Unsaved"),
      "source undo",
    );
    button("Docs").click();
    const mdButton = (label) =>
      [...document.querySelectorAll(".md-editor button")].find(
        (b) => b.textContent === label,
      );
    await wait(
      () =>
        el(".ProseMirror table td") &&
        el(".ProseMirror .unknown") &&
        el(".ProseMirror img[src]"),
      "visual table, image and preserved extension",
    );
    if (
      el(".ProseMirror img[src]:not([src^='data:'])") ||
      el(".ProseMirror script")
    )
      throw Error("Untrusted mark loaded");
    mdButton("Markdown").click();
    const sourceNode = () => el('[aria-label="Markdown source"]');
    const original = readCode(await wait(sourceNode, "Markdown source"));
    if (!original.includes("<custom") || !original.includes("price"))
      throw Error("Source lost");
    replaceCode(sourceNode(), original.replace("price", "amount"));
    await wait(
      () => el(".crumb")?.textContent.includes("Unsaved"),
      "Markdown manual edit",
    );
    mdButton("Visual").click();
    const cell = await wait(() => {
      const p = el(".ProseMirror td p");
      return p?.textContent === "amount" && p;
    }, "edited visual table");
    const selection = window.getSelection();
    cell.closest(".ProseMirror").focus();
    const range = document.createRange();
    range.selectNodeContents(cell.firstChild);
    selection.removeAllRanges();
    selection.addRange(range);
    await new Promise((resolve) => setTimeout(resolve, 120));
    if (!document.execCommand("insertText", false, "cost"))
      throw Error("Could not insert table value");
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (el(".ProseMirror td p")?.textContent !== "cost")
      throw Error(
        "Table edit produced " +
          el(".ProseMirror td p")?.textContent +
          " / " +
          el(".md-editor .floating-note")?.textContent,
      );
    await wait(
      () => el(".ProseMirror td p")?.textContent === "cost",
      "visual edit",
    );
    mdButton("Markdown").click();
    const edited = readCode(
      await wait(sourceNode, "Markdown after visual edit"),
    );
    if (edited !== original.replace("price", "cost"))
      throw Error("Visual edit damaged unrelated text");
    mdButton("Undo").click();
    await wait(
      () => readCode(sourceNode()) === original.replace("price", "amount"),
      "shared undo",
    );
    mdButton("Redo").click();
    await wait(() => readCode(sourceNode()) === edited, "shared redo");
    mdButton("Undo").click();
    await wait(
      () => readCode(sourceNode()) === original.replace("price", "amount"),
      "undo visual",
    );
    mdButton("Undo").click();
    await wait(
      () => !el(".crumb")?.textContent.includes("Unsaved"),
      "undo source",
    );
    mdButton("Preview").click();
    await wait(
      () => el(".ProseMirror[contenteditable=false] table"),
      "safe preview",
    );
    await openLab("Large source");
    button("Body").click();
    await wait(
      () => button("Reduced assistance · Retry") && el(".cm-content"),
      "large source",
    );
    if (
      el(".configuration").querySelectorAll(".cm-line").length > 500 ||
      !readCode(el('[aria-label="Request body"]')).endsWith("last line")
    )
      throw Error("Virtualization or copy truncated data");
    for (const title of ["Binary bytes", "Retry bytes", "Keep QUERY"]) {
      const check = await runLab(title);
      if (
        check.method !== "QUERY" ||
        check.hex !== "00ff410080fe0d0a" ||
        check.bytes !== 8
      )
        throw Error("Binary QUERY failed: " + title);
      if (title === "Retry bytes") {
        button("Sent request").click();
        await wait(() => {
          const s = response()?.textContent;
          return s?.startsWith("[") && JSON.parse(s).length === 2;
        }, "two transfers");
      }
    }
    await openLab("Binary file");
    button("Body").click();
    await wait(() => button("Choose file"), "binary chooser");
    button("Send").click();
    await wait(
      () =>
        el(".execution [role=alert]")?.textContent.includes("Choose a file"),
      "missing file",
    );
    if (desktop) button("Choose file").click();
    else {
      const picker = el('.file-cell input[type="file"]');
      const files = new window.DataTransfer();
      files.items.add(
        new window.File(
          [new Uint8Array([0, 255, 65, 0, 128, 254, 13, 10])],
          "test.bin",
        ),
      );
      picker.files = files.files;
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    }
    await wait(() => button("test.bin · 8 B"), "selected local file");
    button("Send").click();
    (await wait(() => button("Send once"), "file confirmation")).click();
    await wait(
      () => response()?.textContent.includes("00ff410080fe0d0a"),
      "file QUERY",
    );
    await openLab("Mixed parts");
    button("Body").click();
    await wait(() => button("Choose file"), "multipart file picker");
    for (let i = 0; i < 2; i++) {
      if (desktop) button("Choose file").click();
      else {
        const picker = document.querySelectorAll(
          '.file-cell input[type="file"]',
        )[i];
        const files = new window.DataTransfer();
        files.items.add(
          new window.File(
            [new Uint8Array(i ? [] : [0, 255, 65, 0, 128, 254, 13, 10])],
            i ? "empty.bin" : "test.bin",
          ),
        );
        picker.files = files.files;
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      }
      await wait(
        () =>
          [...document.querySelectorAll(".file-cell > button")].filter((b) =>
            b.textContent.includes(" B"),
          ).length ===
          i + 1,
        "multipart file selection",
      );
    }
    button("Send").click();
    (
      await wait(() => button("Send once"), "multipart file confirmation")
    ).click();
    await wait(
      () => response()?.textContent.includes("parts"),
      "mixed response",
    );
    const mixed = JSON.parse(response().textContent);
    if (
      mixed.executionHost !== expected ||
      mixed.method !== "QUERY" ||
      mixed.parts.map((p) => p.hex).join() !==
        [
          "696e766f696365",
          "00ff410080fe0d0a",
          "757267656e74",
          desktop ? "00ff410080fe0d0a" : "",
        ].join() ||
      !mixed.parts[0].headers[0].includes('name="tag"') ||
      !mixed.parts[2].headers[0].includes('name="tag"')
    )
      throw Error("Multipart wire mismatch");
    await openLab("Download error.zip");
    button("Send").click();
    await wait(
      () =>
        button("Download") &&
        el(".response b")?.textContent.includes("422") &&
        response()?.textContent.includes("50 4B 03 04"),
      "binary HTTP error",
    );
    await openLab("Download slow");
    button("Send").click();
    await wait(
      () => el(".execution")?.textContent.includes("Receiving"),
      "receiving bytes",
    );
    button("Cancel").click();
    await wait(
      () => el(".execution [role=alert]")?.textContent.includes("cancelled"),
      "cancel ongoing download",
    );
    const collection = lab ? "Interchange Lab" : "Interchange " + expected;
    const request = lab ? "Find by category" : "Imported QUERY " + expected;
    const unit = (kind, name, id, parent = null) => ({
      kind,
      name,
      id,
      parent,
      description: "",
      position: 0,
      revision: 0,
      settings: {
        auth: { mode: "No Auth", key: "", value: "", query: false },
        variables: [],
        headers: [],
        book: {
          publish: { included: true, path: "/echo", summary: "Local QUERY" },
        },
      },
      request: {
        base: "http://" + data.headers.host + "/echo",
        method: "QUERY",
        params: [],
        fragment: "",
        mode: "JSON",
        body: '{"lab":true}',
        form: [],
      },
    });
    const sample = {
      format: "TGAM",
      version: "1.0",
      complete: false,
      source: "smoke",
      items: [
        unit("collection", collection, collection),
        unit("request", request, request, collection),
      ],
    };
    sample.items[1].settings.scripts = {
      pre: {
        code: 'throw new Error("must stay disabled")',
        enabled: false,
        inheritance: {},
      },
    };
    const confirmExchange = async (label) => {
      if (label !== "Apply import") await click(".exchange footer input");
      (
        await wait(() => {
          const b = button(label);
          return b && !b.disabled && b;
        }, label)
      ).click();
      await wait(() => !el(".exchange"), "finished " + label);
    };
    // A long conversion log must never hide the selected conflict or URL decisions.
    (await wait(() => button("Import"), "review import")).click();
    const pasteSource = async () => {
      const paste = await wait(
        () => el(".exchange .paste-source"),
        "paste source",
      );
      if (paste.open || el(".exchange .import-options").open)
        throw Error("Source sections must start closed");
      paste.querySelector("summary").click();
      await wait(
        () => button("Analyze") && paste.contains(button("Analyze")),
        "Analyze inside paste",
      );
    };
    await pasteSource();
    const reviewInput = await wait(
      () => el('.exchange [aria-label="Paste JSON or YAML"]'),
      "review source",
    );
    replaceCode(
      reviewInput,
      JSON.stringify({
        meta: { version: "1.1.0" },
        records: [
          { type: "collection", id: "first", name: "Duplicate" },
          { type: "collection", id: "second", name: "Duplicate" },
          {
            type: "api",
            id: "url",
            parentId: "first",
            name: "Query choice " + "x".repeat(120),
            data: {
              type: "http",
              scripts: { postResponse: "setTimeout(() => {}, 1000)" },
              request: {
                method: "GET",
                url: "https://example.test/?value=original",
                headers: [{ key: "Authorization", value: "Bearer TEST-VALUE" }],
                queryParams: [{ key: "value", value: "structured" }],
              },
            },
          },
          ...Array.from({ length: 100 }, (_, i) => ({
            type: "unsupported",
            name: "Notice " + i,
          })),
        ],
      }),
    );
    (
      await wait(
        () => !button("Analyze")?.disabled && button("Analyze"),
        "review analysis",
      )
    ).click();
    const filter = ".exchange .list-tools select";
    await wait(
      () =>
        el(filter)?.value === "Needs review" &&
        el('.exchange [data-import-id="rq:first"][aria-pressed=true]'),
      "first blocked item",
    );
    if (
      el(".exchange .drop") ||
      !el(".exchange footer").textContent.includes("3 unresolved")
    )
      throw Error("Incorrect initial review");
    const longRow = el('.exchange [data-import-id="rq:url"]');
    const listPane = longRow.closest(".grid > div");
    if (
      listPane.scrollWidth > listPane.clientWidth ||
      longRow.scrollWidth > longRow.clientWidth ||
      longRow.scrollHeight > longRow.clientHeight
    )
      throw Error("Long import name overflows its button or pane");
    await click('.exchange [data-import-id="rq:second"]');
    await wait(
      () => el('.exchange [data-import-id="rq:second"][aria-pressed="true"]'),
      "next blocked item",
    );
    button("Import log (101)").click();
    await wait(
      () => el(".review-pane")?.textContent.includes("Notice 99"),
      "full warning log",
    );
    const pane = el(".review-pane");
    pane.scrollTop = pane.scrollHeight;
    if (!pane.scrollTop) throw Error("Expected a long import log");
    await click('.exchange [data-import-id="rq:first"]');
    const nameField = ".item-review label input";
    const conflictInView = () => {
      const item = el(".item-review");
      const field = el(nameField);
      return (
        item?.innerText.includes("Name conflict") &&
        field?.getClientRects().length &&
        field.getBoundingClientRect().bottom <=
          pane.getBoundingClientRect().bottom &&
        pane.scrollTop === 0
      );
    };
    await wait(conflictInView, "visible name conflict");
    button("Import log (101)").click();
    await wait(() => el(".item-review").hidden, "reopen log");
    await click('.exchange [data-import-id="rq:first"]');
    await wait(conflictInView, "reselect current item from log");
    input(nameField, "Different");
    (
      await wait(
        () => !button("Save name")?.disabled && button("Save name"),
        "commit rename",
      )
    ).click();
    await wait(
      () =>
        el('.exchange [data-import-id="rq:url"][aria-pressed=true]') &&
        button("Use URL"),
      "advance to URL choice",
    );
    if (
      el(".exchange footer input") ||
      !el(".exchange footer").textContent.includes("1 unresolved")
    )
      throw Error("Incorrect review count or unexpected acknowledgement");
    if (!button("Apply import").disabled)
      throw Error("Unresolved URL allowed import");
    button("Use URL").click();
    await wait(
      () =>
        el(filter).value === "All items" &&
        el(".exchange footer").textContent.includes("0 unresolved") &&
        !button("Apply import").disabled,
      "review complete",
    );
    const selectFilter = (value) => {
      const node = el(filter);
      node.value = value;
      node.dispatchEvent(new Event("change", { bubbles: true }));
    };
    selectFilter("Script warnings");
    await wait(
      () =>
        el(".item-review .script-warning")?.textContent.includes(
          "setTimeout",
        ) && el(".item-list [aria-label='Script warnings']"),
      "script warning on request",
    );
    if (
      document.querySelectorAll(".item-list button").length !== 1 ||
      button("Apply import").disabled
    )
      throw Error("Script warning filter");
    selectFilter("All items");
    input(".list-tools input", "Different");
    await wait(
      () => el(nameField)?.value === "Different",
      "search renamed collection",
    );
    button("Change source").click();
    await click(".import-options summary");
    if (!el(".import-options button").disabled)
      throw Error("Options already dirty");
    const optional = [...document.querySelectorAll(".exchange label")]
      .find((l) => l.textContent.includes("Review sensitive values"))
      ?.querySelector("input");
    if (!optional || optional.checked || button("Sensitive values"))
      throw Error("Sensitive review must be opt-in");
    optional.click();
    (
      await wait(
        () =>
          !el(".import-options button")?.disabled &&
          el(".import-options button"),
        "apply changed options",
      )
    ).click();
    await wait(
      () =>
        button("Sensitive values") &&
        !button("Apply import").disabled &&
        el(nameField)?.value === "Different",
      "retained URL decision and rename",
    );
    button("Sensitive values").click();
    for (const label of ["Extract all to variables", "Clear all", "Keep all"]) {
      (await wait(() => button(label), label)).click();
      await wait(
        () => button(label)?.getAttribute("aria-pressed") === "true",
        label + " selected",
      );
    }
    if (button("Apply import").disabled)
      throw Error("Optional review blocked Apply");
    await click(".exchange footer button");
    await wait(() => !el(".exchange"), "cancel review");
    (await wait(() => button("Import"), "import action")).click();
    await pasteSource();
    const area = await wait(
      () => el('.exchange [aria-label="Paste JSON or YAML"]'),
      "import dialog",
    );
    const packet = lab ? JSON.parse(lab) : sample;
    const main = packet.items.find((i) => i.kind === "collection").settings
      .book;
    packet.version = "1.3";
    const parent = packet.items.find((i) => i.kind === "collection").id;
    for (const api of ["North", "South"]) {
      const key = parent + "-" + api;
      const folder = unit("folder", api, key, parent);
      const sub = unit("folder", "Nested", key + "-nested", key);
      const env = unit("environment", "Test", key + "-env", key);
      const probe = unit("request", "Probe " + api, key + "-probe", sub.id);
      for (const i of [folder, sub, env, probe]) delete i.settings.book;
      env.settings.auth.mode = "Inherit";
      env.settings.variables = [
        { key: "region", value: api, enabled: true, description: "" },
      ];
      probe.settings.headers = [
        {
          key: "X-Region",
          value: "{{region}}",
          enabled: true,
          description: "",
        },
      ];
      packet.items.push(folder, sub, env, probe);
    }
    const picture = "assets/ff510bed-aec1-4e3b-9c1b-d6d6ec2df26f.gif";
    main.assets = {
      [picture]: {
        type: "image/gif",
        data: "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
      },
    };
    main.publish.description = "![Approved](" + picture + ")";
    replaceCode(area, JSON.stringify(packet));
    (
      await wait(
        () => !button("Analyze")?.disabled && button("Analyze"),
        "analysis",
      )
    ).click();
    await wait(
      () => el(".exchange .item-list button") && button("Apply import"),
      "import preview",
    );
    for (const api of ["North", "South"]) {
      if (!el(".exchange .item-list").textContent.includes(api + " / Test"))
        throw Error("Missing environment path in import list for " + api);
    }
    if (el(".exchange .tag")?.textContent === "Unchanged") {
      await click(".exchange footer button");
    } else await confirmExchange("Apply import");
    // Reimporting a changed collection prompts before committing. Back keeps the plan.
    (await wait(() => button("Import"), "reimport action")).click();
    await pasteSource();
    const reimport = await wait(
      () => el('.exchange [aria-label="Paste JSON or YAML"]'),
      "reimport dialog",
    );
    packet.items.find((i) => i.kind === "collection").name += " changed";
    replaceCode(reimport, JSON.stringify(packet));
    (
      await wait(
        () =>
          button("Analyze") && !button("Analyze").disabled && button("Analyze"),
        "reimport analysis",
      )
    ).click();
    (
      await wait(
        () =>
          button("Apply import") &&
          !button("Apply import").disabled &&
          button("Apply import"),
        "ready to update",
      )
    ).click();
    (
      await wait(() => button("Back to review"), "confirm existing changes")
    ).click();
    await wait(
      () => !button("Confirm import") && button("Apply import"),
      "back to unchanged plan",
    );
    await click(".exchange footer button");
    await wait(() => !el(".exchange"), "cancel update");
    for (const api of ["North", "South"]) {
      await openLab("Probe " + api);
      const options = [...activeEnv().options].filter(
        (o) => o.textContent === "Test",
      );
      const node = el('[aria-label="Environments for ' + api + '"]');
      if (
        options.length !== 1 ||
        !options[0].parentElement.label.endsWith(" / " + api) ||
        activeEnv().value ||
        node?.getAttribute("aria-expanded") !== "false" ||
        el('[aria-label="Environments for Nested"]')
      )
        throw Error("Unexpected scoped environments for " + api);
      node.click();
      const row = await wait(
        () => node.closest(".environment-node").querySelector("[aria-pressed]"),
        "environment row",
      );
      const probe = el('.tree-link[title="Probe ' + api + '"]');
      const top = probe.getBoundingClientRect().top;
      row.click();
      await wait(
        () => row.closest(".tree-row").dataset.active === "true",
        "highlighted environment",
      );
      if (activeEnv().value)
        throw Error("Single click activated an environment");
      if (api === "North")
        row.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
      else key(row, "Enter");
      await wait(
        () => activeEnv().value === options[0].value && !activeEnv().disabled,
        "active tree selection",
      );
      if (
        row.getAttribute("aria-pressed") !== "true" ||
        !activeEnv().title.endsWith(" / " + api + " / Test") ||
        probe.getBoundingClientRect().top !== top ||
        node.getAttribute("aria-expanded") !== "true"
      )
        throw Error(
          "Environment activation changed the tree or lost scope on " + api,
        );
    }
    for (const api of ["North", "South"]) {
      const probe = await runLab("Probe " + api);
      if (probe.headers["x-region"] !== api)
        throw Error("Wrong scoped environment on " + api);
    }
    const north = el('[aria-label="Environments for North"]').closest(
      ".environment-node",
    );
    north.querySelector(".dots").click();
    (
      await wait(() => button("Duplicate as personal"), "personal copy")
    ).click();
    const privateRow = await wait(
      () => north.querySelector('[data-personal="true"]'),
      "saved personal copy",
    );
    await openLab("Probe North");
    key(privateRow.querySelector(".tree-link"), "Enter");
    await wait(
      () =>
        !activeEnv().disabled && activeEnv().title.startsWith("Personal · "),
      "private selector",
    );
    if ((await runLab("Probe North")).headers["x-region"] !== "North")
      throw Error("Private environment did not reach the request");
    privateRow.querySelector(".dots").click();
    (
      await wait(
        () => el(".environment-node .options .danger"),
        "delete private copy",
      )
    ).click();
    (
      await wait(() => button("Delete environment"), "confirm private removal")
    ).click();
    await wait(
      () =>
        !el("dialog") &&
        !north.querySelector('[data-personal="true"]') &&
        !activeEnv().value,
      "private deletion",
    );
    const imported = await runLab(request);
    if (
      imported.method !== "QUERY" ||
      imported.body !== (lab ? '{"category":"books"}' : '{"lab":true}') ||
      (lab &&
        (!imported.url.includes("a%2Fb?tag=a&tag=b&flag&empty=") ||
          imported.headers["x-lab"] !== "active"))
    )
      throw Error("Imported QUERY wire data");
    await click('[aria-label="Actions for ' + collection + '"]');
    (await wait(() => button("Preview Swagger UI"), "preview action")).click();
    const consent = await wait(
      () =>
        [...document.querySelectorAll(".exchange label")]
          .find((l) => l.textContent.includes("Approve image"))
          ?.querySelector("input"),
      "image consent",
    );
    if (consent.checked) throw Error("Unexpected image approval");
    consent.click();
    await confirmExchange("Open preview");
    await wait(
      () => el('.x-preview[data-ready="true"]'),
      "rendered Swagger UI",
    );
    await wait(
      () => el('.x-preview[data-image="true"]'),
      "approved Swagger image",
    );
    await click('[aria-label="Interchange options"]');
    (await wait(() => button("Import history"), "import log")).click();
    await confirmExchange("Undo import");
    await wait(
      () => !el('.tree-link[title="' + request + '"]'),
      "undo imported requests",
    );
    const created = await runLab("1 · Create a product");
    if (created.id !== 42 || !created.headers["x-trace"]?.startsWith("lab-"))
      throw Error("Create failed");
    await click(".response .tabs button:nth-child(4)");
    await wait(
      () =>
        el(".script-report")?.textContent.includes("Running on " + expected) &&
        el(".script-event.pass"),
      "pre and post reports",
    );
    button("Scripts").click();
    await wait(
      () =>
        readCode(el('[aria-label="Pre-request script"]'))?.includes(
          "setJson",
        ) && el(".script-parent"),
      "inherited collection script",
    );
    if (el(".script-parent details").getBoundingClientRect().width < 100)
      throw Error("Inherited script control is squeezed");
    button("Post-response").click();
    await wait(
      () =>
        readCode(el('[aria-label="Post-response script"]'))?.includes(
          "productId",
        ),
      "post script source",
    );
    button("Session variables").click();
    await wait(
      () => readCode(el('[aria-label="Session JSON"]'))?.includes("42"),
      "session inspector",
    );
    await click("dialog footer button:nth-child(2)");
    const found = await runLab("2 · Find that product");
    if (
      found.url !== "/products/42" ||
      found.method !== "QUERY" ||
      found.body !== '{"id":42}'
    )
      throw Error("Session ID mismatch");
    await runLab("3 · Expected rejection");
    await click(".response .tabs button:nth-child(4)");
    await wait(
      () => el(".script-event.pass") && el(".script-event.fail"),
      "expected 422 and independent failure",
    );
    button("Scripts").click();
    (await wait(() => button("Post-response"), "post editor")).click();
    const script = await wait(
      () => el('[aria-label="Post-response script"]'),
      "edit test",
    );
    const source = readCode(script);
    function editScript(value) {
      replaceCode(
        el(".script-panel .cm-content[contenteditable=true]") ??
          el(".configuration .cm-content[contenteditable=true]"),
        value,
      );
    }
    editScript(
      'tgam.test("explicit pass", result => result.pass("expected 422")); tgam.test.fail("explicit fail", "missing name");',
    );
    await wait(
      () => el(".crumb")?.textContent.includes("Unsaved"),
      "unsaved script",
    );
    button("Send").click();
    await wait(() => button("Send") && response(), "explicit test results");
    await click(".response .tabs button:nth-child(4)");
    await wait(
      () =>
        el(".script-event.pass")?.textContent.includes(
          "explicit pass — expected 422",
        ) &&
        el(".script-event.fail")?.textContent.includes(
          "explicit fail — missing name",
        ),
      "scripted explicit pass and fail",
    );
    // Reuse this tab without saving any credentials or edits to the fixture.
    editScript(`
      const data=tgam.response.json();
      if(data.message==="access denied") return tgam.request.fail("Access denied");
      tgam.assert(tgam.response.headers.get("Authorization")==="Bearer "+data.token);
      tgam.assert(tgam.response.headers.getAll("Set-Cookie").length===2);
      tgam.assert(data.id===123);
      if(data.message==="token expired"){
        tgam.run.token=data.token;
        tgam.local.set("loginToken",data.token);
        return tgam.request.retry("Token expired");
      }
      tgam.assert(tgam.execution.attempt===2 && data.token===tgam.run.token);
      tgam.request.pass("Renewed in script");
    `);
    button("Pre-request").click();
    await wait(
      () => el('[aria-label="Pre-request script"]'),
      "retry pre-request",
    );
    const originalPre = readCode(el('[aria-label="Pre-request script"]'));
    const originalURL = el('[aria-label="Request URL"]').value;
    editScript(
      'tgam.local.set("loginToken","expired"); tgam.request.auth.bearer("{{loginToken}}");',
    );
    async function checkLogin(path, status) {
      input('[aria-label="Request URL"]', "{{lab}}/auth-check" + path);
      await new Promise((resolve) => setTimeout(resolve, 100));
      button("Send").click();
      await wait(
        () => button("Send") && el(".response b")?.textContent.includes(status),
        status,
      );
      await click(".response .tabs button:nth-child(4)");
    }
    await checkLogin("", "HTTP 200 · Success");
    await wait(
      () =>
        el(".script-report")?.textContent.includes(
          "First attempt · HTTP 401",
        ) && el(".script-report")?.textContent.includes("Renewed in script"),
      "explicit retry after unmasked response",
    );
    await checkLogin("?denied", "HTTP 401 · Failure");
    await wait(
      () =>
        el(".script-report")?.textContent.includes("Access denied") &&
        !el(".script-report")?.textContent.includes("First attempt"),
      "final 401 without retry",
    );
    editScript(originalPre);
    input('[aria-label="Request URL"]', originalURL);
    button("Post-response").click();
    await wait(
      () => el('[aria-label="Post-response script"]'),
      "restore post-response",
    );
    editScript(source);
    await openLab("4 · Timeout");
    button("Send").click();
    await wait(
      () => button("Send") && el(".script-event.pass"),
      "post on transport deadline",
    );
    await openLab("6 · Cancel a loop");
    button("Send").click();
    await wait(() => el(".script-report"), "running script");
    await new Promise((r) => setTimeout(r, 350));
    button("Cancel").click();
    await wait(
      () => el(".execution [role=alert]").textContent.includes("cancelled"),
      "script cancellation",
    );
    button("Send").click();
    await wait(
      () =>
        button("Send") &&
        el(".execution [role=alert]").textContent.includes("timed out"),
      "script deadline",
    );
    await click('[aria-label="Send options"]');
    await click(".send-once");
    await wait(
      () => response()?.textContent.includes(expected),
      "script bypass",
    );
    await click('.tree-link[title="Find products"]');
    await wait(
      () => el(".crumb .rename")?.textContent.includes("Find products"),
      "original",
    );
  }
  if (oauth && !recovery) {
    for (const name of ["Inventory service", "User consent", "Device code"]) {
      await click('.tree-link[title="QUERY · ' + name + '"]');
      await wait(
        () =>
          document.querySelector(".crumb .rename")?.textContent.includes(name),
        "OAuth editor",
      );
      (await wait(() => button("Authorization"), "authorization tab")).click();
      if (name === "Inventory service") {
        // Exercise the shared editor on a disposable, unsaved request override.
        const mode = await wait(() => el(".narrow select"), "auth mode");
        const selectMode = (value) => {
          mode.value = value;
          mode.dispatchEvent(new Event("change", { bubbles: true }));
        };
        selectMode("OAuth 2.0");
        (await wait(() => button("+ New"), "new configuration")).click();
        const title = "Smoke " + String(Date.now());
        await wait(() => el("dialog .oauth"), "shared OAuth dialog");
        input("dialog .oauth label input", title);
        await click("dialog .oauth details summary");
        await click("dialog .oauth details details summary");
        await click("dialog .oauth .add-row");
        await wait(() => el('dialog [aria-label="Key 1"]'), "extra parameter");
        input('dialog [aria-label="Key 1"]', "state");
        input('dialog [aria-label="Value 1"]', "sample");
        const save = button("Save configuration");
        const position = save.getBoundingClientRect().top;
        save.click();
        await wait(
          () => el("dialog [role=alert]")?.textContent.includes("Managed"),
          "reserved parameter error",
        );
        if (save.getBoundingClientRect().top !== position)
          throw Error("Validation displaced controls");
        input('dialog [aria-label="Key 1"]', "audience");
        save.click();
        await wait(
          () =>
            !el("dialog") &&
            el(".oauth select")?.selectedOptions[0]?.textContent === title,
          "save extra parameters",
        );
        await click(".oauth-line button");
        await wait(
          () => el('dialog [aria-label="Value 1"]')?.value === "sample",
          "saved parameter",
        );
        await click("dialog .oauth footer button");
        (
          await wait(() => button("Confirm deletion"), "delete configuration")
        ).click();
        await wait(
          () => !el("dialog") && !el(".oauth select")?.value,
          "configuration deleted",
        );
        selectMode("Inherit");
        await wait(() => el(".oauth select")?.disabled, "restore inheritance");
      }
      (
        await wait(() => button("Personal credentials"), "credential controls")
      ).click();
      const http = await wait(
        () => el("dialog .oauth .check:last-of-type input"),
        "development HTTP",
      );
      if (!http.checked) http.click();
      if (name === "Inventory service")
        input("dialog input[type=password]", oauth);
      button("Save privately").click();
      await new Promise((resolve) => setTimeout(resolve, 220));
      (
        await wait(
          () => button("Get token") || button("Replace token"),
          "get token",
        )
      ).click();
      if (desktop && name === "Device code") {
        const code = await wait(
          () => el(".oauth strong")?.textContent,
          "device code",
        );
        if (!/^[A-F0-9]{8}$/.test(code)) throw Error("Expected fixture code");
        document.title = "TGAM-device-" + code;
      }
      await wait(
        () =>
          button("Replace token") &&
          el(".oauth-state")?.textContent.includes("Authorized"),
        "authorized " + name,
      );
      if (name === "User consent") {
        button("Refresh").click();
        await new Promise((resolve) => setTimeout(resolve, 220));
        await wait(
          () =>
            button("Refresh") &&
            !button("Cancel authorization") &&
            el(".oauth-state")?.textContent.includes("Authorized"),
          "manual refresh",
        );
      }
      button("Send").click();
      await click("dialog[open] .primary");
      const protectedData = JSON.parse(
        (await wait(() => response(), "OAuth QUERY result")).textContent,
      );
      if (
        protectedData.executionHost !== expected ||
        protectedData.method !== "QUERY" ||
        protectedData.headers?.["x-script-host"] !== expected ||
        protectedData.headers?.authorization !== "Bearer [redacted]" ||
        protectedData.headers["content-type"] !== "application/json" ||
        protectedData.headers["x-region"] !== "south" ||
        protectedData.body !== data.body ||
        protectedData.generation !== (name === "User consent" ? 2 : 1)
      )
        throw Error("OAuth wire result");
      await click(".response .tabs button:nth-child(4)");
      await wait(
        () => el(".script-event.pass")?.textContent.includes("One OAuth QUERY"),
        "post-response OAuth test",
      );
      if (name === "User consent") {
        button("Details").click();
        (await wait(() => button("Reveal"), "token details")).click();
        await wait(
          () => /^[a-zA-Z0-9_-]{32}$/.test(el("dialog textarea")?.value),
          "deliberate reveal",
        );
        button("Hide").click();
        await wait(
          () => el("dialog textarea")?.value.startsWith("•"),
          "mask token",
        );
        button("Close").click();
        await wait(() => !el("dialog"), "close details");
      }
      button("Revoke").click();
      (await wait(() => button("Confirm"), "revocation")).click();
      await wait(() => button("Get token"), "revoked token");
    }
    await click('.tree-link[title="Find products"]');
    await wait(
      () => el(".crumb .rename")?.textContent.includes("Find products"),
      "return to editor",
    );
  }
  if (!desktop) {
    const select = el('[aria-label="Active environment"]');
    await setEnv(select.options[1].value);
    (await wait(() => button("Send"), "send with environment")).click();
    await wait(
      () => response()?.textContent.includes("Bearer example-token"),
      "environment token",
    );
    await setEnv("");
    await click('.tree-link[title="Slow"]');
    await wait(
      () => el('[aria-label="Request URL"]')?.value.endsWith("/slow"),
      "slow fixture",
    );
    button("Send").click();
    (await wait(() => button("Cancel"), "cancel")).click();
    await wait(
      () => el(".execution [role=alert]").textContent.includes("cancelled"),
      "cancellation",
    );
    input(".execution input", "1");
    button("Send").click();
    await wait(
      () => el(".execution [role=alert]").textContent.includes("timed out"),
      "timeout",
    );
    input('[aria-label="Request URL"]', "{{baseUrl}}/retained");
  }
  if (recovery === "draft") {
    input('[aria-label="Request URL"]', "{{baseUrl}}/smoke-draft");
    await new Promise((resolve) => setTimeout(resolve, 1800));
    return "draft";
  }
  if (desktop) {
    button("History").click();
    await click(".branches .destination");
    await wait(
      () => document.body.innerText.includes("Open original"),
      "history details",
    );
  }
  if (second) {
    await click("header button.switch");
    await wait(() => button("Connect"), "server dialog");
    input('[placeholder="Home"]', "Secondary");
    input('[placeholder="https://tgam.example.com"]', second);
    button("Connect").click();
    (await wait(() => button("New window"), "window chooser")).click();
    return "window";
  }
  return "pass";
}
