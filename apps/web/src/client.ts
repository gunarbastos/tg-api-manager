import {
  environmentContext,
  scopeOf,
  type Choices,
  type EnvironmentSelection,
  type UnassignedEnvironment,
} from "../../../common/api/environments";
import {
  desktop,
  prefix,
  platform,
  call,
  local,
  preferences,
  type HistoryEntry,
} from "./platform";
import type { TlsSettings } from "../../../common/api/rest";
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
import type { Rows, Report } from "../../../common/api/scripts";
import { forgetEditors } from "./edit/journal";
import { shortcut } from "./edit/options";
import { equal } from "../../../common/api/interchange";
import { send } from "./send";
import type { OAuthStatus } from "../../../common/api/oauth";
import {
  restoreBindings,
  remember,
  release,
  clearFiles,
  type Binding,
} from "./files";
export interface Tab {
  generation?: number;
  files: Map<string, Binding>;
  next: Map<string, Binding>;
  progress?: string;
  filePrompt?:
    | {
        message: string;
        accept: string;
        other: string | undefined;
        finish: (n: number) => void;
      }
    | undefined;
  preview?: unknown;
  example?: string | undefined;
  sent?: Item;
  alternative?: Item["request"] | undefined;
  authChoice?: Item["settings"]["auth"] | undefined;
  report?: Report | undefined;
  oauth?: { controller: AbortController; status?: OAuthStatus } | undefined;
  oauthMessage?: string | undefined;
  oauthVersion?: number;
  confirm?: { message: string; finish: (answer: boolean) => void } | undefined;
  key: string;
  item: Item;
  saved: Item | null;
  modified: boolean;
  conflict: boolean;
  pane: string;
  jump?: { phase: "pre" | "post"; line: number } | undefined;
  editing: boolean;
  timeout: number;
  verify: boolean | undefined;
  historical?: boolean;
  running: AbortController | null;
  result: Result | null;
  failure: string;
  saving: boolean;
}
type Prompt =
  | { type: "unsaved"; tabs: Tab[]; proceed: () => void }
  | { type: "delete"; item: Entry; version: number; children: Entry[] }
  | { type: "move"; item: Entry; version: number; duplicate?: boolean }
  | { type: "environments"; item: Entry }
  | { type: "publish"; item: Entry }
  | { type: "delete-unassigned"; items: UnassignedEnvironment[] }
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
export function makeTab(item: Item, modified: boolean): Tab {
  return {
    files: new Map(),
    next: new Map(),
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
    verify: undefined,
    running: null,
    result: null,
    failure: "",
    saving: false,
  };
}
// A browser tab owns its drafts and responses. Only saved records enter the library.
export interface SavedContext {
  workspace: string;
  active: number;
  collection: string;
  closed: string[];
  search: string;
  tabs: {
    key?: string;
    id: string;
    draft?: Item;
    saved?: Item | null;
    pane: string;
    example?: string | undefined;
    timeout: number;
  }[];
}
export class Client {
  automation?: {
    http: number;
    version: number;
    trust: (origin: string) => void;
    run: string;
    scripts: boolean;
    variables: boolean;
    oauth: boolean;
    overrides: boolean;
    restricted: boolean;
    origins: string[];
    insecure?: string;
    review: (message: string, remember?: boolean) => Promise<number>;
    signal: AbortSignal;
  };
  readonly key = crypto.randomUUID();
  visible = true;
  collection = "";
  closed: string[] = [];
  search = "";
  initial?: SavedContext;
  tls: TlsSettings = { verify: true, overrides: {} };
  changed: () => void = () => {};
  newContext: (id: string) => void = () => {};
  exchange: {
    view: "Import" | "Export" | "History" | "Preview" | "ZIP";
    id: string;
  } | null = null;
  interchange(
    view: "Import" | "Export" | "History" | "Preview" | "ZIP",
    id = "",
  ) {
    this.exchange = { view, id };
    this.notify();
  }
  dismissExchange() {
    this.exchange = null;
    this.notify();
  }
  preview(data: unknown) {
    const t = makeTab(newItem("collection", null, "Swagger UI"), false);
    t.historical = true;
    t.preview = data;
    this.tabs.push(t);
    this.focus(t);
  }
  async example(id: string, key: string) {
    const found = this.tabs.find((x) => x.item.id === id && x.example === key);
    if (found) {
      this.focus(found);
      return;
    }
    const item = await this.call<Item>("/items/" + id);
    const t = makeTab(item, false);
    t.example = key;
    t.pane = "Examples";
    this.tabs.push(t);
    this.focus(t);
  }
  historyVersion = 0;
  treeSearch(value: string) {
    this.search = value;
    this.notify();
  }
  collapse(value: string[]) {
    this.closed = value;
    this.notify();
  }
  snapshotContext(includeDrafts: boolean): SavedContext {
    const tabs = this.tabs.filter(
      (t) => !t.historical && (t.item.id || (includeDrafts && t.modified)),
    );
    return {
      workspace: this.workspace,
      active: this.active ? tabs.indexOf(this.active) : -1,
      collection: this.collection,
      closed: this.closed,
      search: this.search,
      tabs: tabs.map((t) => ({
        key: t.key,
        id: t.item.id,
        example: t.example,
        pane: t.pane,
        timeout: t.timeout,
        ...(t.modified && includeDrafts
          ? { draft: t.item, saved: t.saved }
          : {}),
      })),
    };
  }
  async restoreContext(state: SavedContext) {
    const tabs: Tab[] = [];
    for (const entry of state.tabs) {
      const exists = this.library.entries.find((e) => e.id === entry.id);
      if (entry.draft) {
        const t = makeTab(entry.draft, true);
        t.key = entry.key ?? t.key;
        t.saved = entry.saved ?? null;
        t.conflict = !!entry.id && entry.draft.revision !== exists?.revision;
        tabs.push({
          ...t,
          example: entry.example,
          pane: entry.pane,
          timeout: entry.timeout,
        });
      } else if (exists) {
        const item = await this.call<Item>("/items/" + entry.id);
        tabs.push({
          ...makeTab(item, false),
          example: entry.example,
          pane: entry.pane,
          timeout: entry.timeout,
        });
      }
    }
    for (const t of tabs) await restoreBindings(this, t);
    this.tabs = tabs;
    this.focus(state.active < 0 ? undefined : tabs[state.active]);
  }
  inspect(entry: HistoryEntry) {
    const t = makeTab(entry.item, false);
    t.result = entry.result;
    t.failure = entry.failure;
    t.historical = true;
    this.tabs.push(t);
    this.focus(t);
  }
  readonly base: string;
  readonly path: string;
  readonly user: string;
  library: Library = { version: -1, entries: [], personal: [] };
  tabs: Tab[] = [];
  active: Tab | undefined;
  prompt: Prompt | null = null;
  message = "";
  offline = false;
  unassignedOpen = false;
  unassignedTab = false;
  closeUnassigned() {
    this.unassignedTab = false;
    if (this.unassignedOpen) this.focus(this.tabs.at(-1));
    else this.notify();
  }
  openUnassigned() {
    this.focus();
    this.unassignedTab = true;
    this.unassignedOpen = true;
    this.notify();
  }
  choices: Choices = {};
  automationEnvironment: string | null | undefined;
  private selectionRevision = 0;
  savingSelection = false;
  private serial = 0;
  private generation = 0;
  private pending = Promise.resolve();
  private listeners = new Set<() => void>();
  constructor(
    readonly workspace: string,
    user: string,
  ) {
    this.path = "/workspaces/" + workspace;
    this.base = prefix + "/api" + this.path + "/rest";
    this.user = user;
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
    this.changed();
    for (const listener of this.listeners) listener();
  }
  cancelAuthorization(t: Tab) {
    t.oauth?.controller.abort();
    t.confirm?.finish(false);
  }
  context(
    item: Pick<Item, "id" | "kind" | "parent"> | undefined = this.active?.item,
    direct = false,
  ) {
    const parent = scopeOf(item);
    const entries = this.library.entries;
    return environmentContext(
      entries,
      this.workspace,
      this.choices,
      entries.some((e) => e.id === parent) ? parent : null,
      direct,
    );
  }
  environmentFor(item: Item) {
    return this.automationEnvironment === undefined
      ? this.context(item).environment
      : this.automationEnvironment;
  }
  get environment() {
    return this.context().environment;
  }
  private updateContext(library: Library, choices: Choices) {
    const before = this.tabs.map((t) => this.environmentFor(t.item));
    this.library = library;
    this.choices = choices;
    this.tabs.forEach((t, i) => {
      if (before[i] !== this.environmentFor(t.item)) {
        this.cancelAuthorization(t);
        t.generation = (t.generation ?? 0) + 1;
      }
    });
    this.notify();
  }
  async setEnvironment(input: EnvironmentSelection) {
    if (this.savingSelection) return;
    const prior = this.choices;
    const next = { ...prior };
    if (input.inherit) Reflect.deleteProperty(next, input.scope);
    else next[input.scope] = input.environment;
    this.savingSelection = true;
    this.selectionRevision++;
    this.updateContext(this.library, next);
    try {
      await this.call("/environment", input);
    } catch (error) {
      this.updateContext(this.library, prior);
      throw error;
    } finally {
      this.savingSelection = false;
      this.selectionRevision++;
      this.notify();
    }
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
    return call<T>(
      this.path + "/rest" + suffix,
      body,
      method,
      signal ?? this.automation?.signal,
      this.user,
      this.automation,
    );
  }
  sessions = new Map<string | null, Rows>();
  private committing = Promise.resolve();
  commit(fn: () => Promise<void> | void) {
    const next = this.committing.then(fn);
    this.committing = next.catch(() => undefined);
    return next;
  }
  reset = () => {
    this.sessions = new Map();
    this.generation++;
    for (const t of this.tabs) {
      release(this, t.result?.download);
      clearFiles(this, t);
      t.running?.abort();
      this.cancelAuthorization(t);
    }
    this.tabs = [];
    this.active = undefined;
    this.choices = {};
    this.unassignedOpen = this.unassignedTab = false;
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
    const selectionRevision = this.selectionRevision;
    const next = await this.call<
      (Library | { version: number }) & { tls: TlsSettings; choices?: Choices }
    >(
      force
        ? "?settings=1"
        : "?settings=1&since=" +
            String(this.library.version) +
            (this.library.personalStamp
              ? "&personalStamp=" + this.library.personalStamp
              : ""),
    );
    if (generation !== this.generation) return;
    if (JSON.stringify(this.tls) !== JSON.stringify(next.tls)) {
      this.tls = next.tls;
      this.notify();
    }
    if (this.offline) {
      this.offline = false;
      this.notify();
    }
    const choices =
      !this.savingSelection && selectionRevision === this.selectionRevision
        ? (next.choices ?? {})
        : this.choices;
    if ("entries" in next || !equal(choices, this.choices))
      this.updateContext("entries" in next ? next : this.library, choices);
    const entries = this.library.entries;
    for (const t of [...this.tabs]) {
      const id = t.item.id;
      if (!id || t.saving || t.historical) continue;
      const fresh = entries.find((e) => e.id === id);
      if (fresh && fresh.revision <= t.item.revision) continue;
      if (t.modified) {
        if (!t.conflict) this.patch(t, { conflict: true });
        continue;
      }
      if (!fresh) {
        this.drop(t);
        this.report(
          "entries" in next && next.unassigned?.some((e) => e.id === id)
            ? "Personal environment moved to Unassigned Environments."
            : "An open item was deleted.",
        );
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
    else {
      clearFiles(this, t);
      forgetEditors(t);
      this.replace(t, saved);
    }
  }
  start() {
    let stopped = false;
    let timer: number | undefined;
    let delay = 2000;
    const ended = () => stopped;
    const sync = async () => {
      try {
        if (ended()) return;
        if (platform.locked) {
          timer = window.setTimeout(() => {
            void sync();
          }, 2000);
          return;
        }
        const first = this.library.version < 0;
        await this.refresh(false);
        delay = 2000;
        if (this.initial && !stopped) {
          await this.restoreContext(this.initial);
          delete this.initial;
          this.notify();
        } else if (first && desktop && this.collection && !stopped) {
          await this.open(this.collection);
        } else if (first && !desktop && !stopped) {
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
        delay = Math.min(30000, delay * 2);
        this.offline = true;
        this.notify();
      }
      if (!stopped)
        timer = window.setTimeout(() => {
          void sync();
        }, delay);
    };
    void sync();
    const keep = desktop
      ? undefined
      : window.setInterval(() => {
          for (const t of this.tabs)
            if (t.result?.download)
              void this.call("/payload/" + t.result.download).catch(
                () => undefined,
              );
        }, 300000);
    const unload = () => {
      if (!desktop)
        for (const t of this.tabs) {
          t.running?.abort();
          if (t.result?.download)
            void fetch(this.base + "/payload/" + t.result.download, {
              method: "DELETE",
              headers: { "X-TGAM-User": this.user },
              keepalive: true,
            }).catch(() => undefined);
        }
    };
    window.addEventListener("pagehide", unload);
    const warn = (e: BeforeUnloadEvent) => {
      if (!desktop && this.tabs.some((t) => t.modified)) e.preventDefault();
    };
    const links = (e: MouseEvent) => {
      if (desktop) return;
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
        !this.visible ||
        platform.locked ||
        e.defaultPrevented ||
        e.isComposing ||
        !this.active ||
        document.querySelector("dialog[open]")
      )
        return;
      const action = shortcut(e);
      if (desktop && action === "Close") {
        e.preventDefault();
        const t = this.active;
        this.guard([t], () => {
          this.drop(t);
        });
      }
      if (this.active.historical) return;
      if (action === "Save") {
        e.preventDefault();
        this.requestSave(this.active);
      }
      if (
        !this.active.example &&
        action === "Send" &&
        this.active.item.kind === "request"
      ) {
        e.preventDefault();
        void this.send(this.active);
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", links);
    document.addEventListener("keydown", keys);
    return () => {
      stopped = true;
      for (const t of this.tabs) this.cancelAuthorization(t);
      window.clearTimeout(timer);
      window.clearInterval(keep);
      window.removeEventListener("pagehide", unload);
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", links);
      document.removeEventListener("keydown", keys);
    };
  }
  focus(t?: Tab) {
    this.unassignedOpen = false;
    this.active = t;
    const id = t?.item.kind === "request" ? t.item.id : "";
    if (!desktop)
      history.replaceState(
        null,
        "",
        prefix + this.path + (id ? "/requests/" + id : ""),
      );
    this.report("");
  }
  patch(t: Tab, changes: Partial<Tab>) {
    if (
      changes.item &&
      scopeOf(t.item) !== scopeOf(changes.item) &&
      this.environmentFor(t.item) !== this.environmentFor(changes.item)
    )
      this.cancelAuthorization(t);
    if (
      ["item", "alternative", "authChoice", "timeout", "verify"].some((key) =>
        Object.hasOwn(changes, key),
      )
    )
      t.generation = (t.generation ?? 0) + 1;
    Object.assign(t, changes);
    this.notify();
  }
  edit(t: Tab, changes: Partial<Item>) {
    const item = { ...t.item, ...changes };
    this.message = "";
    this.patch(t, {
      item,
      modified: t.conflict || !equal(item, t.saved),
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
    let tab = this.tabs.find(
      (t) => !t.historical && !t.example && t.item.id === id,
    );
    if (!tab) {
      const item = await this.call<Item>("/items/" + id);
      tab = this.tabs.find(
        (t) => !t.historical && !t.example && t.item.id === id,
      );
      if (!tab) {
        tab = makeTab(item, false);
        await restoreBindings(this, tab);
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
    release(this, t.result?.download);
    clearFiles(this, t);
    this.cancelAuthorization(t);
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
      const saved = await this.call<Item>(
        t.item.personal ? "/personal-environments" : "/items",
        t.item,
      );
      this.replace(t, saved);
      for (const [slot, b] of t.files) await remember(this, t, slot, b);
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
    if (
      t.modified &&
      !confirm("Discard your draft and reload the latest saved version?")
    )
      return;
    const id = t.item.id;
    if (!this.library.entries.some((e) => e.id === id)) {
      this.drop(t);
      return;
    }
    this.patch(t, { saving: true });
    try {
      const current = await this.call<Item>("/items/" + id);
      clearFiles(this, t);
      forgetEditors(t);
      this.replace(t, current);
      this.report("");
    } finally {
      this.patch(t, { saving: false });
    }
  }
  copy(t: Tab) {
    clearFiles(this, t);
    delete t.example;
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
  duplicate(e: Entry, parent = e.parent, asPersonal = false) {
    this.show(null);
    this.guard(
      this.tabs.filter((t) => t.item.id === e.id),
      () => {
        this.run(async () => {
          const item = await this.call<Item>("/items/" + e.id);
          const copy = makeTab(
            {
              ...item,
              ...(asPersonal ? { personal: true as const } : {}),
              parent,
              id: "",
              revision: 0,
              name:
                !asPersonal && parent === item.parent
                  ? item.name + " (copy)"
                  : item.name,
            },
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
          children: children(this.library.entries, item.id).filter(
            (e) => !e.personal,
          ),
          version: this.library.version,
        });
      },
    );
  }
  async remove() {
    const p = this.prompt;
    if (p?.type !== "delete") return;
    if (p.item.personal)
      await this.call(
        "/personal-environments/" + p.item.id,
        { revision: p.item.revision },
        "DELETE",
      );
    else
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
        if (item.personal) {
          const source = await this.call<Item>("/items/" + item.id);
          if (source.revision !== item.revision + (saved ? 1 : 0))
            throw new Error("Environment changed. Try the move again.");
          await this.call("/personal-environments", {
            ...source,
            parent: m.parent,
          });
        } else
          await this.call("/items/" + item.id + "/move", {
            ...m,
            version: m.version + (saved ? 1 : 0),
          });
        await this.refresh();
      });
    });
  }
  private locked() {
    return platform.locked;
  }
  async send(t: Tab, skip = false) {
    if (t.running) return;
    if (this.locked() || t.historical || t.example) return;
    if (this.savingSelection) {
      this.report(
        "Wait for the environment selection to finish saving, then send again.",
      );
      return;
    }
    const item = t.item,
      environment = this.environmentFor(item),
      time = Date.now();
    release(this, t.result?.download);
    const running = new AbortController();
    if (this.automation) {
      this.automation.signal.throwIfAborted();
      this.automation.signal.addEventListener(
        "abort",
        () => {
          running.abort();
        },
        {
          once: true,
        },
      );
    }
    this.patch(t, {
      sent: item,
      running,
      failure: "",
      result: null,
      report: undefined,
    });
    try {
      await send(this, t, running, skip);
    } catch (err) {
      const message = running.signal.aborted
        ? "Request cancelled. The target may have received data."
        : err instanceof Error
          ? err.message
          : errorMessage(err);
      this.patch(t, {
        failure: [t.failure, message].filter(Boolean).join(" · "),
      });
    } finally {
      this.patch(t, { running: null, oauthVersion: (t.oauthVersion ?? 0) + 1 });
      if (
        desktop &&
        platform.access &&
        preferences.history &&
        !platform.locked
      ) {
        const result = t.result
          ? {
              ...t.result,
              headers: t.result.headers.filter(
                ([k]) =>
                  !/^(set-cookie|authorization|proxy-authorization)$/i.test(k),
              ),
            }
          : null;
        if (result) {
          delete result.download;
          delete result.trace;
          delete result.raw;
        }
        try {
          await local(
            "append",
            {
              item,
              mcp: this.automation?.run,
              environment,
              time,
              result,
              failure: t.report ? "" : t.failure,
            },
            this.workspace,
          );
          this.historyVersion++;
          this.notify();
        } catch (err) {
          this.report(errorMessage(err));
        }
      }
    }
  }
}
