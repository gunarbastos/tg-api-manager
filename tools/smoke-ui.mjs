/* global document, window, HTMLInputElement, KeyboardEvent */
// Serialized into a clean browser profile or the opt-in debug smoke build.
// Only exercise the multi-user development fixture.
export async function smoke({
  url,
  password,
  expected,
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
        " " +
        (document.querySelector(".oauth [role=alert]")?.textContent ?? ""),
    );
  };
  const el = (s) => document.querySelector(s);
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
  const pre = await wait(() => el(".response pre"), "response");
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
        (await wait(() => el(".response pre"), "OAuth QUERY result"))
          .textContent,
      );
      if (
        protectedData.executionHost !== expected ||
        protectedData.method !== "QUERY" ||
        protectedData.headers?.authorization !== "Bearer [redacted]" ||
        protectedData.headers["content-type"] !== "application/json" ||
        protectedData.headers["x-region"] !== "south" ||
        protectedData.body !== data.body ||
        protectedData.generation !== (name === "User consent" ? 2 : 1)
      )
        throw Error("OAuth wire result");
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
    select.selectedIndex = 1;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    (await wait(() => button("Send"), "send with environment")).click();
    await wait(
      () => el(".response pre")?.textContent.includes("Bearer example-token"),
      "environment token",
    );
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
