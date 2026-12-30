import { tr, labelText, locale, formatNumber } from "../i18n";
import { decide, invalid, toast, problem } from "../feedback";
import { createPortal } from "react-dom";
import { useEffect, useState, useImperativeHandle, type Ref } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  defaults,
  tools,
  controls,
  type Access,
  type Overrides,
  effectiveAccess,
  changedAccess,
  type Activity,
} from "../../../../common/api/mcp";
import type { Workspace } from "../../../../common/api/workspaces";
import { local, platform, type HistoryEntry } from "../platform";
import { Modal } from "../controls";
import type { Session } from "../session";
import { Runtime } from "./runtime";
import "./panel.less";

type Tab = "Agents" | "Access" | "Activity";
interface Store {
  overrides?: Record<string, Overrides>;
  access: Access;
  activity: Activity[];
  skip?: string;
}
interface Agent {
  name: string;
  file: string;
  state: string;
  stamp: string;
  installed: string;
  binary: string;
  manual: string;
  sandbox: boolean;
  detected: boolean;
}
interface Review {
  message: string;
  remember: boolean;
  finish: (n: number) => void;
}
const hosts = new Map([
  ["codex", "Codex"],
  ["claude", "Claude Code"],
  ["antigravity", "Antigravity"],
]);
function inspect() {
  return Promise.all(
    [...hosts.keys()].map(async (name) => {
      try {
        return await invoke<Agent>("agent", {
          data: { name, action: "inspect" },
        });
      } catch (e) {
        return {
          name,
          file: "",
          manual: "",
          binary: "",
          installed: "",
          detected: false,
          sandbox: false,
          state: String(e),
          stamp: "",
        };
      }
    }),
  );
}
function toggle(set: string[], k: string) {
  return set.includes(k) ? set.filter((x) => x !== k) : [...set, k];
}
export type McpDraft = {
  prepare: () => Promise<false | undefined | (() => void)>;
  reveal: () => void;
};
function AccessForm({
  draft,
  reveal,
  initial,
  save,
  workspaces,
}: {
  draft: Ref<McpDraft> | undefined;
  reveal: () => void;
  initial: Access;
  save: (a: Access) => void;
  workspaces: Workspace[];
}) {
  const [a, update] = useState(initial);
  const [destinations, origins] = useState(a.origins.join("\n"));

  async function prepare() {
    if (initial === a && destinations === initial.origins.join("\n")) return;
    if (!a.enabled && initial.enabled)
      return () => {
        save({ ...initial, enabled: false });
      };
    try {
      const list = destinations
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => {
          const url = new URL(s);
          if (
            !/^https?:$/.test(url.protocol) ||
            url.username ||
            url.password ||
            url.pathname !== "/" ||
            url.search ||
            url.hash
          )
            throw Error();
          return url.origin;
        });
      if (
        a.enabled &&
        a.mode === "Assisted" &&
        a.visibility === "Original content" &&
        a.scope !== "None" &&
        (!initial.enabled ||
          initial.mode !== a.mode ||
          initial.visibility !== a.visibility ||
          initial.scope === "None" ||
          (initial.scope !== "All" &&
            (a.scope === "All" ||
              a.selected.some((id) => !initial.selected.includes(id))))) &&
        !(await decide({
          title: tr("Allow unmasked responses?"),
          message: tr(
            "This profile can read original responses, including files and credentials returned by targets.",
          ),
          groups: [
            {
              title: "Workspaces",
              items:
                a.scope === "All"
                  ? ["All workspaces"]
                  : workspaces
                      .filter((w) => a.selected.includes(w.id))
                      .map((w) => w.name),
            },
          ],
          accept: tr("Allow"),
        }))
      )
        return false as const;
      return () => {
        save({ ...a, origins: [...new Set(list)] });
      };
    } catch {
      reveal();
      invalid(
        tr(
          "Enter one HTTP or HTTPS origin per line, without paths or credentials.",
        ),
        "#mcp-origins",
      );
      return false as const;
    }
  }
  useImperativeHandle(draft, () => ({ prepare, reveal }));
  const groups = [...new Set(tools.map((t) => t.group)), "Capabilities"];
  return (
    <div className="mcp-access">
      <label className="check">
        <input
          aria-label={tr("Enable MCP")}
          type="checkbox"
          checked={a.enabled}
          onChange={(e) => {
            update({ ...a, enabled: e.target.checked });
          }}
        />
        {tr("Enable MCP")}
      </label>
      <div className="mcp-modes">
        {(["Observer", "Assisted", "Full access"] as const).map((mode, i) => (
          <button
            type="button"
            aria-pressed={a.mode === mode}
            key={mode}
            onClick={() => {
              update({ ...a, mode });
            }}
          >
            {labelText(mode)}
            <small>
              {
                [
                  tr("Inspect and preview"),
                  tr("Review before acting"),
                  tr("Automate permitted actions"),
                ][i]
              }
            </small>
          </button>
        ))}
      </div>
      <div className="mcp-grid">
        <label>
          {tr("Workspaces for this profile")}
          <select
            value={a.scope}
            onChange={(e) => {
              update({ ...a, scope: e.target.value as Access["scope"] });
            }}
          >
            <option value="All">{tr("All")}</option>
            <option value="None">{tr("None")}</option>
            <option value="Selected">{tr("Selected")}</option>
          </select>
        </label>
        <label>
          {tr("Response visibility")}
          <select
            value={a.visibility}
            onChange={(e) => {
              update({
                ...a,
                visibility: e.target.value as Access["visibility"],
              });
            }}
          >
            <option value="Metadata only">{tr("Metadata only")}</option>
            <option value="Masked content">{tr("Masked content")}</option>
            <option value="Original content">{tr("Original content")}</option>
          </select>
        </label>
      </div>
      {a.scope === "Selected" &&
        workspaces.map((w) => (
          <label key={w.id} className="check">
            <input
              type="checkbox"
              checked={a.selected.includes(w.id)}
              onChange={() => {
                update({ ...a, selected: toggle(a.selected, w.id) });
              }}
            />
            {w.name} · @{w.owner.username}
          </label>
        ))}
      <details>
        <summary>{tr("Advanced permissions")}</summary>
        <label className="check">
          <input
            type="checkbox"
            checked={a.restricted}
            onChange={() => {
              update({ ...a, restricted: !a.restricted });
            }}
          />
          {tr("Require approval outside trusted destinations")}
        </label>
        {a.restricted && (
          <textarea
            id="mcp-origins"
            placeholder="https://dev.example.com"
            value={destinations}
            onChange={(e) => {
              origins(e.target.value);
            }}
          />
        )}
        <div className="mcp-grid">
          {(["calls", "http", "retention"] as const).map((k, i) => (
            <label key={k}>
              {
                [
                  tr("MCP calls / minute"),
                  tr("HTTP requests / minute"),
                  tr("Activity entries"),
                ][i]
              }
              <input
                type="number"
                min={k === "retention" ? 1 : 0}
                max={k === "retention" ? 10000 : 1000000}
                required
                value={a[k]}
                onChange={(e) => {
                  update({ ...a, [k]: Number(e.target.value) });
                }}
              />
            </label>
          ))}
        </div>
        <small>
          {tr(
            "Zero means unlimited for either rate. Each redirect and retry counts.",
          )}
        </small>
        {groups.map((g) => {
          const items =
            g === "Capabilities"
              ? Object.entries(controls)
              : tools
                  .filter((t) => t.group === g)
                  .map((t) => [t.name, t.description] as const);
          const ids = items.map(([k]) => k);
          const on = ids.filter((k) => a.methods.includes(k));
          return (
            <details key={g}>
              <summary>
                {labelText(g)} · {on.length}/{ids.length}
              </summary>
              <button
                type="button"
                onClick={() => {
                  update({
                    ...a,
                    methods:
                      on.length === ids.length
                        ? a.methods.filter((k) => !ids.includes(k))
                        : [...new Set([...a.methods, ...ids])],
                  });
                }}
              >
                {on.length === ids.length ? tr("Clear") : tr("Select")}
                {" " + tr("category")}
              </button>
              {items.map(([k, v]) => (
                <label className="check" key={k}>
                  <input
                    type="checkbox"
                    checked={a.methods.includes(k)}
                    onChange={() => {
                      update({ ...a, methods: toggle(a.methods, k) });
                    }}
                  />
                  <span>
                    {k}
                    <small>{labelText(v)}</small>
                  </span>
                </label>
              ))}
            </details>
          );
        })}
      </details>
    </div>
  );
}
class BridgeState {
  runtime?: Runtime;
  pending = Promise.resolve();
  readonly store: Store = { access: defaults(), activity: [] };
  configure(access: Access) {
    this.store.access = access;
  }
  skip(version: string) {
    this.store.skip = version;
  }
  attach(runtime: Runtime) {
    this.runtime = runtime;
  }
  save(warn: (text: string) => void) {
    if (platform.access)
      this.pending = this.pending
        .then(() => local("mcp-store", structuredClone(this.store)))
        .catch((e: unknown) => {
          warn(String(e));
        });
  }
}
export function Mcp({
  session,
  workspaces = [],
  target,
  draft,
  onOpen,
  onClose,
}: {
  target?: HTMLElement | null;
  draft?: Ref<McpDraft>;
  onOpen?: () => void;
  onClose?: () => void;
  session?: Session;
  workspaces?: Workspace[];
}) {
  const [selectedAgent, setRegistration] = useState(""),
    [revision, refresh] = useState(0);
  const [current, show] = useState<Tab | null>(null);
  const tab = current ?? (target ? "Access" : null);
  const [list, setList] = useState<Agent[]>([]);
  const [controller] = useState(() => new BridgeState());
  const { store } = controller;
  const [approval, ask] = useState<Review | null>(null);
  const [running, set] = useState(false);

  const [query, filter] = useState("");
  const [busy, block] = useState(false);
  function persist() {
    controller.save(toast);
  }
  function activate(access: Access) {
    controller.runtime?.stop();
    set(false);
    controller.configure(access);
    const profiles = Object.fromEntries(
      ["codex", "claude", "antigravity"].map((k) => [
        k,
        effectiveAccess(access, store.overrides?.[k]),
      ]),
    );
    if (
      !session ||
      !(access.enabled || Object.values(profiles).some((a) => a.enabled))
    )
      return;
    const runtime = new Runtime(
      session,
      access,
      (message, remember, signal) =>
        new Promise((resolve) => {
          const finish = (n: number) => {
            signal.removeEventListener("abort", cancel);
            ask(null);
            resolve(n);
          };
          const cancel = () => {
            finish(0);
          };
          signal.addEventListener("abort", cancel, { once: true });
          ask((prev) => {
            if (prev) {
              signal.removeEventListener("abort", cancel);
              resolve(0);
              return prev;
            }
            return { message, remember, finish };
          });
        }),
      (origin, name) => {
        if (name) {
          const overrides = (store.overrides ??= {});
          const target = (overrides[name] ??= {});
          target.origins = [
            ...new Set([...(target.origins ?? store.access.origins), origin]),
          ];
          profiles[name]?.origins.push(origin);
        } else if (!store.access.origins.includes(origin))
          store.access.origins.push(origin);
        persist();
      },
      (entry) => {
        store.activity.unshift(entry);
        let count = 0;
        const limit = entry.registration
          ? (profiles[entry.registration]?.retention ?? access.retention)
          : access.retention;
        store.activity = store.activity.filter(
          (item) =>
            item.registration !== entry.registration || ++count <= limit,
        );
        persist();
        setList((items) => items.slice());
      },
    );
    controller.attach(runtime);
    void runtime
      .start(profiles)
      .then(() => {
        if (controller.runtime === runtime) set(true);
      })
      .catch((e: unknown) => {
        problem(String(e), tr("MCP action failed"));
        show("Access");
        onOpen?.();
      });
  }
  const locked = session?.locked;
  useEffect(() => {
    let disposed = false;
    const load = async () => {
      const agents = await inspect();
      const saved =
        session && !locked && platform.access
          ? await local<Store | null>("mcp-load")
          : null;
      if (disposed) return;
      if (saved) Object.assign(store, saved);
      setList(agents);
      const update = agents.find(
        (a) =>
          ["Update available", "Missing"].includes(a.state) &&
          store.skip !== a.installed,
      );
      if (update && session && !locked) {
        show("Agents");
        onOpen?.();
      }
      if (session && !locked) activate(store.access);
    };
    void load().catch((e: unknown) => {
      problem(String(e), tr("MCP action failed"));
    });
    return () => {
      disposed = true;
      controller.runtime?.stop();
    };
    // The Desktop session object remains stable across workspace tab changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, locked]);
  const [registration, confirm] = useState<{
    agent: Agent;
    action: string;
  } | null>(null);
  async function register(agent: Agent, action: string, approved = false) {
    if (action !== "inspect" && !approved) {
      confirm({ agent, action });
      return;
    }
    confirm(null);
    block(true);
    try {
      if (action !== "inspect") {
        await invoke("agent", {
          data: { name: agent.name, stamp: agent.stamp, action },
        });
      }
      const agents = await inspect();
      setList(agents);
      if (action !== "inspect")
        toast(tr("Restart the agent session to apply registration changes."));
      if (
        action === "remove" &&
        !agents.some((a) => ["Installed", "Update available"].includes(a.state))
      ) {
        activate({ ...store.access, enabled: false });
        persist();
      }
    } catch (e) {
      problem(String(e), tr("MCP action failed"));
    } finally {
      block(false);
    }
  }
  const open = (next: Tab | null) => {
    show(next);
    if (!next) onClose?.();
  };
  const updates = list.filter(
    (a) => a.state === "Update available" || a.state === "Missing",
  );
  const panel = (
    <div className="mcp-panel">
      {!session && (
        <div className="line">
          <h2>{tr("Local MCP")}</h2>
          <small>
            {running ? labelText(store.access.mode) : tr("Disabled")}
          </small>
          <button
            onClick={() => {
              open(null);
            }}
          >
            {tr("Close")}
          </button>
        </div>
      )}
      <div className="mcp-nav">
        {(["Access", "Agents", "Activity"] as const)
          .filter((k) => session || k === "Agents")
          .map((k) => (
            <button
              key={k}
              aria-pressed={tab === k}
              onClick={() => {
                open(k);
              }}
            >
              {labelText(k)}
            </button>
          ))}
      </div>
      {session && (
        <div hidden={tab !== "Access"}>
          <select
            aria-label={tr("Agent")}
            value={selectedAgent}
            onChange={(e) => {
              setRegistration(e.target.value);
            }}
          >
            <option value="">{tr("All agents")}</option>
            {list.map((x) => (
              <option key={x.name} value={x.name}>
                {x.name}
              </option>
            ))}
          </select>
          {selectedAgent && (
            <div className="actions">
              {[
                "*",
                ...Object.keys(store.overrides?.[selectedAgent] ?? {}).filter(
                  (k) => k !== "tools",
                ),
                ...Object.keys(
                  store.overrides?.[selectedAgent]?.tools ?? {},
                ).map((k) => "tools." + k),
              ].map((k) => (
                <button
                  key={k}
                  onClick={() => {
                    const v = store.overrides?.[selectedAgent];
                    if (!v) return;
                    if (k === "*") delete store.overrides?.[selectedAgent];
                    else if (k.startsWith("tools."))
                      delete v.tools?.[k.slice(6)];
                    else Reflect.deleteProperty(v, k);
                    activate(store.access);
                    persist();
                    refresh((n) => n + 1);
                  }}
                >
                  {tr("Inherit")} · {k === "*" ? tr("All") : k}
                </button>
              ))}
            </div>
          )}
          <AccessForm
            draft={draft}
            key={
              selectedAgent + String(store.access.enabled) + String(revision)
            }
            reveal={() => {
              show("Access");
              const details = document.querySelector<HTMLDetailsElement>(
                ".mcp-access details",
              );
              if (details) details.open = true;
            }}
            initial={
              selectedAgent
                ? effectiveAccess(
                    store.access,
                    store.overrides?.[selectedAgent],
                  )
                : store.access
            }
            workspaces={workspaces}
            save={(access) => {
              if (selectedAgent) {
                const overrides = (store.overrides ??= {});
                overrides[selectedAgent] = changedAccess(
                  store.access,
                  access,
                  overrides[selectedAgent],
                );
                activate(store.access);
              } else activate(access);
              refresh((n) => n + 1);
              persist();
            }}
          />
        </div>
      )}
      {tab === "Agents" && (
        <>
          {updates.length > 0 && (
            <section>
              <strong>{tr("Bridge update available")}</strong>
              <button
                onClick={() => {
                  open(null);
                }}
              >
                {tr("Remind me later")}
              </button>{" "}
              {session && (
                <button
                  onClick={() => {
                    controller.skip(updates[0]?.installed ?? "");
                    persist();
                    open(null);
                  }}
                >
                  {tr("Skip this version")}
                </button>
              )}
            </section>
          )}
          {list[0]?.sandbox && <p>{tr("Development profile")}</p>}
          {list.map((agent) => (
            <section key={agent.name}>
              <strong>{hosts.get(agent.name)}</strong> ·{" "}
              {labelText(agent.state)}
              <small>
                {agent.detected
                  ? tr("Profile or executable detected")
                  : tr("Client not detected")}{" "}
                · {agent.file}
              </small>
              <div className="mcp-nav">
                {["Absent", "Update available", "Missing"].includes(
                  agent.state,
                ) && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void register(
                        agent,
                        agent.state === "Absent" ? "install" : "update",
                      )
                    }
                  >
                    {agent.state === "Absent" ? tr("Install") : tr("Update")}
                  </button>
                )}
                {[
                  "Installed",
                  "Disabled",
                  "Missing",
                  "Update available",
                ].includes(agent.state) && (
                  <button
                    disabled={busy}
                    onClick={() => void register(agent, "remove")}
                  >
                    {tr("Remove")}
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={() => void register(agent, "inspect")}
                >
                  {tr("Check again")}
                </button>
              </div>
              {agent.manual && (
                <details>
                  <summary>{tr("Manual configuration")}</summary>
                  <p>
                    {agent.binary} → {agent.installed}
                  </p>
                  <pre>{agent.manual}</pre>
                </details>
              )}
            </section>
          ))}
        </>
      )}
      {tab === "Activity" && (
        <>
          <input
            placeholder={tr("Filter by agent, method, workspace or outcome")}
            value={query}
            onChange={(e) => {
              filter(e.target.value);
            }}
          />
          {store.activity.length === 0 && <p>{tr("No activity recorded.")}</p>}
          {store.activity.map((entry, i) => {
            const ws = workspaces.find((w) => w.id === entry.workspace);
            if (
              !JSON.stringify([entry, ws?.name])
                .toLowerCase()
                .includes(query.toLowerCase())
            )
              return null;
            return (
              <section key={i}>
                <strong>{entry.tool}</strong> · {labelText(entry.outcome)} ·{" "}
                {formatNumber(entry.elapsed)} ms
                <small>
                  {new Date(entry.time).toLocaleString(locale())} ·{" "}
                  {entry.agent || tr("Local agent")} ·{" "}
                  {ws?.name ?? entry.workspace} · {labelText(entry.approval)}
                </small>
                <code>{entry.resource}</code>
                {entry.run && session && ws && (
                  <button
                    onClick={() => {
                      void (async () => {
                        const history = await local<
                          { id: string; mcp?: string }[]
                        >("history", null, ws.id);
                        const hit = history.find((h) => h.mcp === entry.run);
                        if (!hit) throw Error("History unavailable.");
                        const record = await local<HistoryEntry>(
                          "read",
                          null,
                          ws.id,
                          hit.id,
                        );
                        session.open(ws.id);
                        session.active?.inspect(record);
                        open(null);
                      })().catch((e: unknown) => {
                        problem(String(e), tr("MCP action failed"));
                      });
                    }}
                  >
                    {tr("Open history")}
                  </button>
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
  return (
    <>
      <button
        className={"mcp-button" + (session ? "" : " standalone")}
        aria-pressed={running}
        onClick={() => {
          open(session ? "Access" : "Agents");
          onOpen?.();
        }}
      >
        MCP
        {running
          ? " · " + labelText(store.access.mode)
          : session
            ? " " + tr("· Off")
            : ""}
      </button>
      {target
        ? createPortal(panel, target)
        : !session &&
          tab && (
            <Modal
              close={() => {
                open(null);
              }}
            >
              {panel}
            </Modal>
          )}
      {registration && (
        <Modal
          close={() => {
            confirm(null);
          }}
        >
          <div className="mcp-panel">
            <h2>
              {tr("Review") + " "}
              {hosts.get(registration.agent.name)}
              {" " + tr("registration")}
            </h2>
            <p>
              {tr("Confirm") + " "}
              {labelText(registration.action)}
              {" " + tr("in this agent profile.")}
            </p>
            <pre>{registration.agent.file}</pre>
            {registration.action !== "remove" && (
              <pre>{registration.agent.manual}</pre>
            )}
            <footer>
              <button
                onClick={() => {
                  confirm(null);
                }}
              >
                {tr("Cancel")}
              </button>
              <button
                className="primary"
                onClick={() =>
                  void register(registration.agent, registration.action, true)
                }
              >
                {tr("Confirm") + " "}
                {labelText(registration.action)}
              </button>
            </footer>
          </div>
        </Modal>
      )}
      {approval && (
        <Modal
          close={() => {
            approval.finish(0);
          }}
        >
          <div className="mcp-panel">
            <h2>{tr("Review MCP action")}</h2>
            <pre>{approval.message}</pre>
            <footer>
              <button
                onClick={() => {
                  approval.finish(0);
                }}
              >
                {tr("Reject")}
              </button>
              {approval.remember && (
                <button
                  onClick={() => {
                    approval.finish(2);
                  }}
                >
                  {tr("Remember destination")}
                </button>
              )}
              <button
                className="primary"
                onClick={() => {
                  approval.finish(1);
                }}
              >
                {tr("Allow once")}
              </button>
            </footer>
          </div>
        </Modal>
      )}
    </>
  );
}
