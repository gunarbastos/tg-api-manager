import type { AdminEditor } from "./admin-draft";
import { useState, type ReactNode } from "react";
import {
  smtpDefaults,
  type Account,
  type Directory,
  type ManagedWorkspace,
  type Registration,
} from "../../../common/api/accounts";
import { assignedRoles } from "../../../common/api/workspaces";
import { labelText, tr, formatMessage } from "./i18n";
import { platform } from "./platform";

type Send = (body: object, done?: () => void) => void;
type Props = { directory: Directory; send: Send };
function when(date: string | null) {
  return date ? new Date(date).toLocaleString() : "—";
}
function status(u: Account) {
  return !u.enabled
    ? tr("Blocked")
    : !u.activated
      ? tr("Invited")
      : u.awaitingEmail
        ? tr("Awaiting verification")
        : u.awaitingApproval
          ? tr("Awaiting approval")
          : u.temporary
            ? tr("Temporary password")
            : tr("Active");
}
function UserFields({ user }: { user?: Account }) {
  return (
    <>
      <label>
        {tr("Username")}
        <input
          required
          maxLength={64}
          name="username"
          autoComplete="off"
          defaultValue={user?.username}
        />
      </label>
      <label>
        {tr("Display name")}
        <input
          required
          maxLength={100}
          name="displayName"
          defaultValue={user?.displayName}
        />
      </label>
      <label>
        {tr("Email")}
        <input
          type="email"
          name="email"
          required={user?.awaitingEmail}
          defaultValue={user?.email ?? ""}
        />
      </label>
    </>
  );
}
function Temporary() {
  return (
    <label>
      {tr("Temporary password · 15–128 characters")}
      <input
        required
        type="password"
        name="password"
        autoComplete="new-password"
      />
    </label>
  );
}
function Accounts({ directory, send }: Props) {
  const [search, filter] = useState(""),
    [creating, create] = useState(false),
    [temp, choose] = useState(false);
  const users = directory.users.filter((u) =>
    [u.username, u.displayName, u.email, status(u), ...u.providers, ...u.owned]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <div className="line">
        <input
          type="search"
          aria-label={tr("Search accounts")}
          placeholder={tr("Search accounts")}
          value={search}
          onChange={(e) => {
            filter(e.target.value);
          }}
        />
        <button
          onClick={() => {
            create(!creating);
          }}
        >
          {creating ? tr("Cancel") : tr("Create account")}
        </button>
      </div>
      {creating && (
        <form
          className="admin-form"
          onSubmit={(e) => {
            e.preventDefault();
            send(
              {
                action: "create",
                ...Object.fromEntries(new FormData(e.currentTarget)),
              },
              () => {
                create(false);
                filter("");
              },
            );
          }}
        >
          <UserFields />
          <label>
            {tr("First sign-in")}
            <select
              value={temp ? "temporary" : "link"}
              onChange={(e) => {
                choose(e.target.value === "temporary");
              }}
            >
              <option value="link">{tr("Activation link")}</option>
              <option value="temporary">{tr("Temporary password")}</option>
            </select>
          </label>
          {temp && <Temporary />}
          <button className="primary">{tr("Create account")}</button>
        </form>
      )}
      {users.map((u) => (
        <details key={u.id}>
          <summary>
            <span>
              {u.displayName} · @{u.username}
            </span>
            <small>
              {status(u)}
              {u.administrator ? " · " + tr("Administrator") : ""}
            </small>
          </summary>
          <dl>
            <dt>{tr("Created")}</dt>
            <dd>{when(u.created)}</dd>
            <dt>{tr("Last sign-in")}</dt>
            <dd>{when(u.lastLogin)}</dd>
            <dt>{tr("Authentication providers")}</dt>
            <dd>{u.providers.join(", ") || "—"}</dd>
            <dt>{tr("Owned workspaces")}</dt>
            <dd>{u.owned.join(", ") || "—"}</dd>
            {u.temporary && (
              <>
                <dt>{tr("Password expires")}</dt>
                <dd>
                  {u.temporaryUntil ? when(u.temporaryUntil) : tr("Unlimited")}
                </dd>
              </>
            )}
            {u.email && (
              <>
                <dt>{tr("Email")}</dt>
                <dd>
                  {u.email} · {u.verified ? tr("Verified") : tr("Unverified")}
                </dd>
              </>
            )}
          </dl>
          <form
            className="admin-form"
            key={JSON.stringify([u.username, u.displayName, u.email])}
            onSubmit={(e) => {
              e.preventDefault();
              send({
                id: u.id,
                action: "edit",
                ...Object.fromEntries(new FormData(e.currentTarget)),
              });
            }}
          >
            <UserFields user={u} />
            <button>{tr("Save account")}</button>
          </form>
          {u.enabled && u.email && !u.verified && directory.smtp && (
            <button
              onClick={() => {
                send({ id: u.id, action: "verifyEmail" });
              }}
            >
              {tr("Resend verification email")}
            </button>
          )}
          {u.id !== platform.user && (
            <>
              {u.enabled && (
                <form
                  className="admin-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    if (
                      confirm(
                        formatMessage(
                          "Assign a temporary password and sign @{name} out everywhere?",
                          { name: u.username },
                        ),
                      )
                    )
                      send(
                        {
                          id: u.id,
                          action: "temporary",
                          password: new FormData(form).get("password"),
                        },
                        () => {
                          form.reset();
                        },
                      );
                  }}
                >
                  <Temporary />
                  <button>{tr("Set temporary password")}</button>
                </form>
              )}
              <div className="actions">
                {(
                  [
                    [
                      u.enabled ? "disable" : "enable",
                      u.enabled ? tr("Block") : tr("Unblock"),
                      true,
                    ],
                    [
                      "approve",
                      tr("Approve"),
                      u.enabled && u.awaitingApproval && !u.awaitingEmail,
                    ],
                    ["logout", tr("Force logout"), u.enabled && u.activated],
                    [
                      "reset",
                      u.activated
                        ? tr("Password reset link")
                        : tr("New activation link"),
                      u.enabled,
                    ],
                    [
                      u.administrator ? "demote" : "promote",
                      labelText(u.administrator ? "demote" : "promote"),
                      u.enabled &&
                        u.activated &&
                        !u.awaitingApproval &&
                        !u.awaitingEmail,
                    ],
                    ["clearFactor", tr("Clear 2FA"), u.factor],
                  ] as const
                ).map(
                  ([action, label, show]) =>
                    show && (
                      <button
                        key={action}
                        onClick={() => {
                          if (confirm(label + " · @" + u.username + "?"))
                            send({ id: u.id, action });
                        }}
                      >
                        {label}
                      </button>
                    ),
                )}
                <button
                  className="danger"
                  disabled={!!u.owned.length}
                  onClick={() => {
                    if (
                      confirm(
                        formatMessage(
                          "Delete @{name} and their private server data? Shared content and attribution will remain.",
                          { name: u.username },
                        ),
                      )
                    )
                      send({
                        id: u.id,
                        action: "delete",
                        username: u.username,
                      });
                  }}
                >
                  {tr("Delete account")}
                </button>
              </div>
              {!!u.owned.length && (
                <small>
                  {tr("Transfer or delete owned workspaces first.")}
                </small>
              )}
            </>
          )}
        </details>
      ))}
      {!users.length && <p>{tr("No matching accounts")}</p>}
    </>
  );
}

function WorkspaceRow({ directory, send, w }: Props & { w: ManagedWorkspace }) {
  const owner = directory.users.find((u) => u.id === w.owner);
  const [role, choose] = useState(owner?.enabled ? "manager" : "member");
  if (!owner) return null;
  return (
    <details>
      <summary>
        {w.name} · @{owner.username}
        <small>
          {tr("Members")} · {w.members}
        </small>
      </summary>
      <dl>
        <dt>{tr("Owner")}</dt>
        <dd>
          @{owner.username} · {status(owner)}
        </dd>
        <dt>{tr("Created")}</dt>
        <dd>{when(w.created)}</dd>
      </dl>
      <form
        className="admin-form"
        onSubmit={(e) => {
          e.preventDefault();
          send({
            action: "workspace",
            workspace: w.id,
            owner: w.owner,
            operation: "rename",
            name: new FormData(e.currentTarget).get("name"),
          });
        }}
      >
        <label>
          {tr("Workspace name")}
          <input name="name" required defaultValue={w.name} maxLength={100} />
        </label>
        <button>{tr("Rename")}</button>
      </form>
      <form
        className="admin-form"
        onSubmit={(e) => {
          e.preventDefault();
          const next = new FormData(e.currentTarget).get("next");
          const user = directory.users.find((u) => u.id === next);
          if (
            user &&
            confirm(
              formatMessage("Transfer {workspace} to @{name}?", {
                workspace: w.name,
                name: user.username,
              }) +
                (role === "remove"
                  ? " " +
                    tr(
                      "The previous owner’s private overrides and grants will be removed.",
                    )
                  : ""),
            )
          )
            send({
              action: "workspace",
              workspace: w.id,
              owner: w.owner,
              operation: "transfer",
              next,
              role,
            });
        }}
      >
        <label>
          {tr("New owner")}
          <select name="next" required defaultValue="">
            <option value="" disabled>
              {tr("Select account")}
            </option>
            {directory.users
              .filter(
                (u) =>
                  u.id !== owner.id &&
                  u.activated &&
                  u.enabled &&
                  !u.awaitingApproval &&
                  !u.awaitingEmail,
              )
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName} · @{u.username}
                </option>
              ))}
          </select>
        </label>
        <label>
          {tr("Previous owner")}
          <select
            value={role}
            onChange={(e) => {
              choose(e.target.value);
            }}
          >
            {assignedRoles.map((r) => (
              <option value={r} key={r}>
                {labelText(r)}
              </option>
            ))}
            <option value="remove">{tr("Remove access")}</option>
          </select>
        </label>
        <button>{tr("Transfer ownership")}</button>
      </form>
      <button
        className="danger"
        onClick={() => {
          if (
            confirm(
              formatMessage(
                "Delete {workspace} and all its shared and private data for every member?",
                { workspace: w.name },
              ),
            )
          )
            send({
              action: "workspace",
              workspace: w.id,
              owner: w.owner,
              name: w.name,
              operation: "delete",
            });
        }}
      >
        {tr("Delete workspace")}
      </button>
    </details>
  );
}
function Workspaces(props: Props) {
  const [search, filter] = useState("");
  const { directory } = props;
  const filtered = directory.workspaces.filter((w) => {
    const u = directory.users.find((x) => x.id === w.owner);
    return [w.name, u?.username, u?.displayName]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase());
  });
  return (
    <>
      <input
        type="search"
        placeholder={tr("Search workspaces")}
        aria-label={tr("Search workspaces")}
        value={search}
        onChange={(e) => {
          filter(e.target.value);
        }}
      />
      {filtered.map((w) => (
        <WorkspaceRow
          key={JSON.stringify([
            w.id,
            w.name,
            w.owner,
            directory.users.find((u) => u.id === w.owner)?.enabled,
          ])}
          {...props}
          w={w}
        />
      ))}
      {!filtered.length && <p>{tr("No matching workspaces")}</p>}
    </>
  );
}

function RegistrationSettings({ draft }: { draft: AdminEditor }) {
  const { registration: r, smtp } = draft;
  function set(registration: Registration) {
    draft.update({ registration });
  }
  function flag(k: keyof Registration, label: string, disabled = false) {
    return (
      <label className="check">
        <input
          type="checkbox"
          name={k}
          checked={!!r[k]}
          disabled={disabled}
          onChange={(e) => {
            set({
              ...r,
              [k]: e.target.checked,
              ...(k === "verify" && e.target.checked
                ? { requireEmail: true }
                : {}),
            });
          }}
        />
        {label}
      </label>
    );
  }
  return (
    <div className="registration-settings">
      {flag("signup", tr("Allow self-registration"))}
      {flag("approval", tr("Require administrator approval"))}
      {flag("requireEmail", tr("Require email address"), r.verify)}
      {flag("verify", tr("Require email verification"), !smtp && !r.verify)}
      {flag("trustProvider", tr("Accept provider-verified email"))}
      {flag(
        "notify",
        tr("Notify administrators of new registrations"),
        !smtp && !r.notify,
      )}
      {!smtp && (
        <small>
          {tr(
            "Configure SMTP to enable verification, notifications and recovery.",
          )}
        </small>
      )}
      {flag(
        "discovery",
        tr("Let owners and managers search accounts when adding members"),
      )}
      <label className="setting-row">
        {tr("Allowed email domains (comma-separated)")}
        <input
          name="domains"
          value={r.domains}
          onChange={(e) => {
            set({ ...r, domains: e.target.value });
          }}
        />
      </label>
      {r.domains.trim() && (
        <small>
          {smtp
            ? tr("Restricted domains require verified email.")
            : tr(
                "Domain restrictions disable local registration until SMTP is configured.",
              )}
        </small>
      )}
      <label className="setting-row">
        {tr("Verification link lifetime (h)")}
        <input
          type="number"
          required
          min={1}
          max={87600}
          name="verificationHours"
          value={r.verificationHours}
          onChange={(e) => {
            set({ ...r, verificationHours: Number(e.target.value) });
          }}
        />
      </label>
      <label className="setting-row">
        {tr("Temporary password lifetime (h, 0 = unlimited)")}
        <input
          type="number"
          required
          min={0}
          max={87600}
          name="temporaryHours"
          value={r.temporaryHours}
          onChange={(e) => {
            set({ ...r, temporaryHours: Number(e.target.value) });
          }}
        />
      </label>
    </div>
  );
}
function Email({ draft, send }: { draft: AdminEditor; send: Send }) {
  const current = draft.smtp ?? smtpDefaults;
  function field(k: keyof typeof smtpDefaults) {
    return {
      name: k,
      value: current[k],
      onChange: (
        e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
      ) => {
        draft.update({
          smtp: {
            ...current,
            [k]: k === "port" ? Number(e.target.value) : e.target.value,
          },
        });
      },
    };
  }
  return (
    <form
      className="admin-form"
      onSubmit={(e) => {
        e.preventDefault();
        send({
          action: "testEmail",
          smtp: current,
          password: draft.password,
          to: draft.recipient,
        });
      }}
    >
      <label>
        {tr("SMTP host")}
        <input {...field("host")} required />
      </label>
      <label>
        {tr("Port")}
        <input {...field("port")} type="number" required min={1} max={65535} />
      </label>
      <label>
        {tr("Encryption")}
        <select {...field("encryption")}>
          {["STARTTLS", "TLS", "None"].map((mode) => (
            <option key={mode} value={mode}>
              {labelText(mode)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {tr("Username")}
        <input {...field("username")} autoComplete="off" />
      </label>
      <label>
        {tr("Password")}{" "}
        {draft.directory.smtp?.username && tr("· leave empty to keep")}
        <input
          type="password"
          autoComplete="new-password"
          name="password"
          value={draft.password}
          onChange={(e) => {
            draft.update({ password: e.target.value, smtp: current });
          }}
        />
      </label>
      <label>
        {tr("Sender name")}
        <input {...field("name")} />
      </label>
      <label>
        {tr("Sender address")}
        <input {...field("sender")} type="email" required />
      </label>
      {draft.smtp && (
        <button
          type="button"
          onClick={() => {
            draft.update({ smtp: null, password: "" });
          }}
        >
          {tr("Remove SMTP settings")}
        </button>
      )}
      <div className="line smtp-test">
        <label>
          {tr("Test recipient")}
          <input
            type="email"
            name="to"
            required
            value={draft.recipient}
            onChange={(e) => {
              draft.update({ recipient: e.target.value });
            }}
          />
        </label>
        <button type="submit">{tr("Send test email")}</button>
      </div>
    </form>
  );
}

export const adminCategories = {
  Accounts: "users",
  Workspaces: "grid",
  Registration: "edit",
  Email: "mail",
  "Authentication providers": "key",
  "Sessions and service logs": "history",
} as const;
export type AdminCategory = keyof typeof adminCategories;

export function Administration({
  draft,
  pages,
  providers,
  service,
  ...props
}: Props & {
  draft: AdminEditor;
  pages: AdminCategory[];
  providers: ReactNode;
  service: ReactNode;
}) {
  return pages.map((page) => (
    <div data-category={page} key={page}>
      <h2>{tr(page)}</h2>
      <section className="administration">
        {page === "Accounts" && <Accounts {...props} />}
        {page === "Workspaces" && <Workspaces {...props} />}
        {page === "Registration" && <RegistrationSettings draft={draft} />}
        {page === "Email" && <Email draft={draft} send={props.send} />}
        {page === "Authentication providers" && providers}
        {page === "Sessions and service logs" && service}
      </section>
    </div>
  ));
}
