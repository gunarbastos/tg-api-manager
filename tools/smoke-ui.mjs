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
  consentPort,
  firstLogin,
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
        (document.querySelector(".feedback-dialog")?.textContent ?? "") +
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
  // Windows has its own echo marker. Scripts and the OAuth provider use the desktop identity.
  const scriptHost = desktop ? "desktop" : "server";
  const click = async (s) => (await wait(() => el(s), s)).click();
  if (window.location.origin !== url && !desktop)
    throw Error("Unexpected location");
  await wait(
    () =>
      el(".auth,.list,.studio") ||
      (firstLogin && el("button.account")) ||
      button("Connect"),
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
  const switchLanguage = async (language, expectedLanguage = language) => {
    await click(".language-toggle");
    await click(
      "#languages:popover-open button" +
        (language === "system" ? ":first-child" : '[lang="' + language + '"]'),
    );
    await wait(
      () =>
        document.documentElement.lang === expectedLanguage &&
        !el("#languages:popover-open"),
      "language " + language,
    );
  };
  if (firstLogin) {
    const resuming = !!el("button.account");
    if (resuming) {
      if (!firstLogin.reassign) return "pass";
      // A fixture administrator reassigns the password after the first successful login.
      await new Promise((resolve) => setTimeout(resolve, 2500));
      await click("button.account");
      (await wait(() => button("Settings"), "account menu")).click();
      await wait(
        () => el(".locked .auth"),
        "locked after password reassignment",
      );
    }
    input('[name="username"]', firstLogin.username);
    input(
      '.auth [name="password"]',
      resuming ? firstLogin.reassign : firstLogin.temporary,
    );
    el(".auth form").requestSubmit();
    await wait(
      () => button("Set password") && el(".auth [name=confirmPassword]"),
      "mandatory password change",
    );
    key(el(".auth form"), "Escape");
    document.body.click();
    if ((!resuming && el("button.account")) || !button("Set password"))
      throw Error("Password change bypassed");
    input('.auth [name="password"]', firstLogin.fresh);
    input('[name="confirmPassword"]', firstLogin.fresh);
    el(".auth form").requestSubmit();
    await wait(
      () => el("button.account") && !el(".locked"),
      "authenticated after password change",
    );
    return "pass";
  }
  if (el(".auth")) {
    if (!mcp && !recovery) {
      await switchLanguage("pt-BR");
      await wait(() => button("Entrar"), "Portuguese sign-in");
      await switchLanguage("ja-JP");
      await wait(() => button("ログイン"), "Japanese sign-in");
      await switchLanguage("en-US");
    }
    if (recovery === "restore") throw Error("Session missing");
    if (el('[name="remember"]').checked !== desktop)
      throw Error("Wrong Remember me default");
    input('[name="username"]', "alice");
    input('[name="password"]', password);
    el(".auth form").requestSubmit();
    return "navigation";
  }
  if (mcp && desktop) {
    (await wait(() => button("MCP · Off"), "MCP control")).click();
    await wait(
      () => el('.mcp-access [aria-label="Enable MCP"]:enabled'),
      "Access",
    );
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
      await wait(
        () => el('.mcp-access [aria-label="Enable MCP"]:enabled'),
        "Access",
      );
    }
    await click('.mcp-access [aria-label="Enable MCP"]');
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
      button("Save settings").click();
      await wait(
        () => el(".feedback-dialog")?.textContent.includes("All workspaces"),
        "Assisted original response warning",
      );
      await click(".feedback-dialog footer button:first-child");
      await wait(
        () => !el(".feedback-dialog") && button("Save settings"),
        "decline unmasked access",
      );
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
        button("Save settings").click();
        await wait(() => button("MCP · Observer"), "Observer");
        return "pass";
      }
      select(document.querySelectorAll(".mcp-grid select")[1], "Metadata only");
      await render();
      input(".mcp-panel details .mcp-grid label:nth-child(2) input", "1");
      await render();
    }
    if (mcp === "assisted") {
      button("Save settings").click();
      await wait(() => button("MCP · Assisted"), "Assisted mode");
      // Reject the first populated undo after checking its consequence.
      let rejected = false;
      window.setInterval(() => {
        const review = el(".mcp-panel pre")?.textContent;
        if (review?.includes("undo_secure_variable") && !rejected) {
          if (!review.includes("readable by MCP")) return;
          rejected = true;
          button("Reject")?.click();
        } else button("Allow once")?.click();
      }, 100);
      return "pass";
    }
    document.querySelector(".mcp-modes button:last-child").click();
    await wait(
      () =>
        document.querySelector(
          '.mcp-modes button:last-child[aria-pressed="true"]',
        ),
      "selected Full access",
    );
    button("Save settings").click();
    await wait(() => button("MCP · Full access"), "Active MCP");
    // Only enabled in the disposable debug fixture. Never approve a real user session.
    if (mcp === "test")
      window.setInterval(() => {
        if (
          !document
            .querySelector(".mcp-panel pre")
            ?.textContent.includes("undo_secure_variable")
        )
          button("Allow once")?.click();
        const field = el(".feedback-dialog input[type=password]");
        if (
          field &&
          field.closest("dialog").textContent.includes("Set secure variable")
        ) {
          field.value = "only-entered-in-tgam";
          field
            .closest("dialog")
            .querySelector("footer button:last-child")
            .click();
        }
      }, 100);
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
  (await wait(() => button("Workspace overview"), "overview shortcut")).click();
  await wait(
    () =>
      el('.settings [data-category="Workspace overview"] .workspace-summary'),
    "workspace settings",
  );
  await click(".settings > footer button:first-child");
  await wait(() => !el(".settings"), "closed workspace settings");
  await click('[aria-label="Account menu"]');
  (await wait(() => button("Settings"), "account settings")).click();
  await wait(() => el(".settings-pane:enabled"), "account defaults");
  const searchSettings = '.settings input[type="search"]';
  const navigateSettings = async (name) => {
    (
      await wait(
        () =>
          [...document.querySelectorAll(".settings nav button")].find(
            (b) => b.textContent === name,
          ),
        name,
      )
    ).click();
    await wait(
      () => el('.settings nav [aria-current="page"]')?.textContent === name,
      "active " + name,
    );
  };
  const application = el('select[name="applicationLanguage"]');
  const scripting = el('select[name="scriptingLanguage"]');
  if (!application || !scripting || scripting.value !== "application")
    throw Error("Missing account language preferences");
  const originalLanguage = application.value;
  const initialSkin = document.documentElement.dataset.skin;
  await click(".settings .skin-grid button[aria-pressed=false]");
  await wait(
    () => document.documentElement.dataset.skin !== initialSkin,
    "settings skin preview",
  );
  await navigateSettings("Accounts");
  await wait(() => el(".administration details"), "accounts");
  await navigateSettings("Workspaces");
  await wait(() => el(".administration select[name=next]"), "owner transfer");
  await navigateSettings("Registration");
  await wait(
    () => el(".registration-settings input[name=signup]"),
    "registration",
  );
  const validity = ".registration-settings [name=temporaryHours]";
  const previousValidity = el(validity).value;
  const nextValidity = previousValidity === "12" ? "13" : "12";
  input(validity, nextValidity);
  await navigateSettings("Email");
  await wait(() => button("Send test email"), "email");
  const mailHost = ".admin-form [name=host]";
  const previousHost = el(mailHost).value;
  input(mailHost, "mail.example.test");
  await navigateSettings("Authentication providers");
  await wait(() => button("New provider"), "providers");
  button("Google preset").click();
  await wait(
    () => el(".provider-fields [name=key]")?.value === "google",
    "provider preset",
  );
  input(".provider-fields [name=client]", "draft-app");
  await navigateSettings("Sessions and service logs");
  await wait(() => el(".service-policy"), "service settings");
  const sessionHours = ".service-policy [name=hours]";
  const previousHours = el(sessionHours).value;
  const nextHours = previousHours === "36" ? "37" : "36";
  input(sessionHours, nextHours);
  input(searchSettings, "smtp");
  await wait(() => el('[data-category="Email"] .smtp-test'), "SMTP search");
  if (el(mailHost).value !== "mail.example.test")
    throw Error("Lost email draft");
  await navigateSettings("Members");
  await wait(() => el(".settings .secure-permissions"), "owner permissions");
  await wait(() => el(".settings .member select"), "role assignments");
  const memberInput = ".settings .member-picker input";
  await wait(() => el(memberInput), "member picker");
  input(memberInput, "charl");
  await wait(
    () => el(".member-picker [role=option]")?.textContent.includes("@charlie"),
    "account search",
  );
  await navigateSettings("Packages");
  const picker = await wait(
    () => el('.settings .package-manager input[type="file"]'),
    "manifest file picker",
  );
  const fileBox = picker.getBoundingClientRect();
  const exportBox = picker
    .closest(".line")
    .querySelector("button")
    .getBoundingClientRect();
  if (
    exportBox.left >= fileBox.right &&
    Math.abs(fileBox.bottom - exportBox.bottom) > 1
  )
    throw Error("Manifest export action is misaligned");
  await navigateSettings("Destinations");
  const listName = "Orders " + expected;
  const workspaceLists =
    '.settings [data-category="Destinations"] .origin-policy';
  await wait(() => el(workspaceLists + " input"), "destination lists");
  const namedList = () =>
    [...document.querySelectorAll(workspaceLists + " option")].find(
      (o) => o.textContent === listName,
    );
  if (!namedList()) {
    input(workspaceLists + " input", listName);
    const origins = el(workspaceLists + " textarea");
    Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    ).set.call(origins, "https://unfamiliar.invalid");
    origins.dispatchEvent(new Event("input", { bubbles: true }));
    await click(workspaceLists + " button:enabled");
    await wait(namedList, "saved workspace list");
  }
  const listId = namedList().value;
  await navigateSettings("Warnings");
  const prompt = el('.settings [data-category="Warnings"] input');
  const originalPrompt = prompt.checked;
  prompt.click();
  input(searchSettings, "font");
  const font = await wait(
    () =>
      el(".settings [role=combobox]")?.getClientRects().length &&
      el(".settings [role=combobox]"),
    "search across categories",
  );
  font.click();
  await click(".font-picker [role=option]:nth-child(2)");
  await wait(() => font.value === "Cascadia Code", "font selection");
  await navigateSettings("Keybinds");
  input(searchSettings, "Send");
  await wait(
    () => el(".settings .bindings")?.innerText.includes("Send"),
    "keybind search",
  );
  await navigateSettings("Authentication providers");
  if (el(".provider-fields [name=client]").value !== "draft-app")
    throw Error("Lost provider draft");
  await navigateSettings("Warnings");
  if (prompt.checked === originalPrompt) throw Error("Lost settings draft");
  await click(".settings > footer button");
  await wait(
    () =>
      !el(".settings") && document.documentElement.dataset.skin === initialSkin,
    "cancel settings",
  );
  const reopenAdmin = async () => {
    await click('[aria-label="Account menu"]');
    (await wait(() => button("Settings"), "account settings")).click();
    await wait(() => el(".settings-pane:enabled"), "account defaults");
    await navigateSettings("Registration");
    await wait(() => el(validity), "registration defaults");
  };
  await reopenAdmin();
  if (el(validity).value !== previousValidity)
    throw Error("Cancel saved registration settings");
  input(validity, nextValidity);
  await navigateSettings("Email");
  if (el(mailHost).value !== previousHost) throw Error("Cancel saved SMTP");
  await navigateSettings("Authentication providers");
  if (el(".provider-fields [name=client]").value)
    throw Error("Cancel kept a provider draft");
  await navigateSettings("Sessions and service logs");
  if (el(sessionHours).value !== previousHours)
    throw Error("Cancel saved session changes");
  input(sessionHours, nextHours);
  await navigateSettings("General");
  await click(".settings > footer .primary");
  await wait(() => !el(".settings"), "combined settings save");
  await reopenAdmin();
  if (el(validity).value !== nextValidity)
    throw Error("Missing registration changes");
  input(validity, previousValidity);
  await navigateSettings("Sessions and service logs");
  if (el(sessionHours).value !== nextHours)
    throw Error("Missing session changes");
  input(sessionHours, previousHours);
  await click(".settings > footer .primary");
  await wait(() => !el(".settings"), "restore admin settings");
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
  if (!desktop) {
    const divider = await wait(
      () => el('[aria-label="Collections width"]'),
      "collection splitter",
    );
    const bar = el(".collection-bar");
    const actions = [...bar.querySelectorAll("button")];
    const labels = () =>
      actions.filter((b) => b.querySelector("span").getClientRects().length)
        .length;
    key(divider, "Home");
    await wait(
      () => divider.getAttribute("aria-valuenow") === "200" && labels() === 0,
      "compact collection toolbar",
    );
    if (
      bar.scrollWidth > bar.clientWidth ||
      bar.querySelector("b").offsetHeight > actions[0].offsetHeight ||
      actions.length !== 4 ||
      actions.some(
        (b) =>
          !b.querySelector("svg")?.getClientRects().length ||
          !b.title ||
          b.getAttribute("aria-label") !== b.title,
      )
    )
      throw Error("Collection actions or heading missing at minimum width");
    await click('.collection-actions [aria-label="New"]');
    await wait(
      () => button("Collection") && button("Request") && button("Environment"),
      "compact New actions",
    );
    await click('.collection-actions [aria-label="New"]');
    key(divider, "End");
    await wait(
      () => labels() === actions.length,
      "expanded collection toolbar",
    );
    divider.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
    await wait(
      () => labels() > 0 && labels() < actions.length,
      "partially collapsed collection toolbar",
    );
  }
  const contextMenu = async (row) => {
    const height = el("aside").scrollHeight;
    const native = row.dispatchEvent(
      new window.MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: window.innerWidth - 1,
        clientY: window.innerHeight - 1,
      }),
    );
    const menu = await wait(() => el(".options:popover-open"), "context menu");
    const rect = menu.getBoundingClientRect();
    if (
      native ||
      el("aside").scrollHeight !== height ||
      rect.right > window.innerWidth ||
      rect.bottom > window.innerHeight ||
      rect.top < 0 ||
      rect.left < 0
    )
      throw Error("Context menu shifted the tree or escaped the window");
    return menu;
  };
  for (const name of ["Store API", "Products", "Find products"]) {
    const row = el('.tree-link[title="' + name + '"]');
    const menu = await contextMenu(row);
    if (
      menu.getAttribute("aria-label") !== "Actions for " + name ||
      !button("Rename or edit")
    )
      throw Error("Wrong tree menu");
    if (name === "Products")
      row.dispatchEvent(
        new window.MouseEvent("pointerdown", { bubbles: true }),
      );
    else key(menu, "Escape");
    await wait(() => !menu.isConnected, "dismiss tree menu");
  }
  if (!recovery) {
    const pickItem = (name) =>
      el('.export-tree input[aria-label="' + name + '"]');
    await click('.collection-actions [aria-label="Export"]');
    await wait(
      () =>
        pickItem("Find products")?.checked && pickItem("Development")?.checked,
      "workspace export tree",
    );
    const nativeOptions = [...el(".export-options select").options].filter(
      (o) => o.value.startsWith("TGAM"),
    );
    if (
      nativeOptions.length !== 1 ||
      nativeOptions[0].value !== "TGAM Native JSON"
    )
      throw Error("Unexpected native export options");
    const footerLayout = () =>
      [...document.querySelectorAll(".export-flow footer button")].map((b) => [
        b.offsetLeft,
        b.offsetTop,
        b.offsetWidth,
        b.offsetHeight,
      ]);
    const setupLayout = footerLayout();
    if (
      setupLayout.length !== 3 ||
      !button("Back")?.disabled ||
      button("Export file") ||
      el(".export-options .pick input").checked
    )
      throw Error("Wrong export setup");
    button("Clear selection").click();
    await wait(
      () => button("Review export")?.disabled,
      "empty export selection",
    );
    pickItem("Products").click();
    await wait(
      () =>
        pickItem("List products").checked &&
        pickItem("Store API").indeterminate,
      "selected folder",
    );
    pickItem("List products").click();
    await wait(() => pickItem("Products").indeterminate, "partial folder");
    await wait(
      () =>
        pickItem("Workspace variables")?.disabled &&
        pickItem("Workspace variables").checked,
      "required workspace dependency",
    );
    await click(".export-options .pick input");
    await click(".export-flow footer .primary");
    await wait(
      () => button("Export file") && el(".export-summary"),
      "export review",
    );
    if (
      button("Back").disabled ||
      JSON.stringify(footerLayout()) !== JSON.stringify(setupLayout)
    )
      throw Error("Export footer changed between steps");
    if (
      !el(".export-tree").textContent.includes("Find products") ||
      el(".export-tree").textContent.includes("List products") ||
      !el(".export-tree").textContent.includes("Required") ||
      !el(".export-summary").textContent.includes("Sensitive values")
    )
      throw Error("Reviewed selection differs from requested branch");
    await click(".export-summary button:nth-child(2)");
    await wait(() => el(".export-flow .sensitive"), "export sensitive values");
    button("Back").click();
    await wait(
      () =>
        pickItem("Products")?.indeterminate &&
        el(".export-options .pick input").checked,
      "restore export settings",
    );
    await click(".export-flow footer button");
    await wait(() => !el(".exchange"), "cancel export");
    await click('[aria-label="Actions for Find products"]');
    (await wait(() => button("Export…"), "request export menu")).click();
    await wait(
      () =>
        pickItem("Find products")?.checked &&
        !pickItem("List products").checked,
      "export request only",
    );
    await click(".export-flow footer .primary");
    await wait(() => button("Export file"), "review saved request");
    if (el(".export-summary").textContent.includes("Sensitive values"))
      throw Error("Sensitive review must be opt-in");
    button("Output").click();
    await wait(
      () => el(".export-flow .cm-content"),
      "inspect generated output",
    );
    if (!desktop) {
      const picker = window.showSaveFilePicker;
      try {
        let suggested,
          bytes,
          saved = false;
        window.showSaveFilePicker = async ({ suggestedName }) => {
          await Promise.resolve();
          suggested = suggestedName;
          throw new window.DOMException("Cancelled", "AbortError");
        };
        button("Export file").click();
        await wait(
          () =>
            suggested &&
            button("Export file") &&
            !button("Export file").disabled,
          "cancel save picker",
        );
        if (
          !suggested.endsWith(".tgam.json") ||
          !el(".export-flow .cm-content")
        )
          throw Error("Picker cancellation lost export review");
        window.showSaveFilePicker = async () => ({
          createWritable: async () => ({
            write: async (value) => {
              bytes = value;
            },
            close: async () => {
              saved = true;
            },
          }),
        });
        button("Export file").click();
        await wait(() => saved && !el(".exchange"), "save reviewed export");
        const packet = JSON.parse(new window.TextDecoder().decode(bytes));
        if (packet.format !== "TGAM" || packet.version !== "1.3")
          throw Error("Incorrect TGAM Native JSON header");
        const requests = packet.items.filter((i) => i.kind === "request");
        if (requests.length !== 1 || requests[0].name !== "Find products")
          throw Error("Saved the wrong requests");
      } finally {
        if (picker) window.showSaveFilePicker = picker;
        else delete window.showSaveFilePicker;
      }
    } else await click(".export-flow footer button");
    await wait(() => !el(".exchange"), "close export");
  }
  await click('[aria-label="Actions for Commented QUERY"]');
  (await wait(() => button("Export…"), "Swagger export menu")).click();
  const target = await wait(
    () => el(".export-options select"),
    "export target",
  );
  target.value = "OpenAPI 3.1.0";
  target.dispatchEvent(new Event("change", { bubbles: true }));
  await click(".export-flow footer .primary");
  const upgrade = await wait(
    () => button("Use OpenAPI 3.2"),
    "review incompatible QUERY",
  );
  if (!button("Export file")?.disabled)
    throw Error("Unresolved export enabled");
  upgrade.click();
  await wait(
    () =>
      el(".export-summary")?.textContent.includes("OpenAPI 3.2.0") &&
      !button("Use OpenAPI 3.2"),
    "recalculate resolved export",
  );
  await click(".export-flow footer button");
  await wait(() => !el(".exchange"), "cancel without changing request");
  const verbStart = (name) => {
    const range = document.createRange();
    range.selectNodeContents(el('.tree-link[title="' + name + '"] strong'));
    return range.getBoundingClientRect().left;
  };
  if (
    verbStart("Find products") !== verbStart("List products") ||
    verbStart("Commented QUERY") !== verbStart("Incomplete XML")
  )
    throw Error("Sibling request methods are misaligned");
  for (const name of ["Store API", "Products"]) {
    const row = '.tree-link[title="' + name + '"]';
    await click(row);
    await wait(
      () =>
        el('.open-tab[data-active="true"] button:first-child')?.textContent ===
        name,
      name + " tab",
    );
    const icon = el('.open-tab[data-active="true"] button:first-child svg');
    if (
      !icon?.getBoundingClientRect().width ||
      icon.querySelector("path").getAttribute("d") !==
        el(row + " svg path").getAttribute("d")
    )
      throw Error(name + " tab icon does not match the tree");
    await click('[data-pane="Variables"]');
    await wait(
      () =>
        el(".configuration .pairs[data-personal-column]") &&
        el(".variable-heading button"),
      name + " variable overrides",
    );
    await click('[aria-label="Close ' + name + '"]');
  }
  const activeLabel = () =>
    el('.open-tab[data-active="true"] span')?.textContent;
  await click('[aria-label="Examples Commented QUERY"]');
  const books = await wait(
    () => el('.tree-link[title="Books"]'),
    "Books example",
  );
  books.click();
  await wait(
    () =>
      activeLabel() === "Example · Books" &&
      books.closest(".tree-row").dataset.active === "true" &&
      el('.direct-example [aria-label="Example method"]')?.value === "QUERY" &&
      el('.direct-example [aria-label="Example name"]')?.value === "Books" &&
      !el('[aria-label="Request examples"]'),
    "example editor",
  );
  if (
    button("Send") ||
    el('.tree-link[title="Commented QUERY"]').closest(".tree-row").dataset
      .active === "true"
  )
    throw Error("Example confused with its parent request");
  button("Response").click();
  await wait(
    () =>
      el('[aria-label="Status"]')?.value === "200" &&
      el('[aria-label="Example response"]'),
    "example response",
  );
  await contextMenu(books);
  (
    await wait(() => button("Open parent request"), "parent request action")
  ).click();
  await wait(
    () => activeLabel() === "Commented QUERY" && button("Send"),
    "parent request tab",
  );
  await click('[data-pane="Swagger UI"]');
  (
    await wait(
      () => button("General") && el(".category-pane nav button:last-child"),
      "Swagger categories",
    )
  ).click();
  await wait(
    () =>
      el('.category-pane [aria-label="Publish Books"] [aria-pressed="true"]')
        ?.textContent === "Full" &&
      document.querySelectorAll(
        '.category-pane [aria-label="Publish Books"] button',
      ).length === 4 &&
      el('.publish-row [aria-pressed="true"] svg'),
    "per-example publication",
  );
  for (const [group, choices] of [
    ["Include in Swagger UI", ["Exclude", "Include"]],
    ["Publish Books", ["None", "Request Only", "Response Only", "Full"]],
  ]) {
    const controls = el('[aria-label="' + group + '"]');
    for (const label of choices) {
      [...controls.querySelectorAll("button")]
        .find((b) => b.textContent.trim() === label)
        .click();
      await wait(
        () =>
          controls.querySelectorAll('[aria-pressed="true"]').length === 1 &&
          controls.querySelector('[aria-pressed="true"]').textContent.trim() ===
            label,
        group + " " + label,
      );
    }
  }
  await click('[aria-label="Edit example Books"]');
  await wait(
    () => el('.example-heading [aria-label="Publish Books"] .publish-marker'),
    "example publication selector",
  );
  await click(".example-layout nav button");
  await wait(
    () => el('.publish-examples [aria-label="Publish Books"] .publish-marker'),
    "return to Swagger UI examples",
  );
  await click(".crumb .preview-api");
  await wait(
    () => el(".preview-images input"),
    "review managed image before preview",
  );
  button("Cancel").click();
  await wait(
    () => !el("dialog") && activeLabel() === "Commented QUERY",
    "stay in request after cancelled preview",
  );
  const publicationAction = async (name) => {
    (
      await wait(
        () =>
          [...document.querySelectorAll(".category-pane button")].find(
            (b) =>
              b.textContent.trim() === name &&
              b.getClientRects().length &&
              !b.disabled,
          ),
        name,
      )
    ).click();
  };
  await publicationAction("General");
  const publicPath = '[aria-label="Public path"]';
  const pathBefore = (await wait(() => el(publicPath), "public path")).value;
  input(publicPath, "/products/{pending}");
  const trigger = ".crumb .review-trigger";
  const panel = ".crumb .review-popover:popover-open";
  await wait(
    () => el(trigger)?.textContent.includes("Warnings 1"),
    "counted parameter warning",
  );
  await click('[data-pane="Params"]');
  await wait(() => !el(publicPath), "leave publication settings");
  const addressTop = el(".command").getBoundingClientRect().top;
  await click(trigger);
  await wait(
    () =>
      el(panel + " article[data-level=warning]")?.textContent.includes(
        "generated as a string",
      ),
    "recoverable parameter warning outside Swagger UI",
  );
  if (el(".command").getBoundingClientRect().top !== addressTop)
    throw Error("Request review moved the editor");
  (
    await wait(() => button("Dismiss in draft"), "dismiss warning in draft")
  ).click();
  await wait(
    () =>
      el(panel)?.textContent.includes("Show dismissed issues") &&
      !el(trigger).textContent.includes("Warnings"),
    "draft warning hidden",
  );
  const hidden = [...document.querySelectorAll(panel + " summary")].find((e) =>
    e.textContent.includes("Show dismissed issues"),
  );
  hidden.click();
  (await wait(() => button("Restore"), "restore warning")).click();
  await wait(
    () =>
      el(trigger).textContent.includes("Warnings 1") &&
      !el(panel)?.textContent.includes("Show dismissed issues"),
    "restored draft warning",
  );
  await click(panel + " .review-heading button");
  await wait(
    () => !el(panel) && document.activeElement === el(trigger),
    "close review and return focus",
  );
  await click(".crumb .preview-api");
  await click(".preview-images input");
  (await wait(() => button("Open preview"), "approve preview")).click();
  const frame = await wait(
    () => el('.x-preview[data-ready="true"] iframe'),
    "draft preview with warning",
  );
  const frameTop = frame.getBoundingClientRect().top;
  const previewReview = ".preview-bar .review-trigger";
  if (!el(previewReview)?.textContent.includes("Warnings 1"))
    throw Error("Missing draft preview warning count");
  await click(previewReview);
  await wait(
    () =>
      el(
        ".preview-bar .review-popover:popover-open article[data-level=warning]",
      ),
    "preview warning popover",
  );
  if (frame.getBoundingClientRect().top !== frameTop)
    throw Error("Review moved Swagger UI");
  await click(previewReview);
  await wait(
    () => !el(".review-popover:popover-open"),
    "toggle preview review",
  );
  await click('.open-tab[data-active="true"] button:last-child');
  await wait(() => activeLabel() === "Commented QUERY", "return to request");
  await click('[data-pane="Swagger UI"]');
  await wait(() => el(publicPath), "return to public path field");
  input(publicPath, "");
  await wait(() => el(publicPath).value === "", "cleared public path");
  await wait(
    () =>
      el(
        ".configuration .field-finding[data-level=error]",
      )?.textContent.includes("Invalid public path"),
    "live Swagger draft path diagnostic",
  );
  await click(trigger);
  const blocker = await wait(
    () => el(panel + " article[data-level=error]"),
    "publication blocker in review",
  );
  if (blocker.textContent.includes("Dismiss"))
    throw Error("Publication blocker can be dismissed");
  await click(trigger);
  await click(".crumb .preview-api");
  await wait(
    () =>
      el(".feedback-dialog")?.textContent.includes(
        "Set a public path on Commented QUERY",
      ),
    "preview path error",
  );
  button("Set up Swagger UI").click();
  const advance = ".setup-wizard footer .primary";
  await wait(
    () => el('.setup-wizard [aria-label="Commented QUERY"]')?.checked,
    "set up the request that blocked preview",
  );
  await click(advance);
  await wait(() => el(".seed-option"), "choose Swagger suggestions");
  await click(advance);
  await wait(
    () => el(".seed-caption input") && el(".seed-bind"),
    "review schema links",
  );
  input(".seed-caption input", "ProductQuery");
  await wait(() => {
    const links = [...document.querySelectorAll(".seed-bind")].map(
      (node) => node.textContent,
    );
    return (
      links.some((s) =>
        /Request body.*application\/json.*Schema.*ProductQuery/.test(s),
      ) &&
      links.some((s) => /Responses.*200.*application\/json.*Schema/.test(s))
    );
  }, "published request and response schema destinations");
  await click(".setup-wizard footer button:first-of-type");
  await wait(
    () => !el(".setup-wizard") && el(publicPath)?.value === "",
    "cancel without editing the path",
  );
  await click(".crumb .preview-api");
  await click(".feedback-dialog .primary");
  await wait(
    () => !el(".feedback-dialog") && el(publicPath),
    "return to public path",
  );
  input(publicPath, pathBefore);
  await wait(() => el(publicPath).value === pathBefore, "restored path");
  await wait(
    () => !el(".configuration .field-finding[data-level=error]"),
    "clear fixed path diagnostic",
  );
  await publicationAction("Servers");
  await publicationAction("Override");
  await wait(
    () =>
      el(".pub-fields .pub-line input:nth-of-type(1)") &&
      [...document.querySelectorAll(".pub-fields input")].some((i) =>
        i.value.startsWith("http"),
      ),
    "inherited server URL",
  );
  await publicationAction("Restore inherited");
  await publicationAction("Security schemes");
  await publicationAction("Add scheme");
  await publicationAction("Security requirements");
  await publicationAction("Require authentication");
  await wait(() => el(".pub-check input:checked"), "required scheme");
  await publicationAction("Inherit");
  await publicationAction("Manage schemes");
  await click(".pub-fields .pub-card summary");
  await publicationAction("Remove scheme");
  await publicationAction("Request body");
  await publicationAction("Add media type");
  await wait(
    () => el(".pub-line select")?.value === "application/json",
    "request media",
  );
  await publicationAction("Reset");
  await publicationAction("Responses");
  await publicationAction("Add response");
  await publicationAction("Add media type");
  await wait(
    () =>
      el(".pub-card input")?.value === "200" &&
      el(".pub-line select")?.value === "application/json",
    "response status and content",
  );
  await publicationAction("Remove response");
  await click('[data-pane="Examples"]');
  await wait(
    () =>
      el(
        '[aria-label="Request examples"] [aria-current]',
      )?.textContent.includes("Books"),
    "example list",
  );
  await click('[data-pane="Body"]');
  await click('[aria-label="Actions for Books"]');
  (
    await wait(
      () => el(".options:popover-open") && button("Open as draft"),
      "example draft action",
    )
  ).click();
  await wait(
    () => activeLabel() === "Draft · Books" && button("Send"),
    "runnable example draft",
  );
  await click('[aria-label="Close Draft · Books"]');
  (await wait(() => button("Discard"), "discard unsaved draft")).click();
  await wait(
    () => !el("dialog") && activeLabel() === "Commented QUERY",
    "parent preserved",
  );
  await click('[aria-label="Close Commented QUERY"]');
  await wait(() => activeLabel() === "Example · Books", "example preserved");
  button("Response").click();
  await wait(() => el('[aria-label="Status"]'), "reopened example response");
  const version = el('[aria-label="Example version"]');
  const chooseVersion = (value) => {
    version.value = value;
    version.dispatchEvent(new window.Event("change", { bubbles: true }));
  };
  chooseVersion("Public copy");
  (
    await wait(
      () => button("Customize public response"),
      "public response action",
    )
  ).click();
  await wait(() => el('[aria-label="Status"]'), "public response");
  input('[aria-label="Status"]', "201");
  await wait(
    () => el('[aria-label="Status"]')?.value === "201",
    "edited public status",
  );
  chooseVersion("Original");
  await wait(
    () => el('[aria-label="Status"]')?.value === "200",
    "original unchanged",
  );
  chooseVersion("Public copy");
  await wait(
    () => el('[aria-label="Status"]')?.value === "201",
    "public edit preserved",
  );
  button("Discard public override").click();
  await wait(() => !el(".crumb .save:enabled"), "public override removed");
  await click('[aria-label="Close Example · Books — Commented QUERY"]');
  await click('[aria-label="Examples Commented QUERY"]');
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
  const maskedBearer = () =>
    /^(?:Bearer )?(?:\[redacted\]|\*)$/.test(
      JSON.parse(response()?.textContent || "{}").headers?.authorization,
    );
  if (!maskedBearer()) throw Error("Expected masked bearer in response");
  const revealResponse = async (token) => {
    (
      await wait(
        () => el('.response .pane-actions button[aria-pressed="false"]'),
        "response reveal",
      )
    ).click();
    await wait(
      () => response()?.textContent.includes("Bearer " + token),
      "original bearer",
    );
    el('.response .pane-actions button[aria-pressed="true"]').click();
    await wait(maskedBearer, "masked again");
  };
  await revealResponse("demo-only");
  if (
    data.executionHost !== expected ||
    (port && data.headers.host !== "127.0.0.1:" + port) ||
    data.method !== "QUERY" ||
    !data.body.includes("books") ||
    data.headers["content-type"] !== "application/json" ||
    data.headers["x-region"] !== "south" ||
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
      if (el(".request-outcome")?.textContent)
        throw Error("Lab failure: " + el(".request-outcome")?.textContent);
      const result = JSON.parse(response().textContent);
      if (result.executionHost !== expected) throw Error("Wrong lab transport");
      return result;
    };
    for (const [name, status, fault] of [
      ["SOAP lookup", 200, false],
      ["SOAP Basic", 200, false],
      ["SOAP client fault", 500, true],
      ["SOAP fault on 200", 200, true],
      ["SOAP malformed", 400, false],
    ]) {
      await openLab(name);
      await click('[data-pane="Body"]');
      await wait(() => el('[aria-label="SOAP envelope"]'), "SOAP editor");
      if (
        el('[data-pane="Swagger UI"]') ||
        !el('.editor .preview-api[aria-label="Preview WSDL Web"]') ||
        !el('[data-pane="WSDL Web"]') ||
        !el('[data-pane="SOAP"]')
      )
        throw Error("Unexpected SOAP documentation controls");
      if (name === "SOAP lookup") {
        button("Body XML").click();
        await wait(() => el('[aria-label="Body XML"]'), "Body XML view");
        button("Form").click();
        await wait(() => el(".soap-form"), "SOAP form");
        button("Full XML").click();
        await wait(() => el('[aria-label="SOAP envelope"]'), "Full XML view");
      }
      const send = button("Send");
      send.click();
      await wait(
        () => !send.isConnected && button("Send") && button("Sent envelope"),
        name,
      );
      if (
        !el(".response-summary").textContent.includes("HTTP " + status) ||
        !!button("SOAP Fault") !== fault
      )
        throw Error(name + " status or fault");
      if (fault) {
        button("SOAP Fault").click();
        await wait(
          () => response()?.textContent.includes("Unknown product"),
          "fault reason",
        );
      } else if (
        status === 200 &&
        !response()?.textContent.includes('host="' + expected + '"')
      )
        throw Error("Wrong SOAP transport");
      button("Sent envelope").click();
      await wait(
        () =>
          response()?.textContent.includes(
            status === 400 ? "<broken>" : fault ? ">missing<" : ">42<",
          ),
        "sent SOAP XML",
      );
      if (name === "SOAP malformed") {
        const choose = (select, value) => {
          select.value = value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        };
        const wsdl = `<definitions xmlns="http://schemas.xmlsoap.org/wsdl/" xmlns:t="urn:tgam:lab" xmlns:x="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:tgam:lab" xmlns:s="http://schemas.xmlsoap.org/wsdl/soap12/">
        <types><x:schema targetNamespace="urn:tgam:lab" elementFormDefault="qualified"><x:element name="Lookup"><x:complexType><x:sequence><x:element name="id" type="x:string"/></x:sequence></x:complexType></x:element></x:schema></types>
        <message name="Query"><part name="parameters" element="t:Lookup"/></message>
        <portType name="Store"><operation name="Lookup"><input message="t:Query"/></operation></portType>
        <binding name="StoreBinding" type="t:Store"><s:binding transport="http://schemas.xmlsoap.org/soap/http"/><operation name="Lookup"><s:operation soapAction="urn:Lookup"/><input><s:body use="literal"/></input></operation></binding>
        <service name="Products"><port name="First" binding="t:StoreBinding"><s:address location="http://example.invalid/"/></port><port name="SOAP12" binding="t:StoreBinding"><s:address location="http://${data.headers.host}/soap"/></port></service></definitions>`;
        button("From WSDL").click();
        const paste = await wait(() => el(".wsdl textarea"), "WSDL source");
        Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype,
          "value",
        ).set.call(paste, wsdl);
        paste.dispatchEvent(new Event("input", { bubbles: true }));
        (
          await wait(
            () =>
              button("Read WSDL")?.disabled === false && button("Read WSDL"),
            "read WSDL",
          )
        ).click();
        await wait(
          () => el(".wsdl pre")?.textContent.includes("m1:Lookup"),
          "WSDL operation preview",
        );
        choose(document.querySelectorAll(".wsdl select")[1], "1");
        await wait(
          () =>
            el(".wsdl pre")?.textContent.includes("2003/05/soap-envelope") &&
            !button("Replace URL and envelope")?.disabled,
          "SOAP 1.2 port",
        );
        button("Replace URL and envelope").click();
        await wait(
          () =>
            !el(".wsdl") &&
            el('[aria-label="HTTP method"]').value === "POST" &&
            el('[aria-label="SOAP action"]').value === "urn:Lookup",
          "apply WSDL",
        );
        button("Validate XML").click();
        await wait(
          () => el(".soap-validation")?.textContent === "No schema errors.",
          "local XSD validation",
        );
        button("Send").click();
        await wait(
          () =>
            button("Send") &&
            response()?.textContent.includes('host="' + expected + '"'),
          "generated SOAP response",
        );
      }
      await click('[aria-label="Close ' + name + '"]');
      if (name === "SOAP malformed")
        (await wait(() => button("Discard"), "discard SOAP draft")).click();
    }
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
    let body = el('[aria-label="Request body"]');
    const surface = body.closest(".source-edit");
    if (
      surface.querySelector(".code-host").clientHeight <
      surface.clientHeight * 0.6
    )
      throw Error("Body editor does not fill its pane");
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
    for (const [language, send] of [
      ["pt-BR", "Enviar"],
      ["ja-JP", "送信"],
      [originalLanguage, "Send"],
    ]) {
      await switchLanguage(language, send === "Send" ? "en-US" : language);
      await wait(() => button(send), "localized Send");
      body = await wait(
        () => el(".configuration .cm-content"),
        "localized editor",
      );
      if (readCode(body) !== '{"unfinished":')
        throw Error("Language change lost draft text");
    }
    key(body, "z", { ctrlKey: true });
    await wait(
      () => !el(".crumb")?.textContent.includes("Unsaved"),
      "source undo",
    );
    button("Docs").click();
    const mdButton = (label) =>
      [...document.querySelectorAll(".md-editor button")].find(
        (b) => (b.getAttribute("aria-label") ?? b.textContent) === label,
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
    if (
      !el('.formatting [aria-label="Bold"] svg') ||
      !el('.formatting [aria-label="Italic"] svg')
    )
      throw Error("Missing formatting tools");
    mdButton("Markdown").click();
    const sourceNode = () => el('[aria-label="Markdown source"]');
    const original = readCode(await wait(sourceNode, "Markdown source"));
    if (!original.includes("<custom") || !original.includes("price"))
      throw Error("Source lost");
    replaceCode(
      sourceNode(),
      original + "\n\n![test](https://images.example.invalid/test.png)",
    );
    mdButton("Preview").click();
    await wait(
      () =>
        el(".remote-images")?.textContent.includes("images.example.invalid") &&
        mdButton("Load for this request"),
      "remote content consent",
    );
    if (el(".ProseMirror img[src^=http]") || el(".feedback-dialog"))
      throw Error("Unexpected remote content");
    mdButton("Markdown").click();
    await wait(sourceNode, "Markdown after preview");
    mdButton("Undo").click();
    await wait(
      () => readCode(sourceNode()) === original,
      "undo remote example",
    );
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
        el(".feedback-stack")?.textContent.includes(
          desktop ? "Choose a file" : "Local Connector",
        ) &&
        el('[data-file-slot][aria-invalid="true"]') &&
        !el(".execution [role=alert]"),
      "missing file",
    );
    if (desktop) {
      button("Choose file").click();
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
        button("Choose file").click();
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
      const responseSurface = el(".response .source-edit");
      if (
        !responseSurface ||
        responseSurface.querySelector(".code-host").clientHeight <
          responseSurface.clientHeight * 0.6 ||
        !el(".response-summary .pane-actions svg") ||
        el(".response .tabs .pane-actions").querySelectorAll("svg").length !== 2
      )
        throw Error("Response editor or actions missing");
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
    } else {
      button("Choose file").click();
      await wait(
        () => document.body.textContent.includes("Local Connector"),
        "local file boundary",
      );
    }
    await openLab("Download error.zip");
    button("Send").click();
    await wait(
      () =>
        button("Download original") &&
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
      () => el(".request-outcome")?.textContent.includes("cancelled"),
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
      (
        await wait(() => {
          const b = button(label);
          return b && !b.disabled && b;
        }, label)
      ).click();
      if (label === "Undo import") await click(".feedback-dialog .primary");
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
              scripts: { postResponse: "fetch(url)" },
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
        el(".item-review .script-warning")?.textContent.includes("fetch") &&
        el(".item-list [aria-label='Script warnings']"),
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
    for (const label of [
      "Extract all to shared variables",
      "Clear all",
      "Keep all",
    ]) {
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
    const published = packet.items.find((i) => i.name === request).settings.book
      .publish;
    published.security = '[{"missingKey":[]}]';
    published.responses = '{"999":{"description":"Invalid status"}}';
    const parent = packet.items.find((i) => i.kind === "collection").id;
    for (const api of ["North", "South"]) {
      const key = parent + "-" + api;
      const folder = unit("folder", api, key, parent);
      const sub = unit("folder", "Nested", key + "-nested", key);
      const env = unit("environment", "Test", key + "-env", key);
      const probe = unit("request", "Probe " + api, key + "-probe", sub.id);
      for (const i of [folder, sub, env, probe]) delete i.settings.book;
      folder.settings.variables = [
        { key: "region", value: "folder", enabled: true, description: "" },
      ];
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
    const reviewVariables = [
      ...document.querySelectorAll(".exchange .review-views button"),
    ].find((e) => e.textContent.trim() === "Variables");
    if (!reviewVariables) throw Error("Missing Variables review");
    reviewVariables.click();
    const vars = await wait(
      () => el(".exchange .import-variables"),
      "variable review",
    );
    if (
      !vars.textContent.includes("region") ||
      !vars.textContent.includes("Model")
    )
      throw Error("Missing environment definitions");
    await click(".exchange .review-views button:first-child");
    if (el(".exchange .tag")?.textContent === "Unchanged") {
      await click(".exchange footer button");
    } else await confirmExchange("Apply import");
    // Reimporting a changed request prompts before committing. Back keeps the plan.
    (await wait(() => button("Import"), "reimport action")).click();
    await pasteSource();
    const reimport = await wait(
      () => el('.exchange [aria-label="Paste JSON or YAML"]'),
      "reimport dialog",
    );
    const renamed = packet.items.find((i) => i.name === request);
    renamed.name += " changed";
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
          [...document.querySelectorAll(".item-list [data-import-id]")].find(
            (e) => e.dataset.importId === renamed.id,
          ),
        "matching request",
      )
    ).click();
    const nameChange = await wait(
      () =>
        [...document.querySelectorAll(".exchange .item-review > article")].find(
          (e) => e.querySelector("strong")?.textContent === "name",
        ),
      "two-way name review",
    );
    const sides = nameChange.querySelectorAll("button");
    if (sides.length !== 2 || !button("Apply import").disabled)
      throw Error("Expected two alternatives and a required decision");
    sides[1].click();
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
        () =>
          row.closest(".tree-row").dataset.active === "true" &&
          el(".crumb .visibility-label") &&
          el(".crumb .rename")?.textContent.includes("Test"),
        "opened environment editor",
      );
      if (activeEnv().value)
        throw Error("Single click activated an environment");
      const cell = '.configuration [aria-label="My override for region"]';
      input(cell, "draft-only");
      await wait(() => el(".crumb .save:enabled"), "pending inline override");
      if (
        el(cell).type !== "password" ||
        el('.configuration [aria-label="Value 1"]').value !== api ||
        el("dialog")
      )
        throw Error("Override affected shared field or opened a dialog");
      input(cell, "");
      await wait(() => el(".crumb .save:disabled"), "clear pending override");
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
    await contextMenu(north.querySelector(".tree-row[data-chosen]"));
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
    const checkPrivateRegion = async (region) => {
      const masked = await runLab("Probe North");
      if (!["*", "[redacted]"].includes(masked.headers["x-region"]))
        throw Error("Unmasked private region");
      (
        await wait(
          () => el('.response .pane-actions button[aria-pressed="false"]'),
          "private region reveal",
        )
      ).click();
      await wait(
        () =>
          JSON.parse(response()?.textContent || "{}").headers?.["x-region"] ===
          region,
        "exact private region",
      );
      el('.response .pane-actions button[aria-pressed="true"]').click();
      await wait(
        () =>
          JSON.parse(response()?.textContent || "{}").headers?.["x-region"] ===
          masked.headers["x-region"],
        "private region hidden",
      );
    };
    await checkPrivateRegion("North");
    privateRow.querySelector(".tree-link").click();
    const overrideCell = '.configuration [aria-label="My override for region"]';
    await wait(() => el(overrideCell), "private environment row");
    input(overrideCell, "local-north");
    await click(".crumb .save:enabled");
    await wait(
      () =>
        el(overrideCell)?.placeholder.startsWith("••") &&
        !el(overrideCell).value &&
        !el(".crumb .save:enabled"),
      "private value saved and masked",
    );
    if (el('.configuration [aria-label="Value 1"]').value !== "North")
      throw Error("Original value overwritten");
    await openLab("North");
    await click('[data-pane="Variables"]');
    await wait(
      () =>
        el(overrideCell)?.placeholder.startsWith("••") &&
        el(".variable-heading button")?.textContent.includes("North / Test"),
      "folder shows existing private environment override",
    );
    if (el('.configuration [aria-label="Value 1"]').value !== "folder")
      throw Error("Folder value overwritten");
    input(overrideCell, "from-folder");
    await click(".crumb .save:enabled");
    await wait(
      () => !el(overrideCell).value && !el(".crumb .save:enabled"),
      "save folder override",
    );
    await checkPrivateRegion("from-folder");
    await openLab("Probe North");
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
    await click(".options:popover-open .preview-action");
    const consent = await wait(
      () =>
        [...document.querySelectorAll(".preview-images label")]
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
    await click(".preview-bar .configure");
    await wait(
      () => el(".publication-tree .operation input:checked"),
      "included operations",
    );
    await click(".publish-row .zip");
    await click(".export-flow footer .primary");
    const includedItems = () =>
      [...document.querySelectorAll(".export-summary nav button")].find((b) =>
        b.textContent.startsWith("Included items"),
      );
    (await wait(includedItems, "included requests")).click();
    const warningButton = await wait(
      () =>
        [...document.querySelectorAll(".export-row .request-warnings")].find(
          (b) => b.getAttribute("aria-label").includes(request),
        ),
      "request warning count",
    );
    if (warningButton.textContent.trim() !== "2")
      throw Error("Unexpected request warning count");
    warningButton.click();
    const warningFilter = await wait(
      () => el(".export-flow .warning-filter select"),
      "request filter",
    );
    if (
      !warningFilter.selectedOptions[0].textContent.includes(request) ||
      !el('.export-summary [aria-pressed="true"]').textContent.startsWith(
        "Warnings",
      ) ||
      document.querySelectorAll('.export-details article[data-level="warning"]')
        .length !== 2 ||
      el(".export-details h3")
    )
      throw Error("Incorrect request warning filter");
    (await wait(() => button("Clear filter"), "clear request filter")).click();
    await wait(
      () => !warningFilter.value && el(".export-details h3"),
      "restore export-wide notices",
    );
    await click(".export-flow footer button");
    await wait(() => !el(".exchange"), "leave review without exporting");
    await click('[aria-label="Preview Swagger UI for ' + collection + '"]');
    await click(".preview-images input");
    await confirmExchange("Open preview");
    await wait(
      () =>
        el('.x-preview[data-ready="true"]') &&
        document.querySelectorAll(".open-tab .swagger-icon").length === 1,
      "reuse preview tab",
    );
    (await wait(() => button("Import history"), "import log")).click();
    await confirmExchange("Undo import");
    await wait(
      () => !el('.tree-link[title="' + request + '"]'),
      "undo imported requests",
    );
    // Exercise the imported reference, selected environment and the actual
    // OAuth transport together on the two isolated execution hosts.
    if (oauth)
      for (const vendor of [
        "Postman",
        "Requestly",
        "Variable",
        "Password",
        "Plain",
        "Code",
        "Implicit",
      ]) {
        const service = ["Postman", "Requestly"].includes(vendor);
        const query = vendor === "Password";
        const name = vendor + " " + expected + " service";
        const base = "http://" + data.headers.host;
        const title = name + " list";
        const client = (service ? "service-" : "store-") + scriptHost;
        const endpoint = query
          ? "{{issuer}}/protected/query?access_token=replace"
          : "{{issuer}}/protected/custom";
        const settings = {
          clientId: client,
          scope: "products.read openid",
          headerPrefix: "Token",
        };
        const collection =
          vendor === "Requestly"
            ? {
                meta: { version: "1.1.0" },
                environments: [
                  {
                    id: name + "-env",
                    name: name + " QA",
                    variables: { issuer: { syncValue: base } },
                  },
                ],
                records: [
                  {
                    id: name,
                    name,
                    type: "collection",
                    data: {
                      auth: {
                        type: "oauth_2",
                        config: {
                          grantType: "client_credentials",
                          clientId: client,
                          clientSecret: "",
                          tokenUrl: "{{issuer}}/token",
                          scope: settings.scope,
                        },
                        tokenSelection: "id",
                        headerPrefix: "Token",
                      },
                    },
                  },
                  {
                    id: title,
                    name: title,
                    parentId: name,
                    type: "api",
                    data: {
                      type: "http",
                      request: {
                        method: "GET",
                        url: endpoint,
                        body: { contentType: "none" },
                      },
                      auth: { type: "inherit" },
                    },
                  },
                ],
              }
            : {
                info: {
                  name,
                  _postman_id: name,
                  schema:
                    "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
                },
                variable: [
                  { key: "issuer", value: base },
                  ...(vendor === "Variable"
                    ? [{ key: "proof", value: "v".repeat(48) }]
                    : []),
                ],
                auth: {
                  type: "oauth2",
                  oauth2: Object.entries({
                    ...settings,
                    ...(service
                      ? {
                          grant_type: "client_credentials",
                          client_authentication: "body",
                          useTokenType: "idToken",
                        }
                      : query
                        ? { grant_type: "password", addTokenTo: "queryParams" }
                        : {
                            grant_type:
                              vendor === "Implicit"
                                ? "implicit"
                                : vendor === "Code"
                                  ? "authorization_code"
                                  : "authorization_code_with_pkce",
                            authUrl:
                              "http://localhost:" +
                              (consentPort || port) +
                              "/authorize",
                            state: "test-state-" + vendor,
                            ...(vendor === "Variable"
                              ? {
                                  codeVerifier: "{{proof}}",
                                  challengeAlgorithm: "plain",
                                }
                              : {}),
                            ...(vendor === "Plain"
                              ? { challengeAlgorithm: "plain" }
                              : {}),
                          }),
                    ...(vendor === "Implicit"
                      ? {}
                      : { accessTokenUrl: "{{issuer}}/token" }),
                  }).map(([key, value]) => ({ key, value, type: "string" })),
                },
                item: [
                  {
                    id: title,
                    name: title,
                    request: { method: "GET", url: endpoint },
                  },
                ],
              };
        if (!el('.tree-link[title="' + title + '"]')) {
          (await wait(() => button("Import"), "OAuth import")).click();
          await pasteSource();
          replaceCode(
            await wait(
              () => el('.exchange [aria-label="Paste JSON or YAML"]'),
              "OAuth source",
            ),
            JSON.stringify(collection),
          );
          (
            await wait(
              () => !button("Analyze")?.disabled && button("Analyze"),
              "OAuth analysis",
            )
          ).click();
          await wait(
            () => el(".exchange .item-list button") && button("Apply import"),
            "OAuth preview",
          );
          await confirmExchange("Apply import");
        }
        await openLab(title);
        if (vendor === "Requestly") {
          const environment = await wait(
            () =>
              [...activeEnv().options].find((o) =>
                o.textContent.includes(name + " QA"),
              ),
            "OAuth environment",
          );
          await setEnv(environment.value);
        }
        (await wait(() => button("Authorization"), "inherited OAuth")).click();
        await wait(
          () => button("Get token") || button("Replace token"),
          "service credentials",
        );
        if (button("Replace token")) {
          button("Remove").click();
          (await wait(() => button("Confirm"), "earlier test removal")).click();
          await wait(() => button("Get token"), "earlier token removed");
        }
        (
          await wait(
            () => button("Personal credentials"),
            vendor + " registration",
          )
        ).click();
        const http = await wait(
          () => el('dialog .oauth [name="allowHttp"]'),
          "allow fixture",
        );
        if (!http.checked) http.click();
        if (service) input("dialog input[type=password]", oauth);
        else if (query) {
          input('dialog [aria-label="Username"]', "olivia");
          input('dialog [aria-label="Password"]', oauth);
        } else if (vendor === "Plain")
          input('dialog [aria-label="PKCE verifier"]', "e".repeat(48));
        button("Save privately").click();
        await new Promise((resolve) => setTimeout(resolve, 300));
        (
          await wait(
            () => button("Get token") || button("Replace token"),
            "service login",
          )
        ).click();
        await wait(
          () => el(".oauth-state")?.textContent.includes("Authorized"),
          vendor + " service token",
        );
        button("Send").click();
        await click("dialog[open] .primary");
        const result = JSON.parse(
          (await wait(() => response(), vendor + " OAuth response"))
            .textContent,
        );
        if (
          result.executionHost !== scriptHost ||
          result.identity !== (service ? "id-inventory" : "olivia") ||
          result.headers?.authorization !==
            (query ? undefined : "Token [redacted]")
        )
          throw Error(vendor + " imported OAuth request failed");
        button("Remove").click();
        (await wait(() => button("Confirm"), "service removal")).click();
        await wait(() => button("Get token"), "service removed");
        if (vendor === "Requestly") await setEnv("");
      }
    await openLab("Scripting Lab");
    await click('[aria-label="Actions for Scripting Lab"]');
    (await wait(() => button("Export…"), "script export menu")).click();
    const formatPicker = await wait(
      () => el(".export-options select"),
      "collection formats",
    );
    formatPicker.value = "Postman Collection 2.1";
    formatPicker.dispatchEvent(new Event("change", { bubbles: true }));
    const translation = await wait(
      () =>
        [...document.querySelectorAll(".export-options details label")]
          .find((label) => label.textContent.trim() === "Translate scripts")
          ?.querySelector("input"),
      "translation inside Options",
    );
    const previous = translation.checked;
    if (!previous) translation.click();
    await wait(
      () => translation.checked && !translation.disabled,
      "translation preference saved",
    );
    await click(".export-flow footer .primary:enabled");
    (
      await wait(
        () =>
          [...document.querySelectorAll(".export-summary button")].find((b) =>
            b.textContent.startsWith("Scripts"),
          ),
        "script export summary",
      )
    ).click();
    const right = ".script-columns > div:nth-child(2) .cm-content";
    await wait(
      () => el(right)?.textContent.includes("pm.request."),
      "translation preview",
    );
    replaceCode(el(right), 'console.log("export-only");');
    await wait(
      () => el(right)?.textContent.includes("export-only"),
      "edit outgoing script",
    );
    if (
      el(".script-columns .cm-content").textContent.includes("export-only") ||
      button("Export file")?.disabled
    )
      throw Error("Export edit modified source or blocked export");
    await click(".script-review .warning-filter button");
    await wait(
      () => el(right)?.textContent.includes("pm.request."),
      "bulk translate",
    );
    button("Back").click();
    const restored = await wait(
      () =>
        [...document.querySelectorAll(".export-options details label")]
          .find((label) => label.textContent.trim() === "Translate scripts")
          ?.querySelector("input"),
      "restore translation option",
    );
    if (!restored.checked) throw Error("Lost translation setting");
    if (!previous) restored.click();
    await click(".export-flow footer button:enabled");
    await wait(() => !el(".exchange"), "close script export");
    await click('[data-pane="Variables"]');
    const valueField = () => el('.configuration [aria-label="Value 1"]');
    const shield = '.configuration [aria-label="Secure 1"]';
    await wait(() => el(shield), "Secure toggle");
    if (el(shield).getAttribute("aria-pressed") !== "true") {
      await click(shield);
      await wait(
        () => valueField()?.type === "password",
        "secure variable masked",
      );
      await click(".crumb .save:enabled");
    }
    await click('.configuration [aria-label="Reveal 1"]:enabled');
    await wait(
      () =>
        valueField()?.type === "text" && valueField().value.startsWith("http"),
      "secure variable reveal",
    );
    await openLab("1 · Create a product");
    await openLab("Scripting Lab");
    await click('[data-pane="Variables"]');
    await wait(
      () => valueField()?.type === "password",
      "secure variable remasked",
    );
    const address = valueField().value;
    const secureField = '.configuration [aria-label="Value 1"]';
    input(secureField, "");
    await wait(
      () => valueField()?.placeholder === "Clear on save",
      "explicit secure clear",
    );
    input(secureField, "temporary replacement");
    await wait(
      () => valueField()?.title === "New value",
      "pending secure replacement",
    );
    input(secureField, address);
    await wait(
      () => valueField()?.title === "Saved" && el(".crumb .save:disabled"),
      "restored secure value",
    );
    await click(shield);
    await click(
      ".feedback-dialog[open][aria-label='Convert to regular variable?'] footer button:first-child",
    );
    await wait(
      () => !el(".feedback-dialog") && valueField()?.type === "password",
      "cancel conversion",
    );
    {
      const key = "proof" + (desktop ? "Native" : "Server") + Date.now();
      const proof = "private-echo-" + expected;
      const index = [
        ...document.querySelectorAll(".configuration [data-key-row]"),
      ].findIndex((e) => e.value === key);
      if (index < 0) {
        await click(".configuration .add-row");
        const last = await wait(
          () =>
            [
              ...document.querySelectorAll(".configuration [data-key-row]"),
            ].find((e) => !e.value),
          "new variable",
        );
        const n = Number(last.dataset.keyRow) + 1;
        input('.configuration [aria-label="Key ' + n + '"]', key);
        await click('.configuration [aria-label="Secure ' + n + '"]');
        input('.configuration [aria-label="Value ' + n + '"]', proof);
        await click('.configuration [aria-label="Destinations ' + key + '"]');
        const select = await wait(
          () => el("dialog[open] .origin-policy select"),
          "secure variable destinations",
        );
        for (const value of ["custom", "off", "inherit", listId]) {
          select.value = value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
          await wait(
            () => select.value === value,
            "destination choice " + value,
          );
        }
        await click("dialog[open] footer button");
        await click(".crumb .save:enabled");
        await wait(() => el(".crumb .save:disabled"), "saved secure variable");
      }
      await openLab("1 · Create a product");
      const urlField = '[aria-label="Request URL"]';
      const before = el(urlField).value;
      input(urlField, before + "?proof={{vault:" + key + "}}");
      const testVault = async (choice) => {
        const send = button("Send");
        send.click();
        if (choice) {
          const accept = await wait(() => button(choice), "Vault " + choice);
          const message = accept.closest("dialog").textContent;
          if (!message.includes(key) || message.includes(proof))
            throw Error("Unexpected destination details");
          accept.click();
        }
        const { textContent: body } = await wait(
          () => !send.isConnected && button("Send") && response(),
          "protected response after " + (choice ?? "remembering"),
        );
        if (body.includes(proof) || !body.includes("[redacted]"))
          throw Error("Unmasked Vault echo");
      };
      if (index < 0) {
        await testVault("Send once");
        await testVault("Remember for me");
      }
      await testVault();
      // A template prefix must not prevent moving a selected literal.
      const localKey = "moved" + Date.now();
      const target = el(urlField);
      input(urlField, before + "?proof=" + proof);
      target.focus();
      target.setSelectionRange(
        target.value.length - proof.length,
        target.value.length,
      );
      target.dispatchEvent(new Event("select", { bubbles: true }));
      (
        await wait(
          () => el(".address button[title='Move to Vault']"),
          "move selected text",
        )
      ).click();
      const move = await wait(
        () => el("dialog[open] select"),
        "move destination",
      );
      const request = [...move.options].find((o) =>
        o.textContent.includes("1 · Create a product"),
      );
      if (!request) throw Error("Missing request destination");
      move.value = request.value;
      move.dispatchEvent(new Event("change", { bubbles: true }));
      input("dialog[open] input", localKey);
      await click("dialog[open] footer button.primary:enabled");
      await wait(
        () =>
          target.value.includes("{{vault:" + localKey + "}}") &&
          target.dataset.reference === "secure",
        "request variable replacement",
      );
      await testVault();
      input(urlField, before);
    }
    await openLab("Scripting Lab");
    button("Scripts").click();
    (await wait(() => button("Script Libraries"), "library manager")).click();
    const libraryName = '[aria-label="Library name"]';
    await wait(() => el(libraryName), "library name");
    const librarySource = '[aria-label="smoke-orders"].cm-content';
    if (!el(librarySource)) {
      input(libraryName, "smoke-orders");
      await click(".script-library-tools button:enabled");
    }
    const libraryEditor = await wait(() => el(librarySource), "library code");
    const helper =
      'exports.outcome=async()=>{await tgam.sleep(2);return "expected 422"};';
    if (readCode(libraryEditor) !== helper) {
      replaceCode(libraryEditor, helper);
      await wait(() => readCode(el(librarySource)) === helper, "library edit");
    }
    if (el(".crumb .save:enabled")) await click(".crumb .save:enabled");
    await wait(
      () =>
        el(".crumb .save:disabled") && button("Datasets")?.matches(":enabled"),
      "save library",
    );
    button("Datasets").click();
    const datasetFile = await wait(
      () => el('[aria-label="Import CSV or JSON"]'),
      "dataset import",
    );
    const datasetSource = '[aria-label="smoke-rows"].cm-content';
    if (!el(datasetSource)) {
      const transfer = new window.DataTransfer();
      transfer.items.add(
        new window.File(["id,amount\n001,12"], "smoke-rows.csv", {
          type: "text/csv",
        }),
      );
      datasetFile.files = transfer.files;
      datasetFile.dispatchEvent(new Event("change", { bubbles: true }));
      await click(".script-library-tools button:enabled");
      await wait(
        () => readCode(el(datasetSource))?.includes("001"),
        "import CSV dataset",
      );
      await click(".crumb .save:enabled");
      await wait(
        () =>
          el(".crumb .save:disabled") &&
          el(".script-library-tools input:enabled"),
        "save dataset",
      );
    }
    const created = await runLab("1 · Create a product");
    if (created.id !== 42 || !created.headers["x-trace"]?.startsWith("lab-"))
      throw Error("Create failed");
    await click(".response .tabs button:nth-child(4)");
    await wait(
      () =>
        el(".script-report")?.textContent.includes(
          "Running on " + scriptHost,
        ) && el(".script-event.pass"),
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
    const scriptSurface = el(".configuration > fieldset > .source-edit");
    if (
      !scriptSurface ||
      scriptSurface.querySelector(".code-host").clientHeight <
        scriptSurface.clientHeight * 0.6 ||
      !el(".script-tabs .pane-actions")
    )
      throw Error("Script editor or actions missing");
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
      'tgam.test("explicit pass", async result => {tgam.assert(tgam.dataset("smoke-rows")[0].id==="001"); tgam.assert(tgam.response.id===tgam.response.responses.at(-1).id); result.pass(await tgam.library("smoke-orders").outcome())}); tgam.test.fail("explicit fail", "missing name"); tgam.test.skip("unavailable","fixture"); tgam.result.text("literal","<b>text</b>");tgam.result.visualize("orders",`<p id="v">{{id}}</p><script>let isolated=false;try{void top.document;}catch{isolated=true;}if(isolated && document.getElementById("v").textContent==="001") top.postMessage(typeof __TAURI_INTERNALS__==="undefined"?"tgam-visualizer-verified":"tgam-visualizer-with-tauri","*");</script>`,{id:"001"});tgam.result.json("status",{id:"001"});tgam.result.table("rows",[{id:10},{id:2}]);tgam.result.chart("ms",{type:"line",labels:[1,2,3],series:[{name:"sample",values:[0,null,1]}]});',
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
        el(".script-event.skipped")?.textContent.includes(
          "unavailable — fixture",
        ) &&
        el(".script-event.pass")?.textContent.includes(
          "explicit pass — expected 422",
        ) &&
        el(".script-event.fail")?.textContent.includes(
          "explicit fail — missing name",
        ),
      "scripted explicit pass and fail",
    );
    await wait(
      () =>
        el(".result-text")?.textContent === "<b>text</b>" &&
        !el(".result-text b") &&
        el(".result-nested")?.textContent.includes('"001"') &&
        document.querySelectorAll(".result-chart circle").length === 2 &&
        !el(".result-chart line"),
      "named script results",
    );
    await click(".result-table th button");
    await wait(
      () => el(".result-table td")?.textContent === "2",
      "numeric table sort",
    );
    input(".result-table input", "10");
    await wait(
      () =>
        el(".result-table td")?.textContent === "10" &&
        !el(".result-table tbody tr:nth-child(2)"),
      "result filter",
    );
    let isolated = false;
    const verified = (event) => {
      // WebView2 also injects Tauri globals into sandboxed frames. Still
      // require an opaque origin, blocked top.document and the rendered value.
      if (
        event.origin === "null" &&
        (event.data === "tgam-visualizer-verified" ||
          (expected === "windows" &&
            event.data === "tgam-visualizer-with-tauri"))
      )
        isolated = true;
    };
    window.addEventListener("message", verified);
    button("Visualize").click();
    await wait(() => isolated, "isolated template and script");
    window.removeEventListener("message", verified);
    await click(".response .tabs button:nth-child(4)");

    editScript(
      'const child=await tgam.send({url:tgam.request.url,method:"GET"}); tgam.test("nested GET",()=>tgam.assert(child.status>0));',
    );
    button("Send").click();
    await wait(() => button("Send") && response(), "nested response");
    await click(".response .tabs button:nth-child(4)");
    await wait(
      () => el(".script-event.pass")?.textContent.includes("nested GET"),
      "nested GET without inherited hooks",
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
    editScript('await tgam.sleep(2); tgam.request.skip("fixture condition");');
    button("Send").click();
    await wait(
      () =>
        button("Send") &&
        el(".script-report")?.textContent.includes("fixture condition"),
      "async request skip",
    );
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
    await click(".feedback-dialog[role=alertdialog] .primary");
    await wait(() => !el(".feedback-dialog"), "acknowledge transport deadline");
    await openLab("6 · Cancel a loop");
    button("Send").click();
    await wait(() => el(".script-report"), "running script");
    await new Promise((r) => setTimeout(r, 350));
    button("Cancel").click();
    await wait(
      () => el(".request-outcome")?.textContent.includes("cancelled"),
      "script cancellation",
    );
    button("Send").click();
    await wait(
      () =>
        button("Send") &&
        el(".request-outcome")?.textContent.includes("timed out"),
      "script deadline",
    );
    if (
      !el(".feedback-stack")?.textContent.includes(
        "Pre-request script failed",
      ) ||
      el(".feedback-dialog")
    )
      throw Error("Unexpected script failure presentation");
    await click('[aria-label="Send options"]');
    await click(".send-once button");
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
        save.click();
        await wait(
          () =>
            el('dialog [aria-label="Key 1"][aria-invalid="true"]') &&
            el("dialog .feedback-toast")?.textContent.includes(
              "parameter name",
            ) &&
            !el(".feedback-dialog"),
          "reserved parameter error",
        );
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
        () => el('dialog .oauth [name="allowHttp"]'),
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
        protectedData.executionHost !== scriptHost ||
        protectedData.method !== "QUERY" ||
        protectedData.headers?.["x-script-host"] !== scriptHost ||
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
        const tokenButton = (label) =>
          [...document.querySelectorAll("dialog[open] button")].find(
            (b) => b.textContent.trim() === label,
          );
        (await wait(() => tokenButton("Reveal"), "token details")).click();
        await wait(
          () => /^[a-zA-Z0-9_-]{32}$/.test(el("dialog textarea")?.value),
          "deliberate reveal",
        );
        tokenButton("Hide").click();
        await wait(
          () => el("dialog textarea")?.value.startsWith("•"),
          "mask token",
        );
        tokenButton("Close").click();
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
    await wait(maskedBearer, "environment token");
    await revealResponse("example-token");
    await setEnv("");
    await click('.tree-link[title="Slow"]');
    await wait(
      () => el('[aria-label="Request URL"]')?.value.endsWith("/slow"),
      "slow fixture",
    );
    button("Send").click();
    (await wait(() => button("Cancel"), "cancel")).click();
    await wait(
      () => el(".request-outcome")?.textContent.includes("cancelled"),
      "cancellation",
    );
    const slowMethod = el('[aria-label="HTTP method"]');
    slowMethod.value = "POST";
    slowMethod.dispatchEvent(new Event("change", { bubbles: true }));
    button("Send").click();
    await new Promise((resolve) => setTimeout(resolve, 400));
    (await wait(() => button("Cancel"), "cancel POST")).click();
    await wait(
      () => el(".feedback-dialog")?.textContent.includes("Keep waiting"),
      "warn before cancel",
    );
    await click(".feedback-dialog .primary");
    await wait(
      () => el(".request-outcome")?.textContent.includes("cancelled"),
      "cancel POST confirmed",
    );
    input(".execution input", "1");
    button("Send").click();
    await wait(
      () => el(".request-outcome")?.textContent.includes("timed out"),
      "timeout",
    );
    await click(".feedback-dialog[role=alertdialog] .primary");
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
    await wait(() => button("Connect")?.matches(":enabled"), "server dialog");
    input('[placeholder="Home"]', "Secondary");
    input('[placeholder="https://tgam.example.com"]', second);
    button("Connect").click();
    (await wait(() => button("New window"), "window chooser")).click();
    return "window";
  }
  return "pass";
}
