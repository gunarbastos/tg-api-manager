import {
  notice,
  tr,
  labelText,
  locale,
  scriptLocale,
  formatMessage,
} from "./i18n";
import { invalid, problem, toast } from "./feedback";
import { useState, useEffect, type SubmitEvent } from "react";
import qr from "qrcode-generator";
import type {
  Directory,
  Security,
  Provider,
  ProviderConfig,
  Members,
  CodeResult,
  OidcStart,
} from "../../../common/api/accounts";
import { api, errorMessage } from "./api";
import { desktop, local, platform, prefix } from "./platform";
import { Modal } from "./controls";
import { build } from "../../../common/api/version";

export async function startProvider(key: string, link = false) {
  const attempt = await api<OidcStart>("/auth/start", {
    key,
    link,
    language: locale(),
  });
  if (!desktop) window.open(attempt.url, "_blank", "noopener,noreferrer");
  return attempt;
}
export function ProviderButton({
  p,
  start,
}: {
  p: Provider;
  start: () => void;
}) {
  return (
    <button
      type="button"
      style={{ backgroundColor: p.background, color: p.foreground }}
      onClick={start}
    >
      {p.icon && <img width={18} alt="" src={p.icon} />}
      {p.label}
    </button>
  );
}
const blank = {
  key: "",
  label: "",
  issuer: "",
  client: "",
  background: "#ffffff",
  foreground: "#1f1f1f",
  icon: "",
  enabled: false,
  callback: "",
};
function Providers({
  directory,
  send,
}: {
  directory: Directory;
  send: (input: object) => void;
}) {
  const [p, set] = useState<ProviderConfig>(blank);

  return (
    <section>
      <h2>{tr("Authentication providers")}</h2>
      <div className="actions">
        <button
          onClick={() => {
            set(blank);
          }}
        >
          {tr("New provider")}
        </button>
        <button
          onClick={() => {
            set({
              ...blank,
              key: "google",
              label: "Google",
              issuer: "https://accounts.google.com",
            });
          }}
        >
          {tr("Google preset")}
        </button>
        {directory.providers.map((x) => (
          <button
            key={x.key}
            onClick={() => {
              set(x);
            }}
          >
            {x.label} · {x.enabled ? tr("On") : tr("Off")}
          </button>
        ))}
      </div>
      <form
        key={p.callback}
        onSubmit={(e) => {
          e.preventDefault();
          const secret = new FormData(e.currentTarget).get("secret");
          e.currentTarget.reset();
          send({ ...p, action: "provider", secret });
        }}
      >
        {(["key", "label", "issuer", "client"] as const).map((k, i) => (
          <label key={k}>
            {
              [
                tr("Provider key"),
                tr("Display name"),
                tr("HTTPS issuer URL"),
                tr("Client ID"),
              ][i]
            }
            <input
              required
              readOnly={!!p.callback && k !== "label"}
              value={p[k]}
              onChange={(e) => {
                set({ ...p, [k]: e.target.value });
              }}
            />
          </label>
        ))}
        <label>
          {tr("Client secret") + " "}
          {p.callback && tr("· leave empty to keep")}
          <input
            name="secret"
            required={!p.callback}
            type="password"
            autoComplete="new-password"
          />
        </label>
        <p>{tr("Register this callback URL")}</p>
        <code>
          {directory.base}/api/auth/oidc/{p.key || "KEY"}/callback
        </code>
        <label>
          {tr("Icon · PNG up to 48 KiB")}
          <input
            type="file"
            accept="image/png"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              if (!file) return;
              if (file.type !== "image/png" || file.size > 49152) {
                invalid(tr("Select a PNG up to 48 KiB."), 'input[type="file"]');
                return;
              }
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === "string") {
                  const icon = reader.result;
                  set((old) => ({ ...old, icon }));
                }
              };
              reader.readAsDataURL(file);
            }}
          />
        </label>

        <div className="actions">
          {p.icon && (
            <button
              type="button"
              onClick={() => {
                set({ ...p, icon: "" });
              }}
            >
              {tr("Remove icon")}
            </button>
          )}
          {(["foreground", "background"] as const).map((k) => (
            <label key={k}>
              {labelText(k)}
              <input
                type="color"
                value={p[k]}
                onChange={(e) => {
                  set({ ...p, [k]: e.target.value });
                }}
              />
            </label>
          ))}
          <ProviderButton p={p} start={() => undefined} />
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={p.enabled}
            onChange={(e) => {
              set({ ...p, enabled: e.target.checked });
            }}
          />
          {tr("Enabled")}
        </label>
        <div className="actions">
          <button className="primary">{tr("Save provider")}</button>
          {p.callback && (
            <button
              type="button"
              onClick={() => {
                if (
                  confirm(
                    formatMessage("Remove {name} and all linked identities?", {
                      name: p.label,
                    }),
                  )
                ) {
                  send({ key: p.key, action: "provider", remove: true });
                  set(blank);
                }
              }}
            >
              {tr("Remove")}
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
export function Access({
  mode,
  workspace,
  close,
}: {
  mode: string;
  workspace: string;
  close: () => void;
}) {
  const [info, show] = useState<Security>(),
    [directory, list] = useState<Directory>(),
    [members, people] = useState<Members>();
  const [note, report] = useState(""),
    [busy, wait] = useState(false);
  const [attempt, started] = useState<OidcStart>();
  const [pair, scan] = useState<{ secret: string; uri: string }>();
  const [password, pass] = useState(""),
    [code, enter] = useState("");
  const [tab, select] = useState(mode);
  function run(work: () => Promise<void>) {
    wait(true);

    report("");
    void work()
      .catch((e: unknown) => {
        problem(errorMessage(e));
      })
      .finally(() => {
        wait(false);
      });
  }
  useEffect(() => {
    void api<Security>("/account", {})
      .then(show)
      .catch((e: unknown) => {
        problem(errorMessage(e));
      });
  }, []);
  function send(body: object) {
    run(async () => {
      const r = await api<Partial<CodeResult>>("/admin", body);
      list(await api<Directory>("/admin", {}));
      report(
        r.url ? "Private one-time link · valid for 30 minutes\n" + r.url : "",
      );
    });
  }
  function manage(body: object) {
    run(async () => {
      people(
        await api<Members>("/account", {
          action: "members",
          workspace,
          ...body,
        }),
      );
    });
  }
  function security(action: string, extra?: object) {
    run(async () => {
      const r = await api<{
        codes?: string[];
        code?: string;
        secret: string;
        uri: string;
      }>("/account", { password, code, action, ...extra });
      if (r.uri) scan(r);
      else {
        scan(undefined);
        pass("");
      }
      enter("");
      show(await api<Security>("/account", {}));
      if (r.codes || r.code)
        report("One-time codes\n" + (r.codes?.join("\n") ?? r.code ?? ""));
    });
  }
  function backup(restore: boolean) {
    if (
      restore &&
      !confirm(
        tr(
          "Replace matching local records with this backup and reload TGAM? Unsaved edits may be lost.",
        ),
      )
    )
      return;
    run(async () => {
      if (
        await local<boolean>(restore ? "import-backup" : "backup", password)
      ) {
        if (restore) window.location.reload();
        else toast(tr("Backup saved."));
      }
      pass("");
    });
  }
  function add(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    send({ action: "create", ...data });
  }
  return (
    <Modal close={close}>
      <div className="access">
        <div className="line">
          <h1>{labelText(tab)}</h1>
          <button onClick={close}>{tr("Close")}</button>
        </div>
        <div className="actions">
          {[
            "Account security",
            ...(info?.administrator ? ["Administration"] : []),
            ...(desktop ? ["Backup"] : []),
            "About TGAM",
          ].map((x) => (
            <button
              key={x}
              disabled={busy}
              aria-pressed={tab === x}
              onClick={() => {
                select(x);
                report("");

                pass("");
                enter("");
                scan(undefined);
                started(undefined);
                if (x === "Administration")
                  run(async () => {
                    list(await api<Directory>("/admin", {}));
                  });
              }}
            >
              {labelText(x)}
            </button>
          ))}
        </div>

        {note && (
          <Modal
            close={() => {
              report("");
            }}
          >
            <h2>{tr("Shown once")}</h2>
            <pre>{notice(note)}</pre>
            <footer>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  report("");
                }}
              >
                {tr("Done")}
              </button>
            </footer>
          </Modal>
        )}
        <fieldset disabled={busy}>
          {tab === "About TGAM" && (
            <>
              <h2>
                {tr("TG API Manager ·") + " "}
                {build.version}
              </h2>
              <p>
                {build.variant} · {build.revision}
              </p>
              <p>
                {tr("Server") + " "}
                {platform.version}{" "}
                {desktop &&
                  " " +
                    tr("· MCP companion") +
                    " " +
                    build.version +
                    " " +
                    tr("(packaged)")}
              </p>
              <div className="actions">
                {["Release notes", "Licenses", "Scripting reference"].map(
                  (label, i) => (
                    <button
                      key={label}
                      onClick={() =>
                        window.dispatchEvent(
                          new CustomEvent("tgam-help", {
                            detail: ["release", "licenses", ""][i] ?? "",
                          }),
                        )
                      }
                    >
                      {labelText(label)}
                    </button>
                  ),
                )}
              </div>
            </>
          )}
          {tab === "Backup" && (
            <>
              <details>
                <summary>{tr("Backup contents")}</summary>
                <p>
                  {tr(
                    "Encrypted backup for this installation URL and account. Includes local authorizations, history, saved file bindings and recovery data. Original files, sessions and MCP registration are excluded.",
                  )}
                </p>
              </details>
              <label>
                {tr("Backup password · at least 15 characters")}
                <input
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => {
                    pass(e.target.value);
                  }}
                />
              </label>
              <div className="actions">
                <button
                  onClick={() => {
                    backup(false);
                  }}
                >
                  {tr("Create encrypted backup")}
                </button>
                <button
                  onClick={() => {
                    backup(true);
                  }}
                >
                  {tr("Restore from file")}
                </button>
              </div>
            </>
          )}
          {tab === "Members" && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  manage({
                    add: new FormData(e.currentTarget).get("username"),
                  });
                }}
              >
                <label>
                  {tr("Existing username")}
                  <input name="username" required />
                </label>
                <button>{tr("Add member")}</button>
              </form>
              {!members && (
                <button
                  onClick={() => {
                    manage({});
                  }}
                >
                  {tr("List members")}
                </button>
              )}
              {members?.members.map((u) => (
                <div className="line" key={u.id}>
                  {u.displayName} · @{u.username}
                  {u.id !== platform.user && (
                    <button
                      onClick={() => {
                        if (
                          confirm(
                            formatMessage(
                              "Remove @{name} and delete their private workspace overrides, TLS settings and web grants?",
                              { name: u.username },
                            ),
                          )
                        )
                          manage({ remove: u.id });
                      }}
                    >
                      {tr("Remove")}
                    </button>
                  )}
                </div>
              ))}
            </>
          )}
          {tab === "Administration" && directory && (
            <>
              <form onSubmit={add}>
                <div className="actions">
                  <label>
                    {tr("Username")}
                    <input name="username" maxLength={64} required />
                  </label>
                  <label>
                    {tr("Display name")}
                    <input name="displayName" maxLength={100} required />
                  </label>
                  <button className="primary">{tr("Create account")}</button>
                </div>
              </form>
              {directory.users.map((user) => (
                <section key={user.id}>
                  <strong>
                    {user.displayName} · @{user.username}
                  </strong>{" "}
                  · {user.administrator ? tr("Administrator") : tr("User")} ·{" "}
                  {!user.enabled
                    ? tr("Disabled")
                    : user.activated
                      ? tr("Active")
                      : tr("Invited")}
                  {user.id !== platform.user && (
                    <div className="actions">
                      {[
                        user.enabled ? "disable" : "enable",
                        ...(user.enabled ? ["reset"] : []),
                        ...(user.enabled && user.activated
                          ? [user.administrator ? "demote" : "promote"]
                          : []),
                        ...(user.factor ? ["clearFactor"] : []),
                      ].map((action) => {
                        const label =
                          action === "reset"
                            ? user.activated
                              ? "Password reset link"
                              : "New activation link"
                            : action === "clearFactor"
                              ? "Clear 2FA"
                              : action;
                        return (
                          <button
                            key={action}
                            onClick={() => {
                              if (
                                confirm(
                                  labelText(label) +
                                    " · @" +
                                    user.username +
                                    "?",
                                )
                              )
                                send({ id: user.id, action });
                            }}
                          >
                            {labelText(label)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              ))}
              <Providers directory={directory} send={send} />
            </>
          )}
          {tab === "Account security" && info && (
            <>
              <h2>
                {info.factor
                  ? tr("Two-factor authentication enabled")
                  : tr("Protect your account")}
              </h2>
              <label>
                {tr("Current password")}
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    pass(e.target.value);
                  }}
                />
              </label>
              {pair && (
                <>
                  <img alt={tr("Authenticator setup")} src={image(pair.uri)} />
                  <code>{pair.secret}</code>
                </>
              )}
              {(pair || info.factor) && (
                <label>
                  {tr("Authenticator code") + " "}
                  {info.factor && tr("or backup code")}
                  <input
                    autoComplete="one-time-code"
                    value={code}
                    onChange={(e) => {
                      enter(e.target.value);
                    }}
                  />
                </label>
              )}
              <div className="actions">
                {info.factor ? (
                  <>
                    <button
                      onClick={() => {
                        security("regenerate");
                      }}
                    >
                      {formatMessage("Replace backup codes ({count} left)", {
                        count: info.remaining,
                      })}
                    </button>
                    <button
                      onClick={() => {
                        if (confirm(tr("Turn off two-factor authentication?")))
                          security("disable");
                      }}
                    >
                      {tr("Disable 2FA")}
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => {
                      security(pair ? "enable" : "begin");
                    }}
                  >
                    {pair ? tr("Verify and enable") : tr("Enable 2FA")}
                  </button>
                )}
                <button
                  onClick={() => {
                    security("recovery");
                  }}
                >
                  {tr("New password recovery code")}
                </button>
              </div>
              {info.providers.length > 0 && (
                <h2>{tr("Connected identities")}</h2>
              )}
              {info.providers.map((p) =>
                info.linked.includes(p.key) ? (
                  <button
                    key={p.key}
                    onClick={() => {
                      security("unlink", { key: p.key });
                    }}
                  >
                    {tr("Unlink") + " "}
                    {p.label}
                  </button>
                ) : (
                  <button
                    key={p.key}
                    onClick={() => {
                      run(async () => {
                        started(await startProvider(p.key, true));
                      });
                    }}
                  >
                    {tr("Link") + " "}
                    {p.label}
                  </button>
                ),
              )}
              {attempt && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const value = new FormData(e.currentTarget).get("finish");
                    run(async () => {
                      await api("/auth/finish", {
                        receipt: attempt.receipt,
                        code: value,
                      });
                      started(undefined);
                      show(await api<Security>("/account", {}));
                    });
                  }}
                >
                  {!desktop && (
                    <a href={attempt.url} target="_blank" rel="noreferrer">
                      {tr("Open provider")}
                    </a>
                  )}
                  <label>
                    {tr("Enter the code from your browser")}
                    <input name="finish" required />
                  </label>
                  <button>{tr("Confirm link")}</button>
                </form>
              )}
            </>
          )}
        </fieldset>
      </div>
    </Modal>
  );
}
function image(uri: string) {
  const matrix = qr(0, "M");
  matrix.addData(uri);
  matrix.make();
  return matrix.createDataURL(4, 16);
}
export function Help() {
  const [link, open] = useState("");
  useEffect(() => {
    function help(e: Event) {
      const path = (e as CustomEvent<string>).detail || "";
      const lang = ["release", "licenses"].includes(path)
        ? locale()
        : scriptLocale();
      const section = path.includes("headers")
        ? "headers"
        : path.includes("response")
          ? "response"
          : path.includes("body")
            ? "body"
            : path.includes("request")
              ? "request"
              : path.includes("test")
                ? "tests"
                : "";
      open(
        prefix +
          "/docs/" +
          lang +
          "/" +
          (["release", "licenses"].includes(path)
            ? path + ".html"
            : "scripting.html#" + section),
      );
    }
    window.addEventListener("tgam-help", help);
    return () => {
      window.removeEventListener("tgam-help", help);
    };
  }, []);
  return link ? (
    <Modal
      close={() => {
        open("");
      }}
    >
      <button
        onClick={() => {
          open("");
        }}
      >
        {tr("Close help")}
      </button>
      <iframe
        className="reference"
        title={tr("TGAM documentation")}
        src={link}
      />
    </Modal>
  ) : null;
}
