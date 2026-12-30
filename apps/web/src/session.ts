import { tr } from "./i18n";
import { account } from "./account-preferences";
import { clearFeedback, toast, problem } from "./feedback";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Workspace } from "../../../common/api";
import { clearFiles, restoreBindings } from "./files";
import { Client, type SavedContext } from "./client";
import {
  desktop,
  preferences,
  platform,
  call,
  local,
  profiles,
  errorMessage,
  RequestError,
} from "./platform";

interface Snapshot {
  active: number;
  clean: boolean;
  contexts: SavedContext[];
}
export async function restore(workspaces: Workspace[]) {
  if (!desktop || !platform.access) return null;
  const saved = await local<Snapshot | null>("restore");
  if (!saved) return null;
  saved.contexts = saved.contexts.filter((ctx) =>
    workspaces.some((w) => w.id === ctx.workspace),
  );
  return saved;
}

export class Session {
  clients: Client[] = [];
  active: Client | undefined;
  locked = false;
  storageError = platform.warning;
  retrying = false;
  private storageLost = () => {
    this.storageError = platform.warning;
    if (this.storageError.startsWith("Could not restore local data"))
      problem(this.storageError, tr("Recovery unavailable"));
    else
      toast(tr("Request history and draft recovery are unavailable."), {
        label: "Retry",
        run: () => {
          void this.retryStorage();
        },
      });
    this.changed();
  };
  async retryStorage() {
    if (this.retrying || platform.access || this.locked) return;
    this.retrying = true;
    this.changed();
    try {
      const result = await local<{
        preferences: Partial<typeof preferences> | null;
        layout: string | null;
        saved: Snapshot | null;
      }>("retry-storage");
      if (platform.locked || platform.user !== this.user) return;
      const saved = result.saved;
      if (saved?.contexts.some((c) => c.tabs.some((t) => t.draft)))
        this.recovery = saved;
      Object.assign(preferences, result.preferences);
      platform.layout = result.layout;
      platform.warning = "";
      this.storageError = "";
      platform.access = true;
    } catch (e) {
      this.storageError = errorMessage(e);
      if (!this.active?.historyOpen) toast(this.storageError);
    } finally {
      this.retrying = false;
      this.changed();
    }
  }
  recovery: Snapshot | null = null;
  private serial = 0;
  private listeners = new Set<() => void>();
  private checkpoint: Promise<void> = Promise.resolve();
  private checkpointFailed = false;
  private timer: number | undefined;
  constructor(
    readonly user: string,
    current: string | undefined,
    saved: Snapshot | null,
  ) {
    if (!desktop) {
      if (current) this.open(current);
      return;
    }
    if (
      saved &&
      !saved.clean &&
      saved.contexts.some((c) => c.tabs.some((t) => t.draft))
    )
      this.recovery = saved;
    else if (saved) this.restore(saved);
  }
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  };
  snapshot = () => this.serial;
  changed = () => {
    this.serial++;
    this.listeners.forEach((f) => {
      f();
    });
    if (
      desktop &&
      platform.access &&
      !this.locked &&
      !this.recovery &&
      this.timer === undefined
    ) {
      this.timer = window.setTimeout(() => {
        this.timer = undefined;
        void this.write(false).then(
          () => {
            this.checkpointFailed = false;
          },
          (err: unknown) => {
            if (!this.checkpointFailed) this.warn(err);
            this.checkpointFailed = true;
          },
        );
      }, 1000);
    }
  };
  warn = (err: unknown) => {
    problem(errorMessage(err), tr("Couldn’t save desktop state"));
    this.serial++;
    this.listeners.forEach((f) => {
      f();
    });
  };
  private write(clean: boolean) {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    if (!desktop || !platform.access || this.recovery) return Promise.resolve();
    const drafts = clean ? preferences.preserve : preferences.recovery;
    const all = this.clients.map((c) => c.initial ?? c.snapshotContext(drafts));
    const current = all[this.clients.findIndex((c) => c === this.active)];
    const contexts = all.filter(
      (s) => preferences.restore || s.tabs.some((t) => t.draft),
    );
    const snapshot: Snapshot = {
      active: current ? contexts.indexOf(current) : -1,
      clean,
      contexts,
    };
    const result = this.checkpoint.then(() => local("checkpoint", snapshot));
    this.checkpoint = result.catch(() => undefined);
    return result;
  }
  private restore(s: Snapshot) {
    const start = this.clients.length;
    for (const state of s.contexts)
      this.open(state.workspace, state.collection, state);
    this.focus(s.active < 0 ? this.active : this.clients[start + s.active]);
  }
  recover(selected: Set<string>) {
    const saved = this.recovery;
    if (!saved) return;
    for (const [i, ctx] of saved.contexts.entries())
      for (const [j, t] of ctx.tabs.entries()) {
        if (!selected.has(String(i) + "-" + String(j))) {
          delete t.draft;
          delete t.saved;
        }
      }
    this.recovery = null;
    this.restore(saved);
    this.changed();
  }
  open(workspace: string, collection = "", initial?: SavedContext) {
    const c = new Client(workspace, this.user);
    if (initial) {
      c.initial = initial;
      c.closed = initial.closed;
      c.search = initial.search;
    }
    c.collection = collection;
    c.changed = this.changed;
    c.newContext = (id) => {
      this.open(workspace, id);
    };
    this.clients.push(c);
    this.focus(c);
  }
  focus(c?: Client) {
    this.active = c;
    this.clients.forEach((client) => {
      client.visible = client === c;
    });
    this.changed();
  }
  close(c: Client) {
    this.focus(c);
    c.guard(c.tabs, () => {
      this.clients = this.clients.filter((other) => other !== c);
      c.reset();
      this.focus(this.clients.at(-1));
    });
  }
  guard(proceed: () => void) {
    const guardNext = (i: number) => {
      const c = this.clients[i];
      if (!c) {
        proceed();
        return;
      }
      if (c.tabs.some((t) => t.modified || t.saving)) this.focus(c);
      c.guard(c.tabs, () => {
        guardNext(i + 1);
      });
    };
    guardNext(0);
  }
  leave = (proceed: () => void) => {
    this.guard(() => {
      void this.write(true).then(proceed, (err: unknown) => {
        this.warn(err);
        // Explicit Save/Discard already resolved all modified tabs.
        if (!this.clients.some((c) => c.tabs.some((t) => t.modified)))
          proceed();
      });
    });
  };
  async unlock(user: string) {
    if (user !== this.user) {
      window.location.reload();
      return;
    }
    if (desktop) await call("/workspaces");
    for (const c of this.clients) {
      try {
        await c.refresh();
        if (desktop) for (const t of c.tabs) await restoreBindings(c, t);
      } catch (err) {
        if (!(err instanceof RequestError && err.status === 404)) throw err;
        c.reset();
        problem(tr("Workspace unavailable."));
      }
    }
    platform.locked = false;
    this.locked = false;
    this.changed();
  }
  start() {
    window.addEventListener("tgam-storage-lost", this.storageLost);
    if (desktop && !platform.access) this.storageLost();
    const lock = () => {
      this.locked = true;
      clearFeedback();
      window.clearTimeout(this.timer);
      this.timer = undefined;
      document
        .querySelectorAll<HTMLElement>("[popover]:popover-open")
        .forEach((p) => {
          p.hidePopover();
        });
      for (const c of this.clients) {
        c.show(null);
        c.sessions = new Map();
        for (const t of c.tabs) {
          t.running?.abort();
          clearFiles(c, t);
          t.result = null;
          c.cancelAuthorization(t);
        }
      }
      this.changed();
    };
    window.addEventListener("tgam-lock", lock);
    const timer = window.setInterval(() => {
      if (!this.locked) void call("/auth/renew", {}).catch(() => undefined);
    }, 3600000);
    const close = desktop
      ? getCurrentWindow().onCloseRequested((e) => {
          e.preventDefault();
          const win = getCurrentWindow();
          const finish = async () => {
            await profiles("geometry", {
              width: window.outerWidth,
              height: window.outerHeight,
              maximized: await win.isMaximized(),
            });
            await win.destroy();
          };
          if (this.locked || this.recovery) {
            if (
              !this.clients.some((c) => c.tabs.some((t) => t.modified)) ||
              !account.warnDiscard ||
              confirm(tr("Close with unsaved changes?"))
            )
              void finish().catch(this.warn);
            return;
          }
          if (preferences.preserve && platform.access) {
            void this.write(true)
              .then(finish)
              .catch((err: unknown) => {
                this.warn(err);
                this.guard(() => {
                  void finish();
                });
              });
          } else
            this.leave(() => {
              void finish().catch(this.warn);
            });
        })
      : null;
    return () => {
      window.removeEventListener("tgam-lock", lock);
      window.removeEventListener("tgam-storage-lost", this.storageLost);
      window.clearInterval(timer);
      void close?.then((unlisten) => {
        unlisten();
      });
    };
  }
}
