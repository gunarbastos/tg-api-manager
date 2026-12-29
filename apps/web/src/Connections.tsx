import { useEffect, useState } from "react";
import type { Workspace } from "../../../common/api/workspaces";
import type { Library, Settings } from "../../../common/api/rest";
import {
  drivers,
  sharedFields,
  definition,
  type Field,
  type Profile,
} from "../../../common/api/connections";
import {
  localExecution,
  pairConnector,
  disconnectConnector,
  connector,
  call,
  desktop,
  local,
  errorMessage,
  RequestError,
} from "./platform";
import { labelText as t } from "./i18n";

const blank: Profile = { name: "", driver: "PostgreSQL", access: "read" };
const fields: Record<Field, string> = {
  host: "Host",
  port: "Port",
  database: "Database",
  username: "Username",
  password: "Password",
  bypass: "Bypass",
  certificate: "Client certificate",
  key: "Private key",
};
function action<T>(workspace: string, value: object) {
  return desktop
    ? local<T>("connections", value, workspace)
    : connector<T>("connections", { workspace, value });
}
export function Connections({ workspaces }: { workspaces: Workspace[] }) {
  const [workspace, select] = useState(workspaces[0]?.id ?? "");
  const [busy, wait] = useState(false);
  const [connected, set] = useState(localExecution());
  const [message, report] = useState("");
  async function toggle() {
    wait(true);
    report("");
    try {
      if (connected) disconnectConnector();
      else await pairConnector();
      set(localExecution());
    } catch (e) {
      report(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {!desktop && (
        <label className="setting-row">
          {t("Execution host")}
          <select
            disabled={busy}
            value={connected ? "local" : "server"}
            onChange={() => {
              void toggle();
            }}
          >
            <option value="server">{t("Server")}</option>
            <option value="local">{t("Local Connector")}</option>
          </select>
        </label>
      )}
      {busy && <p>{t("Approve pairing in TGAM Desktop.")}</p>}
      {message && <p role="alert">{t(message)}</p>}
      {!connected ? (
        <p>
          {t(
            "Pair TGAM Desktop to use local files, databases, proxies and client certificates.",
          )}
        </p>
      ) : (
        <>
          <label className="setting-row">
            {t("Workspace")}
            <select
              value={workspace}
              onChange={(e) => {
                select(e.target.value);
              }}
            >
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} · @{w.owner.username}
                </option>
              ))}
            </select>
          </label>
          {workspace && <Manager key={workspace} workspace={workspace} />}
        </>
      )}
    </>
  );
}
function Manager({ workspace }: { workspace: string }) {
  const path = "/workspaces/" + workspace + "/rest";
  const [profiles, list] = useState<Profile[]>([]);
  const [shared, publish] = useState<Profile[]>([]);
  const [envs, environments] = useState<Library["entries"]>([]);
  const [env, scope] = useState("*");
  const [selected, select] = useState("");
  const [p, edit] = useState(blank);
  const [busy, wait] = useState(true);
  const [message, report] = useState("");
  const sharedProfile = shared.find((s) => s.name === selected);
  const names = [...new Set([...profiles, ...shared].map((s) => s.name))];
  const isProxy = ["HTTP", "HTTPS", "SOCKS4", "SOCKS5", "System"].includes(
    p.driver,
  );
  const cert = p.driver === "PEM" || p.driver === "PKCS12";
  const sqlite = p.driver === "SQLite";
  const keys: Field[] = sqlite
    ? ["database"]
    : p.driver === "System"
      ? ["bypass"]
      : cert
        ? [
            "host",
            "port",
            "certificate",
            ...(p.driver === "PEM" ? ["key" as const] : []),
            "password",
          ]
        : [
            "host",
            "port",
            isProxy ? "bypass" : "database",
            "username",
            "password",
          ];
  useEffect(() => {
    let live = true;
    void Promise.all([
      action<Profile[] | null>(workspace, { op: "list" }),
      call<Profile[]>(path + "/connections"),
      call<Library>(path + "?settings=1"),
    ])
      .then(([mine, all, library]) => {
        if (!live) return;
        list(mine ?? []);
        publish(all);
        environments(library.entries.filter((e) => e.kind === "environment"));
        wait(false);
      })
      .catch((e: unknown) => {
        if (live) report(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [workspace, path]);
  function choose(name: string) {
    select(name);
    report("");
    const local = profiles.find((s) => s.name === name),
      remote = shared.find((s) => s.name === name);
    if (remote && (!local || local.shared)) {
      const same = remote.driver === local?.driver;
      edit({
        ...(same ? local : blank),
        ...remote,
        ...(remote.driver === "SQLite" && same
          ? { database: local.database }
          : {}),
        shared: true,
      });
      if (
        local &&
        JSON.stringify(definition(local)) !== JSON.stringify(definition(remote))
      )
        report(
          "Workspace definition changed. Review and save to apply it locally.",
        );
    } else edit(local ?? blank);
  }
  async function change(op: "test" | "save" | "remove") {
    wait(true);
    report("");
    try {
      if (op === "test") {
        await action(workspace, { op, profile: p, environment: env });
        report("Connection succeeded.");
        return;
      }
      if (!selected && names.includes(p.name))
        throw new RequestError(409, "That name is already in use.");
      const next = profiles.filter((s) => s.name !== selected);
      if (op === "save") next.push(p);
      const profile = definition(p);
      if (
        p.shared &&
        (!sharedProfile ||
          op === "remove" ||
          JSON.stringify(profile) !== JSON.stringify(definition(sharedProfile)))
      ) {
        await call(path + "/connections", { profile, remove: op === "remove" });
        publish([
          ...shared.filter((s) => s.name !== selected),
          ...(op === "save" ? [profile] : []),
        ]);
      }
      await action(workspace, { op: "save", profiles: next });
      list(next);
      select("");
      edit(blank);
      report(op === "save" ? "Saved" : "Deleted");
    } catch (e) {
      report(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  function update(key: Field, value: string, override: boolean) {
    if (override)
      edit({
        ...p,
        overrides: {
          ...p.overrides,
          [env]: { ...p.overrides?.[env], [key]: value },
        },
      });
    else edit({ ...p, [key]: value });
  }
  function field(key: Field, override: boolean) {
    const value = (override ? p.overrides?.[env]?.[key] : p[key]) ?? "";
    if (
      (sqlite && key === "database") ||
      key === "key" ||
      key === "certificate"
    ) {
      return (
        <span>
          <button
            type="button"
            onClick={() => {
              void action<string | null>(workspace, { op: "pick", field: key })
                .then((token) => {
                  if (token) update(key, token, override);
                })
                .catch((e: unknown) => {
                  report(errorMessage(e));
                });
            }}
          >
            {value ? value.slice(65) : t("Choose file")}
          </button>
          {value && (
            <button
              type="button"
              onClick={() => {
                update(key, "", override);
              }}
            >
              {t("Clear")}
            </button>
          )}
        </span>
      );
    }
    return (
      <input
        autoComplete="off"
        aria-label={t(fields[key]) + (override ? " · " + t("My override") : "")}
        type={key === "password" ? "password" : "text"}
        value={value}
        onChange={(e) => {
          update(key, e.target.value, override);
        }}
      />
    );
  }
  return (
    <>
      <p>
        {t(
          "Credentials and file selections stay in your local Vault. Shared profiles publish connection settings to this workspace.",
        )}
      </p>
      {message && <p role="status">{t(message)}</p>}
      <fieldset disabled={busy}>
        <label className="setting-row">
          {t("Connection")}
          <select
            value={selected}
            onChange={(e) => {
              choose(e.target.value);
            }}
          >
            <option value="">{t("New connection")}</option>
            {names.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label className="setting-row">
          {t("Name")}
          <input
            value={p.name}
            disabled={!!selected}
            onChange={(e) => {
              edit({ ...p, name: e.target.value });
            }}
          />
        </label>
        <label className="setting-row">
          {t("Driver")}
          <select
            disabled={!!selected}
            value={p.driver}
            onChange={(e) => {
              edit({
                ...blank,
                name: p.name,
                driver: e.target.value as Profile["driver"],
              });
            }}
          >
            {drivers.map((d) => (
              <option key={d} value={d}>
                {d === "MySQL" ? "MySQL / MariaDB" : d}
              </option>
            ))}
          </select>
        </label>
        <label className="setting-row">
          {t("Share definition")}
          <input
            type="checkbox"
            checked={!!p.shared}
            disabled={!!sharedProfile}
            onChange={(e) => {
              edit({ ...p, shared: e.target.checked });
            }}
          />
        </label>
        {!cert && !isProxy && (
          <label className="setting-row">
            {t("Read/write")}
            <input
              type="checkbox"
              checked={p.access === "write"}
              onChange={(e) => {
                edit({ ...p, access: e.target.checked ? "write" : "read" });
              }}
            />
          </label>
        )}
        {!cert && !isProxy && (
          <>
            <label className="setting-row">
              {t("Script access")}
              <select
                value={p.scripts ?? "ask"}
                onChange={(e) => {
                  edit({
                    ...p,
                    scripts: e.target.value as NonNullable<Profile["scripts"]>,
                  });
                }}
              >
                {(
                  [
                    ["never", "Never"],
                    ["ask", "Ask"],
                    ["selected", "Selected scripts"],
                    ["workspace", "Workspace scripts"],
                  ] as const
                ).map(([k, label]) => (
                  <option key={k} value={k}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => {
                edit({ ...p, grantsId: crypto.randomUUID() });
              }}
            >
              {t("Forget script approvals")}
            </button>
          </>
        )}
        <label className="setting-row">
          {t("My override")}
          <select
            value={env}
            onChange={(e) => {
              scope(e.target.value);
            }}
          >
            <option value="*">{t("All environments")}</option>
            {envs.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
        <table>
          <thead>
            <tr>
              <th>{t("Field")}</th>
              <th>{t("Profile")}</th>
              <th>{t("My override")}</th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k}>
                <th>
                  {t(fields[k])}
                  {p.shared &&
                  (!(sharedFields as readonly string[]).includes(k) || sqlite)
                    ? " · " + t("Only me")
                    : ""}
                </th>
                <td>{field(k, false)}</td>
                <td>{field(k, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!cert && !isProxy && (
          <button
            type="button"
            onClick={() => {
              void change("test");
            }}
          >
            {t("Test connection")}
          </button>
        )}
        <button
          type="button"
          disabled={!p.name.trim() || p.name !== p.name.trim()}
          onClick={() => {
            void change("save");
          }}
        >
          {t("Save")}
        </button>
        {selected && (
          <button
            type="button"
            onClick={() => {
              void change("remove");
            }}
          >
            {t(p.shared ? "Delete shared definition" : "Delete")}
          </button>
        )}
      </fieldset>
    </>
  );
}
export function Routing({
  settings,
  change,
}: {
  settings: Settings;
  change: (patch: Partial<Settings>) => void;
}) {
  return (
    <>
      {(["proxy", "certificate"] as const).map((k) => (
        <label key={k} className="setting-row">
          {t(k === "proxy" ? "Proxy profile" : "Client certificate")}
          <input
            value={settings.routing?.[k] ?? ""}
            placeholder={t(k === "proxy" ? "Direct" : "Automatic")}
            onChange={(e) => {
              const routing = { ...settings.routing };
              if (e.target.value) routing[k] = e.target.value;
              else Reflect.deleteProperty(routing, k);
              change({ routing });
            }}
          />
        </label>
      ))}
    </>
  );
}
