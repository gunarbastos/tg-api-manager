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
}) {
  const wait = async (find, description) => {
    for (let i = 0; i < 140; i++) {
      const el = find();
      if (el) return el;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("Missing " + description);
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
