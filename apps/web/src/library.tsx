import { capture } from "./exchange/book";
import { Exchange } from "./exchange/dialog";
import "./exchange/book.less";
import { desktop, platform } from "./platform";
import { Scope } from "./edit/journal";
import { History } from "./controls";
import { Split, useLayout, useSize } from "./split";
import { sideThreshold } from "./layout";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type DragEvent,
} from "react";
import type { Entry } from "../../../common/api/rest";
import { children, type Client } from "./client";
import { Destination, Editor } from "./editor";
import { Icon } from "./icons";
import "./library.less";

function Personal({ c }: { c: Client }) {
  const [key, name] = useState(""),
    [value, secret] = useState("");
  const [environment, choose] = useState(c.environment);
  const [busy, setBusy] = useState(false);
  const items = c.library.personal.filter((p) => p.environment === environment);
  const existing = items.find((p) => p.key === key);
  function update(action: () => Promise<unknown>) {
    setBusy(true);
    c.run(async () => {
      try {
        await action();
        secret("");
        name("");
        c.report("");
        await c.refresh();
      } finally {
        setBusy(false);
      }
    });
  }
  return (
    <>
      <h2>Personal overrides</h2>
      <p className="note">
        Private to your account. Values are encrypted and used when sending
        requests. Reference them as {"{{key}}"}.
      </p>
      <label>
        Applies to
        <select
          value={environment ?? ""}
          onChange={(e) => {
            choose(e.target.value || null);
            secret("");
            name("");
          }}
        >
          <option value="">All environments</option>
          {c.library.entries
            .filter((e) => e.kind === "environment")
            .map((e) => (
              <option key={e.id} value={e.id}>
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
              name(p.key);
              secret("");
            }}
          >
            {p.key}
          </button>
          ••••••
          <button
            className="mini danger"
            disabled={busy}
            onClick={() => {
              if (window.confirm("Delete personal override " + p.key + "?"))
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
          <input
            value={key}
            onChange={(e) => {
              name(e.target.value);
            }}
            required
          />
        </label>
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
        <div role="alert" className="form-error">
          {c.message}
        </div>
        <footer>
          <button
            type="button"
            onClick={() => {
              c.show(null);
            }}
          >
            Done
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
  const cancel = (
    <button
      onClick={() => {
        c.show(null);
      }}
    >
      Cancel
    </button>
  );
  const targets = c.library.entries.filter(
    (e) =>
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
      {p?.type === "unsaved" && (
        <>
          <h2>Save changes?</h2>
          <p className="note">
            {p.tabs.map((t) => t.item.name || "Untitled").join(", ")}
          </p>
          <footer>
            {cancel}
            <button
              onClick={() => {
                c.run(() => c.resolve(false));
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
          <p className="note">
            Permanently delete this {p.item.kind}
            {["collection", "folder"].includes(p.item.kind)
              ? " and its " +
                String(p.children.filter((e) => e.kind === "folder").length) +
                " folders and " +
                String(p.children.filter((e) => e.kind === "request").length) +
                " requests"
              : ""}
            ?{" "}
            {p.item.kind === "environment"
              ? "Its personal overrides will also be deleted."
              : ""}{" "}
            Any open drafts for deleted items will be lost.
          </p>
          <div role="alert" className="form-error">
            {c.message}
          </div>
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
          <h2>Move {p.item.name}</h2>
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
          <footer>
            {cancel}
            <button
              className="primary"
              disabled={!parent && p.item.kind !== "collection"}
              onClick={() => {
                c.move(p.item, {
                  parent,
                  before: before || null,
                  version: p.version,
                });
              }}
            >
              Move
            </button>
          </footer>
        </>
      )}
      {p?.type === "personal" && <Personal c={c} />}
    </dialog>
  );
}
interface TreeProps {
  c: Client;
  owner: boolean;
}
function Tree({ c, owner }: { c: Client; owner: boolean }) {
  const [history, showHistory] = useState(false);
  const search = c.search;
  function setSearch(value: string) {
    c.treeSearch(value);
  }
  const [menu, select] = useState("");
  const [expandedExamples, toggleExamples] = useState<string[]>([]);
  const closed = c.closed;
  function collapse(value: string[]) {
    c.collapse(value);
  }
  const tree = c.library.entries;
  const version = c.library.version;
  const query = search.toLowerCase().trim();
  function drop(ev: DragEvent, target: Entry) {
    ev.preventDefault();
    const item = tree.find(
      (e) => e.id === ev.dataTransfer.getData("text/plain"),
    );
    if (!item || target.id === item.id) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    const y = (ev.clientY - rect.top) / rect.height;
    const inside =
      target.kind !== "request" &&
      item.kind !== "collection" &&
      y > 0.25 &&
      y < 0.75;
    const adjacent = tree.filter(
      (e) =>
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
    const sub = tree.filter((t) => t.parent === e.id);
    if (
      query &&
      e.kind !== "environment" &&
      ![e, ...children(tree, e.id)].some(
        (t) =>
          t.name.toLowerCase().includes(query) ||
          t.exampleNames?.some((e) => e.name.toLowerCase().includes(query)),
      )
    )
      return null;
    const expanded = !!query || !closed.includes(e.id);
    const open = () => {
      c.run(() => c.open(e.id));
    };
    return (
      <div key={e.id}>
        <div
          className="tree-row"
          style={{ paddingLeft: Math.min(7, level) * 13 + 3 }}
          data-active={c.active?.item.id === e.id}
          draggable={e.kind !== "environment"}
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
          <button className="tree-link" title={e.name} onClick={open}>
            {e.kind === "request" ? (
              <strong className={e.method}>{e.method}</strong>
            ) : (
              <Icon
                name={
                  e.kind === "collection"
                    ? "box"
                    : container
                      ? "folder"
                      : "layers"
                }
              />
            )}
            <span>{e.name}</span>
          </button>
          <button
            className="icon dots"
            aria-label={"Actions for " + e.name}
            aria-expanded={menu === e.id}
            onClick={() => {
              select(menu === e.id ? "" : e.id);
            }}
          >
            ···
          </button>
        </div>
        {menu === e.id && (
          <div
            className="options"
            onClick={() => {
              select("");
            }}
          >
            <button
              onClick={() => {
                c.interchange("Export", e.id);
              }}
            >
              Export…
            </button>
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
                  onClick={() => {
                    c.interchange("Preview", e.id);
                  }}
                >
                  Preview Swagger UI
                </button>
                <button
                  onClick={() => {
                    c.interchange("ZIP", e.id);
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
                  c.duplicate(e);
                }}
              >
                Duplicate
              </button>
            )}
            {e.kind !== "environment" && (
              <button
                onClick={() => {
                  c.show({ type: "move", item: e, version });
                }}
              >
                Move to…
              </button>
            )}
            {(owner || (e.kind !== "collection" && !sub.length)) && (
              <button
                className="danger"
                onClick={() => {
                  c.askDelete(e);
                }}
              >
                Delete
              </button>
            )}
          </div>
        )}
        {(expandedExamples.includes(e.id) || query) &&
          e.exampleNames?.map((x) => (
            <div
              className="tree-row"
              style={{ paddingLeft: Math.min(level + 2, 8) * 13 }}
              key={x.id}
            >
              <button
                className="tree-link"
                onClick={() => {
                  c.run(() => c.example(e.id, x.id));
                }}
              >
                <strong
                  className={x.status && x.status >= 400 ? "bad" : "good"}
                >
                  {x.status ?? "◇"}
                </strong>
                <span>{x.name}</span>
              </button>
            </div>
          ))}
        {container && expanded && sub.map((child) => row(child, level + 1))}
      </div>
    );
  }
  const collections = tree.filter((e) => e.kind === "collection");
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
            disabled={!platform.access}
            onClick={() => {
              showHistory(true);
            }}
          >
            History
          </button>
        </div>
      )}
      {history ? (
        <History c={c} />
      ) : (
        <>
          <div className="line">
            <b>{desktop ? "Library" : "Collections"}</b>
            <button
              className="mini"
              onClick={() => {
                c.interchange("Import");
              }}
            >
              Import
            </button>
            <button
              className="icon"
              aria-label="Interchange options"
              onClick={() => {
                select(menu === "more" ? "" : "more");
              }}
            >
              ···
            </button>
            <button
              className="mini"
              onClick={() => {
                select(menu === "new" ? "" : "new");
              }}
            >
              <Icon name="add" />
              New
            </button>
          </div>
          {menu === "more" && (
            <div className="options">
              <button
                onClick={() => {
                  select("");
                  c.interchange("Export");
                }}
              >
                Export…
              </button>
              <button
                onClick={() => {
                  select("");
                  c.interchange("History");
                }}
              >
                Import history
              </button>
            </div>
          )}
          {menu === "new" && (
            <div
              className="options"
              onClick={() => {
                select("");
              }}
            >
              <button
                onClick={() => {
                  c.create("collection");
                }}
              >
                Collection
              </button>
              <button
                onClick={() => {
                  c.create("request");
                }}
              >
                Request
              </button>
              <button
                onClick={() => {
                  c.create("environment");
                }}
              >
                Environment
              </button>
            </div>
          )}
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
            {collections.map((e) => row(e))}
          </div>
          <div className="line subhead">
            <b>Environments</b>
            <button
              className="icon"
              aria-label="New environment"
              onClick={() => {
                c.create("environment");
              }}
            >
              <Icon name="add" />
            </button>
          </div>
          {tree.filter((e) => e.kind === "environment").map((e) => row(e))}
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
}: TreeProps & { overview: ReactNode }) {
  useSyncExternalStore(c.subscribe, c.snapshot);
  useEffect(() => c.start(), [c]);
  const preferences = useLayout(platform.server + c.user);
  const { ref: workRef, width } = useSize();
  const narrow = width < sideThreshold;
  const mode = narrow ? "stack" : preferences.layout.mode;
  const activeTab = useRef<HTMLDivElement>(null);
  useEffect(() => {
    activeTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [c.active]);
  return (
    <main className="studio">
      <Split
        className="workspace-layout"
        kind="sidebar"
        preferences={preferences}
      >
        <Tree c={c} owner={owner} />
        <div className="work" ref={workRef}>
          <div className="tabstrip">
            <div className="open-tabs">
              {c.tabs.map((t) => (
                <div
                  key={t.key}
                  className="open-tab"
                  ref={c.active === t ? activeTab : null}
                  data-active={c.active === t}
                >
                  <button
                    onClick={() => {
                      c.focus(t);
                    }}
                  >
                    {t.item.kind === "request" && (
                      <strong className={t.item.request.method}>
                        {t.item.request.method}
                      </strong>
                    )}
                    <span>
                      {t.historical ? "History · " : ""}
                      {t.item.name || "Untitled"}
                    </span>
                    {t.modified ? " •" : ""}
                  </button>
                  <button
                    className="icon"
                    aria-label={"Close " + (t.item.name || "Untitled")}
                    onClick={() => {
                      c.guard([t], () => {
                        c.drop(t);
                      });
                    }}
                  >
                    <Icon name="close" />
                  </button>
                </div>
              ))}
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
            {c.active?.item.kind === "request" && (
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
            <select
              aria-label="Active environment"
              value={c.environment ?? ""}
              onChange={(e) => {
                c.setEnvironment(e.target.value || null);
              }}
            >
              <option value="">No environment</option>
              {c.library.entries
                .filter((e) => e.kind === "environment")
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
            </select>
          </div>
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
            <div className="overview">{overview}</div>
          )}
          <div role="alert" className="notice">
            {c.offline ? (
              <>
                <span>Disconnected. Retrying…</span>
                <button
                  onClick={() => {
                    c.run(() => c.refresh());
                  }}
                >
                  Retry
                </button>
              </>
            ) : (
              c.message
            )}
            {c.message && (
              <button
                aria-label="Dismiss"
                className="icon"
                onClick={() => {
                  c.report("");
                }}
              >
                <Icon name="close" />
              </button>
            )}
          </div>
        </div>
      </Split>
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
