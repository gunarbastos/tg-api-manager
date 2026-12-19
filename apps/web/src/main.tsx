import { Client } from "./client";
import { LibraryView } from "./library";
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Workspace } from "../../../common/api/index.js";
import { api, authChanged, errorMessage, load, type Page } from "./api";
import { Authentication } from "./forms";
import { Badge, WorkspaceDialog } from "./workspace-dialog";
import { Brand, Icon } from "./icons";
import "./styles.less";

const root = document.getElementById("root");
if (!root) throw new Error("Missing root element");
const app = createRoot(root);

function Workspaces({ page }: { page: Extract<Page, { view: "signedIn" }> }) {
  const { user, home } = page;
  const [client] = useState(() => new Client(page.current?.id ?? "", user.id));
  const [current, setCurrent] = useState(page.current);
  const [workspaces, setWorkspaces] = useState(page.workspaces);
  function edited(saved: Workspace) {
    setCurrent(saved);
    setWorkspaces((previous) =>
      previous
        .map((w) => (w.id === saved.id ? saved : w))
        .sort(
          (a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) ||
            a.owner.username.localeCompare(b.owner.username),
        ),
    );
  }
  const [dialog, setDialog] = useState<"create" | Workspace | null>(null);
  const switcher = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  function create() {
    switcher.current?.hidePopover();
    client.guard(client.tabs, () => {
      setDialog("create");
    });
  }
  async function signOut() {
    try {
      await api("/auth/logout", {});
      window.history.replaceState(null, "", "/");
      authChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  const createButton = (
    <button className="primary" onClick={create}>
      <Icon name="add" />
      Create workspace
    </button>
  );
  return (
    <>
      <header>
        <a href="/" aria-label="TG API Manager home">
          <Brand />
        </a>
        <span className="divider" />
        <button
          className="switch"
          popoverTarget="switcher"
          aria-label="Switch workspace"
        >
          <Icon name="grid" />
          <span>{current?.name ?? "Workspaces"}</span>
          <Icon name="down" />
        </button>
        <div popover="auto" className="menu" ref={switcher} id="switcher">
          <a href="/">
            <Icon name="grid" />
            All workspaces
          </a>
          {workspaces.length > 0 && (
            <div className="choices">
              {workspaces.map((w) => (
                <a key={w.id} href={"/workspaces/" + w.id}>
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
            Create workspace
          </button>
        </div>
        <button
          className="account"
          popoverTarget="account"
          aria-label="Account menu"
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
              client.guard(client.tabs, () => {
                void signOut();
              });
            }}
          >
            <Icon name="exit" />
            Sign out
          </button>
          {error && <div role="alert">{error}</div>}
        </div>
      </header>
      <div className={current ? "" : "content"}>
        {home ? (
          <>
            <div className="line">
              <h1>Workspaces</h1>
              {workspaces.length > 0 && createButton}
            </div>
            {workspaces.length === 0 ? (
              <section className="empty">
                <Icon name="box" />
                <h2>Create your first workspace</h2>
                {createButton}
              </section>
            ) : (
              <section className="list" aria-label="Workspaces">
                <div className="columns labels">
                  <span>Workspace</span>
                  <span>Owner</span>
                  <span>Your role</span>
                </div>
                {workspaces.map((w) => (
                  <a
                    key={w.id}
                    className="columns row"
                    href={"/workspaces/" + w.id}
                  >
                    <span className="title">
                      <Badge workspace={w} />
                      {w.name}
                    </span>
                    <span className="owner">@{w.owner.username}</span>
                    <span className="role">{w.role}</span>
                    <Icon name="next" />
                  </a>
                ))}
              </section>
            )}
          </>
        ) : (
          <>
            {!current && (
              <a className="back" href="/">
                <Icon name="back" />
                All workspaces
              </a>
            )}
            {current ? (
              <LibraryView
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
                          Edit workspace
                        </button>
                      )}
                    </div>
                    {current.description && <p>{current.description}</p>}
                    <dl>
                      <dt>Owner</dt>
                      <dd>@{current.owner.username}</dd>
                      <dt>Your role</dt>
                      <dd>
                        <span className="role">{current.role}</span>
                      </dd>
                    </dl>
                  </section>
                }
              />
            ) : (
              <h1>Workspace unavailable</h1>
            )}
          </>
        )}
      </div>
      {dialog && (
        <WorkspaceDialog
          onSaved={edited}
          workspace={dialog === "create" ? null : dialog}
          onClose={() => {
            setDialog(null);
          }}
        />
      )}
    </>
  );
}

window.addEventListener("pageshow", (event) => {
  if (event.persisted) window.location.reload();
});
app.render(<main className="center">Loading…</main>);
load()
  .then((page) => {
    app.render(
      page.view === "signedIn" ? (
        <Workspaces page={page} />
      ) : (
        <Authentication setup={page.view === "setup"} />
      ),
    );
  })
  .catch((error: unknown) => {
    app.render(
      <main className="center">
        <section className="card">
          <h2>{errorMessage(error)}</h2>
          <button
            onClick={() => {
              window.location.reload();
            }}
          >
            Retry
          </button>
        </section>
      </main>,
    );
  });
