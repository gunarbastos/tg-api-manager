import { blankProvider, type AdminEditor } from "./admin-draft";
import { Administration, type AdminCategory } from "./Administration";
import {
  canAssign,
  assignedRoles,
  operations,
} from "../../../common/api/workspaces";
import {
  notice,
  tr,
  labelText,
  locale,
  scriptLocale,
  formatMessage,
} from "./i18n";
import { invalid, problem, toast } from "./feedback";
import { useState, useEffect, useId } from "react";
import qr from "qrcode-generator";
import type {
  Directory,
  Security,
  Provider,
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
function Providers({ draft }: { draft: AdminEditor }) {
  const { directory, providers, selected, update, editProvider: set } = draft;
  const p = providers[selected] ?? blankProvider;
  function preset(key: "github" | "google") {
    const index = providers.findIndex((x) => x.key === key);
    if (index >= 0) {
      update({ selected: index });
      return;
    }
    const github = key === "github";
    update({
      providers: [
        ...providers,
        {
          ...blankProvider,
          key,
          github,
          label: github ? "GitHub" : "Google",
          issuer: github ? "https://github.com" : "https://accounts.google.com",
        },
      ],
      selected: providers.length,
    });
  }
  return (
    <>
      <div className="actions">
        <button
          type="button"
          onClick={() => {
            update({ selected: -1 });
          }}
        >
          {tr("New provider")}
        </button>
        <button
          type="button"
          onClick={() => {
            preset("google");
          }}
        >
          {tr("Google preset")}
        </button>
        <button
          type="button"
          onClick={() => {
            preset("github");
          }}
        >
          {tr("GitHub preset")}
        </button>
        {providers.map((x, i) => (
          <button
            type="button"
            key={i}
            aria-pressed={selected === i}
            onClick={() => {
              update({ selected: i });
            }}
          >
            {x.label || x.key || tr("New provider")} ·{" "}
            {x.enabled ? tr("On") : tr("Off")}
          </button>
        ))}
      </div>
      <div className="provider-fields">
        <label className="setting-row">
          {tr("Provider type")}
          <select
            disabled={!!p.callback}
            value={p.github ? "github" : "oidc"}
            onChange={(e) => {
              const github = e.target.value === "github";
              set({ ...p, github, issuer: github ? "https://github.com" : "" });
            }}
          >
            <option value="oidc">{"OpenID Connect"}</option>
            <option value="github">{"GitHub OAuth"}</option>
          </select>
        </label>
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
              name={k}
              readOnly={
                (!!p.callback && k !== "label") || (p.github && k === "issuer")
              }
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
            value={p.secret}
            onChange={(e) => {
              set({ ...p, secret: e.target.value });
            }}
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
              e.currentTarget.value = "";
              update({ readingIcon: true });
              const reader = new FileReader();
              reader.onloadend = () => {
                update({ readingIcon: false });
              };
              reader.onerror = () => {
                problem(tr("Select a PNG up to 48 KiB."));
              };
              reader.onload = () => {
                if (typeof reader.result === "string") {
                  const icon = reader.result;
                  set({ ...p, icon });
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
          <label className="check">
            <input
              type="checkbox"
              checked={p.registration}
              onChange={(e) => {
                set({ ...p, registration: e.target.checked });
              }}
            />
            {tr("Allow registration through this provider")}
          </label>
          {selected >= 0 && (
            <button
              type="button"
              onClick={() => {
                if (
                  !p.callback ||
                  confirm(
                    formatMessage("Remove {name} and all linked identities?", {
                      name: p.label,
                    }),
                  )
                ) {
                  update({
                    providers: providers.filter((_, i) => i !== selected),
                    selected: -1,
                  });
                }
              }}
            >
              {tr("Remove")}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
export type AccessTab =
  "Account security" | "Backup" | "Members" | "About TGAM";
export function Access({
  tab,
  refreshWorkspaces,
  workspace,
  info,
  show,
}: {
  tab: AccessTab | { pages: AdminCategory[]; draft: AdminEditor };
  refreshWorkspaces: () => Promise<void>;
  workspace: string;
  info: Security | undefined;
  show: (value: Security) => void;
}) {
  const [members, people] = useState<Members>();
  const [note, report] = useState(""),
    [busy, wait] = useState(false);
  const [attempt, started] = useState<OidcStart>();
  const [pair, scan] = useState<{ secret: string; uri: string }>();
  const [password, pass] = useState(""),
    [code, enter] = useState("");

  useEffect(() => {
    if (tab === "Members")
      void api<Members>("/account", { action: "members", workspace })
        .then(people)
        .catch((e: unknown) => {
          problem(errorMessage(e));
        });
  }, [tab, workspace]);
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
  const draft = typeof tab === "object" ? tab.draft : undefined;
  function send(body: object, done?: () => void) {
    run(async () => {
      const r = await api<Partial<CodeResult>>("/admin", body);
      if (!("action" in body && body.action === "testEmail")) {
        const { users, workspaces } = await api<Directory>("/admin", {});
        if (draft)
          draft.update({
            directory: { ...draft.directory, users, workspaces },
          });
      }
      done?.();
      if (
        "action" in body &&
        (body.action === "workspace" || body.action === "edit")
      )
        await refreshWorkspaces();
      if ("action" in body && body.action === "testEmail")
        toast(tr("Test email sent."));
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
      if ("add" in body) pickMember("");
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
  const [memberName, pickMember] = useState("");
  const candidate = members?.candidates?.find(
    (u) => u.username.toLowerCase() === memberName.trim().toLowerCase(),
  );
  const [categories, selectCategories] = useState({
    history: true,
    oauth: true,
    settings: true,
    files: true,
    drafts: true,
    other: true,
  });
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
        await local<boolean>(restore ? "import-backup" : "backup", {
          password,
          categories,
        })
      ) {
        if (restore) window.location.reload();
        else toast(tr("Backup saved."));
      }
      pass("");
    });
  }
  return (
    <div className="access">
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
      <fieldset disabled={busy || draft?.readingIcon}>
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
            {(
              [
                ["history", "History"],
                ["oauth", "Authorizations"],
                ["settings", "Settings"],
                ["files", "File bindings"],
                ["drafts", "Drafts"],
                ["other", "Other records"],
              ] as const
            ).map(([k, label]) => (
              <label className="check" key={k}>
                <input
                  type="checkbox"
                  checked={categories[k]}
                  onChange={(e) => {
                    selectCategories({
                      ...categories,
                      [k]: e.target.checked,
                    });
                  }}
                />
                {tr(label)}
              </label>
            ))}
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
            <p>{tr("Membership and permission changes apply immediately.")}</p>
            <form
              className="member-add"
              onSubmit={(e) => {
                e.preventDefault();
                manage({
                  add: memberName,
                  candidate: candidate?.id,
                  role: new FormData(e.currentTarget).get("role"),
                });
              }}
            >
              {members?.candidates ? (
                <MemberPicker
                  choices={members.candidates}
                  name={memberName}
                  pick={pickMember}
                />
              ) : (
                <label>
                  {tr("Existing username")}
                  <input
                    required
                    name="username"
                    value={memberName}
                    onChange={(e) => {
                      pickMember(e.target.value);
                    }}
                  />
                </label>
              )}
              <label>
                {tr("Role")}
                <select
                  name="role"
                  aria-label={tr("Role")}
                  defaultValue="member"
                >
                  {assignedRoles
                    .filter((r) => canAssign(members?.role ?? "manager", r))
                    .map((r) => (
                      <option value={r} key={r}>
                        {labelText(r)}
                      </option>
                    ))}
                </select>
              </label>
              <button
                disabled={
                  !members ||
                  !memberName.trim() ||
                  (!!members.candidates && !candidate?.active)
                }
              >
                {tr("Add member")}
              </button>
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
            {members?.role === "owner" && (
              <details>
                <summary>{tr("Shared Secure variables")}</summary>
                <table className="secure-permissions">
                  <thead>
                    <tr>
                      <th>{tr("Role")}</th>
                      {operations.map((x) => (
                        <th key={x}>{labelText(x)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {assignedRoles.map((role) => (
                      <tr key={role}>
                        <th>{labelText(role)}</th>
                        {operations.map((permission) => (
                          <td key={permission}>
                            <input
                              type="checkbox"
                              aria-label={
                                labelText(role) + " · " + labelText(permission)
                              }
                              checked={members.permissions[role].includes(
                                permission,
                              )}
                              onChange={(e) => {
                                manage({
                                  role,
                                  permission,
                                  enabled: e.target.checked,
                                });
                              }}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            )}
            {members?.members.map((u) => (
              <div className="line member" key={u.id}>
                <span>
                  {u.displayName} · @{u.username}
                </span>
                {canAssign(members.role, u.role) ? (
                  <select
                    aria-label={tr("Role") + " · " + u.username}
                    value={u.role}
                    onChange={(e) => {
                      manage({ assign: u.id, role: e.target.value });
                    }}
                  >
                    {assignedRoles
                      .filter((r) => canAssign(members.role, r))
                      .map((r) => (
                        <option key={r} value={r}>
                          {labelText(r)}
                        </option>
                      ))}
                  </select>
                ) : (
                  labelText(u.role)
                )}
                {canAssign(members.role, u.role) && (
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
        {typeof tab === "object" && draft && (
          <Administration
            pages={tab.pages}
            draft={draft}
            directory={draft.directory}
            send={send}
            providers={<Providers draft={draft} />}
            service={
              <div className="service-policy">
                {(
                  [
                    ["hours", "Session (h)"],
                    ["rememberHours", "Remembered session (h)"],
                    ["rotate", "Rotate at (MiB)"],
                    ["days", "Retention (days)"],
                    ["total", "Total (MiB)"],
                  ] as const
                ).map(([k, label]) => (
                  <label key={k}>
                    {tr(label)}
                    <input
                      name={k}
                      type="number"
                      min="1"
                      max="87600"
                      value={draft.policy[k]}
                      onChange={(e) => {
                        draft.update({
                          policy: { ...draft.policy, [k]: +e.target.value },
                        });
                      }}
                    />
                  </label>
                ))}
                {(
                  [
                    ["remember", "Remember me"],
                    ["managed", "Managed log files"],
                  ] as const
                ).map(([k, label]) => (
                  <label className="check" key={k}>
                    <input
                      type="checkbox"
                      checked={draft.policy[k]}
                      onChange={(e) => {
                        draft.update({
                          policy: {
                            ...draft.policy,
                            [k]: e.target.checked,
                          },
                        });
                      }}
                    />
                    {tr(label)}
                  </label>
                ))}
                <label>
                  {tr("Logging")}
                  <select
                    value={draft.policy.logging}
                    onChange={(e) => {
                      draft.update({
                        policy: {
                          ...draft.policy,
                          logging: e.target.value,
                        },
                      });
                    }}
                  >
                    {(
                      ["Off", "Errors", "Metadata", "Diagnostics"] as const
                    ).map((v) => (
                      <option key={v} value={v.toLowerCase()}>
                        {tr(v)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            }
          />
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
            {info.providers.length > 0 && <h2>{tr("Connected identities")}</h2>}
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

function MemberPicker({
  choices,
  name,
  pick,
}: {
  choices: NonNullable<Members["candidates"]>;
  name: string;
  pick: (value: string) => void;
}) {
  const [open, toggle] = useState(false),
    [index, highlight] = useState(0);
  const list = useId();
  const matches = choices
    .filter((u) =>
      [u.username, u.displayName, u.email]
        .join(" ")
        .toLowerCase()
        .includes(name.trim().toLowerCase()),
    )
    .slice(0, 50);
  function select(user: string) {
    pick(user);
    toggle(false);
  }
  return (
    <div className="member-picker">
      <label>
        {tr("Account")}
        <input
          role="combobox"
          aria-controls={list}
          aria-expanded={open}
          aria-autocomplete="list"
          aria-activedescendant={
            open && matches[index] ? list + "-" + String(index) : undefined
          }
          value={name}
          name="username"
          placeholder={tr("Username, display name or email")}
          autoComplete="off"
          required
          onFocus={() => {
            toggle(true);
            highlight(0);
          }}
          onChange={(e) => {
            pick(e.target.value);
            toggle(true);
            highlight(0);
          }}
          onBlur={() => {
            toggle(false);
          }}
          onKeyDown={(e) => {
            if (open && e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              toggle(false);
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              toggle(true);
              const next = Math.max(
                0,
                Math.min(
                  index + (e.key === "ArrowDown" ? 1 : -1),
                  matches.length - 1,
                ),
              );
              highlight(next);
              document
                .getElementById(list + "-" + String(next))
                ?.scrollIntoView({ block: "nearest" });
            }
            if (open && e.key === "Enter" && matches[index]?.active) {
              e.preventDefault();
              select(matches[index].username);
            }
          }}
        />
      </label>
      {open && (
        <div role="listbox" id={list}>
          {!matches.length && <small>{tr("No matching accounts")}</small>}
          {matches.map((u, i) => (
            <button
              key={u.id}
              type="button"
              id={list + "-" + String(i)}
              role="option"
              disabled={!u.active}
              aria-selected={index === i}
              tabIndex={-1}
              onMouseDown={(e) => {
                e.preventDefault();
              }}
              onClick={() => {
                select(u.username);
              }}
            >
              {u.displayName} · @{u.username}
              {u.email && <small>{u.email}</small>}
              {!u.active && (
                <small>{tr("Pending activation or approval")}</small>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
