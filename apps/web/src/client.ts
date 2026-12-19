import {
  newItem,
  lineage,
  type Item,
  type Library,
  type Kind,
  type Result,
  type Entry,
  type Move,
} from "../../../common/api/rest";
import { RequestError, errorMessage } from "./api";
export interface Tab {
  key: string;
  item: Item;
  saved: Item | null;
  modified: boolean;
  conflict: boolean;
  pane: string;
  editing: boolean;
  timeout: number;
  running: AbortController | null;
  result: Result | null;
  failure: string;
  saving: boolean;
}
type Prompt =
  | { type: "unsaved"; tabs: Tab[]; proceed: () => void }
  | { type: "delete"; item: Entry; version: number; children: Entry[] }
  | { type: "move"; item: Entry; version: number }
  | { type: "personal" };
export function children(tree: Entry[], id: string): Entry[] {
  return tree
    .filter((e) => e.parent === id)
    .flatMap((e) => [e, ...children(tree, e.id)]);
}
export function pathName(tree: Entry[], id: string | null) {
  if (!id || !tree.some((e) => e.id === id)) return "";
  return lineage(tree, id)
    .map((e) => e.name)
    .join(" / ");
}
function makeTab(item: Item, modified: boolean): Tab {
  return {
    key: crypto.randomUUID(),
    item,
    saved: modified ? null : item,
    modified,
    conflict: false,
    editing: modified,
    pane:
      item.kind === "request"
        ? "Params"
        : item.kind === "collection" || item.kind === "folder"
          ? "Headers"
          : "Variables",
    timeout: 30,
    running: null,
    result: null,
    failure: "",
    saving: false,
  };
}
// A browser tab owns its drafts and responses. Only saved records enter the library.
export class Client {
  readonly base: string;
  readonly path: string;
  readonly user: string;
  library: Library = { version: -1, entries: [], personal: [] };
  tabs: Tab[] = [];
  active: Tab | undefined;
  prompt: Prompt | null = null;
  message = "";
  offline = false;
  environment: string | null = null;
  private serial = 0;
  private generation = 0;
  private pending = Promise.resolve();
  private listeners = new Set<() => void>();
  constructor(workspace: string, user: string) {
    this.path = "/workspaces/" + workspace;
    this.base = "/api" + this.path + "/rest";
    this.user = user;
    this.environment = sessionStorage.getItem(this.base + user);
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.serial;
  notify() {
    this.serial++;
    for (const listener of this.listeners) listener();
  }
  setEnvironment(id: string | null) {
    this.environment = id;
    if (id) sessionStorage.setItem(this.base + this.user, id);
    else sessionStorage.removeItem(this.base + this.user);
    this.notify();
  }
  show(prompt: Prompt | null) {
    this.prompt = prompt;
    this.message = "";
    this.notify();
  }
  report(message: string) {
    this.message = message;
    this.notify();
  }
  run(action: () => Promise<unknown>) {
    void action().catch((err: unknown) => {
      this.report(errorMessage(err));
    });
  }
  async call<T>(
    suffix: string,
    body?: object,
    method = "POST",
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await fetch(this.base + suffix, {
      method: body ? method : "GET",
      headers: {
        "X-TGAM-User": this.user,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : null,
      signal: signal ?? null,
    });
    if (res.status === 401) {
      this.reset();
      window.location.reload();
    }
    if (!res.ok) {
      const data = (await res.json()) as { error: string };
      throw new RequestError(res.status, data.error);
    }
    return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
  }
  reset = () => {
    this.generation++;
    for (const t of this.tabs) t.running?.abort();
    this.tabs = [];
    this.active = undefined;
    this.library = { version: -1, entries: [], personal: [] };
    this.prompt = null;
    this.notify();
  };
  // Keep forced refreshes and collaboration polls ordered, including detail reads.
  refresh(force = true) {
    const generation = this.generation;
    const result = this.pending.then(() => this.syncLibrary(force, generation));
    this.pending = result.catch(() => undefined);
    return result;
  }
  private async syncLibrary(force: boolean, generation: number) {
    if (generation !== this.generation) return;
    const next = await this.call<Library | { version: number }>(
      force ? "" : "?since=" + String(this.library.version),
    );
    if (generation !== this.generation) return;
    if (this.offline) {
      this.offline = false;
      this.notify();
    }
    if ("entries" in next) this.library = next;
    const entries = this.library.entries;
    if (this.environment && !entries.some((e) => e.id === this.environment))
      this.setEnvironment(null);
    for (const t of [...this.tabs]) {
      const id = t.item.id;
      if (!id || t.saving) continue;
      const fresh = entries.find((e) => e.id === id);
      if (fresh && fresh.revision <= t.item.revision) continue;
      if (t.modified) {
        if (!t.conflict) this.patch(t, { conflict: true });
        continue;
      }
      if (!fresh) {
        this.drop(t);
        this.report("An open item was deleted.");
        continue;
      }
      try {
        const saved = await this.call<Item>("/items/" + id);
        if (generation !== this.generation) return;
        if (t.item.id === id && saved.revision > t.item.revision)
          this.acceptFresh(t, saved);
      } catch (err) {
        // A deletion between list and detail will arrive on the next poll.
        if (!(err instanceof RequestError && err.status === 404)) throw err;
      }
    }
    if ("entries" in next) this.notify();
  }
  acceptFresh(t: Tab, saved: Item) {
    if (t.saving) return;
    if (t.modified) this.patch(t, { conflict: true });
    else this.replace(t, saved);
  }
  start() {
    let stopped = false;
    let timer: number | undefined;
    const sync = async () => {
      try {
        const first = this.library.version < 0;
        await this.refresh(false);
        if (first && !stopped) {
          const id = location.pathname.split("/requests/")[1];
          if (id) {
            if (
              this.library.entries.some(
                (e) => e.kind === "request" && e.id === id,
              )
            )
              await this.open(id);
            else this.report("Request unavailable.");
          }
        }
      } catch (err) {
        if (err instanceof RequestError && err.status === 404) {
          this.reset();
          this.report("Workspace unavailable.");
          return;
        }
        this.offline = true;
        this.notify();
      }
      if (!stopped)
        timer = window.setTimeout(() => {
          void sync();
        }, 2000);
    };
    void sync();
    const warn = (e: BeforeUnloadEvent) => {
      if (this.tabs.some((t) => t.modified)) e.preventDefault();
    };
    const links = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest("a") : null;
      if (
        !link ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.altKey ||
        e.button !== 0 ||
        !this.tabs.some((t) => t.modified)
      )
        return;
      e.preventDefault();
      this.guard(this.tabs, () => {
        location.assign(link.href);
      });
    };
    const keys = (e: KeyboardEvent) => {
      if (
        !(e.ctrlKey || e.metaKey) ||
        !this.active ||
        document.querySelector("dialog[open]")
      )
        return;
      if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        this.requestSave(this.active);
      }
      if (e.key === "Enter" && this.active.item.kind === "request") {
        e.preventDefault();
        void this.send(this.active);
      }
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("tgam-reset", this.reset);
    document.addEventListener("click", links);
    document.addEventListener("keydown", keys);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("tgam-reset", this.reset);
      document.removeEventListener("click", links);
      document.removeEventListener("keydown", keys);
    };
  }
  focus(t?: Tab) {
    this.active = t;
    const id = t?.item.kind === "request" ? t.item.id : "";
    history.replaceState(null, "", this.path + (id ? "/requests/" + id : ""));
    this.report("");
  }
  patch(t: Tab, changes: Partial<Tab>) {
    Object.assign(t, changes);
    this.notify();
  }
  edit(t: Tab, changes: Partial<Item>) {
    const item = { ...t.item, ...changes };
    this.message = "";
    this.patch(t, {
      item,
      modified: t.conflict || JSON.stringify(item) !== JSON.stringify(t.saved),
    });
  }
  replace(t: Tab, item: Item) {
    this.patch(t, {
      item,
      saved: item,
      modified: false,
      conflict: false,
      editing: false,
    });
  }
  async open(id: string) {
    let tab = this.tabs.find((t) => t.item.id === id);
    if (!tab) {
      const item = await this.call<Item>("/items/" + id);
      tab = this.tabs.find((t) => t.item.id === id);
      if (!tab) {
        tab = makeTab(item, false);
        this.tabs.push(tab);
      }
    }
    this.focus(tab);
  }
  create(kind: Kind, parent: string | null = null) {
    const t = makeTab(newItem(kind, parent), true);
    this.tabs.push(t);
    this.focus(t);
  }
  drop(t: Tab) {
    t.running?.abort();
    this.tabs = this.tabs.filter((tab) => tab !== t);
    if (t === this.active) this.focus(this.tabs.at(-1));
    else this.notify();
  }
  guard(tabs: Tab[], proceed: () => void) {
    if (tabs.some((t) => t.saving)) {
      this.report("Wait for saving to finish.");
      return;
    }
    const dirty = tabs.filter((t) => t.modified);
    if (dirty.length) this.show({ type: "unsaved", tabs: dirty, proceed });
    else proceed();
  }
  async resolve(save: boolean) {
    const p = this.prompt;
    if (p?.type !== "unsaved") return;
    this.show(null);
    for (const tab of p.tabs) {
      if (save) {
        this.focus(tab);
        if (!(await this.save(tab))) return;
      } else if (tab.saved) this.replace(tab, tab.saved);
      else this.drop(tab);
    }
    p.proceed();
  }
  requestSave(t: Tab) {
    this.run(() => this.save(t));
  }
  async save(t: Tab) {
    if (t.saving) return false;
    if (
      !t.item.name.trim() ||
      (["request", "folder"].includes(t.item.kind) && !t.item.parent)
    ) {
      this.patch(t, { editing: true });
      this.report("Enter a name and select a destination where required.");
      return false;
    }
    if (!t.modified) return true;
    this.patch(t, { saving: true });
    try {
      const saved = await this.call<Item>("/items", t.item);
      this.replace(t, saved);
      if (this.active === t) this.focus(t);
      await this.refresh();
      return true;
    } catch (err) {
      if (
        err instanceof RequestError &&
        err.status === 409 &&
        err.message.includes("changed")
      )
        this.patch(t, { conflict: true });
      throw err;
    } finally {
      this.patch(t, { saving: false });
    }
  }
  async reload(t: Tab) {
    const id = t.item.id;
    if (!this.library.entries.some((e) => e.id === id)) {
      this.drop(t);
      return;
    }
    this.patch(t, { saving: true });
    try {
      this.replace(t, await this.call<Item>("/items/" + id));
      this.report("");
    } finally {
      this.patch(t, { saving: false });
    }
  }
  copy(t: Tab) {
    const item = {
      ...t.item,
      id: "",
      revision: 0,
      name: t.item.name + " (copy)",
    };
    this.patch(t, {
      item,
      modified: true,
      conflict: false,
      editing: true,
      saved: null,
    });
    this.focus(t);
  }
  duplicate(e: Entry) {
    this.guard(
      this.tabs.filter((t) => t.item.id === e.id),
      () => {
        this.run(async () => {
          const item = await this.call<Item>("/items/" + e.id);
          const copy = makeTab(
            { ...item, id: "", revision: 0, name: item.name + " (copy)" },
            true,
          );
          this.tabs.push(copy);
          this.focus(copy);
          await this.save(copy);
        });
      },
    );
  }
  askDelete(item: Entry) {
    const ids = new Set([
      item.id,
      ...children(this.library.entries, item.id).map((e) => e.id),
    ]);
    this.guard(
      this.tabs.filter((t) => ids.has(t.item.id)),
      () => {
        const current = this.library.entries.find((e) => e.id === item.id);
        if (!current) {
          this.report("Item unavailable.");
          return;
        }
        this.show({
          type: "delete",
          item: current,
          children: children(this.library.entries, item.id),
          version: this.library.version,
        });
      },
    );
  }
  async remove() {
    const p = this.prompt;
    if (p?.type !== "delete") return;
    await this.call("/items/" + p.item.id, { version: p.version }, "DELETE");
    const ids = [p.item, ...p.children].map((e) => e.id);
    for (const t of [...this.tabs]) if (ids.includes(t.item.id)) this.drop(t);
    this.show(null);
    await this.refresh();
  }
  move(item: Entry, m: Move) {
    this.show(null);
    const tab = this.tabs.find((t) => t.item.id === item.id);
    const revision = tab?.item.revision;
    this.guard(tab ? [tab] : [], () => {
      this.run(async () => {
        // Account for exactly one local save, preserving the stale-tree check.
        const saved =
          tab?.item.id === item.id &&
          revision !== undefined &&
          tab.item.revision === revision + 1;
        await this.call("/items/" + item.id + "/move", {
          ...m,
          version: m.version + (saved ? 1 : 0),
        });
        await this.refresh();
      });
    });
  }
  async send(t: Tab) {
    if (t.running) return;
    const running = new AbortController();
    this.patch(t, { running, failure: "", result: null });
    try {
      const result = await this.call<Result>(
        "/execute",
        { item: t.item, environment: this.environment, timeout: t.timeout },
        "POST",
        running.signal,
      );
      this.patch(t, { result });
    } catch (err) {
      this.patch(t, {
        failure: running.signal.aborted
          ? "Request cancelled."
          : errorMessage(err),
      });
    } finally {
      this.patch(t, { running: null });
    }
  }
}
