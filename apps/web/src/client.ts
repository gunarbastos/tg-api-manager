import { inheritProtocol } from "../../../common/api/soap";
import { makeTab } from "./request-tab";
export { makeTab, requestPane } from "./request-tab";
import { restoreTargetCookies } from "./target-jar";
import { diagnose } from "../../../common/api/swagger-check";
import { tr } from "./i18n";
import { rootOf, publicationItem } from "./exchange/publication";
import { account } from "./account-preferences";
import { decide, invalid, problem, toast } from "./feedback";
import {
  environmentContext,
  scopeOf,
  type Choices,
  type VariableSave,
  type OverrideChange,
  type EnvironmentSelection,
  type UnassignedEnvironment,
} from "../../../common/api/environments";
import {
  desktop,
  localExecution,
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
  isSoap,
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
import { type Unit, type Book, equal } from "../../../common/api/interchange";
import { send } from "./send";
import type { OAuthStatus } from "../../../common/api/oauth";
import {
  restoreBindings,
  remember,
  release,
  clearFiles,
  Cancelled,
  InputFailure,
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
        optOut: "warnFileChange" | "warnDestination" | undefined;
        other: string | undefined;
        finish: (n: number) => void;
      }
    | undefined;
  preview?: import("./exchange/openPreview").SwaggerPreview;
  example?: string | undefined;
  selectedExample?: string;
  hiddenFindings?: Set<string> | undefined;
  publicationSection?: string;
  fromPublication?: boolean;
  sent?: Item;

  report?: Report | undefined;
  oauth?: { controller: AbortController; status?: OAuthStatus } | undefined;
  oauthVersion?: number;
  sentEnvironment?: string | null;
  confirm?: { message: string; finish: (answer: boolean) => void } | undefined;
  key: string;
  item: Item;
  saved: Item | null;
  modified: boolean;
  conflict: boolean;
  pane: string;
  scriptLibrary?: string | undefined;
  jump?: { phase: "pre" | "post" | "transmit"; line: number } | undefined;
  editing: boolean;
  timeout: number;
  verify: boolean | undefined;
  historical?: boolean;
  running: AbortController | null;
  delivery?: AbortController;
  cancelled?: boolean;
  executionFailed?: boolean;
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
  | { type: "personal"; environment?: string | null };
export function children(tree: Entry[], id: string): Entry[] {
  return tree
    .filter((e) => e.parent === id)
    .flatMap((e) => [e, ...children(tree, e.id)]);
}
export function pathName(tree: Entry[], id: string | null) {
  const item = tree.find((e) => e.id === id);
  if (!item) return "";
  return [...lineage(tree, item.parent), item].map((e) => e.name).join(" / ");
}
export function tabLabel(t: Tab) {
  const name = t.item.name || tr("Untitled");
  if (t.example) {
    const example = t.item.settings.book?.examples?.find(
      (e) => e.id === t.example,
    );
    return tr("Example ·") + " " + (example?.name || tr("Untitled"));
  }
  if (t.preview) return name;
  if (t.historical) return tr("History ·") + " " + name;
  if (t.item.kind === "request" && !t.item.id)
    return tr("Draft ·") + " " + name;
  return name;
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
    original: boolean;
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
    view: "Import" | "Export" | "History" | "ZIP";
    id: string;
  } | null = null;
  interchange(view: "Import" | "Export" | "History" | "ZIP", id = "") {
    this.exchange = { view, id };
    this.notify();
  }
  dismissExchange() {
    this.exchange = null;
    this.notify();
  }
  swaggerSetup: { root: string; scope: string; focus: string } | null = null;
  setupSwagger(root: string, scope = root, focus = "") {
    this.swaggerSetup = root ? { root, scope, focus } : null;
    this.notify();
  }
  pendingPreview?: Tab["preview"];
  reviewPreview(info?: Tab["preview"]) {
    this.pendingPreview = info;
    this.notify();
  }
  preview(info: NonNullable<Tab["preview"]>) {
    this.pendingPreview = undefined;
    let t = this.tabs.find((x) => x.preview?.root === info.root);
    if (!t) {
      t = makeTab(newItem("collection", null, info.title), false);
      t.historical = true;
      this.tabs.push(t);
    }
    t.item.name = info.title;
    t.preview = info;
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
  showHistory(on: boolean) {
    this.historyOpen = on;
    if (this.testsOpen) this.focus(this.active);
    else this.notify();
  }
  historyOpen = false;
  testsOpen = false;
  showTests() {
    this.historyOpen = false;
    this.unassignedOpen = false;
    this.testsOpen = true;
    if (!desktop) history.replaceState(null, "", prefix + this.path + "#tests");
    this.notify();
  }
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
        ...(t.modified &&
        includeDrafts &&
        !(this.privateDrafts.has(t) && equal(t.item, t.saved))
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
    t.cancelled = !!entry.cancelled;
    t.executionFailed = !!entry.executionFailed;
    if (entry.skipped) t.report = { phase: "Skipped", events: [] };
    if (entry.scriptErrors?.length)
      t.report = { phase: "Failed", events: entry.scriptErrors };
    const responses = entry.responses ?? entry.result?.responses;
    if (responses?.length)
      t.report = {
        ...(t.report ?? { phase: "Responses", events: [] }),
        responses,
      };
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
    this.testsOpen =
      !desktop &&
      typeof location !== "undefined" &&
      location.pathname === prefix + this.path &&
      location.hash === "#tests";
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
    this.notify();
  }
  run(action: () => Promise<unknown>) {
    void action().catch((err: unknown) => {
      if (!this.automation) problem(errorMessage(err));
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
      this.privateDrafts.delete(t);
      release(this, t.result?.download);
      clearFiles(this, t);
      t.running?.abort();
      this.cancelAuthorization(t);
    }
    this.pendingPreview = undefined;
    this.swaggerSetup = null;
    this.tabs = [];
    this.active = undefined;
    this.testsOpen = false;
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
    if (desktop && platform.access) await restoreTargetCookies(this);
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
        if (!this.automation) {
          if ("entries" in next && next.unassigned?.some((e) => e.id === id))
            toast(t.item.name + " " + tr("moved to Unassigned Environments."), {
              label: "Open",
              run: () => {
                this.openUnassigned();
              },
            });
          else toast(t.item.name + " " + tr("was deleted."));
        }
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
            else problem(tr("Request unavailable."));
          }
        }
      } catch (err) {
        if (err instanceof RequestError && err.status === 404) {
          this.reset();
          problem(tr("Workspace unavailable."));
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
            if (!localExecution() && t.result?.download)
              void this.call("/payload/" + t.result.download).catch(
                () => undefined,
              );
        }, 300000);
    const unload = () => {
      if (!desktop)
        for (const t of this.tabs) {
          t.running?.abort();
          if (!localExecution() && t.result?.download)
            void fetch(this.base + "/payload/" + t.result.download, {
              method: "DELETE",
              headers: { "X-TGAM-User": this.user },
              keepalive: true,
            }).catch(() => undefined);
        }
    };
    const executionChanged = () => {
      for (const tab of this.tabs) {
        tab.files.clear();
        tab.next.clear();
        if (tab.result) delete tab.result.download;
        if (localExecution())
          this.run(async () => {
            await restoreBindings(this, tab);
            this.notify();
          });
      }
      this.notify();
    };
    window.addEventListener("tgam-execution", executionChanged);
    window.addEventListener("pagehide", unload);
    const warn = (e: BeforeUnloadEvent) => {
      if (!desktop && account.warnDiscard && this.tabs.some((t) => t.modified))
        e.preventDefault();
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
        this.testsOpen ||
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
      window.removeEventListener("tgam-execution", executionChanged);
      window.removeEventListener("pagehide", unload);
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", links);
      document.removeEventListener("keydown", keys);
    };
  }
  focus(t?: Tab) {
    this.testsOpen = false;
    this.unassignedOpen = false;
    this.active = t;
    const id = t?.item.kind === "request" ? t.item.id : "";
    if (!desktop)
      history.replaceState(
        null,
        "",
        prefix + this.path + (id ? "/requests/" + id : ""),
      );
    this.notify();
  }
  patch(t: Tab, changes: Partial<Tab>) {
    if (
      changes.item &&
      scopeOf(t.item) !== scopeOf(changes.item) &&
      this.environmentFor(t.item) !== this.environmentFor(changes.item)
    )
      this.cancelAuthorization(t);
    if (
      ["item", "timeout", "verify"].some((key) => Object.hasOwn(changes, key))
    )
      t.generation = (t.generation ?? 0) + 1;
    Object.assign(t, changes);
    this.notify();
  }
  // Keep pending secrets outside Item, serializable tab snapshots and automation.
  private readonly privateDrafts = new WeakMap<
    Tab,
    { target: string | null; changes: Map<string, OverrideChange> }
  >();
  overrideTarget(t: Tab) {
    if (t.item.kind === "environment") return t.item.id;
    // A selector change must never redirect a pending private value.
    const draft = this.privateDrafts.get(t);
    return draft ? draft.target : this.environmentFor(t.item);
  }
  overrideDraft(t: Tab, key: string) {
    return this.privateDrafts.get(t)?.changes.get(key)?.value ?? "";
  }
  savedVariableKey(t: Tab, key: string) {
    const id = t.item.settings.variables.find((v) => v.key === key)?.secureId;
    return (
      (id && t.saved?.settings.variables.find((v) => v.secureId === id)?.key) ||
      key
    );
  }
  editOverride(t: Tab, key: string, value: string) {
    if (t.saving || t.item.kind === "request" || !key.trim()) return;
    const draft = this.privateDrafts.get(t) ?? {
      target: this.overrideTarget(t),
      changes: new Map<string, OverrideChange>(),
    };
    if (value) {
      const saved = this.library.personal.find(
        (p) =>
          p.environment === draft.target &&
          p.key === this.savedVariableKey(t, key),
      );
      const revision = draft.changes.get(key)?.revision ?? saved?.revision ?? 0;
      draft.changes.set(key, { key, value, revision });
      this.privateDrafts.set(t, draft);
    } else {
      draft.changes.delete(key);
      if (!draft.changes.size) this.privateDrafts.delete(t);
    }
    this.patch(t, {
      modified: !!draft.changes.size || t.conflict || !equal(t.item, t.saved),
    });
  }
  edit(t: Tab, changes: Partial<Item>) {
    const item = { ...t.item, ...changes };
    const draft = this.privateDrafts.get(t)?.changes;
    if (draft?.size && changes.settings) {
      for (const old of t.item.settings.variables) {
        const change = draft.get(old.key);
        const next =
          old.secureId &&
          item.settings.variables.find((v) => v.secureId === old.secureId);
        if (change && next && next.key !== old.key && !draft.has(next.key)) {
          draft.delete(old.key);
          draft.set(next.key, { ...change, key: next.key });
        }
      }
      const names = new Set(item.settings.variables.map((v) => v.key));
      for (const key of draft.keys()) if (!names.has(key)) draft.delete(key);
      if (!draft.size) this.privateDrafts.delete(t);
    }
    this.patch(t, {
      item,
      modified: !!draft?.size || t.conflict || !equal(item, t.saved),
    });
  }
  replace(t: Tab, item: Item) {
    this.privateDrafts.delete(t);
    this.patch(t, {
      item,
      saved: item,
      hiddenFindings: undefined,
      modified: false,
      conflict: false,
      editing: false,
    });
  }
  async open(id: string) {
    this.focus(await this.tabFor(id));
  }
  async tabFor(id: string) {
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
    return tab;
  }
  include(t: Tab, included: boolean) {
    const book = t.item.settings.book;
    const key = isSoap(t.item) ? "wsdl" : "publish";
    this.editPublication(t, {
      ...book,
      [key]: { ...book?.[key], included },
    });
  }
  private editPublication(t: Tab, nextBook: Book) {
    const saved = t.saved?.settings.book;
    const book = { ...nextBook };
    if (
      book.publish?.included === false &&
      saved?.publish?.included === undefined
    ) {
      book.publish = { ...book.publish };
      delete book.publish.included;
      if (!Object.keys(book.publish).length && !saved?.publish)
        delete book.publish;
    }
    const settings = { ...t.item.settings, book };
    if (!Object.keys(book).length && !saved)
      Reflect.deleteProperty(settings, "book");
    this.edit(t, { settings });
  }
  // Stage against the reviewed snapshot. Only newly opened secure scopes need values.
  async stagePublication(
    items: Unit[],
    version: number,
    changes: Map<string, Book>,
    guard?: () => boolean,
  ) {
    const find = (id: string) =>
      this.tabs.find(
        (t) => !t.historical && !t.example && (t.item.id || t.key) === id,
      );
    const pending = [];
    const missing = new Set(changes.keys());
    for (const unit of items) {
      const book = changes.get(unit.id);
      missing.delete(unit.id);
      if (!book || equal(book, unit.settings.book) || unit.kind === "oauth")
        continue;
      const item: Item = { ...unit, kind: unit.kind };
      Reflect.deleteProperty(item, "position");
      Reflect.deleteProperty(item, "oauth");
      const prior = find(item.id);
      const editorItem =
        !prior && item.settings.variables.some((v) => v.secure)
          ? await this.call<Item>("/items/" + item.id)
          : item;
      const tab = prior ?? makeTab(editorItem, false);
      pending.push({ tab, prior, item, book, before: tab.item });
    }
    try {
      for (const { prior, tab } of pending)
        if (!prior) await restoreBindings(this, tab);
    } catch (e) {
      for (const { prior, tab } of pending) if (!prior) clearFiles(this, tab);
      throw e;
    }
    const revisions = new Map(
      this.library.entries.map((e) => [e.id, e.revision]),
    );
    if (
      this.locked() ||
      this.library.version !== version ||
      (guard && !guard()) ||
      missing.size ||
      pending.some(
        ({ item, prior, tab }) =>
          find(item.id) !== prior ||
          tab.saving ||
          (guard && tab.running) ||
          tab.conflict ||
          (tab.item.id && revisions.get(item.id) !== item.revision) ||
          !equal({ ...publicationItem(tab.item), id: item.id }, item),
      )
    ) {
      for (const { prior, tab } of pending) if (!prior) clearFiles(this, tab);
      throw new RequestError(
        409,
        "The selection changed. Reopen Swagger UI setup to review it again.",
      );
    }
    for (const { tab, prior, book } of pending) {
      if (!prior) {
        tab.pane = isSoap(tab.item) ? "WSDL Web" : "Swagger UI";
        this.tabs.push(tab);
      }
      this.editPublication(tab, book);
    }
    return pending;
  }
  publicationSaves(t: Tab) {
    if (
      !["WSDL Web", "Swagger UI"].includes(t.pane) ||
      !["collection", "folder"].includes(t.item.kind) ||
      !t.item.id
    )
      return [];
    const root = rootOf(this, t.item);
    const scope = new Set([
      t.item.id,
      ...children(this.library.entries, t.item.id).map((e) => e.id),
    ]);
    const ancestors = new Set(
      lineage(this.library.entries, t.item.parent).map((e) => e.id),
    );
    return this.tabs.filter((other) => {
      if (
        other === t ||
        !other.modified ||
        other.historical ||
        other.example ||
        !other.saved ||
        this.privateDrafts.has(other) ||
        (!scope.has(other.item.id) && !ancestors.has(other.item.id)) ||
        rootOf(this, other.item) !== root
      )
        return false;
      const { book, ...settings } = other.item.settings;
      const { book: old, ...before } = other.saved.settings;
      if (ancestors.has(other.item.id)) {
        const field = isSoap(other.item) ? "wsdl" : "publish";
        const original = {
          ...old,
          [field]: { ...old?.[field], included: true },
        };
        return (
          !old?.[field]?.included &&
          equal(book, original) &&
          equal(
            { ...other.item, settings },
            { ...other.saved, settings: before },
          )
        );
      }
      return (
        !equal(book, old) &&
        equal(
          {
            ...book,
            publish: null,
            wsdl: null,
            schemas: null,
            examples: book?.examples?.map((e) => ({ ...e, publication: null })),
          },
          {
            ...old,
            publish: null,
            wsdl: null,
            schemas: null,
            examples: old?.examples?.map((e) => ({ ...e, publication: null })),
          },
        ) &&
        equal({ ...other.item, settings }, { ...other.saved, settings: before })
      );
    });
  }
  create(kind: Kind, parent: string | null = null) {
    const item = newItem(kind, parent);
    inheritProtocol(item, lineage(this.library.entries, parent));
    const t = makeTab(item, true);
    this.tabs.push(t);
    this.focus(t);
  }
  drop(t: Tab) {
    this.privateDrafts.delete(t);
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
      toast(tr("Save in progress."));
      return;
    }
    const dirty = tabs.filter((t) => t.modified);
    if (dirty.length && !account.warnDiscard && !this.automation) {
      for (const t of dirty) this.discard(t);
      proceed();
    } else if (dirty.length)
      this.show({ type: "unsaved", tabs: dirty, proceed });
    else proceed();
  }
  private discard(tab: Tab) {
    if (tab.saved) this.replace(tab, tab.saved);
    else this.drop(tab);
  }
  async resolve(save: boolean) {
    const p = this.prompt;
    if (p?.type !== "unsaved") return;
    this.show(null);
    for (const tab of p.tabs) {
      if (save) {
        this.focus(tab);
        if (!(await this.save(tab))) return;
      } else this.discard(tab);
    }
    p.proceed();
  }
  requestSave(t: Tab) {
    const related = this.publicationSaves(t);
    this.run(async () => {
      for (const tab of [t, ...related]) {
        if (!this.tabs.includes(tab)) continue;
        if (tab !== t && !this.publicationSaves(t).includes(tab)) continue;
        if (!(await this.save(tab))) break;
      }
    });
  }
  private async confirmChanges(t: Tab) {
    const previous = t.saved;
    if (!previous || previous.personal || this.automation) return true;
    const examples = new Map(
      t.item.settings.book?.examples?.map((e) => [e.id, e]),
    );
    const replaced: string[] = [],
      removed: string[] = [];
    for (const e of previous.settings.book?.examples ?? []) {
      const next = examples.get(e.id);
      if (!next) removed.push(e.name);
      else if (!equal(next, e)) replaced.push(e.name);
    }
    if (
      removed.length &&
      !(await decide({
        title: tr("Delete saved examples?"),
        groups: [{ title: previous.name, items: removed }],
        accept: tr("Delete"),
      }))
    )
      return false;
    if (
      replaced.length &&
      account.warnExample &&
      !(await decide({
        title: tr("Overwrite saved examples?"),
        groups: [{ title: previous.name, items: replaced }],
        accept: tr("Overwrite"),
        optOut: "warnExample",
      }))
    )
      return false;
    const auth = previous.settings.auth;
    if (
      account.warnSharedAuth &&
      auth.mode !== "Inherit" &&
      auth.mode !== "No Auth" &&
      !equal(auth, t.item.settings.auth)
    ) {
      return decide({
        title: tr("Replace shared authorization?"),
        message:
          previous.name + " · " + auth.mode + " → " + t.item.settings.auth.mode,
        accept: tr("Replace"),
        optOut: "warnSharedAuth",
      });
    }
    return true;
  }
  async save(t: Tab) {
    if (t.saving) return false;
    if (
      !t.item.name.trim() ||
      (["request", "folder"].includes(t.item.kind) && !t.item.parent)
    ) {
      this.patch(t, { editing: true });
      if (!this.automation) {
        const name = !t.item.name.trim();
        invalid(
          name ? tr("Enter a name.") : tr("Choose a location."),
          '[data-tab-id="' +
            t.key +
            '"] .metadata ' +
            (name ? "input" : "select"),
        );
      }
      return false;
    }
    if (!t.modified) return true;
    this.patch(t, { saving: true });
    try {
      if (!(await this.confirmChanges(t)) || this.locked()) return false;
      const draft = this.privateDrafts.get(t);
      const source =
        draft && equal(t.item, t.saved)
          ? { id: t.item.id, revision: t.item.revision }
          : t.item;
      const saved = draft
        ? await this.call<Item>("/environment-values", {
            ...(t.item.kind === "environment"
              ? { environment: source }
              : { source, target: draft.target }),
            overrides: [...draft.changes.values()],
          } satisfies VariableSave)
        : await this.call<Item>(
            t.item.personal ? "/personal-environments" : "/items",
            t.item,
          );
      const hidden = t.hiddenFindings;
      this.replace(t, saved);
      if (hidden?.size) {
        try {
          const data =
            await this.call<import("../../../common/api/interchange").Snapshot>(
              "/exchange",
            );
          const root = rootOf(this, saved);
          for (const d of diagnose(data.items, root)) {
            if (d.severity !== "error" && hidden.has(d.key))
              await this.call("/swagger-dismissals", {
                root,
                version: data.version,
                key: d.key,
                dismiss: true,
              });
          }
          window.dispatchEvent(new Event("swagger-dismissals"));
        } catch {
          toast(tr("Couldn’t save this warning preference."));
        }
      }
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
      account.warnDiscard &&
      !(await decide({
        title: tr("Discard your draft and reload the saved version?"),
        accept: tr("Discard"),
        optOut: "warnDiscard",
      }))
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
      this.notify();
    } finally {
      this.patch(t, { saving: false });
    }
  }
  copy(t: Tab) {
    this.privateDrafts.delete(t);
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
          delete item.settings.model;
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
          problem(tr("Item unavailable."));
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
            throw new RequestError(
              409,
              "Environment changed. Try the move again.",
            );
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
  async cancel(t: Tab) {
    const running = t.running;
    if (!running) return;
    if (t.delivery && account.warnCancel) {
      if (
        !(await decide({
          title: tr("Cancel this request?"),
          message: tr("The server may still process it."),
          cancel: tr("Keep waiting"),
          accept: tr("Cancel request"),
          optOut: "warnCancel",
          signal: AbortSignal.any([t.delivery.signal, running.signal]),
        }))
      )
        return;
    }
    if (t.running === running) running.abort();
  }
  async send(t: Tab, skip = false) {
    if (t.running) return;
    if (this.locked() || t.historical || t.example) return;
    if (this.savingSelection) {
      if (!this.automation)
        toast(
          tr(
            "Wait for the environment selection to finish saving, then send again.",
          ),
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
      sentEnvironment: environment,
      cancelled: false,
      executionFailed: false,
      running,
      failure: "",
      result: null,
      report: undefined,
    });
    try {
      await send(this, t, running, skip);
      if (!this.automation && !running.signal.aborted) {
        if (t.failure && !t.result) problem(t.failure, tr("Request failed"));
        else if (t.result?.incomplete)
          toast(tr("Response incomplete. Size limit reached."));
      }
    } catch (err) {
      const cancelled = running.signal.aborted || err instanceof Cancelled;
      const message = cancelled
        ? err instanceof Cancelled
          ? ""
          : "Request cancelled."
        : err instanceof Error
          ? err.message
          : errorMessage(err);
      this.patch(t, {
        cancelled,
        failure: [t.failure, message].filter(Boolean).join(" · "),
      });
      if (!cancelled && !this.automation) {
        if (
          err instanceof InputFailure ||
          message.startsWith("Remove transport-managed")
        ) {
          const pane = err instanceof InputFailure ? err.pane : "Headers";
          const target = err instanceof InputFailure ? err.target : "";
          this.patch(t, { pane });
          const root = '[data-tab-id="' + t.key + '"] ';
          invalid(message, root + (target || '[data-pane="' + pane + '"]'));
        } else if (
          t.executionFailed &&
          message === "Scripts cannot select local files."
        ) {
          this.patch(t, { pane: "Body" });
          invalid(
            tr("Request not sent. Select the file manually."),
            '[data-tab-id="' + t.key + '"] [data-pane="Body"]',
          );
        } else if (t.executionFailed) {
          toast(
            t.report?.phase === "Applying variables"
              ? tr("Request completed. Variable changes weren’t saved.")
              : t.report?.phase === "Post-response"
                ? tr("Post-response script failed.")
                : tr("Pre-request script failed. Request not sent."),
          );
        } else problem(message, tr("Request failed"));
      }
    } finally {
      this.patch(t, { running: null, oauthVersion: (t.oauthVersion ?? 0) + 1 });
      if (
        desktop &&
        platform.access &&
        preferences.history &&
        (!t.cancelled || account.historyCancelled) &&
        (!(t.failure || t.executionFailed) || account.historyFailure) &&
        !platform.locked
      ) {
        const result = t.result
          ? {
              ...t.result,
              headers: (account.historyHeaders === "Filtered"
                ? (t.result.inspection?.headers ?? t.result.headers)
                : t.result.headers
              ).filter(
                ([k]) =>
                  !/^(set-cookie|authorization|proxy-authorization)$/i.test(k),
              ),
            }
          : null;
        if (result) {
          delete result.inspection;
          delete result.presentation;
          if (result.unmasked) {
            result.body = "[redacted]";
            result.headers = [];
            delete result.statusText;
            delete result.url;
          }
          delete result.download;
          if (account.historyBody === "Omit") result.body = "";
          else if (account.historyBody === "Original")
            result.body = t.result?.inspection?.body ?? result.body;
          if (account.historyHeaders === "Omit") result.headers = [];
          else if (account.historyHeaders === "Original")
            result.headers =
              t.result?.inspection?.headers ?? t.result?.headers ?? [];
          if (account.historyAttempts === "Omit") delete result.trace;
          else if (
            account.historyAttempts === "Original" &&
            t.result?.inspection?.trace
          )
            result.trace = t.result.inspection.trace;
          else if (account.historyAttempts === "Masked" && t.result?.trace)
            result.trace = t.result.trace;
          delete result.raw;
        }
        try {
          await local(
            "append",
            {
              item: !account.historyTemplate
                ? {
                    ...newItem("request", null, item.name),
                    request: {
                      ...newItem("request").request,
                      method: item.request.method,
                    },
                  }
                : {
                    ...item,
                    settings: {
                      ...item.settings,
                      variables: item.settings.variables.map((v) =>
                        v.secure ? { ...v, value: "", hasValue: !!v.value } : v,
                      ),
                    },
                  },
              ...(!this.automation &&
              account.binaryHistory &&
              t.result?.download
                ? { retain: t.result.download }
                : {}),
              mcp: this.automation?.run,
              environment: t.sentEnvironment,
              time,
              result,
              failure: t.failure,
              cancelled: t.cancelled,
              skipped: !!t.report?.skipped,
              ...(!result && t.report?.responses
                ? { responses: t.report.responses }
                : {}),
              executionFailed: t.executionFailed,
              ...(t.executionFailed && t.report
                ? {
                    scriptErrors:
                      account.originalConsole &&
                      account.historyBody !== "Original"
                        ? []
                        : t.report.events.filter((e) => e.kind === "error"),
                  }
                : {}),
            },
            this.workspace,
          );
          this.historyVersion++;
          this.notify();
        } catch {
          if (!this.automation) toast(tr("Couldn’t save request history."));
        }
      }
    }
  }
}
