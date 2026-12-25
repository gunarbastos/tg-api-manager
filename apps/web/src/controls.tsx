import { invalid, problem } from "./feedback";
import { useEffect, useState, useRef, type ReactNode } from "react";
import { errorMessage } from "./api";
import {
  local,
  platform,
  profiles,
  type Profile,
  type Profiles,
  type HistoryEntry,
} from "./platform";
import { Brand } from "./icons";
import type { Client } from "./client";

export function Modal({
  children,
  close,
}: {
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onCancel={close}>
      {children}
    </dialog>
  );
}

export function Servers({
  close,
  leave,
}: {
  close?: () => void;
  leave?: (proceed: () => void) => void;
}) {
  const blank = { id: "", name: "", url: "" };
  const [list, setList] = useState<Profiles>();
  const [edit, setEdit] = useState<Profile>(blank);
  const [open, choose] = useState<Profile>();
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void profiles()
      .then(setList)
      .catch((e: unknown) => {
        problem(errorMessage(e));
      });
  }, []);
  function run(action: () => Promise<void>) {
    setBusy(true);
    void action()
      .catch((e: unknown) => {
        const message = errorMessage(e);
        if (
          /^(Invalid URL\.|Enter an HTTP or HTTPS URL|Use HTTPS or a loopback)/.test(
            message,
          )
        )
          invalid(
            message === "Invalid URL." ? "Enter a valid server URL." : message,
            "#server-url",
          );
        else if (message === "Enter a server name.")
          invalid(message, "#server-name");
        else problem(message);
      })
      .finally(() => {
        setBusy(false);
      });
  }
  function connect(p: Profile, newWindow = false) {
    const proceed = () => {
      run(async () => {
        const result = await profiles("open", {
          id: p.id,
          newWindow,
          ...(remember ? { choice: newWindow ? "new" : "current" } : {}),
        });
        if (result.opened) {
          choose(undefined);
          close?.();
        } else window.location.reload();
      });
    };
    if (!newWindow && leave) leave(proceed);
    else proceed();
  }
  function select(p: Profile) {
    if (p.id === list?.selected) {
      if (close) close();
      else window.location.reload();
      return;
    }
    if (!leave || list?.choice === "current") connect(p);
    else if (list?.choice === "new") connect(p, true);
    else choose(p);
  }
  const content = (
    <>
      <h2>
        {open
          ? "Open " + open.name
          : list?.servers.length
            ? "Manage servers"
            : "Connect to a server"}
      </h2>
      {open ? (
        <>
          <p>Where would you like to open this server?</p>
          <label className="check">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => {
                setRemember(e.target.checked);
              }}
            />
            Remember my choice
          </label>
          <footer>
            <button
              onClick={() => {
                choose(undefined);
              }}
            >
              Cancel
            </button>
            <button
              onClick={() => {
                connect(open);
              }}
            >
              This window
            </button>
            <button
              className="primary"
              onClick={() => {
                connect(open, true);
              }}
            >
              New window
            </button>
          </footer>
        </>
      ) : (
        <>
          {list?.servers.map((p) => (
            <div key={p.id} className="profile">
              <button
                className="destination"
                title={p.url}
                onClick={() => {
                  select(p);
                }}
              >
                <b>{p.name}</b>
                <small>{p.url}</small>
              </button>
              <button
                onClick={() => {
                  setEdit(p);
                }}
              >
                Edit
              </button>
              <button
                className="danger"
                onClick={() => {
                  if (
                    !window.confirm(
                      "Remove " +
                        p.name +
                        " and all its local profiles, drafts and history?",
                    )
                  )
                    return;
                  const remove = () => {
                    run(async () => {
                      setList(await profiles("remove", { id: p.id }));
                      setEdit(blank);
                      if (p.id === list.selected) window.location.reload();
                    });
                  };
                  if (p.id === list.selected && leave) leave(remove);
                  else remove();
                }}
              >
                Remove
              </button>
            </div>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const previous = list?.servers.find((s) => s.id === edit.id);
                const changed = previous && previous.url !== edit.url.trim();
                if (
                  changed &&
                  !window.confirm(
                    "Changing this address removes the previous local session, drafts and history. Continue?",
                  )
                )
                  return;
                const save = async () => {
                  const result = await profiles("save", {
                    ...edit,
                    id: changed ? "" : edit.id,
                  });
                  if (changed) await profiles("remove", { id: edit.id });
                  setList(await profiles());
                  setEdit(blank);
                  if (changed && edit.id === list?.selected) {
                    await profiles("open", { id: result.saved });
                    window.location.reload();
                  } else if (!edit.id) {
                    const saved = result.servers.find(
                      (s) => s.id === result.saved,
                    );
                    if (saved) select(saved);
                  } else if (edit.id === list?.selected) {
                    platform.name = edit.name.trim();
                    close?.();
                  }
                };
                if (changed && edit.id === list?.selected && leave)
                  leave(() => {
                    run(save);
                  });
                else await save();
              });
            }}
          >
            <label>
              Server name
              <input
                id="server-name"
                value={edit.name}
                maxLength={150}
                placeholder="Home"
                onChange={(e) => {
                  setEdit({ ...edit, name: e.target.value });
                }}
              />
            </label>
            <label>
              Server URL
              <input
                id="server-url"
                value={edit.url}
                placeholder="https://tgam.example.com"
                onChange={(e) => {
                  setEdit({ ...edit, url: e.target.value });
                }}
              />
            </label>
            <footer>
              {close && (
                <button type="button" onClick={close}>
                  Cancel
                </button>
              )}
              <button className="primary" disabled={busy}>
                {edit.id ? "Save changes" : "Connect"}
              </button>
            </footer>
          </form>
        </>
      )}
    </>
  );
  return close ? (
    <Modal close={close}>{content}</Modal>
  ) : (
    <main className="center">
      <div className="auth">
        <Brand />
        <section className="card">{content}</section>
      </div>
    </main>
  );
}

interface Summary {
  mcp?: string;
  id: string;
  name: string;
  time: number;
  method: string;
  cancelled?: boolean;
  executionFailed?: boolean;
  status: number | null;
}
export function History({ c }: { c: Client }) {
  const [records, set] = useState<Summary[]>([]);
  const [search, filter] = useState("");
  const version = c.historyVersion;
  useEffect(() => {
    let current = true;
    c.run(async () => {
      const items = await local<Summary[]>("history", null, c.workspace);
      if (current) set(items);
    });
    return () => {
      current = false;
    };
  }, [c, version]);
  function remove(id = "") {
    c.run(async () => {
      if (!id && !confirm("Clear this workspace’s local history?")) return;
      await local("clear", null, c.workspace, id);
      c.historyVersion++;
      c.notify();
    });
  }
  return (
    <>
      <input
        placeholder="Search history…"
        value={search}
        onChange={(e) => {
          filter(e.target.value);
        }}
      />
      <div className="branches">
        {records
          .filter((r) =>
            (r.method + " " + r.name)
              .toLowerCase()
              .includes(search.toLowerCase()),
          )
          .map((r) => (
            <div key={r.id} className="profile">
              <button
                className="destination"
                onClick={() => {
                  c.run(async () => {
                    const item = await local<HistoryEntry | null>(
                      "read",
                      null,
                      c.workspace,
                      r.id,
                    );
                    if (item) c.inspect(item);
                  });
                }}
              >
                <span>
                  {r.mcp && <small>MCP · </small>}
                  <strong className={r.method}>{r.method}</strong>{" "}
                  {r.name || "Untitled"} ·{" "}
                  {r.cancelled ? "Cancelled" : (r.status ?? "Failed")}
                  {r.executionFailed && r.status ? " · Execution failed" : ""}
                </span>
                <small>{new Date(r.time).toLocaleString()}</small>
              </button>
              <button
                className="icon"
                aria-label="Delete history entry"
                onClick={() => {
                  remove(r.id);
                }}
              >
                ×
              </button>
            </div>
          ))}
        {!records.length && <p className="note">No local history</p>}
      </div>
      <button
        className="mini"
        onClick={() => {
          remove();
        }}
      >
        Clear workspace history
      </button>
    </>
  );
}
