import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  defaults,
  tools,
  controls,
  type Access,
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
function AccessForm({
  initial,
  save,
  workspaces,
}: {
  initial: Access;
  save: (a: Access) => void;
  workspaces: Workspace[];
}) {
  const [a, update] = useState(initial);
  const [destinations, origins] = useState(a.origins.join("\n"));
  const [error, warn] = useState("");
  function submit(enabled: boolean) {
    if (!enabled) {
      save({ ...initial, enabled });
      return;
    }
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
      save({ ...a, enabled, origins: [...new Set(list)] });
    } catch {
      warn(
        "Enter one HTTP or HTTPS origin per line, without paths or credentials.",
      );
    }
  }
  const groups = [...new Set(tools.map((t) => t.group)), "Capabilities"];
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(true);
      }}
    >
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
            {mode}
            <small>
              {
                [
                  "Inspect and preview",
                  "Review before acting",
                  "Automate permitted actions",
                ][i]
              }
            </small>
          </button>
        ))}
      </div>
      <p>
        All local agents share this access. Data they read may reach their
        providers. Full access can contact local services and use authorized
        credentials.
      </p>
      <div className="mcp-grid">
        <label>
          Workspaces
          <select
            value={a.scope}
            onChange={(e) => {
              update({ ...a, scope: e.target.value as Access["scope"] });
            }}
          >
            <option>All</option>
            <option>None</option>
            <option>Selected</option>
          </select>
        </label>
        <label>
          Response visibility
          <select
            value={a.visibility}
            onChange={(e) => {
              update({
                ...a,
                visibility: e.target.value as Access["visibility"],
              });
            }}
          >
            <option>Metadata only</option>
            <option>Masked content</option>
            <option>Original content</option>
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
      {a.visibility === "Original content" && (
        <p className="warning">
          Original responses may expose files and credentials echoed by targets.
        </p>
      )}
      <details>
        <summary>Advanced permissions</summary>
        <label className="check">
          <input
            type="checkbox"
            checked={a.restricted}
            onChange={() => {
              update({ ...a, restricted: !a.restricted });
            }}
          />
          Require approval outside trusted destinations
        </label>
        {a.restricted && (
          <textarea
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
                  "MCP calls / minute",
                  "HTTP requests / minute",
                  "Activity entries",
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
          Zero means unlimited for either rate. Each redirect and retry counts.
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
                {g} · {on.length}/{ids.length}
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
                {on.length === ids.length ? "Clear" : "Select"} category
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
                    <small>{v}</small>
                  </span>
                </label>
              ))}
            </details>
          );
        })}
      </details>
      {error && <p role="alert">{error}</p>}
      <footer>
        {initial.enabled && (
          <button
            type="button"
            onClick={() => {
              submit(false);
            }}
          >
            Disable MCP
          </button>
        )}
        <button className="primary">
          {initial.enabled ? "Apply access" : "Enable MCP"}
        </button>
      </footer>
    </form>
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
}: {
  session?: Session;
  workspaces?: Workspace[];
}) {
  const [tab, show] = useState<Tab | null>(null);
  const [list, setList] = useState<Agent[]>([]);
  const [controller] = useState(() => new BridgeState());
  const { store } = controller;
  const [approval, ask] = useState<Review | null>(null);
  const [running, set] = useState(false);
  const [error, warn] = useState("");
  const [query, filter] = useState("");
  const [busy, block] = useState(false);
  function persist() {
    controller.save(warn);
  }
  function activate(access: Access) {
    controller.runtime?.stop();
    set(false);
    controller.configure(access);
    if (!session || !access.enabled) return;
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
      (origin) => {
        if (!store.access.origins.includes(origin))
          store.access.origins.push(origin);
        persist();
      },
      (entry) => {
        store.activity.unshift(entry);
        store.activity.splice(store.access.retention);
        persist();
        setList((items) => items.slice());
      },
    );
    controller.attach(runtime);
    void runtime
      .start()
      .then(() => {
        if (controller.runtime === runtime) set(true);
      })
      .catch((e: unknown) => {
        warn(String(e));
        show("Access");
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
      if (update && session && !locked) show("Agents");
      if (session && !locked && store.access.enabled) activate(store.access);
    };
    void load().catch((e: unknown) => {
      warn(String(e));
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
      warn(
        action === "inspect"
          ? ""
          : "Registration saved. Restart the agent session.",
      );
      if (
        action === "remove" &&
        !agents.some((a) => ["Installed", "Update available"].includes(a.state))
      ) {
        activate({ ...store.access, enabled: false });
        persist();
      }
    } catch (e) {
      warn(String(e));
    } finally {
      block(false);
    }
  }
  const open = (next: Tab | null) => {
    show(next);
    warn("");
  };
  const updates = list.filter(
    (a) => a.state === "Update available" || a.state === "Missing",
  );
  return (
    <>
      <button
        className={"mcp-button" + (session ? "" : " standalone")}
        aria-pressed={running}
        onClick={() => {
          open(session ? "Access" : "Agents");
        }}
      >
        MCP{running ? " · " + store.access.mode : ""}
      </button>
      {tab && (
        <Modal
          close={() => {
            open(null);
          }}
        >
          <div className="mcp-panel">
            <div className="line">
              <h2>Local MCP</h2>
              <small>{running ? store.access.mode : "Disabled"}</small>
              <button
                onClick={() => {
                  open(null);
                }}
              >
                Close
              </button>
            </div>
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
                    {k}
                  </button>
                ))}
            </div>
            {!platform.access && session && (
              <p className="warning">
                Memory only. Secure storage is unavailable.
              </p>
            )}
            {error && <p role="alert">{error}</p>}
            {tab === "Access" && (
              <AccessForm
                initial={store.access}
                workspaces={workspaces}
                save={(access) => {
                  activate(access);
                  persist();
                  open(null);
                }}
              />
            )}
            {tab === "Agents" && (
              <>
                {updates.length > 0 && (
                  <section>
                    <strong>Bridge update available</strong>
                    <p>
                      Review the installed agents below. Existing permissions
                      are retained.
                    </p>
                    <button
                      onClick={() => {
                        open(null);
                      }}
                    >
                      Remind me later
                    </button>{" "}
                    {session && (
                      <button
                        onClick={() => {
                          controller.skip(updates[0]?.installed ?? "");
                          persist();
                          open(null);
                        }}
                      >
                        Skip this version
                      </button>
                    )}
                  </section>
                )}
                {list[0]?.sandbox && (
                  <p>
                    Development profile · Registrations are isolated from your
                    normal agents.
                  </p>
                )}
                {list.map((agent) => (
                  <section key={agent.name}>
                    <strong>{hosts.get(agent.name)}</strong> · {agent.state}
                    <small>
                      {agent.detected
                        ? "Profile or executable detected"
                        : "Client not detected"}{" "}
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
                          {agent.state === "Absent" ? "Install" : "Update"}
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
                          Remove
                        </button>
                      )}
                      <button
                        disabled={busy}
                        onClick={() => void register(agent, "inspect")}
                      >
                        Check again
                      </button>
                    </div>
                    {agent.manual && (
                      <details>
                        <summary>Manual configuration</summary>
                        <p>
                          Install copies the companion from {agent.binary} to{" "}
                          {agent.installed}. For manual registration use the
                          source path or copy it to the indicated destination.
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
                  placeholder="Filter by agent, method, workspace or outcome"
                  value={query}
                  onChange={(e) => {
                    filter(e.target.value);
                  }}
                />
                {store.activity.length === 0 && <p>No activity recorded.</p>}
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
                      <strong>{entry.tool}</strong> · {entry.outcome} ·{" "}
                      {entry.elapsed} ms
                      <small>
                        {new Date(entry.time).toLocaleString()} ·{" "}
                        {entry.agent || "Local agent"} ·{" "}
                        {ws?.name ?? entry.workspace} · {entry.approval}
                      </small>
                      <code>{entry.resource}</code>
                      {entry.run && session && ws && (
                        <button
                          onClick={() => {
                            void (async () => {
                              const history = await local<
                                { id: string; mcp?: string }[]
                              >("history", null, ws.id);
                              const hit = history.find(
                                (h) => h.mcp === entry.run,
                              );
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
                              warn(String(e));
                            });
                          }}
                        >
                          Open history
                        </button>
                      )}
                    </section>
                  );
                })}
              </>
            )}
          </div>
        </Modal>
      )}
      {registration && (
        <Modal
          close={() => {
            confirm(null);
          }}
        >
          <div className="mcp-panel">
            <h2>Review {hosts.get(registration.agent.name)} registration</h2>
            <p>Confirm {registration.action} in this agent profile.</p>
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
                Cancel
              </button>
              <button
                className="primary"
                onClick={() =>
                  void register(registration.agent, registration.action, true)
                }
              >
                Confirm {registration.action}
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
            <h2>Review MCP action</h2>
            <pre>{approval.message}</pre>
            <footer>
              <button
                onClick={() => {
                  approval.finish(0);
                }}
              >
                Reject
              </button>
              {approval.remember && (
                <button
                  onClick={() => {
                    approval.finish(2);
                  }}
                >
                  Remember destination
                </button>
              )}
              <button
                className="primary"
                onClick={() => {
                  approval.finish(1);
                }}
              >
                Allow once
              </button>
            </footer>
          </div>
        </Modal>
      )}
    </>
  );
}
