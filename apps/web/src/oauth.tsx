import { notice, tr, labelText, locale } from "./i18n";
import { account } from "./account-preferences";
import { copyText, invalid, decide, problem, toast } from "./feedback";
import { useEffect, useState } from "react";
import {
  blankOAuth,
  validParameterName,
  grants,
  clientMethods,
  extras,
  type OAuth,
  type OAuthCommand,
  type OAuthStatus,
} from "../../../common/api/oauth";
import { effective } from "../../../common/api/prepare";
import type { Entry, Settings } from "../../../common/api/rest";
import { desktop, errorMessage, platform } from "./platform";
import { Rows } from "./fields";
import { Modal } from "./controls";
import type { Client, Tab } from "./client";

type EditorProps = { c: Client; t: Tab };
export function Familiar({ c, t }: EditorProps) {
  const settings = t.item.settings;
  const update = (list?: string[]) => {
    const next = { ...settings };
    if (list) next.familiar = list;
    else delete next.familiar;
    c.edit(t, { settings: next });
  };
  return (
    <div className="narrow oauth">
      <h3 className="scope-heading">
        {tr("Familiar destinations") + " "}
        <small>{tr("Shared")}</small>
      </h3>
      {t.item.kind === "folder" && (
        <label className="check">
          <input
            type="checkbox"
            checked={!settings.familiar}
            onChange={(e) => {
              update(e.target.checked ? undefined : []);
            }}
          />
          {tr("Inherit from parent")}
        </label>
      )}
      {(settings.familiar || t.item.kind === "collection") && (
        <>
          <label>
            {tr("API origins, one per line")}
            <textarea
              rows={3}
              placeholder="https://api.example.com"
              value={settings.familiar?.join("\n") ?? ""}
              onChange={(e) => {
                update(e.target.value.split("\n"));
              }}
            />
          </label>
        </>
      )}
    </div>
  );
}
function Configuration({
  c,
  initial,
  close,
  choose,
}: {
  c: Client;
  initial: OAuth;
  close: () => void;
  choose: (id: string) => void;
}) {
  const [draft, set] = useState(initial);
  const [busy, wait] = useState(false);
  function patch(update: Partial<OAuth>) {
    set({ ...draft, ...update });
  }
  function input(
    key:
      | "name"
      | "authorization"
      | "desktopAuthorization"
      | "token"
      | "scope"
      | "resources"
      | "revoke"
      | "issuer"
      | "device",
    label: string,
    placeholder = "",
  ) {
    return (
      <label>
        {labelText(label)}
        <input
          spellCheck={false}
          value={draft[key]}
          placeholder={placeholder}
          onChange={(e) => {
            patch({ [key]: e.target.value });
          }}
        />
      </label>
    );
  }
  async function save(remove = false) {
    if (!remove)
      for (const group of extras) {
        const index = draft[group].findIndex(
          (row) => !validParameterName(group, row.key),
        );
        if (index >= 0) {
          const el = document.getElementById("oauth-" + group);
          if (el instanceof HTMLDetailsElement) el.open = true;
          const outer = el?.parentElement?.closest("details");
          if (outer) outer.open = true;
          invalid(
            tr("Choose a parameter name that TGAM doesn’t manage."),
            "#oauth-" + group + ' [data-key-row="' + String(index) + '"]',
          );
          return;
        }
      }
    wait(true);
    try {
      const saved = await c.call<{ id?: string }>(
        "/oauth-config",
        draft,
        remove ? "DELETE" : "POST",
      );
      await c.refresh();
      choose(saved.id ?? "");
      close();
    } catch (err) {
      problem(errorMessage(err), tr("Couldn’t save OAuth configuration"));
    } finally {
      wait(false);
    }
  }
  const [deleting, confirm] = useState(false);
  return (
    <Modal close={close}>
      <div className="oauth">
        <h2>
          {initial.id ? tr("Edit") : tr("New")}
          {" " + tr("OAuth configuration")}
        </h2>

        {input("name", "Name")}
        <label>
          {tr("Grant type")}
          <select
            value={draft.grant}
            onChange={(e) => {
              const grant = e.target.value as OAuth["grant"];
              patch({
                grant,
                ...(grant === grants[1]
                  ? {
                      web: { ...draft.web, auth: "client_secret_basic" },
                      desktop: {
                        ...draft.desktop,
                        auth: "client_secret_basic",
                      },
                    }
                  : {}),
              });
            }}
          >
            {grants.map((g) => (
              <option key={g} value={g}>
                {labelText(g)}
              </option>
            ))}
          </select>
        </label>
        {draft.grant === grants[0] &&
          input("authorization", "Authorization URL")}
        {draft.grant === grants[2] &&
          input("device", "Device authorization URL")}
        {input("token", "Token URL")}
        {(["web", "desktop"] as const).map((key) => {
          const r = draft[key];
          const title = key === "web" ? "Web" : "Desktop";
          return (
            <div className="oauth-registration" key={key}>
              <label>
                {labelText(title)}
                {" " + tr("client ID")}
                <input
                  value={r.client}
                  onChange={(e) => {
                    patch({ [key]: { ...r, client: e.target.value } });
                  }}
                />
              </label>
              <label>
                {labelText(title)}
                {" " + tr("authentication")}
                <select
                  value={r.auth}
                  onChange={(e) => {
                    patch({ [key]: { ...r, auth: e.target.value } });
                  }}
                >
                  {clientMethods
                    .filter((m) => m !== "none" || draft.grant !== grants[1])
                    .map((m) => (
                      <option key={m} value={m}>
                        {labelText(m)}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          );
        })}
        {input("scope", "Scopes", "Space separated")}
        <details>
          <summary>{tr("Advanced settings")}</summary>
          {draft.grant === grants[0] && (
            <>
              {input(
                "issuer",
                "Expected issuer",
                "Require an exact iss match when configured",
              )}
              {input(
                "desktopAuthorization",
                "Desktop authorization URL override",
                "Use Authorization URL",
              )}
              <label>
                {tr("Desktop callback port (0 for automatic)")}
                <input
                  type="number"
                  min="0"
                  max="65535"
                  value={draft.port}
                  onChange={(e) => {
                    patch({ port: Number(e.target.value) });
                  }}
                />
              </label>
            </>
          )}
          {input("revoke", "Revocation URL")}
          {input("resources", "Resource URIs", "Space separated")}
          {extras.map((k) => (
            <details id={"oauth-" + k} key={k}>
              <summary>
                {
                  {
                    authorizationParams:
                      "Authorization parameters (including audience)",
                    tokenParams: "Token parameters",
                    refreshParams: "Refresh parameters",
                    deviceParams: "Device parameters",
                    tokenHeaders: "Token and refresh headers",
                  }[k]
                }
              </summary>
              <Rows
                rows={draft[k]}
                change={(rows) => {
                  patch({ [k]: rows });
                }}
              />
            </details>
          ))}
        </details>

        <footer>
          {initial.id && (
            <button
              disabled={busy}
              onClick={() => {
                if (deleting) void save(true);
                else confirm(true);
              }}
            >
              {deleting ? tr("Confirm deletion") : tr("Delete")}
            </button>
          )}
          <button disabled={busy} onClick={close}>
            {tr("Cancel")}
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              void save();
            }}
          >
            {tr("Save configuration")}
          </button>
        </footer>
      </div>
    </Modal>
  );
}
type Operation = Omit<OAuthCommand, "item" | "environment">;
function send(c: Client, t: Tab, input: Operation, signal?: AbortSignal) {
  return c.call<OAuthStatus>(
    "/oauth",
    {
      item: t.item,
      environment: c.environmentFor(t.item),
      ...input,
      language: locale(),
    },
    "POST",
    signal,
  );
}
export function PrivateSettings({
  status,
  close,
  save,
}: {
  status: OAuthStatus;
  close: () => void;
  save: (op: Operation) => Promise<void>;
}) {
  const [secret, set] = useState("");
  const [clear, erase] = useState(false);
  const [verify, check] = useState(status.verify);
  const [allowHttp, allow] = useState(status.allowHttp);
  async function commit() {
    const clearsGrant =
      status.acquired !== undefined &&
      (clear ||
        secret ||
        verify !== status.verify ||
        allowHttp !== status.allowHttp ||
        status.changed);
    if (
      clearsGrant &&
      account.warnAuthorization &&
      !(await decide({
        title: tr("Clear current authorization?"),
        message: tr("You’ll need to authorize again."),
        accept: tr("Save"),
        optOut: "warnAuthorization",
      }))
    )
      return;
    close();
    void save({
      op: "settings",
      verify,
      allowHttp,
      ...(clear || secret ? { secret: clear ? "" : secret } : {}),
    });
  }
  return (
    <Modal close={close}>
      <div className="oauth">
        <h2>
          {tr("Personal credentials ·") + " "}
          {desktop ? tr("Desktop") : tr("Server")}
        </h2>
        <p>
          {tr("Client ID ·") + " "}
          {status.client}
        </p>
        <p>
          {tr("Token endpoint ·") + " "}
          {status.token}
        </p>
        {status.authorization && (
          <p>
            {tr("Authorization ·") + " "}
            {status.authorization}
          </p>
        )}
        {status.device && (
          <p>
            {tr("Device endpoint ·") + " "}
            {status.device}
          </p>
        )}
        {status.revoke && (
          <p>
            {tr("Revocation ·") + " "}
            {status.revoke}
          </p>
        )}
        <label>
          {tr("Client secret")}
          <input
            autoComplete="new-password"
            type="password"
            disabled={clear}
            value={secret}
            placeholder={
              status.hasSecret
                ? tr("Leave blank to keep current secret")
                : tr("Optional for public clients")
            }
            onChange={(e) => {
              set(e.target.value);
            }}
          />
        </label>
        {status.hasSecret && (
          <label className="check">
            <input
              type="checkbox"
              checked={clear}
              onChange={(e) => {
                erase(e.target.checked);
              }}
            />
            {tr("Remove saved secret")}
          </label>
        )}
        <label className="check">
          <input
            checked={verify}
            type="checkbox"
            onChange={(e) => {
              check(e.target.checked);
            }}
          />
          {tr("Verify OAuth endpoint certificates")}
        </label>
        <label className="check">
          <input
            checked={allowHttp}
            type="checkbox"
            onChange={(e) => {
              allow(e.target.checked);
            }}
          />
          {tr("Allow HTTP for development")}
        </label>
        <footer>
          <button onClick={close}>{tr("Cancel")}</button>
          <button
            className="primary"
            onClick={() => {
              void commit();
            }}
          >
            {tr("Save privately")}
          </button>
        </footer>
      </div>
    </Modal>
  );
}
function Details({
  status,
  close,
  c,
  t,
}: { status: OAuthStatus; close: () => void } & EditorProps) {
  const [value, reveal] = useState("");
  useEffect(() => {
    if (value) {
      const timer = setTimeout(() => {
        reveal("");
      }, 30000);
      return () => {
        clearTimeout(timer);
      };
    }
    return undefined;
  }, [value]);
  async function read(copy: boolean) {
    try {
      const token = (await send(c, t, { op: "reveal", stamp: status.stamp }))
        .access;
      if (!token) throw Error();
      if (copy) {
        await navigator.clipboard.writeText(token);
        toast(tr("Copied"));
      } else reveal(token);
    } catch {
      problem(
        copy
          ? tr("Couldn’t copy the token.")
          : tr("Couldn’t access the token."),
      );
    }
  }
  return (
    <Modal close={close}>
      <div className="oauth">
        <h2>{tr("Bearer token")}</h2>
        <p>
          {tr("Client ·") + " "}
          {status.client}
        </p>
        <p>
          {tr("Acquired ·") + " "}
          {new Date(status.acquired ?? 0).toLocaleString(locale())}
        </p>
        <p>
          {tr("Expires ·")}{" "}
          {status.expires
            ? new Date(status.expires).toLocaleString(locale())
            : tr("Unknown")}
        </p>
        <p>
          {tr("Scopes ·") + " "}
          {status.scope || tr("Unspecified")}
        </p>
        <p>
          {tr("Renewal ·") + " "}
          {status.refreshable ? tr("Available") : tr("Unavailable")}
        </p>
        <textarea
          readOnly
          rows={3}
          aria-label={tr("Access token")}
          value={value || "••••••••"}
        />

        <footer>
          <button
            onClick={() => {
              if (value) reveal("");
              else void read(false);
            }}
          >
            {value ? tr("Hide") : tr("Reveal")}
          </button>
          <button
            onClick={() => {
              void read(true);
            }}
          >
            {tr("Copy token")}
          </button>
          <button onClick={close}>{tr("Close")}</button>
        </footer>
      </div>
    </Modal>
  );
}
export function OAuthPanel({
  c,
  t,
  parents,
  change,
}: EditorProps & { parents: Entry[]; change: (s: Partial<Settings>) => void }) {
  const auth = effective([...parents, t.item]).auth?.config;
  if (auth?.mode !== "OAuth 2.0") return null;
  return (
    <Panel
      key={auth.key}
      c={c}
      t={t}
      id={auth.key}
      choose={(key) => {
        if (key !== auth.key) change({ auth: { ...auth, key } });
      }}
    />
  );
}
function Panel({
  c,
  t,
  id,
  choose,
}: EditorProps & { id: string; choose: (key: string) => void }) {
  const config = c.library.oauth?.find((x) => x.id === id);
  const inherited = t.item.settings.auth.mode === "Inherit";
  const [edit, show] = useState<OAuth>();
  const [panel, open] = useState("");
  const [status, update] = useState<OAuthStatus | undefined>(t.oauth?.status);
  const [now, tick] = useState(Date.now);
  const [failure, report] = useState("");
  const flow = t.oauth;
  const version = t.oauthVersion,
    revision = c.library.version;

  useEffect(() => {
    if (!config || flow) return;
    let closed = false;
    const sync = () => {
      if (platform.locked) return;
      void send(c, t, { op: "status" })
        .then((s) => {
          if (!closed) {
            update(s);
            report("");
          }
        })
        .catch((e: unknown) => {
          if (!closed) {
            update(undefined);
            report(errorMessage(e));
          }
        });
    };
    sync();
    const timer = setInterval(() => {
      tick(Date.now());
    }, 1000);
    const poll = setInterval(sync, 12000);
    return () => {
      closed = true;
      clearInterval(timer);
      clearInterval(poll);
    };
  }, [c, t, version, revision, config, flow]);
  function close() {
    open("");
  }
  async function run(input: Operation) {
    if (!status || t.oauth) return;
    const controller = new AbortController(),
      signal = controller.signal;
    const context = { item: t.item, environment: c.environmentFor(t.item) };
    const popup =
      !desktop && input.op === "get" && config?.grant !== grants[1]
        ? window.open("about:blank", "_blank")
        : null;
    if (popup) popup.opener = null;
    c.patch(t, { oauth: { controller, status } });
    let attempt = "",
      opened = false;
    // A browser navigation can outlive React. Cancel outstanding attempts
    // best-effort, with server expiry as fallback for crashes or large drafts.
    const abandon = () => {
      controller.abort();
      if (attempt)
        void fetch(c.base + "/oauth", {
          method: "POST",
          keepalive: true,
          headers: {
            "Content-Type": "application/json",
            "X-TGAM-User": platform.user,
          },
          body: JSON.stringify({ ...context, op: "cancel", attempt }),
        }).catch(() => undefined);
    };
    if (!desktop) window.addEventListener("pagehide", abandon);
    try {
      const call = (op: Operation) =>
        c.call<OAuthStatus>(
          "/oauth",
          { ...context, stamp: status.stamp, ...op, language: locale() },
          "POST",
          signal,
        );
      let s = await call(input);
      if (s.attempt) {
        attempt = s.attempt;
        if (popup && s.url) {
          popup.location.replace(s.url);
          opened = true;
        }
        c.patch(t, { oauth: { controller, status: s } });
        while (s.attempt) {
          await new Promise((resolve) => setTimeout(resolve, 650));
          signal.throwIfAborted();
          s = await call({ op: "poll", attempt });
        }
      }
      update(s);
    } catch (err) {
      if (!signal.aborted)
        problem(errorMessage(err), tr("Authorization failed"));
      if (attempt)
        void c
          .call("/oauth", { ...context, op: "cancel", attempt })
          .catch(() => undefined);
    } finally {
      window.removeEventListener("pagehide", abandon);
      if (popup && !opened) popup.close();
      c.patch(t, { oauth: undefined, oauthVersion: (t.oauthVersion ?? 0) + 1 });
    }
  }
  const busy = !!flow;
  const active = status?.acquired !== undefined;
  const remaining = status?.expires
    ? Math.ceil((status.expires - now) / 1000)
    : null;
  const callback = flow?.status?.callback ?? status?.callback;
  return (
    <div className="narrow oauth">
      <div className="oauth-line">
        <label>
          {tr("Configuration")}
          <select
            disabled={inherited || busy}
            value={id}
            onChange={(e) => {
              choose(e.target.value);
            }}
          >
            <option value="">{tr("Select a configuration")}</option>
            {c.library.oauth?.map((cfg) => (
              <option key={cfg.id} value={cfg.id}>
                {cfg.name}
              </option>
            ))}
          </select>
        </label>
        {!inherited && (
          <>
            <button
              disabled={!config || busy}
              onClick={() => {
                show(config);
              }}
            >
              {tr("Edit")}
            </button>
            <button
              disabled={busy}
              onClick={() => {
                show(blankOAuth());
              }}
            >
              {tr("+ New")}
            </button>
          </>
        )}
      </div>
      {edit && (
        <Configuration
          c={c}
          initial={edit}
          close={() => {
            show(undefined);
          }}
          choose={choose}
        />
      )}
      {config && (
        <>
          <p className="note">
            {labelText(config.grant)} · {desktop ? tr("Desktop") : tr("Server")}{" "}
            ·{" "}
            {c.library.entries.find((e) => e.id === c.environment)?.name ??
              tr("No environment")}
          </p>
          {callback && (
            <div className="oauth-line">
              <label>
                {tr("Callback URL")}
                <input readOnly value={callback} />
              </label>
              <button
                onClick={() => {
                  void copyText(callback);
                }}
              >
                {tr("Copy")}
              </button>
            </div>
          )}
          {status && (
            <>
              <p
                className={
                  active && remaining !== null && remaining <= 0
                    ? "warning"
                    : "oauth-state"
                }
              >
                {busy
                  ? tr("Authorization in progress…")
                  : status.changed
                    ? tr("Configuration changed")
                    : active
                      ? remaining === null
                        ? tr("Authorized · Expiry unknown")
                        : remaining <= 0
                          ? tr("Token expired")
                          : tr("Authorized · Expires in") +
                            " " +
                            (remaining >= 60
                              ? String(Math.floor(remaining / 60)) + "m "
                              : "") +
                            String(remaining % 60) +
                            "s"
                      : tr("No token acquired")}
              </p>
              {status.uncertain && (
                <p className="warning">
                  {tr(
                    "Refresh could not be confirmed. Get a replacement token before renewing again.",
                  )}
                </p>
              )}
              {status.scope && <p>{status.scope}</p>}
              {flow?.status?.code && (
                <p>
                  {tr("Device code") + " "}
                  <strong>{flow.status.code}</strong>{" "}
                  <button
                    className="mini"
                    onClick={() => {
                      const code = flow.status?.code ?? "";
                      void copyText(code);
                    }}
                  >
                    {tr("Copy code")}
                  </button>{" "}
                  · {flow.status.url}
                  {" " + tr("· Expires")}{" "}
                  {new Date(flow.status.expires ?? 0).toLocaleTimeString(
                    locale(),
                  )}
                </p>
              )}
              {flow?.status?.url && !desktop && (
                <button
                  onClick={() => {
                    window.open(
                      flow.status?.url,
                      "_blank",
                      "noopener,noreferrer",
                    );
                  }}
                >
                  {tr("Open authorization page")}
                </button>
              )}
              <div className="oauth-buttons">
                {busy ? (
                  <button
                    key="cancel-authorization"
                    onClick={() => {
                      flow.controller.abort();
                    }}
                  >
                    {tr("Cancel authorization")}
                  </button>
                ) : (
                  <>
                    <button
                      className="primary"
                      disabled={status.changed}
                      onClick={() => {
                        void run({ op: "get" });
                      }}
                    >
                      {active ? tr("Replace token") : tr("Get token")}
                    </button>
                    <button
                      disabled={!status.refreshable}
                      onClick={() => {
                        void run({ op: "refresh" });
                      }}
                    >
                      {tr("Refresh")}
                    </button>
                    <button
                      disabled={!active}
                      onClick={() => {
                        open("details");
                      }}
                    >
                      {tr("Details")}
                    </button>
                    {active && (
                      <button
                        onClick={() => {
                          open("remove");
                        }}
                      >
                        {tr("Remove")}
                      </button>
                    )}
                    {active && status.revoke && (
                      <button
                        onClick={() => {
                          open("revoke");
                        }}
                      >
                        {tr("Revoke")}
                      </button>
                    )}
                  </>
                )}
              </div>
              <label className="check">
                <input
                  type="checkbox"
                  disabled={busy || status.changed}
                  checked={status.auto}
                  onChange={(e) => {
                    void run({ op: "settings", auto: e.target.checked });
                  }}
                />
                {tr("Automatically refresh before sending")}
              </label>
              <button
                disabled={busy}
                onClick={() => {
                  open("personal");
                }}
              >
                {tr("Personal credentials")}
              </button>
              {panel === "personal" && (
                <PrivateSettings
                  key={status.stamp}
                  status={status}
                  close={close}
                  save={run}
                />
              )}
              {panel === "details" && active && (
                <Details
                  key={status.stamp + String(status.acquired)}
                  status={status}
                  close={close}
                  c={c}
                  t={t}
                />
              )}
              {(panel === "remove" || panel === "revoke") && (
                <Modal close={close}>
                  <p>
                    {panel === "remove"
                      ? tr(
                          "Remove this token here? It may remain valid at the provider.",
                        )
                      : tr("Ask the provider to revoke this authorization?")}
                  </p>
                  <footer>
                    <button onClick={close}>{tr("Cancel")}</button>
                    <button
                      onClick={() => {
                        void run({
                          op: panel === "remove" ? "remove" : "revoke",
                        });
                        close();
                      }}
                    >
                      {tr("Confirm")}
                    </button>
                  </footer>
                </Modal>
              )}
            </>
          )}
          <div role="alert">{notice(failure)}</div>
        </>
      )}
    </div>
  );
}
