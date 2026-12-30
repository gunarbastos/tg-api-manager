import { useState } from "react";
import type { Client } from "./client";
import type { Item, Settings } from "../../../common/api/rest";
import { cookieScope } from "./target-jar";
import { tr, labelText } from "./i18n";

export function CookieManager({
  c,
  item,
  change,
}: {
  c: Client;
  item: Item;
  change: (patch: Partial<Settings>) => void;
}) {
  const scope = cookieScope(c, c.environmentFor(item));
  const [prefs, configure] = useState(scope.policy);
  const [{ jar, persistent }, refresh] = useState(scope.read);
  const [url, target] = useState(item.request.base);
  const [input, setInput] = useState("");
  const [error, fail] = useState("");
  const [editing, edit] = useState("");
  const [domains, allow] = useState(prefs.domains.join(", "));
  const id = (cookie: ReturnType<typeof jar.entries>[number]) =>
    JSON.stringify([cookie.domain, cookie.path, cookie.key]);
  function handle(action: () => void) {
    fail("");
    try {
      action();
      refresh(scope.read());
    } catch (e) {
      fail(e instanceof Error ? e.message : tr("Invalid cookie."));
    }
  }
  function preferences(patch: Partial<typeof prefs>) {
    handle(() => {
      const updated = { ...prefs, ...patch };
      scope.setPolicy(updated);
      configure(updated);
    });
  }
  function remove(key?: string) {
    const state = scope.read();
    state.jar.replace((row) => !key || id(row) === key);
    scope.save(state);
    edit("");
    setInput("");
  }
  function save() {
    const state = scope.read();
    if (editing) state.jar.replace((row) => id(row) === editing);
    for (const line of input.split(/\r?\n/).filter((s) => s.trim()))
      state.jar.set(url, line.replace(/^Set-Cookie:\s*/i, ""));
    scope.save(state);
    edit("");
    setInput("");
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) refresh(scope.read());
      }}
    >
      <summary>{tr("Cookie manager") + " · " + labelText(scope.host)}</summary>
      <div className="narrow">
        <label>
          <input
            type="checkbox"
            checked={item.settings.disableCookies === true}
            onChange={(e) => {
              change({ disableCookies: e.target.checked });
            }}
          />
          {tr("Disable automatic cookies for this request")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={prefs.automatic}
            onChange={(e) => {
              preferences({ automatic: e.target.checked });
            }}
          />
          {tr("Automatic cookies on this device")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={!!prefs.legacy}
            onChange={(e) => {
              preferences({ legacy: e.target.checked });
            }}
          />
          {tr("Accept legacy cookie syntax and prefixes")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={!!prefs.insecure}
            onChange={(e) => {
              preferences({ insecure: e.target.checked });
            }}
          />
          {tr("Send Secure cookies over HTTP")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={persistent}
            onChange={(e) => {
              handle(() => {
                scope.save({ ...scope.read(), persistent: e.target.checked });
              });
            }}
          />
          {tr("Keep this jar in local storage between sessions")}
        </label>
        <p className="note">
          {tr(
            "Cookies belong to this workspace, environment, execution host and account. Persistent cookies remain in this browser profile after sign-out.",
          )}
        </p>
        <label>
          {tr("Script access to stored cookies")}
          <select
            value={prefs.access}
            onChange={(e) => {
              preferences({ access: e.target.value as typeof prefs.access });
            }}
          >
            <option value="none">{tr("None")}</option>
            <option value="current">{tr("Current domain only")}</option>
            <option value="selected">{tr("Selected domains")}</option>
            <option value="all">{tr("Unrestricted")}</option>
          </select>
        </label>
        {prefs.access === "selected" && (
          <label>
            {tr("Selected domains")}
            <input
              value={domains}
              placeholder={tr("api.example.org, api.example.com")}
              onChange={(e) => {
                allow(e.target.value);
              }}
              onBlur={() => {
                preferences({
                  domains: domains
                    .toLowerCase()
                    .split(/[\s,]+/)
                    .filter(Boolean),
                });
              }}
            />
          </label>
        )}
        {jar.entries().map((row) => (
          <div key={id(row)}>
            <code>
              {row.key + " · " + String(row.domain) + String(row.path)}
            </code>
            <button
              className="mini"
              onClick={() => {
                edit(id(row));
                target("https://" + String(row.domain) + String(row.path));
                setInput(row.toString());
              }}
            >
              {tr("Edit")}
            </button>
            <button
              className="mini"
              onClick={() => {
                handle(() => {
                  remove(id(row));
                });
              }}
            >
              {tr("Delete")}
            </button>
          </div>
        ))}
        <label>
          {tr("Cookie URL")}
          <input
            value={url}
            onChange={(e) => {
              target(e.target.value);
            }}
          />
        </label>
        <label>
          {tr("Set-Cookie lines")}
          <textarea
            rows={3}
            value={input}
            spellCheck={false}
            onChange={(e) => {
              setInput(e.target.value);
            }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div>
          <button
            disabled={!input.trim()}
            onClick={() => {
              handle(save);
            }}
          >
            {editing ? tr("Save") : tr("Import")}
          </button>
          {editing && (
            <button
              onClick={() => {
                edit("");
                setInput("");
              }}
            >
              {tr("Cancel")}
            </button>
          )}
          <button
            disabled={!jar.entries().length}
            onClick={() => {
              handle(() => {
                remove();
              });
            }}
          >
            {tr("Clear")}
          </button>
        </div>
      </div>
    </details>
  );
}
