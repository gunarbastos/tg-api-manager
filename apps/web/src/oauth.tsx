import { useEffect, useState } from "react";
import {
  blankOAuth,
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
      <h3>Familiar destinations · OAuth 2.0</h3>
      {t.item.kind === "folder" && (
        <label className="check">
          <input
            type="checkbox"
            checked={!settings.familiar}
            onChange={(e) => {
              update(e.target.checked ? undefined : []);
            }}
          />
          Inherit from parent
        </label>
      )}
      {(settings.familiar || t.item.kind === "collection") && (
        <>
          <label>
            API origins, one per line
            <textarea
              rows={3}
              placeholder="https://api.example.com"
              value={settings.familiar?.join("\n") ?? ""}
              onChange={(e) => {
                update(e.target.value.split("\n"));
              }}
            />
          </label>
          <p className="note">
            Shared with this workspace. Warn before sending OAuth tokens
            elsewhere. An empty list disables these warnings. Save to apply.
          </p>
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
  const [error, report] = useState("");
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
        {label}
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
      report(errorMessage(err));
    } finally {
      wait(false);
    }
  }
  const [deleting, confirm] = useState(false);
  return (
    <Modal close={close}>
      <div className="oauth">
        <h2>{initial.id ? "Edit" : "New"} OAuth configuration</h2>
        <p className="note">
          Shared with workspace members. Enter secrets only under Personal
          credentials after saving.
        </p>
        {input("name", "Name")}
        <label>
          Grant type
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
              <option key={g}>{g}</option>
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
                {title} client ID
                <input
                  value={r.client}
                  onChange={(e) => {
                    patch({ [key]: { ...r, client: e.target.value } });
                  }}
                />
              </label>
              <label>
                {title} authentication
                <select
                  value={r.auth}
                  onChange={(e) => {
                    patch({ [key]: { ...r, auth: e.target.value } });
                  }}
                >
                  {clientMethods
                    .filter((m) => m !== "none" || draft.grant !== grants[1])
                    .map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                </select>
              </label>
            </div>
          );
        })}
        {input("scope", "Scopes", "Space separated")}
        <details>
          <summary>Advanced settings</summary>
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
                Desktop callback port (0 for automatic)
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
            <details key={k}>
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
        <div role="alert">{error}</div>
        <footer>
          {initial.id && (
            <button
              disabled={busy}
              onClick={() => {
                if (deleting) void save(true);
                else confirm(true);
              }}
            >
              {deleting ? "Confirm deletion" : "Delete"}
            </button>
          )}
          <button disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              void save();
            }}
          >
            Save configuration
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
    { item: t.item, environment: c.environmentFor(t.item), ...input },
    "POST",
    signal,
  );
}
function PrivateSettings({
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
  return (
    <Modal close={close}>
      <div className="oauth">
        <h2>Personal credentials · {desktop ? "Desktop" : "Server"}</h2>
        <p>Client ID · {status.client}</p>
        <p>Token endpoint · {status.token}</p>
        {status.authorization && <p>Authorization · {status.authorization}</p>}
        {status.device && <p>Device endpoint · {status.device}</p>}
        {status.revoke && <p>Revocation · {status.revoke}</p>}
        <label>
          Client secret
          <input
            autoComplete="new-password"
            type="password"
            disabled={clear}
            value={secret}
            placeholder={
              status.hasSecret
                ? "Leave blank to keep current secret"
                : "Optional for public clients"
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
            Remove saved secret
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
          Verify OAuth endpoint certificates
        </label>
        <label className="check">
          <input
            checked={allowHttp}
            type="checkbox"
            onChange={(e) => {
              allow(e.target.checked);
            }}
          />
          Allow HTTP for development
        </label>
        <p className="warning">
          {(!verify || allowHttp) &&
            "Insecure connections can expose credentials and tokens."}
        </p>
        <p className="note">
          Changes to credentials or trust settings clear this authorization. The
          browser controls certificate checks on consent pages.
        </p>
        <footer>
          <button onClick={close}>Cancel</button>
          <button
            className="primary"
            onClick={() => {
              close();
              void save({
                op: "settings",
                verify,
                allowHttp,
                ...(clear || secret ? { secret: clear ? "" : secret } : {}),
              });
            }}
          >
            Save privately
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
  const [value, reveal] = useState(""),
    [error, report] = useState("");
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
        report("Copied to clipboard.");
      } else reveal(token);
    } catch {
      report("Could not access or copy the token.");
    }
  }
  return (
    <Modal close={close}>
      <div className="oauth">
        <h2>Bearer token</h2>
        <p>Client · {status.client}</p>
        <p>Acquired · {new Date(status.acquired ?? 0).toLocaleString()}</p>
        <p>
          Expires ·{" "}
          {status.expires
            ? new Date(status.expires).toLocaleString()
            : "Unknown"}
        </p>
        <p>Scopes · {status.scope || "Unspecified"}</p>
        <p>Renewal · {status.refreshable ? "Available" : "Unavailable"}</p>
        <p className="warning">
          Anyone with this token may access your API. Clipboard managers may
          retain copies.
        </p>
        <textarea
          readOnly
          rows={3}
          aria-label="Access token"
          value={value || "••••••••"}
        />
        <div role="alert">{error}</div>
        <footer>
          <button
            onClick={() => {
              if (value) reveal("");
              else void read(false);
            }}
          >
            {value ? "Hide" : "Reveal"}
          </button>
          <button
            onClick={() => {
              void read(true);
            }}
          >
            Copy token
          </button>
          <button onClick={close}>Close</button>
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
  const [copied, copy] = useState("");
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
    c.patch(t, { oauth: { controller, status }, oauthMessage: "" });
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
          { ...context, stamp: status.stamp, ...op },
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
      c.patch(t, {
        oauthMessage: signal.aborted
          ? "Authorization cancelled."
          : errorMessage(err),
      });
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
          Configuration
          <select
            disabled={inherited || busy}
            value={id}
            onChange={(e) => {
              choose(e.target.value);
            }}
          >
            <option value="">Select a configuration</option>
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
              Edit
            </button>
            <button
              disabled={busy}
              onClick={() => {
                show(blankOAuth());
              }}
            >
              + New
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
            {config.grant} · {desktop ? "Desktop" : "Server"} ·{" "}
            {c.library.entries.find((e) => e.id === c.environment)?.name ??
              "No environment"}
          </p>
          {callback && (
            <div className="oauth-line">
              <label>
                Callback URL
                <input readOnly value={callback} />
              </label>
              <button
                onClick={() => {
                  void navigator.clipboard
                    .writeText(callback)
                    .then(() => {
                      copy(callback);
                    })
                    .catch(() => {
                      report("Select and copy the callback URL manually.");
                    });
                }}
              >
                {copied === callback ? "Copied" : "Copy"}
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
                  ? "Authorization in progress…"
                  : status.changed
                    ? "Configuration changed. Review personal credentials."
                    : active
                      ? remaining === null
                        ? "Authorized · Expiry unknown"
                        : remaining <= 0
                          ? "Token expired · Manual Send is available"
                          : "Authorized · Expires in " +
                            (remaining >= 60
                              ? String(Math.floor(remaining / 60)) + "m "
                              : "") +
                            String(remaining % 60) +
                            "s"
                      : "No token acquired"}
              </p>
              {status.uncertain && (
                <p className="warning">
                  Refresh could not be confirmed. Get a replacement token before
                  renewing again.
                </p>
              )}
              {status.scope && <p>{status.scope}</p>}
              {(!status.verify || status.allowHttp) && (
                <p className="warning">
                  {!status.verify && "OAuth TLS checks disabled. "}
                  {status.allowHttp && "HTTP allowed for development."}
                </p>
              )}
              {flow?.status?.code && (
                <p>
                  Device code <strong>{flow.status.code}</strong>{" "}
                  <button
                    className="mini"
                    onClick={() => {
                      const code = flow.status?.code ?? "";
                      void navigator.clipboard
                        .writeText(code)
                        .then(() => {
                          copy(code);
                        })
                        .catch(() => {
                          report("Select the code to copy it manually.");
                        });
                    }}
                  >
                    {copied === flow.status.code ? "Copied" : "Copy code"}
                  </button>{" "}
                  · {flow.status.url} · Expires{" "}
                  {new Date(flow.status.expires ?? 0).toLocaleTimeString()}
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
                  Open authorization page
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
                    Cancel authorization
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
                      {active ? "Replace token" : "Get token"}
                    </button>
                    <button
                      disabled={!status.refreshable}
                      onClick={() => {
                        void run({ op: "refresh" });
                      }}
                    >
                      Refresh
                    </button>
                    <button
                      disabled={!active}
                      onClick={() => {
                        open("details");
                      }}
                    >
                      Details
                    </button>
                    {active && (
                      <button
                        onClick={() => {
                          open("remove");
                        }}
                      >
                        Remove
                      </button>
                    )}
                    {active && status.revoke && (
                      <button
                        onClick={() => {
                          open("revoke");
                        }}
                      >
                        Revoke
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
                Automatically refresh before sending
              </label>
              <button
                disabled={busy}
                onClick={() => {
                  open("personal");
                }}
              >
                Personal credentials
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
                      ? "Remove this token here? It may remain valid at the provider."
                      : "Ask the provider to revoke this authorization?"}
                  </p>
                  <footer>
                    <button onClick={close}>Cancel</button>
                    <button
                      onClick={() => {
                        void run({
                          op: panel === "remove" ? "remove" : "revoke",
                        });
                        close();
                      }}
                    >
                      Confirm
                    </button>
                  </footer>
                </Modal>
              )}
            </>
          )}
          <div role="alert">{failure || t.oauthMessage}</div>
        </>
      )}
    </div>
  );
}
