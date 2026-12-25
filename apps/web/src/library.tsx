import { muteWarning } from "./feedback";
import { capture, exampleDraft } from "./exchange/book";
import { openPreview } from "./exchange/openPreview";
import { PreviewImages } from "./exchange/preview";
import { exportZip } from "./exchange/publication";
import { SetupWizard } from "./exchange/SetupWizard";
import { Exchange } from "./exchange/dialog";
import "./exchange/book.less";
import { desktop, platform } from "./platform";
import { Scope } from "./edit/journal";
import type { Session } from "./session";
import { History } from "./controls";
import { Split, useLayout, useSize } from "./split";
import { sideThreshold } from "./layout";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type DragEvent,
} from "react";
import type { Entry, Item } from "../../../common/api/rest";
import { pathName, tabLabel, type Client } from "./client";
import { Destination, Editor } from "./editor";
import { Icon } from "./icons";
import { ActionRow, useTreeActions } from "./TreeActions";
import { DeleteUnassigned, Publish, Unassigned } from "./personal-environments";
import "./library.less";

function ItemIcon({ item }: { item: Entry | Item }) {
  switch (item.kind) {
    case "collection":
      return <Icon name="box" />;
    case "folder":
      return <Icon name="folder" />;
    case "environment":
      return <Icon name={item.personal ? "key" : "users"} />;
    case "request": {
      const method = "method" in item ? item.method : item.request.method;
      return <strong className={method}>{method}</strong>;
    }
    case "workspace":
      return null;
  }
}

function EnvironmentPicker({ c, owner }: { c: Client; owner?: Entry }) {
  const tree = c.library.entries;
  const { scope, ancestors, local } = c.context(owner, !!owner);
  const active = c.context(owner).environment;
  const label = (parent: string | null) =>
    pathName(tree, parent) || "Workspace";
  const inherit = scope !== c.workspace && !local;
  const inherited = inherit && !Object.hasOwn(c.choices, scope);
  const source = label(scope === c.workspace ? null : scope);
  const selected = tree.find((e) => e.id === active);
  const hint = selected
    ? (selected.personal ? "Personal · " : "") +
      label(selected.parent) +
      " / " +
      selected.name
    : source + " / No environment";
  return (
    <select
      aria-label={owner ? "Select environment" : "Active environment"}
      title={inherited ? "Inherit · " + hint : hint}
      value={inherited ? "inherit" : (active ?? "")}
      disabled={c.savingSelection}
      onChange={(e) => {
        const value = e.target.value;
        c.run(() =>
          c.setEnvironment({
            scope,
            environment: value === "inherit" ? null : value || null,
            inherit: value === "inherit",
          }),
        );
      }}
    >
      {inherit && (
        <option value="inherit">
          Inherit
          {inherited ? " · " + (selected?.name ?? "No environment") : ""}
        </option>
      )}
      <option value="">No environment</option>
      {[...ancestors.map((a) => a.id), null].map((parent) => {
        const list = tree.filter(
          (e) => e.kind === "environment" && e.parent === parent,
        );
        return (
          list.length > 0 && (
            <optgroup key={parent ?? "workspace"} label={label(parent)}>
              {list.map((e) => (
                <option
                  key={e.id}
                  value={e.id}
                  label={(e.personal ? "🔑 " : "👥 ") + e.name}
                >
                  {e.name}
                </option>
              ))}
            </optgroup>
          )
        );
      })}
    </select>
  );
}
export function Personal({
  c,
  initial = c.environment,
  close,
}: {
  c: Client;
  initial?: string | null | undefined;
  close?: () => void;
}) {
  const [key, name] = useState(""),
    [value, secret] = useState("");
  const [environment, choose] = useState(initial);
  const [busy, setBusy] = useState(false);
  const items = c.library.personal.filter((p) => p.environment === environment);
  const existing = items.find((p) => p.key === key);
  const keys = new Set(
    c.library.entries
      .flatMap((e) =>
        e.kind === "environment" && environment && e.id !== environment
          ? []
          : e.settings.variables.map((f) => f.key),
      )
      .filter(Boolean),
  );
  for (const p of c.library.personal)
    if (!p.environment || p.environment === environment) keys.add(p.key);
  const [custom, typeName] = useState(false);
  function pick(next: string) {
    name(next);
    typeName(false);
    secret("");
  }
  function dismiss() {
    if (close) close();
    else c.show(null);
  }
  function update(action: () => Promise<unknown>) {
    setBusy(true);
    c.run(async () => {
      try {
        await action();
        secret("");
        await c.refresh();
        dismiss();
      } finally {
        setBusy(false);
      }
    });
  }
  return (
    <>
      <h2>Personal overrides</h2>

      <label>
        Applies to
        <select
          value={environment ?? ""}
          onChange={(e) => {
            choose(e.target.value || null);
            pick("");
          }}
        >
          <option value="">All environments</option>
          {c.library.entries
            .filter((e) => e.kind === "environment")
            .map((e) => (
              <option key={e.id} value={e.id}>
                {e.personal ? "🔑 " : "👥 "}
                {e.parent ? pathName(c.library.entries, e.parent) + " / " : ""}
                {e.name}
              </option>
            ))}
        </select>
      </label>
      {items.map((p) => (
        <div className="line override" key={p.id}>
          <button
            className="mini"
            onClick={() => {
              pick(p.key);
            }}
          >
            {p.key}
          </button>
          ••••••
          <button
            className="mini danger"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  "Delete personal override " +
                    p.key +
                    " from " +
                    (environment
                      ? pathName(c.library.entries, environment)
                      : "All environments") +
                    "?",
                )
              )
                update(() =>
                  c.call(
                    "/personal/" + p.id,
                    { revision: p.revision },
                    "DELETE",
                  ),
                );
            }}
          >
            Delete
          </button>
        </div>
      ))}
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          update(() =>
            c.call("/personal", {
              key,
              value,
              environment,
              revision: existing?.revision ?? 0,
            }),
          );
        }}
      >
        <label>
          Variable name
          <select
            required
            value={custom ? "custom" : key ? "key-" + key : ""}
            onChange={(e) => {
              const selection = e.target.value;
              pick(selection.startsWith("key-") ? selection.slice(4) : "");
              typeName(selection === "custom");
            }}
          >
            <option value="">Select a variable</option>
            {[...keys].sort().map((k) => (
              <option key={k} value={"key-" + k}>
                {k}
              </option>
            ))}
            <option value="custom">Other name…</option>
          </select>
        </label>
        {custom && (
          <label>
            Other variable name
            <input
              required
              value={key}
              onChange={(e) => {
                name(e.target.value);
              }}
            />
          </label>
        )}
        <label>
          Private value
          <input
            type="password"
            autoComplete="new-password"
            value={value}
            onChange={(e) => {
              secret(e.target.value);
            }}
            required
          />
        </label>

        <footer>
          <button type="button" disabled={busy} onClick={dismiss}>
            Cancel
          </button>
          <button disabled={busy} className="primary">
            {existing ? "Replace value" : "Save override"}
          </button>
        </footer>
      </form>
    </>
  );
}
function Prompt({ c }: { c: Client }) {
  const p = c.prompt;
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [parent, choose] = useState(p?.type === "move" ? p.item.parent : null);
  const [before, position] = useState("");
  const [mute, setMute] = useState(false);
  const cancel = (
    <button
      onClick={() => {
        c.show(null);
      }}
    >
      {p?.type === "environments" ? "Done" : "Cancel"}
    </button>
  );
  const targets = c.library.entries.filter(
    (e) =>
      !e.personal &&
      e.parent === parent &&
      (!parent ? e.kind === "collection" : true) &&
      p?.type === "move" &&
      e.id !== p.item.id,
  );
  return (
    <dialog
      ref={ref}
      aria-label="Workspace action"
      onCancel={() => {
        c.show(null);
      }}
    >
      {p?.type === "publish" && <Publish c={c} item={p.item} />}
      {p?.type === "delete-unassigned" && (
        <DeleteUnassigned c={c} items={p.items} />
      )}
      {p?.type === "environments" && (
        <>
          <h2>Environments</h2>
          <p>{pathName(c.library.entries, p.item.id)}</p>
          <label>
            Active environment
            <EnvironmentPicker c={c} owner={p.item} />
          </label>

          <p className="note">
            {c.library.entries.some(
              (e) => e.kind === "environment" && e.parent === p.item.id,
            )
              ? "Local environments"
              : "No local environments yet."}
          </p>

          {c.library.entries
            .filter((e) => e.kind === "environment" && e.parent === p.item.id)
            .map((e) => (
              <button
                className="tool"
                key={e.id}
                onClick={() => {
                  c.show(null);
                  c.run(() => c.open(e.id));
                }}
              >
                <Icon name={e.personal ? "key" : "users"} />
                {e.name}
              </button>
            ))}
          <footer>
            {cancel}
            <button
              className="primary"
              onClick={() => {
                c.show(null);
                c.create("environment", p.item.id);
              }}
            >
              New environment
            </button>
          </footer>
        </>
      )}
      {p?.type === "unsaved" && (
        <>
          <h2>Save changes?</h2>
          <p className="note">{p.tabs.map(tabLabel).join(", ")}</p>
          <label className="check">
            <input
              type="checkbox"
              checked={mute}
              onChange={(e) => {
                setMute(e.target.checked);
              }}
            />
            Always discard unsaved changes without asking
          </label>
          <footer>
            {cancel}
            <button
              onClick={() => {
                c.run(async () => {
                  if (mute) await muteWarning("warnDiscard");
                  await c.resolve(false);
                });
              }}
            >
              Discard
            </button>
            <button
              className="primary"
              onClick={() => {
                c.run(() => c.resolve(true));
              }}
            >
              Save
            </button>
          </footer>
        </>
      )}
      {p?.type === "delete" && (
        <>
          <h2>Delete {p.item.name}?</h2>
          {!!p.children.length && (
            <details>
              <summary>{p.children.length} items will also be deleted</summary>
              <ul>
                {p.children.map((child) => (
                  <li key={child.id}>
                    {pathName(c.library.entries, child.id)}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {p.item.kind === "environment" && <p>Includes personal overrides.</p>}
          {c.library.entries.some(
            (e) =>
              e.personal &&
              e.parent &&
              (e.parent === p.item.id ||
                p.children.some((child) => child.id === e.parent)),
          ) && (
            <p>Personal environments will move to Unassigned Environments.</p>
          )}
          <footer>
            {cancel}
            <button
              className="destroy"
              onClick={() => {
                c.run(() => c.remove());
              }}
            >
              Delete {p.item.kind}
            </button>
          </footer>
        </>
      )}
      {p?.type === "move" && (
        <>
          <h2>
            {p.duplicate ? "Duplicate" : "Move"} {p.item.name}
          </h2>
          {p.item.kind !== "collection" && (
            <label>
              Destination
              <Destination
                entries={c.library.entries}
                item={p.item}
                value={parent}
                change={(v) => {
                  choose(v);
                  position("");
                }}
              />
            </label>
          )}
          {p.item.kind !== "environment" && (
            <label>
              Position
              <select
                value={before}
                onChange={(e) => {
                  position(e.target.value);
                }}
              >
                <option value="">At the end</option>
                {targets.map((e) => (
                  <option key={e.id} value={e.id}>
                    Before {e.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <footer>
            {cancel}
            <button
              className="primary"
              disabled={
                !parent && !["collection", "environment"].includes(p.item.kind)
              }
              onClick={() => {
                if (p.duplicate) {
                  c.duplicate(p.item, parent);
                  return;
                }
                c.move(p.item, {
                  parent,
                  before: before || null,
                  version: p.version,
                });
              }}
            >
              {p.duplicate ? "Duplicate" : "Move"}
            </button>
          </footer>
        </>
      )}
      {p?.type === "personal" && <Personal c={c} initial={p.environment} />}
    </dialog>
  );
}
interface TreeProps {
  c: Client;
  owner: boolean;
}
function indexTree(tree: Entry[], query: string) {
  const byId = new Map(tree.map((e) => [e.id, e]));
  const branches = new Map<string | null, Entry[]>();
  const environments = new Map<string | null, Entry[]>();
  const matches = new Set<string>();
  for (const e of tree) {
    if (e.kind === "workspace") continue;
    const index = e.kind === "environment" ? environments : branches;
    const group = index.get(e.parent) ?? [];
    group.push(e);
    index.set(e.parent, group);
    if (
      query &&
      (e.name.toLowerCase().includes(query) ||
        e.exampleNames?.some((x) => x.name.toLowerCase().includes(query)))
    ) {
      let item: Entry | undefined = e;
      while (item && !matches.has(item.id)) {
        matches.add(item.id);
        item = item.parent ? byId.get(item.parent) : undefined;
      }
    }
  }
  return { byId, branches, environments, matches };
}

function Tree({
  c,
  owner,
  session,
}: {
  c: Client;
  owner: boolean;
  session: Session;
}) {
  const history = c.historyOpen;
  function showHistory(on: boolean) {
    c.showHistory(on);
  }
  const search = c.search;
  function setSearch(value: string) {
    c.treeSearch(value);
  }
  const newMenu = useTreeActions("New");
  const [expandedExamples, toggleExamples] = useState<string[]>([]);
  const closed = c.closed;
  function collapse(value: string[]) {
    c.collapse(value);
  }
  const tree = c.library.entries;
  const version = c.library.version;
  const query = search.toLowerCase().trim();
  const { byId, branches, environments, matches } = useMemo(
    () => indexTree(tree, query),
    [tree, query],
  );
  const [expandedEnvs, expandEnvs] = useState<string[]>([]);
  function environmentNode(parent: Entry | null, level: number) {
    const id = parent?.id ?? null;
    const scope = id ?? c.workspace;
    const items = environments.get(id);
    if (!items?.length || (query && !items.some((e) => matches.has(e.id))))
      return null;
    const active = byId.get(c.choices[scope] ?? "");
    const name = active?.name ?? "No environment";
    const open = !!query || expandedEnvs.includes(scope);
    const ownerName = parent?.name ?? "Workspace";
    return (
      <div className="environment-node">
        <div
          className="tree-row"
          style={{ paddingLeft: Math.min(7, level) * 13 + 3 }}
        >
          <button
            className="tree-link"
            aria-expanded={open}
            aria-label={"Environments for " + ownerName}
            title={
              active
                ? (pathName(tree, active.parent) || "Workspace") + " / " + name
                : name
            }
            onClick={() => {
              expandEnvs(
                open
                  ? expandedEnvs.filter((key) => key !== scope)
                  : [...expandedEnvs, scope],
              );
            }}
          >
            <Icon name={open ? "down" : "next"} />
            <Icon name="layers" />
            <span>Environments</span>
            <span className="environment-name">
              {active && <Icon name={active.personal ? "key" : "users"} />}
              {name}
            </span>
          </button>
          <button
            className="icon"
            aria-label={"New environment in " + ownerName}
            onClick={() => {
              c.create("environment", id);
            }}
          >
            <Icon name="add" />
          </button>
        </div>
        {open && items.map((e) => row(e, level + 1))}
      </div>
    );
  }
  function drop(ev: DragEvent, target: Entry) {
    ev.preventDefault();
    const item = tree.find(
      (e) => e.id === ev.dataTransfer.getData("text/plain"),
    );
    if (!item || target.id === item.id) return;
    if (item.kind === "environment") {
      if (target.kind === "collection" || target.kind === "folder")
        c.move(item, { parent: target.id, before: null, version });
      return;
    }
    const rect = ev.currentTarget.getBoundingClientRect();
    const y = (ev.clientY - rect.top) / rect.height;
    const inside =
      target.kind !== "request" &&
      item.kind !== "collection" &&
      y > 0.25 &&
      y < 0.75;
    const adjacent = tree.filter(
      (e) =>
        !e.personal &&
        e.parent === target.parent &&
        e.id !== item.id &&
        (target.parent || e.kind === "collection"),
    );
    const next = adjacent[adjacent.indexOf(target) + 1];
    c.move(item, {
      parent: inside ? target.id : target.parent,
      before: inside ? null : y < 0.5 ? target.id : (next?.id ?? null),
      version,
    });
  }
  function row(e: Entry, level = 0): ReactNode {
    const container = e.kind === "folder" || e.kind === "collection";
    if (query && !matches.has(e.id)) return null;
    const sub = branches.get(e.id) ?? [];
    const environment = e.kind === "environment";
    const scope = e.parent ?? c.workspace;
    const chosen = environment && c.choices[scope] === e.id;
    function activate() {
      if (!chosen && !c.savingSelection)
        c.run(() => c.setEnvironment({ scope, environment: e.id }));
    }
    const expanded = !!query || !closed.includes(e.id);
    const open = () => {
      c.run(() => c.open(e.id));
    };
    return (
      <div key={e.id}>
        <ActionRow
          name={e.name}
          actions={() => (
            <>
              {environment && <button onClick={open}>Open environment</button>}
              {environment && !e.personal && (
                <button
                  onClick={() => {
                    c.duplicate(e, e.parent, true);
                  }}
                >
                  Duplicate as personal
                </button>
              )}
              {e.personal ? (
                <button
                  onClick={() => {
                    c.guard(
                      c.tabs.filter((t) => t.item.id === e.id),
                      () => {
                        const current = c.library.entries.find(
                          (i) => i.id === e.id,
                        );
                        if (current) c.show({ type: "publish", item: current });
                      },
                    );
                  }}
                >
                  Publish to workspace…
                </button>
              ) : (
                <button
                  onClick={() => {
                    c.interchange("Export", e.id);
                  }}
                >
                  Export…
                </button>
              )}
              {container && (
                <button
                  onClick={() => {
                    c.interchange("Import", e.id);
                  }}
                >
                  Import into…
                </button>
              )}
              {e.kind === "collection" && (
                <>
                  <button
                    className="preview-action"
                    onClick={() => {
                      openPreview(c, e.id);
                    }}
                  >
                    Preview Swagger UI
                  </button>
                  <button
                    onClick={() => {
                      exportZip(c, e.id);
                    }}
                  >
                    Export Swagger UI
                  </button>
                </>
              )}
              {e.kind === "request" && (
                <button
                  onClick={() => {
                    c.run(async () => {
                      await c.open(e.id);
                      if (c.active) {
                        capture({ c, t: c.active });
                      }
                    });
                  }}
                >
                  Add example
                </button>
              )}
              {desktop && e.kind === "collection" && (
                <button
                  onClick={() => {
                    c.newContext(e.id);
                  }}
                >
                  Open in new tab
                </button>
              )}
              {container && (
                <>
                  <button
                    onClick={() => {
                      c.create("request", e.id);
                    }}
                  >
                    New request
                  </button>
                  <button
                    onClick={() => {
                      c.create("folder", e.id);
                    }}
                  >
                    New folder
                  </button>
                  <button
                    onClick={() => {
                      c.create("environment", e.id);
                    }}
                  >
                    New environment
                  </button>
                  <button
                    onClick={() => {
                      c.show({ type: "environments", item: e });
                    }}
                  >
                    Manage environments…
                  </button>
                </>
              )}
              <button
                onClick={() => {
                  c.run(async () => {
                    await c.open(e.id);
                    if (c.active) c.patch(c.active, { editing: true });
                  });
                }}
              >
                Rename or edit
              </button>
              {!container && (
                <button
                  onClick={() => {
                    if (e.kind === "environment")
                      c.show({
                        type: "move",
                        item: e,
                        version,
                        duplicate: true,
                      });
                    else c.duplicate(e);
                  }}
                >
                  {e.kind === "environment" ? "Duplicate to…" : "Duplicate"}
                </button>
              )}
              <button
                onClick={() => {
                  c.show({ type: "move", item: e, version });
                }}
              >
                Move to…
              </button>
              {(owner ||
                (e.kind !== "collection" &&
                  !sub.length &&
                  !environments.get(e.id)?.some((i) => !i.personal))) && (
                <button
                  className="danger"
                  onClick={() => {
                    c.askDelete(e);
                  }}
                >
                  Delete
                </button>
              )}
            </>
          )}
          style={{ paddingLeft: Math.min(7, level) * 13 + 3 }}
          data-active={
            c.active?.item.id === e.id &&
            !c.active.example &&
            !c.active.historical
          }
          data-request={e.kind === "request"}
          data-chosen={chosen}
          data-personal={e.personal}
          draggable
          onDragStart={(ev) => {
            ev.dataTransfer.setData("text/plain", e.id);
          }}
          onDragOver={(ev) => {
            if (e.kind !== "environment") ev.preventDefault();
          }}
          onDrop={(ev) => {
            if (e.kind !== "environment") drop(ev, e);
          }}
        >
          {!!e.exampleNames?.length && (
            <button
              className="icon"
              aria-label={"Examples " + e.name}
              onClick={() => {
                toggleExamples(
                  expandedExamples.includes(e.id)
                    ? expandedExamples.filter((x) => x !== e.id)
                    : [...expandedExamples, e.id],
                );
              }}
            >
              <Icon name={expandedExamples.includes(e.id) ? "down" : "next"} />
            </button>
          )}
          {container && (
            <button
              className="icon"
              aria-label={(expanded ? "Collapse " : "Expand ") + e.name}
              onClick={() => {
                collapse(
                  expanded
                    ? [...closed, e.id]
                    : closed.filter((id) => id !== e.id),
                );
              }}
            >
              <Icon name={expanded ? "down" : "next"} />
            </button>
          )}
          <button
            className="tree-link"
            title={
              environment
                ? (e.personal ? "Personal · " : "Shared · ") + e.name
                : e.name
            }
            aria-label={
              environment
                ? (e.personal ? "Personal " : "Shared ") + e.name
                : undefined
            }
            aria-pressed={environment ? chosen : undefined}
            onClick={open}
            onDoubleClick={environment ? activate : undefined}
            onKeyDown={
              environment
                ? (ev) => {
                    if (ev.key === "Enter") {
                      ev.preventDefault();
                      activate();
                    }
                  }
                : undefined
            }
          >
            <ItemIcon item={e} />
            <span>{e.name}</span>
            {chosen && <Icon name="check" />}
          </button>
          {e.kind === "collection" && (
            <button
              className="icon preview-api"
              title={"Preview Swagger UI for " + e.name}
              aria-label={"Preview Swagger UI for " + e.name}
              onClick={() => {
                openPreview(c, e.id);
              }}
            >
              <Icon name="swagger" />
            </button>
          )}
          {environment && !chosen && (
            <button
              className="mini use-environment"
              aria-label={"Use " + e.name}
              disabled={c.savingSelection}
              onClick={activate}
            >
              Use
            </button>
          )}
        </ActionRow>
        {(expandedExamples.includes(e.id) || query) &&
          e.exampleNames?.map((x) => {
            const openExample = () => {
              c.run(() => c.example(e.id, x.id));
            };
            return (
              <ActionRow
                key={x.id}
                name={x.name}
                style={{ paddingLeft: Math.min(7, level) * 13 + 36 }}
                data-active={
                  c.active?.item.id === e.id && c.active.example === x.id
                }
                actions={() => (
                  <>
                    <button onClick={openExample}>Edit example</button>
                    {x.hasInput && (
                      <button
                        onClick={() => {
                          c.run(async () => {
                            const item = await c.call<Item>("/items/" + e.id);
                            const example = item.settings.book?.examples?.find(
                              (entry) => entry.id === x.id,
                            );
                            if (!example?.input)
                              throw new Error(
                                "This example no longer has a request.",
                              );
                            exampleDraft(c, item.parent, example);
                          });
                        }}
                      >
                        Open as draft
                      </button>
                    )}
                    <button onClick={open}>Open parent request</button>
                  </>
                )}
              >
                <button
                  className="tree-link"
                  title={x.name}
                  onClick={openExample}
                >
                  <strong
                    className={x.status && x.status >= 400 ? "bad" : "good"}
                  >
                    {x.status ?? "◇"}
                  </strong>
                  <span>{x.name}</span>
                </button>
              </ActionRow>
            );
          })}
        {container && expanded && (
          <>
            {environmentNode(e, level + 1)}
            {sub.map((child) => row(child, level + 1))}
          </>
        )}
      </div>
    );
  }
  const collections = branches.get(null) ?? [];
  return (
    <aside>
      {desktop && (
        <div className="tabs">
          <button
            aria-pressed={!history}
            onClick={() => {
              showHistory(false);
            }}
          >
            Collections
          </button>
          <button
            aria-pressed={history}
            title={platform.access ? undefined : "Local storage unavailable"}
            onClick={() => {
              showHistory(true);
            }}
          >
            History{" "}
            {!platform.access && (
              <span className="warning" aria-label="Local storage unavailable">
                ●
              </span>
            )}
          </button>
        </div>
      )}
      {history ? (
        platform.access ? (
          <History c={c} />
        ) : (
          <section className="storage-status">
            <h3>Local storage unavailable</h3>
            <p>{session.storageError}</p>
            <button
              disabled={session.retrying}
              onClick={() => {
                void session.retryStorage();
              }}
            >
              {session.retrying ? "Retrying…" : "Retry"}
            </button>
          </section>
        )
      ) : (
        <>
          <div className="collection-bar">
            <b>{desktop ? "Library" : "Collections"}</b>
            <div className="collection-actions">
              {(
                [
                  ["Import", "import", "Import"],
                  ["Export", "export", "Export"],
                  ["History", "history", "Import history"],
                ] as const
              ).map(([view, icon, label]) => (
                <button
                  key={view}
                  className="mini"
                  aria-label={label}
                  title={label}
                  onClick={() => {
                    c.interchange(view);
                  }}
                >
                  <Icon name={icon} />
                  <span className={icon}>{label}</span>
                </button>
              ))}
              <button className="mini" {...newMenu.trigger} title="New">
                <Icon name="add" />
                <span className="new">New</span>
              </button>
            </div>
          </div>
          {newMenu.popover(() => (
            <>
              <button
                onClick={() => {
                  c.create("collection");
                }}
              >
                <Icon name="folder" />
                Collection
              </button>
              <button
                onClick={() => {
                  c.create("request");
                }}
              >
                <Icon name="globe" />
                Request
              </button>
              <button
                onClick={() => {
                  c.create("environment");
                }}
              >
                <Icon name="layers" />
                Environment
              </button>
            </>
          ))}
          <input
            value={search}
            aria-label="Search collections"
            type="search"
            placeholder="Search collections"
            onChange={(e) => {
              setSearch(e.target.value);
            }}
          />
          <div className="branches">
            {version < 0 && !c.offline && (
              <p className="note">Loading collections…</p>
            )}
            {version >= 0 && !collections.length && (
              <button
                className="mini"
                onClick={() => {
                  c.create("collection");
                }}
              >
                Create your first collection
              </button>
            )}
            {!!c.library.unassigned?.length && (
              <button
                className="tool unassigned"
                aria-pressed={c.unassignedOpen}
                onClick={() => {
                  c.openUnassigned();
                }}
              >
                <Icon name="key" />
                Unassigned Environments{" "}
                <span>{c.library.unassigned.length}</span>
              </button>
            )}
            {environmentNode(null, 0)}
            {collections.map((e) => row(e))}
          </div>
          <div className="subhead">
            <button
              className="tool"
              onClick={() => {
                c.run(() => c.open(c.path.split("/")[2] ?? ""));
              }}
            >
              <Icon name="layers" />
              Workspace variables
            </button>
            <button
              className="tool"
              onClick={() => {
                c.run(async () => {
                  await c.refresh();
                  c.show({ type: "personal" });
                });
              }}
            >
              <Icon name="grid" />
              Personal overrides
            </button>
            <button
              className="tool"
              onClick={() => {
                c.focus();
              }}
            >
              <Icon name="box" />
              Workspace overview
            </button>
          </div>
        </>
      )}{" "}
    </aside>
  );
}
export function LibraryView({
  c,
  owner,
  overview,
  session,
}: TreeProps & { overview: ReactNode; session: Session }) {
  useSyncExternalStore(c.subscribe, c.snapshot);
  useEffect(() => c.start(), [c]);
  const preferences = useLayout(platform.server + c.user);
  const { ref: workRef, width } = useSize();
  const narrow = width < sideThreshold;
  const mode = narrow ? "stack" : preferences.layout.mode;
  const activeTab = useRef<HTMLDivElement>(null);
  useEffect(() => {
    activeTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [c.active, c.unassignedOpen]);
  return (
    <main className="studio">
      <Split
        className="workspace-layout"
        kind="sidebar"
        preferences={preferences}
      >
        <Tree c={c} owner={owner} session={session} />
        <div className="work" ref={workRef}>
          <div className="tabstrip">
            <div className="open-tabs">
              {c.tabs.map((t) => {
                const label = tabLabel(t);
                const title = t.example ? label + " — " + t.item.name : label;
                return (
                  <div
                    key={t.key}
                    className="open-tab"
                    ref={c.active === t ? activeTab : null}
                    data-active={c.active === t}
                  >
                    <button
                      title={title}
                      onClick={() => {
                        c.focus(t);
                      }}
                    >
                      {t.preview ? (
                        <Icon name="swagger" />
                      ) : t.example ? (
                        <Icon name="flask" />
                      ) : (
                        <ItemIcon item={t.item} />
                      )}
                      <span>{label}</span>
                      {t.modified ? " •" : ""}
                    </button>
                    <button
                      className="icon"
                      aria-label={"Close " + title}
                      onClick={() => {
                        c.guard([t], () => {
                          c.drop(t);
                        });
                      }}
                    >
                      <Icon name="close" />
                    </button>
                  </div>
                );
              })}
              {c.unassignedTab && (
                <div
                  className="open-tab"
                  data-active={c.unassignedOpen}
                  ref={c.unassignedOpen ? activeTab : null}
                >
                  <button
                    onClick={() => {
                      c.openUnassigned();
                    }}
                  >
                    <Icon name="key" />
                    <span>Unassigned Environments</span>
                  </button>
                  <button
                    className="icon"
                    aria-label="Close Unassigned Environments"
                    onClick={() => {
                      c.closeUnassigned();
                    }}
                  >
                    <Icon name="close" />
                  </button>
                </div>
              )}
              <button
                className="icon"
                aria-label="New request"
                onClick={() => {
                  c.create("request", c.active?.item.parent ?? null);
                }}
              >
                <Icon name="add" />
              </button>
            </div>
            {c.active?.item.kind === "request" && !c.active.example && (
              <div
                className="layouts"
                role="group"
                aria-label="Response layout"
              >
                <button
                  className="icon"
                  aria-label="Side by side"
                  aria-pressed={mode === "side"}
                  disabled={narrow}
                  title={
                    narrow
                      ? "Side by side needs more editor width"
                      : "Side by side"
                  }
                  onClick={() => {
                    preferences.change({ mode: "side" });
                  }}
                >
                  <Icon name="side" />
                </button>
                <button
                  className="icon"
                  aria-label="Top and bottom"
                  aria-pressed={mode === "stack"}
                  title="Top and bottom"
                  onClick={() => {
                    preferences.change({ mode: "stack" });
                  }}
                >
                  <Icon name="stack" />
                </button>
              </div>
            )}
            {!c.unassignedOpen && <EnvironmentPicker c={c} />}
          </div>
          {c.unassignedTab && <Unassigned c={c} />}
          {c.active ? (
            <Scope.Provider value={{ c, t: c.active }}>
              <Editor
                key={c.active.key}
                c={c}
                t={c.active}
                preferences={preferences}
                mode={mode}
              />
            </Scope.Provider>
          ) : (
            !c.unassignedOpen && <div className="overview">{overview}</div>
          )}
          {c.offline && (
            <div role="status" className="notice">
              Disconnected. Retrying…
              <button
                onClick={() => {
                  c.run(() => c.refresh());
                }}
              >
                Retry
              </button>
            </div>
          )}
        </div>
      </Split>
      {c.swaggerSetup && <SetupWizard c={c} mode={c.swaggerSetup} />}
      {c.pendingPreview && (
        <PreviewImages
          key={c.pendingPreview.key}
          info={c.pendingPreview}
          c={c}
        />
      )}
      {c.exchange && (
        <Exchange
          key={c.exchange.view + c.exchange.id}
          c={c}
          mode={c.exchange}
        />
      )}
      {c.prompt && <Prompt c={c} />}
    </main>
  );
}
