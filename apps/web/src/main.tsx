import {
  notice,
  tr,
  labelText,
  applyLanguages,
  languageState,
  useLanguages,
} from "./i18n";
import { LanguagePicker } from "./LanguagePicker";
import { decide, problem } from "./feedback";
import { Access, Help } from "./accounts";
import { Mcp, type McpDraft } from "./mcp/panel";
import { prefix } from "./platform";
import { desktop, platform } from "./platform";
import { Session } from "./session";
import { Settings } from "./Settings";
import { Servers, Modal } from "./controls";
import { LibraryView } from "./library";
import { useRef, useState, useEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import type { Workspace } from "../../../common/api/index.js";
import { api, authChanged, errorMessage, load, type Page } from "./api";
import { Authentication } from "./forms";
import { Badge, WorkspaceDialog } from "./workspace-dialog";
import { Brand, Icon } from "./icons";
import { SkinPicker } from "./SkinPicker";
import "./styles.less";

const root = document.getElementById("root");
if (!root) throw new Error("Missing root element");
const app = createRoot(root);

function Workspaces({ page }: { page: Extract<Page, { view: "signedIn" }> }) {
  const { user } = page;
  const [skin, setSkin] = useState(page.skin);
  const [session] = useState(
    () => new Session(user.id, page.current?.id, page.saved),
  );
  useSyncExternalStore(session.subscribe, session.snapshot);
  useEffect(() => session.start(), [session]);
  const [workspaces, setWorkspaces] = useState(page.workspaces);
  const [access, openAccess] = useState("");
  const [panel, show] = useState<"servers" | "settings" | "mcp" | null>(null);
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  const draft = useRef<McpDraft>(null);
  const current = workspaces.find((w) => w.id === session.active?.workspace);
  const home = desktop ? !current : page.home;
  function edited(saved: Workspace) {
    setWorkspaces((previous) =>
      [...previous.filter((w) => w.id !== saved.id), saved].sort(
        (a, b) =>
          a.name.localeCompare(b.name) ||
          a.owner.username.localeCompare(b.owner.username),
      ),
    );
    if (!workspaces.some((w) => w.id === saved.id)) {
      if (desktop) session.open(saved.id);
      else window.location.assign(prefix + "/workspaces/" + saved.id);
    }
  }
  function go(id: string) {
    switcher.current?.hidePopover();
    if (id) session.open(id);
    else session.focus();
  }
  const [dialog, setDialog] = useState<"create" | Workspace | null>(null);
  const switcher = useRef<HTMLDivElement>(null);

  function create() {
    switcher.current?.hidePopover();
    if (desktop) setDialog("create");
    else
      session.guard(() => {
        setDialog("create");
      });
  }
  async function signOut() {
    try {
      const response = await api<{ revoked: boolean } | undefined>(
        "/auth/logout",
        {},
      );
      if (response?.revoked === false)
        await decide({
          title: tr("Signed out locally"),
          message: tr("Couldn’t confirm sign-out on the server."),
        });
      if (!desktop) window.history.replaceState(null, "", prefix + "/");
      authChanged();
    } catch (err) {
      problem(errorMessage(err), tr("Sign out failed"));
    }
  }
  const createButton = (
    <button className="primary" onClick={create}>
      <Icon name="add" />
      {tr("Create workspace")}
    </button>
  );
  return (
    <div
      className={desktop ? "desktop" : ""}
      onClickCapture={(e) => {
        if (!desktop || !(e.target instanceof Element)) return;
        const link = e.target.closest("a");
        if (!link || link.target === "_blank") return;
        e.preventDefault();
        go(link.getAttribute("href")?.split("/")[2] ?? "");
      }}
    >
      <Help />
      {access && !session.locked && (
        <Access
          mode={access}
          workspace={current?.id ?? ""}
          close={() => {
            openAccess("");
          }}
        />
      )}
      {session.locked && (
        <div className="locked">
          <Authentication setup={false} reauth={(id) => session.unlock(id)} />
        </div>
      )}
      {session.recovery && !session.locked && <Recovery session={session} />}
      {panel === "servers" && !session.locked && (
        <Servers
          close={() => {
            show(null);
          }}
          leave={(proceed) => {
            show(null);
            session.leave(proceed);
          }}
        />
      )}
      {(panel === "settings" || panel === "mcp") && !session.locked && (
        <Settings
          mcp={panel === "mcp"}
          draft={draft}
          setTarget={setTarget}
          workspaces={workspaces}
          initialWorkspace={current?.id}
          skin={skin}
          setSkin={setSkin}
          close={() => {
            show(null);
            session.clients.forEach((c) => {
              c.run(() => c.refresh());
            });
            session.changed();
          }}
        />
      )}
      <div hidden={session.locked} inert={session.locked}>
        <header>
          <a href={prefix + "/"} aria-label={tr("TG API Manager home")}>
            <Brand />
          </a>
          <span className="divider" />
          {desktop && (
            <button
              className="switch"
              onClick={() => {
                show("servers");
              }}
            >
              <Icon name="server" />
              <span>{platform.name}</span>
              <Icon name="down" />
            </button>
          )}
          <button
            className="switch"
            popoverTarget="switcher"
            aria-label={tr("Switch workspace")}
          >
            <Icon name="grid" />
            <span>{current?.name ?? tr("Workspaces")}</span>
            <Icon name="down" />
          </button>
          <div popover="auto" className="menu" ref={switcher} id="switcher">
            <a href={prefix + "/"}>
              <Icon name="grid" />
              {tr("All workspaces")}
            </a>
            {workspaces.length > 0 && (
              <div className="choices">
                {workspaces.map((w) => (
                  <a key={w.id} href={prefix + "/workspaces/" + w.id}>
                    <Badge workspace={w} />
                    <span>
                      {w.name}
                      <small>@{w.owner.username}</small>
                    </span>
                    {current?.id === w.id && <Icon name="check" />}
                  </a>
                ))}
              </div>
            )}
            <button onClick={create}>
              <Icon name="add" />
              {tr("Create workspace")}
            </button>
          </div>
          {desktop && !session.locked && (
            <Mcp
              session={session}
              workspaces={workspaces}
              target={target}
              draft={draft}
              onOpen={() => {
                show("mcp");
              }}
              onClose={() => {
                show(null);
              }}
            />
          )}

          <LanguagePicker signedIn locked={session.locked} />
          <SkinPicker saved={skin} setSaved={setSkin} locked={session.locked} />
          <button
            className="account"
            popoverTarget="account"
            aria-label={tr("Account menu")}
          >
            <span className="avatar">
              {Array.from(user.displayName)[0]?.toUpperCase()}
            </span>
            <Icon name="down" />
          </button>
          <div popover="auto" className="menu" id="account">
            <div className="identity">
              {user.displayName}
              <small>@{user.username}</small>
            </div>
            <button
              onClick={() => {
                show("settings");
              }}
            >
              {tr("Settings")}
            </button>
            <button
              onClick={() => {
                openAccess("Account security");
              }}
            >
              {tr("Account security & administration")}
            </button>
            <button
              onClick={() => window.dispatchEvent(new CustomEvent("tgam-help"))}
            >
              {tr("Scripting reference")}
            </button>
            <button
              onClick={() => {
                openAccess("About TGAM");
              }}
            >
              {tr("About TGAM")}
            </button>
            {desktop && (
              <button
                onClick={() => {
                  show("servers");
                }}
              >
                {tr("Manage servers")}
              </button>
            )}
            <button
              onClick={() => {
                session.leave(() => {
                  void signOut();
                });
              }}
            >
              <Icon name="exit" />
              {tr("Sign out")}
            </button>
          </div>
        </header>
        {desktop && (
          <nav className="desktop-tabs" aria-label={tr("Workspace tabs")}>
            {session.clients.map((c) => {
              const label = workspaces.find((w) => w.id === c.workspace)?.name;
              const collection = c.library.entries.find(
                (e) => e.id === c.collection,
              );
              return (
                <div
                  key={c.key}
                  className={c === session.active ? "active" : ""}
                >
                  <button
                    onClick={() => {
                      session.focus(c);
                    }}
                  >
                    <span>
                      {label}
                      {collection && " / " + collection.name}
                      {c.tabs.some((t) => t.modified) ? " •" : ""}
                    </span>
                  </button>
                  <button
                    aria-label={tr("Close workspace") + " " + (label ?? "")}
                    onClick={() => {
                      session.close(c);
                    }}
                  >
                    <Icon name="close" />
                  </button>
                </div>
              );
            })}
            <button
              aria-label={tr("New workspace tab")}
              onClick={() => {
                session.focus();
              }}
            >
              <Icon name="add" />
            </button>
          </nav>
        )}
        <div className={current ? "" : "content"}>
          {home ? (
            <>
              <div className="line">
                <h1>{tr("Workspaces")}</h1>
                {desktop && !platform.access && (
                  <button
                    disabled={session.retrying}
                    title={notice(session.storageError)}
                    onClick={() => {
                      void session.retryStorage();
                    }}
                  >
                    {tr("Retry local storage")}
                  </button>
                )}
                {workspaces.length > 0 && createButton}
              </div>
              {workspaces.length === 0 ? (
                <section className="empty">
                  <Icon name="box" />
                  <h2>{tr("Create your first workspace")}</h2>
                  {createButton}
                </section>
              ) : (
                <section className="list" aria-label={tr("Workspaces")}>
                  <div className="columns labels">
                    <span>{tr("Workspace")}</span>
                    <span>{tr("Owner")}</span>
                    <span>{tr("Your role")}</span>
                  </div>
                  {workspaces.map((w) => (
                    <a
                      key={w.id}
                      className="columns row"
                      href={prefix + "/workspaces/" + w.id}
                    >
                      <span className="title">
                        <Badge workspace={w} />
                        {w.name}
                      </span>
                      <span className="owner">@{w.owner.username}</span>
                      <span className="role">{labelText(w.role)}</span>
                      <Icon name="next" />
                    </a>
                  ))}
                </section>
              )}
            </>
          ) : (
            <>
              {!current && (
                <a className="back" href={prefix + "/"}>
                  <Icon name="back" />
                  {tr("All workspaces")}
                </a>
              )}
              {!current && <h1>{tr("Workspace unavailable")}</h1>}
            </>
          )}
        </div>
        {session.clients.map((client) => {
          const current = workspaces.find((w) => w.id === client.workspace);
          if (!current) return null;
          return (
            <div key={client.key} hidden={client !== session.active}>
              <LibraryView
                username={user.username}
                session={session}
                c={client}
                owner={current.role === "owner"}
                overview={
                  <section className="detail">
                    <div className="line">
                      <div className="title">
                        <Badge workspace={current} />
                        <h1>{current.name}</h1>
                      </div>
                      {current.role === "owner" && (
                        <button
                          onClick={() => {
                            setDialog(current);
                          }}
                        >
                          <Icon name="edit" />
                          {tr("Edit workspace")}
                        </button>
                      )}
                    </div>
                    {current.role === "owner" && (
                      <button
                        onClick={() => {
                          openAccess("Members");
                        }}
                      >
                        {tr("Manage members")}
                      </button>
                    )}
                    {current.description && <p>{current.description}</p>}
                    <dl>
                      <dt>{tr("Owner")}</dt>
                      <dd>@{current.owner.username}</dd>
                      <dt>{tr("Your role")}</dt>
                      <dd>
                        <span className="role">{labelText(current.role)}</span>
                      </dd>
                    </dl>
                  </section>
                }
              />
            </div>
          );
        })}
        {dialog && !session.locked && (
          <WorkspaceDialog
            onSaved={edited}
            workspace={dialog === "create" ? null : dialog}
            onClose={() => {
              setDialog(null);
            }}
          />
        )}
      </div>
    </div>
  );
}

function Recovery({ session }: { session: Session }) {
  const drafts =
    session.recovery?.contexts.flatMap((ctx, i) =>
      ctx.tabs.flatMap((t, j) =>
        t.draft
          ? [
              {
                id: String(i) + "-" + String(j),
                name: t.draft.name || "Untitled",
              },
            ]
          : [],
      ),
    ) ?? [];
  const [selected, choose] = useState(new Set(drafts.map((d) => d.id)));
  return (
    <Modal
      close={() => {
        session.recover(selected);
      }}
    >
      <h2>{tr("Recover unsaved changes")}</h2>
      {drafts.map((d) => (
        <label className="check" key={d.id}>
          <input
            type="checkbox"
            checked={selected.has(d.id)}
            onChange={(e) => {
              const next = new Set(selected);
              if (e.target.checked) next.add(d.id);
              else next.delete(d.id);
              choose(next);
            }}
          />
          {d.name}
        </label>
      ))}
      <footer>
        <button
          onClick={() => {
            session.recover(new Set());
          }}
        >
          {tr("Discard all")}
        </button>
        <button
          className="primary"
          onClick={() => {
            session.recover(selected);
          }}
        >
          {tr("Restore selected")}
        </button>
      </footer>
    </Modal>
  );
}
function Login({ setup }: { setup: boolean }) {
  const [manage, show] = useState(false);
  return (
    <>
      <Authentication setup={setup} />
      {desktop && <Mcp />}
      {desktop && (
        <>
          <button
            className="switch-server"
            onClick={() => {
              show(true);
            }}
          >
            {tr("Switch server")}
          </button>
          {manage && (
            <Servers
              close={() => {
                show(false);
              }}
            />
          )}
        </>
      )}
    </>
  );
}
window.addEventListener("pageshow", (event) => {
  if (event.persisted) window.location.reload();
});
applyLanguages(languageState().configured);
window.addEventListener("languagechange", () => {
  applyLanguages(languageState().configured);
});
function Application({ page, error }: { page?: Page; error?: unknown }) {
  useLanguages();
  if (page?.view === "signedIn") return <Workspaces page={page} />;
  return (
    <>
      <LanguagePicker />
      {page?.view === "servers" ? (
        <>
          <Servers />
          <Mcp />
        </>
      ) : page ? (
        <Login setup={page.view === "setup"} />
      ) : error ? (
        <Failure error={error} />
      ) : (
        <main className="center">{tr("Loading…")}</main>
      )}
    </>
  );
}
app.render(<Application />);
(location.hash.startsWith("#reset=")
  ? Promise.resolve({ view: "login" } as const)
  : load()
)
  .then((page) => {
    app.render(<Application page={page} />);
  })
  .catch((error: unknown) => {
    app.render(<Application error={error} />);
  });
function Failure({ error }: { error: unknown }) {
  return (
    <main className="center">
      <section className="card">
        <h2>{notice(errorMessage(error))}</h2>
        {desktop && (
          <button
            onClick={() => {
              app.render(<Application page={{ view: "servers" }} />);
            }}
          >
            {tr("Manage servers")}
          </button>
        )}
        <button
          onClick={() => {
            window.location.reload();
          }}
        >
          {tr("Retry")}
        </button>
      </section>
    </main>
  );
}
