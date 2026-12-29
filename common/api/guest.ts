import { scriptJar } from "./script-jar.js";
import { nestedRequests } from "./script-nested.js";
import { localTools } from "./script-local.js";
// Entrypoint compiled for the isolated QuickJS module. Never import into a host.
import {
  requestCookies,
  responseCookies,
  disposition,
  media,
} from "./script-http.js";
import { testData } from "./script-random.js";
import {
  validResult,
  table,
  type Column,
  type Row,
  type Chart,
  type ScriptResult,
} from "./script-results.js";
import { references } from "./script-references.js";
import { scriptAuth, scriptUtilities } from "./script-auth.js";
import { packageLibrary, type PackageBinding } from "./script-packages.js";
type Builtins = [
  typeof import("./script-html.js"),
  typeof import("./script-date.js"),
  typeof import("./script-xml.js"),
  typeof import("./script-schema.js"),
  typeof import("./script-hash.js"),
];
type Load = <N extends keyof Builtins>(index: N) => Builtins[N];
type Exchange = (input: string) => string;
import { estimate, sentSizes, receivedSizes } from "./script-sizes.js";
import { csv } from "./script-csv.js";
import { data } from "./script-data.js";
import { statusInfo } from "./script-status.js";
import { scheduler } from "./script-timers.js";
import { generators } from "./script-ids.js";
import { utf8 } from "./script-utf8.js";
import { equal } from "./interchange.js";
import {
  pathRows,
  resolveBase,
  encoded,
  editUrl,
  effective,
  urlText,
} from "./prepare.js";
import {
  validMethod,
  field,
  type Field,
  type Definition,
  type Phase,
  type Result,
  type Authorization,
  type ScriptLibrary,
  type ScriptDataset,
  type Entry,
} from "./rest.js";
import {
  responseIds,
  mergeSession,
  scriptChain,
  type Program,
  type End,
  type EventLine,
  type Change,
  type Rows,
  type RequestVerdict,
} from "./scripts.js";

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
function string(value: unknown) {
  check(typeof value === "string", "Expected a string");
  return value;
}
function encode(value: unknown) {
  const text = JSON.stringify(value, (_, v: unknown) => {
    check(
      v !== undefined &&
        typeof v !== "function" &&
        typeof v !== "symbol" &&
        (typeof v !== "number" || Number.isFinite(v)),
      "Expected a JSON value",
    );
    return v;
  });

  return text;
}
function format(value: unknown) {
  return typeof value === "string" ? value : encode(value);
}
let detailed = false;
function describe(v: unknown) {
  if (detailed && v instanceof Error)
    return (v.stack ?? String(v)).slice(0, 16384);
  if (v instanceof Error)
    return (
      String(v) +
      " " +
      (v.stack ?? "")
        .split("\n")
        .filter((line) => line.includes("<input>"))
        .map((line) =>
          line.replace(
            /<input>:(\d+)/g,
            (_, n: string) => "line " + String(Math.max(1, Number(n) - 3)),
          ),
        )
        .join("\n")
    );
  try {
    return format(v);
  } catch {
    return String(v);
  }
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child as unknown);
  }
  return value;
}
function fields(
  rows: () => Field[],
  kind: "headers" | "params" | "form",
  edit: () => void,
) {
  const match = (key: string, name: string) =>
    kind === "headers"
      ? key.toLowerCase() === name.toLowerCase()
      : key === name;
  const find = (name: string) =>
    rows().filter((f) => f.enabled && match(f.key, name));
  const read = (row: Field) => (row.bare ? null : row.value);
  const at = (index: number) => {
    const f = rows()[index];
    check(Number.isInteger(index) && f, "No row at index " + String(index));
    return f;
  };
  const make = (key: string, value: unknown) => {
    check(
      value !== null || kind === "params",
      "Only query parameters can be bare",
    );
    return {
      ...field(string(key), value === null ? "" : format(value)),
      bare: value === null,
    };
  };
  function toggle(key: string, enabled: boolean) {
    edit();
    for (const row of rows()) if (match(row.key, key)) row.enabled = enabled;
  }
  function remove(name: string) {
    const list = rows();
    for (let i = list.length - 1; i >= 0; i--)
      if (match(at(i).key, name)) list.splice(i, 1);
  }
  return {
    get(name: string) {
      const f = find(name)[0];
      return f ? read(f) : undefined;
    },
    getAll: (name: string) => find(name).map(read),
    has: (name: string) => find(name).length > 0,
    entries: () => rows().map((f, index) => ({ ...f, index })),
    append(key: string, value: unknown) {
      edit();
      rows().push(make(key, value));
    },
    set(key: string, value: unknown) {
      edit();
      const pos = rows().findIndex((f) => match(f.key, key));
      const row = make(key, value);
      remove(key);
      rows().splice(pos < 0 ? rows().length : pos, 0, row);
    },
    clear() {
      edit();
      rows().length = 0;
    },
    delete(name: string) {
      edit();
      remove(name);
    },
    enable: (key: string) => {
      toggle(key, true);
    },
    disable: (key: string) => {
      toggle(key, false);
    },
    setAt(index: number, value: unknown) {
      edit();
      const f = at(index);
      rows()[index] = {
        ...make(f.key, value),
        enabled: f.enabled,
        description: f.description,
      };
    },
    insert(index: number, key: string, value: unknown) {
      edit();
      check(
        Number.isInteger(index) && index >= 0 && index <= rows().length,
        "Invalid insertion index",
      );
      rows().splice(index, 0, make(key, value));
    },
    renameAt(index: number, key: string) {
      edit();
      const row = at(index);
      row.key = string(key);
      delete row.raw;
    },
    move(from: number, to: number) {
      edit();
      const row = at(from);
      at(to);
      rows().splice(from, 1);
      rows().splice(to, 0, row);
    },
    deleteAt(index: number) {
      edit();
      at(index);
      rows().splice(index, 1);
    },
    enableAt(index: number) {
      edit();
      at(index).enabled = true;
    },
    disableAt(index: number) {
      edit();
      at(index).enabled = false;
    },
  };
}

type Resolution = { scopes?: string[]; preserveUnresolved?: boolean };
type ValueState = { value: unknown; enabled?: boolean; secure?: boolean };
type Mutation = {
  key: string;
  scope: string;
  id: string | null;
  before: ValueState | null;
  after: ValueState | null;
  operation: "create" | "update" | "enable" | "disable" | "delete";
  phase: Phase;
  sourceId: string | null;
  sourceName: string;
  attempt: number;
};

import { personalOverrides } from "./script-personal.js";
function variableScopes(
  p: Program,
  dynamic: Map<string, () => unknown>,
  origin: () => Pick<Mutation, "phase" | "sourceId" | "sourceName" | "attempt">,
) {
  const personal = personalOverrides(p);
  const shared: Entry[] = [
    ...p.parents,
    { ...p.item, method: p.item.request.method },
    ...(p.environment ? [p.environment] : []),
  ];
  const initial = copy(shared.map((s) => s.settings.variables));
  const history: Mutation[] = [];
  function operation(
    before: ValueState | null,
    after: ValueState | null,
  ): Mutation["operation"] {
    if (!before) return "create";
    if (!after) return "delete";
    if (before.enabled !== after.enabled && equal(before.value, after.value))
      return after.enabled ? "enable" : "disable";
    return "update";
  }
  function track(
    owner: Entry | "session" | "local",
    key: string,
    before: ValueState | null,
    after: ValueState | null,
  ) {
    if (equal(before, after)) return;
    history.push({
      key,
      ...origin(),
      scope: typeof owner === "string" ? owner : owner.kind,
      id: typeof owner === "string" ? null : owner.id,
      operation: operation(before, after),
      before,
      after,
    });
  }
  function changes() {
    const net = new Map<string, Mutation>();
    for (const event of history) {
      const id = JSON.stringify([event.scope, event.id, event.key]);
      const first = net.get(id);
      const before = first ? first.before : event.before;
      if (equal(before, event.after)) net.delete(id);
      else
        net.set(id, {
          ...event,
          before,
          operation: operation(before, event.after),
        });
    }
    return copy([...net.values()]);
  }
  function keys(input: string[]) {
    check(Array.isArray(input), "Expected an array of names");
    return input.map(string);
  }
  function pairs(input: Record<string, unknown>) {
    check(
      !Object.is(input, null) &&
        typeof input === "object" &&
        !Array.isArray(input),
      "Expected an object",
    );
    return Object.entries(input);
  }
  function scope(entry: Entry) {
    const rows = entry.settings.variables;
    const row = (key: string) => rows.find((f) => f.key === key);
    const snapshot = (f?: Field) =>
      f
        ? {
            value: f.value,
            enabled: f.enabled,
            ...(f.secure ? { secure: true } : {}),
          }
        : null;
    const get = (key: string) => {
      const f = row(key);
      return f?.enabled ? f.value : undefined;
    };
    function put(key: string, value: unknown, secure: boolean) {
      let f = row(string(key));
      const before = snapshot(f);
      const next = format(value);
      if (!f) {
        f = field(key, next);
        rows.push(f);
      } else {
        f.value = next;
        f.enabled = true;
      }
      if (secure) f.secure = true;
      if (f.secure) delete f.raw;
      track(entry, key, before, snapshot(f));
    }
    function set(key: string, value: unknown) {
      put(key, value, false);
    }
    function setSecure(key: string, value: unknown) {
      put(key, value, true);
    }
    function secure(key: string) {
      const f = row(string(key));
      check(f, "Missing variable: " + key);
      const before = snapshot(f);
      f.secure = true;
      delete f.raw;
      track(entry, key, before, snapshot(f));
    }
    function toggle(names: string[], enabled: boolean) {
      const found = keys(names).map((key) => {
        const f = row(key);
        check(f, "Missing variable: " + key);
        return f;
      });
      for (const f of found) {
        const before = snapshot(f);
        f.enabled = enabled;
        track(entry, f.key, before, snapshot(f));
      }
    }
    function remove(key: string) {
      const index = rows.findIndex((f) => f.key === key);
      if (index >= 0)
        track(entry, key, snapshot(rows.splice(index, 1)[0]), null);
    }
    return {
      id: entry.id,
      name: entry.name,
      get,
      has: (key: string) => get(key) !== undefined,
      set,
      setSecure,
      secure,
      getJson(key: string) {
        return JSON.parse(string(get(key))) as unknown;
      },
      setJson(key: string, v: unknown) {
        set(key, encode(v));
      },
      delete: remove,
      entries: () => copy(rows),
      enable: (key: string) => {
        toggle([key], true);
      },
      disable: (key: string) => {
        toggle([key], false);
      },
      enableMany: (names: string[]) => {
        toggle(names, true);
      },
      disableMany: (names: string[]) => {
        toggle(names, false);
      },
      setMany(input: Record<string, unknown>) {
        const updates = pairs(input).map(([k, v]) => [k, format(v)] as const);
        for (const [k, v] of updates) set(k, v);
      },
      toObject: () =>
        Object.fromEntries(
          rows.filter((f) => f.enabled).map((f) => [f.key, f.value]),
        ),
      deleteMany: (names: string[]) => {
        keys(names).forEach(remove);
      },
      clear: () => {
        rows.map((f) => f.key).forEach(remove);
      },
    };
  }
  function temporary(scope: "local" | "session", input: Rows) {
    const values = new Map(input);
    function snapshot(key: string) {
      return values.has(key) ? { value: values.get(key) } : null;
    }
    function put(key: string, value: unknown) {
      track(scope, key, snapshot(key), { value });
      values.set(key, value);
    }
    function remove(key: string) {
      if (values.has(key)) track(scope, key, snapshot(key), null);
      return values.delete(key);
    }
    return {
      get(key: string) {
        return values.has(key) ? copy(values.get(key)) : undefined;
      },
      set(key: string, value: unknown) {
        put(string(key), JSON.parse(encode(value)) as unknown);
      },
      has: (key: string) => values.has(key),
      delete: remove,
      entries: () => copy([...values]),
      setMany(input: Record<string, unknown>) {
        const updates = pairs(input).map(
          ([k, v]) => [k, JSON.parse(encode(v)) as unknown] as const,
        );
        for (const [k, v] of updates) put(k, v);
      },
      toObject: () => copy(Object.fromEntries(values)),
      deleteMany: (names: string[]) => {
        keys(names).forEach(remove);
      },
      clear: () => {
        [...values.keys()].forEach(remove);
      },
    };
  }
  const local = temporary("local", []),
    session = temporary("session", p.session);
  const defaults = [
    "local",
    "session",
    "personal",
    "environment",
    "request",
    "folder",
    "collection",
    "workspace",
  ];
  const innerFirst = shared.slice().reverse();
  function order(scopes: string[] = defaults) {
    const names = keys(scopes);
    for (const key of names)
      check(
        defaults.includes(key) || shared.some((e) => e.id === key),
        "Unknown variable scope: " + string(key),
      );
    return names;
  }
  function lookup(key: string, scopes?: string[]) {
    for (const source of order(scopes)) {
      if (source === "local" || source === "session") {
        const store = source === "local" ? local : session;
        if (store.has(key)) return { source, value: store.get(key) };
      } else if (source === "personal") {
        if (p.personal.includes(key)) return { source, value: undefined };
      } else
        for (const e of innerFirst) {
          if (source !== e.kind && source !== e.id) continue;
          const row = e.settings.variables.find(
            (f) => f.enabled && f.key === key,
          );
          if (row)
            return { value: row.value, source: e.kind, id: e.id, name: e.name };
        }
    }
    return undefined;
  }
  const variables = {
    set: local.set.bind(local),
    delete: local.delete,
    get: (key: string, scopes?: string[]) => lookup(key, scopes)?.value,
    has: (key: string, scopes?: string[]) => !!lookup(key, scopes),
    source: (key: string, scopes?: string[]) => lookup(key, scopes)?.source,
    history: () => copy(history),
    changes,
    entries: (scopes?: string[]) =>
      [
        ...new Set([
          ...shared.flatMap((e) => e.settings.variables.map((f) => f.key)),
          ...p.personal,
          ...session.entries().map(([k]) => k),
          ...local.entries().map(([k]) => k),
        ]),
      ]
        .filter((k) => lookup(k, scopes))
        .map((k) => ({ key: k, ...lookup(k, scopes) })),
  };
  type Folder = ReturnType<typeof scope> & { parent: Folder | null };
  const folders: Folder[] = [];
  for (const e of shared.filter((e) => e.kind === "folder"))
    folders.push({ ...scope(e), parent: folders.at(-1) ?? null });
  const root = shared.find((e) => e.kind === "workspace"),
    collection = shared.find((e) => e.kind === "collection");
  function resolve(
    text: string,
    hide = false,
    escape = false,
    options: Resolution = {},
  ) {
    return string(text).replace(
      /\{\{([^{}]+)\}\}/g,
      (raw: string, name: string) => {
        const key = name.trim();
        // Explicit Vault references are opaque in scripts. Only the execution
        // host expands them, after the final template and destination are known.
        if (/^vault(?:\??:|#)/.test(key)) return hide ? "[redacted]" : raw;
        const found = lookup(key, options.scopes);
        if (!hide && !found && options.scopes === undefined) {
          const generate = dynamic.get(key);
          if (generate) return format(generate());
        }
        if (hide && found?.source === "personal") return "[redacted]";
        if (found?.value === undefined && options.preserveUnresolved)
          return raw;
        check(
          found?.value !== undefined,
          (found ? "Private variable: " : "Missing variable: ") + name,
        );
        const value = format(found.value);
        return escape ? encodeURIComponent(value) : value;
      },
    );
  }
  function substitute(input: unknown, options: Resolution = {}): unknown {
    const visit = (v: unknown): unknown => {
      if (typeof v === "string") return resolve(v, false, false, options);
      if (Array.isArray(v)) return v.map(visit);
      if (v && typeof v === "object")
        return Object.fromEntries(
          Object.entries(v).map(([k, value]) => [k, visit(value)]),
        );
      return v;
    };
    return visit(typeof input === "string" ? input : JSON.parse(encode(input)));
  }
  function output() {
    const changes: Change[] = [];
    for (const [i, e] of shared.entries()) {
      const before = new Map(initial[i]?.map((f) => [f.key, f])),
        after = new Map(e.settings.variables.map((f) => [f.key, f]));
      for (const key of new Set([...before.keys(), ...after.keys()])) {
        const a = before.get(key) ?? null,
          b = after.get(key) ?? null;
        if (JSON.stringify(a) !== JSON.stringify(b))
          changes.push({ id: e.id, key, before: a, after: b });
      }
    }
    const temp = new Map([...session.entries(), ...local.entries()]);
    return {
      ...personal.output(),
      changes,
      session: session.entries(),
      shared: shared.flatMap((e) => e.settings.variables),
      temporary: [...temp].map(([k, v]) => field(k, format(v))),
    };
  }
  return {
    output,
    apply(
      changes: Change[],
      before: Rows,
      next: Rows,
      ...overrides: Parameters<typeof personal.apply>
    ) {
      personal.apply(...overrides);
      const combined = mergeSession(before, next, session.entries());
      for (const change of changes) {
        const owner = shared.find((e) => e.id === change.id);
        if (!owner) continue;
        const existing = owner.settings.variables;
        const i = existing.findIndex((v) => v.key === change.key);
        const current = existing[i] ?? null;
        if (equal(current, change.after)) continue;
        check(
          equal(current, change.before),
          "Concurrent script edits conflict for " + change.key,
        );
        if (change.after === null) existing.splice(i, 1);
        else if (i < 0) existing.push(change.after);
        else existing[i] = change.after;
      }
      for (const [key] of session.entries())
        if (!combined.some(([k]) => k === key)) session.delete(key);
      for (const [key, v] of combined) session.set(key, v);
    },
    resolve,
    api: {
      personal: personal.api,
      local,
      session,
      variables,
      workspace: root ? scope(root) : null,
      collection: collection ? scope(collection) : null,
      folders,
      folder: folders.at(-1) ?? null,
      environment: p.environment ? scope(p.environment) : null,
      resolve: substitute,
    },
  };
}

import { emptyPayload, part, compactHex } from "./payload.js";
import { bodyTools, codec } from "./script-body.js";
function response(
  r: Result,
  tools: ReturnType<typeof bodyTools>,
  editable = false,
) {
  const rows = r.headers.map(([k, v]) => field(k, v));
  const visible = { ...r };
  delete visible.transfers;
  const res = {
    ...visible,
    range: tools.range,
    read: tools.read,
    chunks: tools.chunks,
    encoding: tools.encoding,
    decoded: tools.decoded,
    size(redirect?: number) {
      const data = receivedSizes(r, redirect);
      const n = tools.decodedSize();
      if (
        n !== undefined &&
        (redirect === undefined || redirect === (r.transfers?.length ?? 0) - 1)
      ) {
        data.decoded = { bytes: n, accuracy: "exact" };
        data.ratio = r.bytes ? n / r.bytes : null;
      }
      return data;
    },
    id: r.responses?.at(-1)?.id,
    headers: fields(
      () => rows,
      "headers",
      () => {
        check(editable, "Response is read-only");
      },
    ),
    cookies() {
      return responseCookies(rows);
    },
    disposition() {
      return disposition(
        this.headers.get("content-disposition") ?? undefined,
        r.trace?.at(-1)?.url ?? this.url,
      );
    },
    media() {
      const raw = r.raw ?? "";
      const n =
        (raw.length * 3) / 4 -
        (raw.endsWith("==") ? 2 : raw.endsWith("=") ? 1 : 0);
      return media(
        this.headers.get("content-type") ?? undefined,
        this.body,
        n ? this.hex(0, Math.min(12, n)) : "",
        !r.truncated && !r.incomplete,
      );
    },
    statusInfo() {
      return statusInfo(this.status, this.statusText);
    },
    get ok(): boolean {
      return this.status >= 200 && this.status < 300;
    },
    hex(offset = 0, length = 32) {
      const raw = r.raw;
      check(raw !== undefined, "No binary preview");
      const n =
        (raw.length / 4) * 3 -
        (raw.endsWith("==") ? 2 : raw.endsWith("=") ? 1 : 0);
      check(
        Number.isInteger(offset) &&
          Number.isInteger(length) &&
          offset >= 0 &&
          length >= 0 &&
          offset + length <= n,
        "Outside response preview",
      );
      const alphabet =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
      let result = "";
      for (let i = offset; i < offset + length; i++) {
        const j = Math.floor((i * 8) / 6),
          a = alphabet.indexOf(raw[j] ?? ""),
          b = alphabet.indexOf(raw[j + 1] ?? "");
        result += ((((a << 6) | b) >> (4 - 2 * (i % 3))) & 255)
          .toString(16)
          .padStart(2, "0");
      }
      return result;
    },
    json() {
      check(!r.truncated, "Response preview is incomplete");
      return JSON.parse(this.body) as unknown;
    },
    jsonp() {
      check(!r.truncated && !r.incomplete, "Response preview is incomplete");
      const match =
        /^\s*([$_\p{ID_Start}][$\u200C\u200D_\p{ID_Continue}]*(?:\s*\.\s*[$_\p{ID_Start}][$\u200C\u200D_\p{ID_Continue}]*)*)\s*\(([\s\S]*)\)\s*;?\s*$/u.exec(
          this.body,
        );
      check(
        match?.[1] && match[2] !== undefined,
        "Invalid JSONP callback wrapper",
      );
      return {
        callback: match[1].replace(/\s/g, ""),
        data: JSON.parse(match[2]) as unknown,
      };
    },
    clone(): unknown {
      return response(
        {
          ...r,
          status: this.status,
          ...(this.statusText !== undefined
            ? { statusText: this.statusText }
            : {}),
          ...(this.url !== undefined ? { url: this.url } : {}),
          elapsed: this.elapsed,
          bytes: this.bytes,
          body: this.body,
          headers: rows.filter((f) => f.enabled).map((f) => [f.key, f.value]),
        },
        tools,
        true,
      );
    },
  };
  return editable ? res : freeze(res);
}

function expect(value: unknown, message = "") {
  function mismatch(path: string, actual: unknown, expected: unknown): never {
    throw Error(
      (message ? string(message) + " — " : "") +
        (path || "$") +
        ": expected " +
        describe(expected) +
        ", received " +
        describe(actual),
    );
  }
  function compare(
    actual: unknown,
    expected: unknown,
    partial: boolean,
    path = "",
  ) {
    if (Object.is(actual, expected)) return;
    if (
      !actual ||
      !expected ||
      typeof actual !== "object" ||
      typeof expected !== "object" ||
      Array.isArray(actual) !== Array.isArray(expected)
    )
      mismatch(path, actual, expected);
    const a = actual as Record<string, unknown>,
      b = expected as Record<string, unknown>;
    const keys = Object.keys(b);
    if (!partial || Array.isArray(expected))
      for (const key of Object.keys(a))
        if (!Object.hasOwn(b, key)) keys.push(key);
    for (const key of keys) {
      const next = Array.isArray(expected)
        ? "[" + key + "]"
        : /^[A-Za-z_$][\w$]*$/.test(key)
          ? (path ? "." : "") + key
          : "[" + JSON.stringify(key) + "]";
      const location = path + next;
      if (!Object.hasOwn(a, key)) mismatch(location, undefined, b[key]);
      if (!Object.hasOwn(b, key)) mismatch(location, a[key], undefined);
      compare(a[key], b[key], partial, location);
    }
  }
  function assert(ok: boolean, operation: string, other: unknown) {
    check(
      ok,
      (message ? string(message) + " — " : "") +
        "Expected " +
        describe(value) +
        " " +
        operation +
        " " +
        describe(other),
    );
  }
  return {
    toBe: (v: unknown) => {
      assert(Object.is(value, v), "to be", v);
    },
    toEqual: (v: unknown) => {
      assert(JSON.stringify(value) === JSON.stringify(v), "to equal", v);
    },
    toDeepEqual: (v: unknown) => {
      compare(value, v, false);
    },
    toMatchObject(expected: unknown) {
      compare(value, expected, true);
    },
    toHaveMembers(expected: unknown[], options: { ordered?: boolean } = {}) {
      if (!Array.isArray(value) || !Array.isArray(expected))
        mismatch("", value, expected);
      if (options.ordered) {
        compare(value, expected, false);
        return;
      }
      const remaining: unknown[] = value.slice() as unknown[];
      for (const [i, item] of expected.entries()) {
        const index = remaining.findIndex((other) => equal(other, item));
        if (index < 0) mismatch("[" + String(i) + "]", remaining, item);
        remaining.splice(index, 1);
      }
      if (remaining.length) mismatch("", remaining, []);
    },
    notToDeepEqual: (v?: unknown) => {
      assert(!equal(value, v), "not to equal", v);
    },
    toBeOneOf: (v: unknown[]) => {
      assert(Array.isArray(v) && v.includes(value), "to be one of", v);
    },
    toHaveProperty: (key: string) => {
      assert(value != null && key in Object(value), "to have property", key);
    },
    toBeGreaterThan: (v: number) => {
      assert(Number(value) > v, "to be greater than", v);
    },
    toBeLessThan: (v: number) => {
      assert(Number(value) < v, "to be less than", v);
    },
    toContain: (v: unknown) => {
      assert(
        Array.isArray(value)
          ? value.includes(v)
          : typeof value === "string" && value.includes(String(v)),
        "to contain",
        v,
      );
    },
    toBeDefined: () => {
      check(value !== undefined, "Expected a defined value");
    },
    toBeTruthy: () => {
      check(value, "Expected a truthy value");
    },
  };
}

import { streaming, type Frame } from "./script-stream.js";
function session(
  p: Program,
  stop: (output: string) => never,
  entropy: () => ArrayBuffer,
  tick: () => bigint,
  pump: (delay?: number) => void,
  load: Load,
  bridge: Exchange,
  available: (mib?: number) => number,
  packageBinding: PackageBinding,
) {
  const builtins = new Map<number, unknown>();
  function builtin<N extends number>(n: N): Builtins[N] {
    if (!builtins.has(n)) builtins.set(n, load(n));
    return builtins.get(n) as Builtins[N];
  }
  function exchange(op: string, payload: unknown): unknown {
    if (stream.active())
      throw Error("Host calls are unavailable inside stream listeners");
    const message = JSON.parse(bridge(JSON.stringify({ op, payload }))) as {
      value?: unknown;
      error?: string;
    };
    if (message.error) throw Error(message.error);
    return message.value;
  }
  available(p.memory ?? 54);
  const timers = scheduler(pump);
  const stream = streaming((result) => {
    timers.finish(result, () => false);
  });
  let published = 0,
    lastUpdate = 0;
  const chain = [...p.parents, p.item];
  const programs = {
    pre: scriptChain(chain, "pre"),
    transmit: scriptChain(chain, "transmit"),
    post: scriptChain(chain, "post"),
  };
  const sources = chain.map((item) => ({
    kind: item.kind,
    id: item.id || null,
    name: item.name || "Untitled",
  }));
  let sourceIndex = 0;
  let testCount = 0;
  const ids = generators(entropy, tick);
  const random = testData();
  const dynamic = new Map<string, () => unknown>([
    ["$uuid", ids.uuid],
    ["$snowflake", ids.snowflake],
    ["$name", random.name],
    ["$address", random.address],
    ["$email", random.email],
    ["$number", random.number],
    ["$boolean", random.boolean],
    ["$timestamp", random.timestamp],
    ["$string", random.string],
  ]);
  const scopes = variableScopes(p, dynamic, () => ({
    phase,
    sourceId: sources[sourceIndex]?.id ?? null,
    sourceName: sources[sourceIndex]?.name ?? "",
    attempt: Math.max(1, attempt),
  }));
  let d: Definition = p.item.request;
  const { headers, auth } = effective(chain);
  let headerRows = [
    ...headers.map((h) => h.row),
    ...chain.flatMap((s) =>
      s.settings.headers.filter((h) => !h.enabled && !h.suppress),
    ),
  ];
  const original = auth?.config ?? {
    mode: "No Auth",
    key: "",
    value: "",
    query: false,
  };
  let chosen: Authorization = original;
  let source = auth?.source ?? "Request";
  let phase: Phase = "pre",
    label = "",
    literal = false,
    timeout = p.timeout,
    verify = p.verify;
  let result: ReturnType<typeof response> | null = null,
    error: End["error"] = null;
  let events: EventLine[] = [];
  let remaining = 256 * 1024;
  function emit(
    kind: EventLine["kind"],
    message: string,
    output?: ScriptResult,
  ) {
    if (remaining <= 0) return;
    const payload = output && encode(output);
    remaining -=
      (message.length + (payload?.length ?? 0)) * 3 + label.length + 96;
    if (remaining <= 0)
      events.push({
        kind: "warn",
        message: "Output truncated",
        source: label,
        phase,
      });
    else
      events.push({
        kind,
        message,
        source: label,
        ...(payload
          ? {
              result: JSON.parse(payload) as ScriptResult,
              attempt: Math.max(1, attempt),
            }
          : {}),
        sourceId: sources[sourceIndex]?.id ?? null,
        phase,
      });
    if (
      p.live &&
      !stream.active() &&
      kind !== "done" &&
      Date.now() - lastUpdate >= 250
    ) {
      lastUpdate = Date.now();
      exchange("events", events.slice(published));
      published = events.length;
    }
  }
  const log =
    (kind: EventLine["kind"]) =>
    (...args: unknown[]) => {
      emit(kind, args.map(describe).join(" "));
    };
  const console = {
    log: log("log"),
    info: log("log"),
    debug: log("log"),
    warn: log("warn"),
    error: log("error"),
  };
  function edit() {
    check(phase !== "post", "The request is read-only after Send");
  }
  function select(
    mode: Authorization["mode"],
    value = "",
    key = "",
    query = false,
  ) {
    edit();
    chosen = { mode, value: string(value), key: string(key), query };
    source = label;
  }
  function set(
    mode: Definition["mode"],
    value: string,
    options?: { resolve?: boolean },
  ) {
    edit();
    d.body = string(value);
    d.mode = mode;
    literal = options?.resolve === false;
  }
  function formEdit() {
    edit();
    if (d.mode !== "Form") literal = false;
    d.mode = "Form";
  }
  function replaceBase(base: string) {
    d.paths = pathRows(base, d.paths);
    d.base = base;
  }
  function path() {
    const m = /^(https?:\/\/[^/]+|\{\{[^{}]+\}\})(\/.*)?$/i.exec(d.base);
    check(
      m && (!d.base.startsWith("{{") || m[2]),
      "Resolve or replace the URL before editing its path",
    );
    return { prefix: m[1] ?? "", suffix: m[2] ?? "" };
  }
  function authority() {
    const { prefix, suffix } = path();
    const match = /^(https?):\/\/(.*@)?(\[[^\]]+\]|[^:]+)(?::([^:]*))?$/i.exec(
      prefix,
    );
    check(match, "Resolve or replace the URL to access its authority");
    const [, protocol, credentials = "", hostname, port] = match;
    check(protocol && hostname, "Missing host");
    return { protocol, credentials, hostname, port, suffix };
  }
  function setAuthority(parts: Partial<ReturnType<typeof authority>>) {
    edit();
    const { protocol, credentials, hostname, port, suffix } = {
      ...authority(),
      ...parts,
    };
    replaceBase(
      protocol +
        "://" +
        credentials +
        hostname +
        (port === undefined ? "" : ":" + port) +
        suffix,
    );
  }
  function paths() {
    return phase === "pre" ? pathRows(d.base, d.paths) : (d.paths ?? []);
  }
  function bind(name: string, value: string, unset: boolean, encode?: boolean) {
    edit();
    const rows = paths();
    const row = rows.find((f) => f.key === name);
    check(row, "Unknown path parameter: " + name);
    check(
      encode === undefined || typeof encode === "boolean",
      "Expected a boolean encode option",
    );
    row.value = value;
    row.unset = unset;
    if (encode !== undefined) row.literal = !encode;
    d.paths = rows;
  }
  detailed = p.detailed === true;
  let attempt = 0;
  let verdict: RequestVerdict | undefined;
  let retry = false;
  function postOnly() {
    check(phase === "post", "Request results are only available after Send");
  }
  function mark(status: RequestVerdict["status"], reason = "") {
    postOnly();
    retry = false;
    verdict = { status, reason: string(reason).slice(0, 4000) };
  }
  let transferred: Result | null = null;
  const local = localTools(p, () => d, edit, ids.uuid, exchange);
  let originalRequest: Definition | undefined;
  let originalHeaders: Field[] | undefined;
  const req = {
    clone() {
      return copy({
        ...(originalRequest ?? d),
        decompress: p.item.settings.decompress,
        headers: originalHeaders ?? headerRows,
        auth: chosen,
        description: p.item.description,
        timeout,
        verifyTLS: verify,
      });
    },
    ...local.request,
    size(redirect?: number) {
      if (phase === "post") return sentSizes(transferred, redirect);
      check(redirect === undefined, "Redirects are available after Send");
      return estimate(d, headerRows, p.files);
    },
    get description() {
      return p.item.description;
    },
    skip(reason = "", options: { rollback?: boolean } = {}) {
      edit();
      const rollback = options.rollback ?? false;
      check(
        typeof rollback === "boolean",
        "Expected a boolean rollback option",
      );
      const skipped = { reason: string(reason).slice(0, 4000), rollback };
      const state = rollback
        ? { session: p.session, changes: [] }
        : scopes.output();
      stop(
        JSON.stringify({
          skipped,
          events,
          session: state.session,
          changes: state.changes,
          ...("personalChanges" in state
            ? { personalChanges: state.personalChanges }
            : {}),
        }),
      );
    },
    get outcome() {
      return verdict?.status;
    },
    pass(reason?: string) {
      mark("success", reason);
    },
    fail(reason?: string) {
      mark("failure", reason);
    },
    retry(reason = "") {
      postOnly();
      if (attempt >= 1 + (p.retries ?? 1)) {
        console.warn("Retry limit reached");
        return false;
      }
      retry = true;
      if (verdict) verdict.reason = string(reason).slice(0, 4000);
      return true;
    },
    get method() {
      return d.method;
    },
    set method(v: string) {
      edit();
      const method = string(v);
      check(validMethod(method), "Unsupported HTTP method: " + method);
      d.method = method;
    },
    get url() {
      return urlText(d);
    },
    set url(v: string) {
      edit();
      d = editUrl(d, string(v));
    },
    get path() {
      return path().suffix || "/";
    },
    set path(v: string) {
      edit();
      check(
        v.startsWith("/") && !/[?#]/.test(v),
        "Use an absolute path without query or fragment",
      );
      replaceBase(path().prefix + v);
    },
    get protocol() {
      return authority().protocol;
    },
    set protocol(value: string) {
      check(/^https?$/i.test(string(value)), "Expected http or https");
      setAuthority({ protocol: value });
    },
    get hostname() {
      return authority().hostname;
    },
    set hostname(value: string) {
      check(
        /^(?:\[[^\]\/?#@]+\]|[^:\/?#@\[\]]+)$/.test(string(value)),
        "Expected a hostname or bracketed IPv6 address",
      );
      setAuthority({ hostname: value });
    },
    get port() {
      return authority().port ?? "";
    },
    set port(value: string) {
      check(!/[:\/?#@]/.test(string(value)), "Expected a port");
      if (value === "") {
        edit();
        const { protocol, credentials, hostname, suffix } = authority();
        replaceBase(protocol + "://" + credentials + hostname + suffix);
      } else setAuthority({ port: value });
    },
    get fragment() {
      return d.fragment.slice(1);
    },
    set fragment(value: string) {
      edit();
      d.fragment = value === "" ? "" : "#" + string(value);
    },
    get segments() {
      return (path().suffix || "/").slice(1).split("/");
    },
    setSegment(
      index: number,
      value: string,
      options: { encode?: boolean } = {},
    ) {
      edit();
      const segments = this.segments;
      check(
        Number.isInteger(index) && index >= 0 && index < segments.length,
        "Invalid segment index",
      );
      segments[index] =
        options.encode === false
          ? string(value)
          : encodeURIComponent(string(value).toWellFormed());
      this.path = "/" + segments.join("/");
    },
    pathParams: {
      entries() {
        return paths().map((row) => ({
          name: row.key,
          value: row.unset ? undefined : row.value,
          encode: !row.literal,
        }));
      },
      has(name: string) {
        return paths().some((row) => row.key === name);
      },
      get(name: string) {
        const row = paths().find((row) => row.key === name);
        return row?.unset ? undefined : row?.value;
      },
      set(name: string, value: unknown, options: { encode?: boolean } = {}) {
        bind(name, format(value), false, options.encode);
      },
      unset(name: string) {
        bind(name, "", true);
      },
    },
    get base() {
      return d.base;
    },
    set base(v: string) {
      edit();
      check(!/[?#]/.test(v), "Use url to set query or fragment");
      replaceBase(string(v));
    },
    get timeout() {
      return timeout;
    },
    set timeout(v: number) {
      edit();
      check(
        Number.isInteger(v) && v >= 1 && v <= 3600,
        "Timeout must be 1–3600 seconds",
      );
      timeout = v;
    },
    get decompress() {
      return p.item.settings.decompress ?? false;
    },
    set decompress(value: boolean) {
      edit();
      check(
        typeof value === "boolean",
        "Expected boolean decompression setting",
      );
      p.item.settings.decompress = value;
    },
    get verifyTLS() {
      return verify;
    },
    set verifyTLS(v: boolean) {
      edit();
      check(typeof v === "boolean", "Expected boolean TLS setting");
      verify = v;
      if (!v) console.warn("Script disabled target TLS verification");
    },
    params: fields(() => d.params, "params", edit),
    cookies: requestCookies(() => headerRows, edit),
    headers: fields(() => headerRows, "headers", edit),
    auth: {
      get mode() {
        return chosen.mode;
      },
      get source() {
        return source;
      },
      none: () => {
        select("No Auth");
      },
      reset() {
        edit();
        chosen = original;
        source = auth?.source ?? "Request";
      },
      bearer: (token: string) => {
        select("Bearer token", token);
      },
      basic: (user: string, password: string) => {
        select("Basic", password, user);
      },
      apiKey(key: string, value: string, where = "header") {
        check(["header", "query"].includes(where), "Use header or query");
        select("API key", value, key, where === "query");
      },
      ...scriptAuth(exchange, () => chosen, select, p.oauth),
    },
    body: {
      get hex() {
        return d.mode === "Binary" && d.payload?.source === "Hex"
          ? d.payload.hex
          : undefined;
      },
      get file() {
        return d.mode === "Binary" && d.payload?.source === "File"
          ? local.file("binary")
          : null;
      },
      setHex(hex: string) {
        edit();
        d.mode = "Binary";
        d.payload = {
          ...emptyPayload(),
          source: "Hex",
          hex: compactHex(string(hex)),
        };
      },
      multipart: {
        ...local.multipart,
        rows() {
          return (d.payload?.parts ?? []).map((r) => ({
            ...copy(r),
            file: r.kind === "File" ? local.file(r.id) : null,
          }));
        },
        addText(key: string, value: string) {
          edit();
          d.mode = "Multipart";
          d.payload ??= emptyPayload();
          d.payload.parts.push({
            ...part(
              "Text",
              string(key),
              "script-" +
                String(d.payload.parts.length) +
                "-" +
                String(Date.now()),
            ),
            value: string(value),
          });
        },
        update(index: number, patch: Record<string, unknown>) {
          edit();
          const r = d.payload?.parts[index];
          check(r, "Unknown part");
          for (const [k, v] of Object.entries(patch)) {
            if (k === "enabled") r.enabled = !!v;
            else if (k === "headers" && Array.isArray(v))
              r.headers = copy(v as Field[]);
            else if (k === "filename") {
              r.filename = v === null ? "Omit" : "Custom";
              r.name = v === null ? "" : string(v);
            } else if (k === "contentType") {
              r.media = v === null ? "Omit" : "Explicit";
              r.mime = v === null ? "" : string(v);
            } else if (k === "value" && r.kind === "Text") r.value = string(v);
            else if (k === "key") r.key = string(v);
            else throw Error("Unsupported part edit");
          }
        },
        move(from: number, to: number) {
          edit();
          const rows = d.payload?.parts;
          check(rows && rows[from] && rows[to], "Unknown part");
          const [r] = rows.splice(from, 1);
          if (r) rows.splice(to, 0, r);
        },
        remove(index: number) {
          edit();
          const rows = d.payload?.parts;
          check(rows?.[index], "Unknown part");
          rows.splice(index, 1);
        },
      },
      get mode() {
        return d.mode;
      },
      get raw() {
        return d.mode === "None" ||
          d.mode === "Binary" ||
          d.mode === "Multipart"
          ? ""
          : d.mode === "Form"
            ? d.form
                .filter((f) => f.key && f.enabled)
                .map((f) => encoded(f).replaceAll("%20", "+"))
                .join("&")
            : d.body;
      },
      json() {
        return JSON.parse(this.raw) as unknown;
      },
      graphql() {
        const value = this.json();
        check(
          !!value &&
            typeof value === "object" &&
            "query" in value &&
            typeof value.query === "string",
          "Expected a GraphQL body",
        );
        return value;
      },
      setGraphql(
        query: string,
        variables: unknown = {},
        operationName?: string,
      ) {
        set(
          "GraphQL",
          encode({
            query: string(query),
            variables,
            ...(operationName === undefined
              ? {}
              : { operationName: string(operationName) }),
          }),
        );
      },
      setJson: (v: unknown, o?: { resolve?: boolean }) => {
        set("JSON", encode(v), o);
      },
      setText: (v: string, o?: { resolve?: boolean }) => {
        set("Text", v, o);
      },
      setXml: (v: string, o?: { resolve?: boolean }) => {
        set("XML", v, o);
      },
      setRaw: (v: string, o?: { resolve?: boolean }) => {
        set(
          ["None", "Form", "Binary", "Multipart"].includes(d.mode)
            ? "Text"
            : d.mode,
          v,
          o,
        );
      },
      setForm(entries: [string, string][], o?: { resolve?: boolean }) {
        formEdit();
        d.form = entries.map(([k, v]) => field(string(k), string(v)));
        literal = o?.resolve === false;
      },
      form: fields(() => d.form, "form", formEdit),
      clear: () => {
        set("None", "");
      },
    },
  };
  const folders = scopes.api.folders,
    collection = scopes.api.collection;
  function record(
    kind: "pass" | "fail" | "skipped",
    name: string,
    message = "",
  ) {
    emit(kind, string(name) + (string(message) ? " — " + message : ""));
  }
  type TestResult = {
    pass(message?: string): void;
    fail(message?: string): void;
  };
  function test(name: string, fn: (result: TestResult) => unknown) {
    string(name);
    testCount++;
    let kind: "pass" | "fail" = "pass",
      detail = "";
    try {
      const result = fn({
        pass(message = "") {
          if (kind === "pass") detail = string(message);
        },
        fail(message = "") {
          if (kind === "pass") detail = string(message);
          kind = "fail";
        },
      });
      if (result instanceof Promise) {
        const done = result.then(
          () => {
            record(kind, name, detail);
          },
          (error: unknown) => {
            record("fail", name, describe(error));
          },
        );
        timers.track(done);
        return done;
      }
      record(kind, name, detail);
    } catch (e) {
      record("fail", name, describe(e));
    }
    return undefined;
  }
  // The cache belongs to this Send. Identically named definitions in
  // different scopes must never share an exports object.
  const modules = new Map<ScriptLibrary, Record<string, unknown>>();
  const loading = new Set<ScriptLibrary>();
  const nearest = p.parents.slice().reverse();
  const datasets = new Map<ScriptDataset, unknown[]>();
  function dataset(name: string, scope?: string) {
    string(name);
    for (const owner of nearest) {
      if (scope !== undefined && scope !== owner.id && scope !== owner.kind)
        continue;
      const source = owner.settings.datasets?.find((row) => row.name === name);
      if (!source) continue;
      const loaded = datasets.get(source);
      if (loaded) return loaded;
      const rows = JSON.parse(source.json) as unknown;
      check(Array.isArray(rows), "Expected a dataset array");
      datasets.set(source, rows);
      return rows as unknown[];
    }
    throw Error("Unknown dataset: " + name);
  }
  function library(name: string, scope?: string): Record<string, unknown> {
    string(name);
    const owner = nearest.find(
      (entry) =>
        (scope === undefined || entry.id === scope || entry.kind === scope) &&
        entry.settings.libraries?.some((row) => row.name === name),
    );
    const source = owner?.settings.libraries?.find((row) => row.name === name);
    check(source, "Unknown script library: " + name);
    const loaded = modules.get(source);
    if (loaded) return loaded;
    check(!loading.has(source), "Circular script library import: " + name);
    const exports = Object.create(null) as Record<string, unknown>;
    loading.add(source);
    try {
      // Only the sandbox evaluates user code, on explicit import.
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const run = new Function(
        "exports",
        "tgam",
        "console",
        '"use strict";\n' + source.code,
      ) as (
        exports: Record<string, unknown>,
        context: typeof api,
        output: typeof console,
      ) => unknown;
      const result = run(exports, api, console);
      check(result === undefined, "Assign library members to exports");
      modules.set(source, exports);
      return exports;
    } catch (error) {
      throw Error(name + " — " + describe(error));
    } finally {
      loading.delete(source);
    }
  }
  function publish(name: string, output: ScriptResult) {
    check(string(name).trim().length, "Expected a result name");
    check(validResult(output), "Invalid script result or excessive dimensions");
    emit("result", name, output);
  }
  const nested = nestedRequests(
    p,
    exchange,
    scopes.output,
    (...args) => {
      scopes.apply(...args);
    },
    (r) =>
      response(
        r,
        bodyTools(r, exchange, available, () => false),
      ),
  );
  const refs = references(
    p,
    nested.send,
    local.file,
    () => builtin(3).validate,
    () => builtin(2).xml,
  );
  const api = {
    validateAsync: refs.validateAsync,
    onChunk(
      direction: Frame["stream"],
      listener: Parameters<typeof stream.onChunk>[1],
    ) {
      edit();
      stream.onChunk(direction, listener);
    },
    send: nested.send,
    ...local.api,
    result: {
      visualize(name: string, template: string, data: unknown) {
        publish(name, { type: "visualize", template, data });
      },
      text: (name: string, value: string) => {
        publish(name, { type: "text", value });
      },
      json: (name: string, value: unknown) => {
        publish(name, { type: "json", value });
      },
      table: (name: string, rows: Row[], columns?: Column[]) => {
        publish(name, table(rows, columns));
      },
      chart: (name: string, chart: Chart) => {
        publish(name, { type: "chart", chart });
      },
    },
    library,
    dataset,
    csv,
    get html() {
      return builtin(0).html;
    },
    get date() {
      return builtin(1).date;
    },
    get xml() {
      return {
        ...builtin(2).xml,
        parseAsync: refs.parseAsync,
        validateSoap(
          source: string,
          schemas = p.item.request.soap?.contract?.schemas,
        ) {
          if (!schemas?.length) throw Error("No schemas supplied.");
          const report = exchange("validateSoap", {
            source,
            schemas,
          }) as string;
          return { valid: !report, errors: report ? report.split("\n") : [] };
        },
        async issueToken(target: string) {
          const reply = await nested.send(target, { scripts: false });
          if (!reply.ok || reply.incomplete || reply.truncated)
            throw Error("WS-Trust token request failed.");
          return builtin(2).xml.requestedToken(reply.body);
        },
      };
    },
    get validate() {
      return builtin(3).validate;
    },
    ...codec(exchange, available),
    cookies: { jar: scriptJar(exchange) },
    ...scriptUtilities(exchange, () => builtin(4)),
    package: packageLibrary(p.packages, packageBinding),
    ...scopes.api,
    ...ids,
    random: Object.assign(random, { seed: testData }),
    sleep: timers.sleep,
    utf8,
    data,
    formatDate(pattern: string) {
      const now = new Date(Date.now() - (p.timezoneOffset ?? 0) * 60000);
      const tokens: Record<string, number> = {
        YYYY: now.getUTCFullYear(),
        MM: now.getUTCMonth() + 1,
        DD: now.getUTCDate(),
        HH: now.getUTCHours(),
        mm: now.getUTCMinutes(),
        ss: now.getUTCSeconds(),
      };
      check(
        !/[a-z]/i.test(pattern.replace(/YYYY|MM|DD|HH|mm|ss/g, "")),
        "Unsupported date format",
      );
      return pattern.replace(/YYYY|MM|DD|HH|mm|ss/g, (k) =>
        String(tokens[k]).padStart(k.length, "0"),
      );
    },
    request: req,
    run: Object.create(null) as Record<string, unknown>,
    get response() {
      return result;
    },
    get error() {
      return error;
    },
    execution: Object.freeze({
      parentId: p.parentId ?? null,
      iteration: p.iteration ?? null,
      get source() {
        return freeze({
          ...sources[sourceIndex],
          path: sources.slice(0, sourceIndex + 1),
        });
      },
      get testCount() {
        return testCount;
      },
      id: p.id,
      location: p.location,
      environment: p.environment?.name ?? null,
      environmentId: p.environment?.id ?? null,
      workspace: scopes.api.workspace?.name,
      workspaceId: scopes.api.workspace?.id,
      collection: collection?.name ?? null,
      collectionId: collection?.id ?? null,
      folders: freeze(folders.map((f) => f.name)),
      folderIds: freeze(folders.map((f) => f.id)),
      request: p.item.name,
      requestId: p.item.id || null,
      get attempt() {
        return Math.max(1, attempt);
      },
      get phase() {
        return phase === "transmit"
          ? "pre-transmission"
          : phase === "pre"
            ? "pre-request"
            : "post-response";
      },
    }),
    expect,
    assert(condition: unknown, msg = "Assertion failed") {
      check(condition, msg);
    },
    test: Object.assign(test, {
      pass(name: string, message?: string) {
        testCount++;
        record("pass", name, message);
      },
      fail(name: string, message?: string) {
        testCount++;
        record("fail", name, message);
      },
      skip(name: string, reason?: string) {
        testCount++;
        record("skipped", name, reason);
      },
    }),
  };
  function resolved() {
    const text = (s: string) => scopes.resolve(s, true);
    d.paths = pathRows(d.base, d.paths);
    d.base = resolveBase(d, text);
    for (const row of d.paths) row.value = text(row.value);
    d.fragment = text(d.fragment);
    for (const row of d.params)
      if (row.enabled) {
        row.raw = scopes.resolve(encoded(row), true, true);
        row.value = text(row.value);
        row.key = text(row.key);
      }
    if (!literal) {
      if (d.mode === "Form") {
        for (const f of d.form)
          if (f.enabled && f.key) {
            f.key = text(f.key);
            f.value = text(f.value);
          }
      } else if (d.mode === "Multipart") {
        for (const row of d.payload?.parts ?? [])
          if (row.enabled) {
            row.key = text(row.key);
            if (row.kind === "Text") row.value = text(row.value);
            if (row.filename === "Custom") row.name = text(row.name);
            if (row.media === "Explicit") row.mime = text(row.mime);
            for (const h of row.headers)
              if (h.enabled) {
                h.key = text(h.key);
                h.value = text(h.value);
              }
          }
      } else if (d.mode !== "None" && d.mode !== "Binary")
        d.body = text(d.body);
    }
    for (const row of headerRows)
      if (row.enabled) {
        row.value = text(row.value);
        row.key = text(row.key);
      }
  }
  let streamEvents: EventLine[] = [];
  return (input?: End | Frame | { transmit: string }) => {
    const transmit = input && "transmit" in input ? input.transmit : undefined;
    const end = input && !("transmit" in input) ? input : undefined;
    if (end && "stream" in end) {
      events = streamEvents;
      try {
        stream.emit(end, attempt + 1);
        return "{}";
      } catch (e) {
        return JSON.stringify({ failure: describe(e) });
      }
    }
    if (end) {
      phase = "post";
      attempt++;
      retry = false;
      transferred = end.response;
      const parts =
        d.mode === "SOAP" &&
        end.response &&
        !end.response.truncated &&
        !end.response.incomplete
          ? builtin(2).xml.soapParts(end.response)
          : undefined;
      result = end.response
        ? response(
            {
              ...end.response,
              ...(parts ?? {}),
              responses: responseIds(p.id, p.item.id, attempt, end.response),
            },
            bodyTools(
              end.response,
              exchange,
              available,
              () => transferred === end.response,
            ),
          )
        : null;
      error = freeze(end.error);
      const reason =
        d.mode === "SOAP" &&
        end.response &&
        !end.response.truncated &&
        !end.response.incomplete
          ? builtin(2).xml.soapFaultReason(parts?.body ?? end.response.body)
          : "";
      verdict = {
        status: result?.ok && !reason ? "success" : "failure",
        reason,
      };
    }
    events = streamEvents;
    streamEvents = [];
    published = 0;
    // Resolve a copy for each attempt. A retry uses the original pre-request
    // template with current variables, never the displayed or masked text.
    const template = d,
      templateHeaders = headerRows;
    try {
      if (end) {
        stream.emit(end, attempt);
        originalRequest = template;
        originalHeaders = templateHeaders;
        d = copy(template);
        headerRows = copy(templateHeaders);
        resolved();
      }
      if (transmit !== undefined) {
        phase = "transmit";
        d = { ...template, body: transmit };
        headerRows = copy(templateHeaders);
      }
      for (const s of programs[phase]) {
        if (!s.active) continue;
        sourceIndex = s.index;
        testCount = 0;
        label = s.name;
        const now = Date.now();
        // A fresh strict function isolates declarations. Only the Wasm guest evaluates source.
        type Run = (a: typeof api, c: typeof console) => unknown;
        const body = '"use strict";\n' + s.code;
        let run: Run;
        try {
          // Preserve existing strict functions, including local identifiers named await.
          // eslint-disable-next-line @typescript-eslint/no-implied-eval
          run = new Function("tgam", "console", body) as Run;
        } catch (e) {
          if (!(e instanceof SyntaxError)) throw e;
          const Async = (async () => {}).constructor as new (
            ...args: string[]
          ) => Run;
          run = new Async("tgam", "console", body);
        }
        timers.finish(run(api, console), nested.flush);
        emit("done", String(Date.now() - now) + " ms");
      }
      if (transmit !== undefined) {
        streamEvents.push(...events);
        return JSON.stringify({ body: d.body });
      }
      if (!end && chosen.mode !== "No Auth" && chosen.mode !== "Inherit") {
        const key = chosen.mode === "API key" ? chosen.key : "Authorization";
        if (
          chosen.mode === "API key" && chosen.query
            ? req.params.has(key)
            : req.headers.has(key)
        )
          console.warn("Generated authentication replaces " + key);
      }
      return JSON.stringify({
        events,
        ...scopes.output(),
        ...(end ? { verdict, retry } : {}),
        ...(!end
          ? {
              ...local.output(),
              streams: stream.directions(),
              request: d,
              headers: [
                ...headerRows,
                ...chain.flatMap((s) =>
                  s.settings.headers.filter(
                    (h) =>
                      h.enabled &&
                      h.suppress &&
                      (h.key.toLowerCase() === "content-type" ||
                        (d.mode === "SOAP" &&
                          h.key.toLowerCase() === "soapaction")),
                  ),
                ),
              ].slice(0, 501),
              auth: chosen,
              decompress: p.item.settings.decompress,
              verify,
              timeout,
              literal,
            }
          : {}),
      });
    } catch (e) {
      const failure = describe(e).slice(0, 4000);
      emit("error", failure);
      return JSON.stringify({ events, failure: label + " — " + failure });
    } finally {
      if (end || transmit !== undefined) {
        d = template;
        headerRows = templateHeaders;
      }
    }
  };
}
let current: ReturnType<typeof session> | undefined;
export default function dispatch(
  raw: string,
  stop: (output: string) => never,
  entropy: () => ArrayBuffer,
  tick: () => bigint,
  pump: (delay?: number) => void,
  load: Load,
  bridge: Exchange,
  available: (mib?: number) => number,
  packageBinding: PackageBinding,
) {
  if (!current) {
    try {
      current = session(
        JSON.parse(raw) as Program,
        stop,
        entropy,
        tick,
        pump,
        load,
        bridge,
        available,
        packageBinding,
      );
    } catch (e) {
      return JSON.stringify({ failure: describe(e), events: [] });
    }
    return current();
  }
  return current(JSON.parse(raw) as End);
}
