// Entrypoint compiled for the isolated QuickJS module. Never import into a host.
import { equal } from "./interchange.js";
import {
  resolveBase,
  encoded,
  editUrl,
  effective,
  urlText,
} from "./prepare.js";
import {
  methods,
  field,
  type Field,
  type Definition,
  type Phase,
  type Result,
  type Authorization,
  type Entry,
} from "./rest.js";
import {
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
function describe(v: unknown) {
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
function sync(v: unknown) {
  check(!(v instanceof Promise), "Asynchronous scripts are unsupported");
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

function variableScopes(p: Program) {
  const shared = [...p.parents, ...(p.environment ? [p.environment] : [])];
  const initial = copy(shared.map((s) => s.settings.variables));
  function scope(entry: Entry) {
    const rows = entry.settings.variables;
    const row = (key: string) => rows.find((f) => f.key === key);
    const get = (key: string) => {
      const f = row(key);
      return f?.enabled ? f.value : undefined;
    };
    function set(key: string, value: unknown) {
      const f = row(key);
      if (f) {
        f.value = format(value);
        f.enabled = true;
      } else rows.push(field(key, format(value)));
    }
    function toggle(key: string, enabled: boolean) {
      const f = row(key);
      check(f, "Missing variable: " + key);
      f.enabled = enabled;
    }
    return {
      id: entry.id,
      name: entry.name,
      get,
      has: (key: string) => get(key) !== undefined,
      set,
      getJson(key: string) {
        return JSON.parse(string(get(key))) as unknown;
      },
      setJson(key: string, v: unknown) {
        set(key, encode(v));
      },
      delete(key: string) {
        const index = rows.findIndex((f) => f.key === key);
        if (index >= 0) rows.splice(index, 1);
      },
      entries: () => copy(rows),
      enable: (key: string) => {
        toggle(key, true);
      },
      disable: (key: string) => {
        toggle(key, false);
      },
    };
  }
  function temporary(input: Rows) {
    const values = new Map(input);
    return {
      get(key: string) {
        return values.has(key) ? copy(values.get(key)) : undefined;
      },
      set(key: string, value: unknown) {
        values.set(string(key), JSON.parse(encode(value)) as unknown);
      },
      has: (key: string) => values.has(key),
      delete: (key: string) => values.delete(key),
      entries: () => copy([...values]),
    };
  }
  const local = temporary([]),
    session = temporary(p.session);
  function lookup(key: string) {
    if (local.has(key)) return { value: local.get(key), source: "local" };
    if (session.has(key)) return { value: session.get(key), source: "session" };
    if (p.personal.includes(key))
      return { source: "personal", value: undefined };
    for (const e of shared.slice().reverse()) {
      const row = e.settings.variables.find((f) => f.enabled && f.key === key);
      if (row)
        return { value: row.value, source: e.kind, id: e.id, name: e.name };
    }
    return undefined;
  }
  const variables = {
    ...local,
    get: (key: string) => lookup(key)?.value,
    has: (key: string) => !!lookup(key),
    source: (key: string) => lookup(key)?.source,
    entries: () =>
      [
        ...new Set([
          ...shared.flatMap((e) => e.settings.variables.map((f) => f.key)),
          ...p.personal,
          ...session.entries().map(([k]) => k),
          ...local.entries().map(([k]) => k),
        ]),
      ]
        .filter((k) => lookup(k))
        .map((k) => ({ key: k, ...lookup(k) })),
  };
  type Folder = ReturnType<typeof scope> & { parent: Folder | null };
  const folders: Folder[] = [];
  for (const e of shared.filter((e) => e.kind === "folder"))
    folders.push({ ...scope(e), parent: folders.at(-1) ?? null });
  const root = shared.find((e) => e.kind === "workspace"),
    collection = shared.find((e) => e.kind === "collection");
  function resolve(text: string, hide = false, escape = false) {
    return string(text).replace(/\{\{([^{}]+)\}\}/g, (_, name: string) => {
      const found = lookup(name.trim());
      if (hide && found?.source === "personal") return "[redacted]";
      check(
        found?.value !== undefined,
        (found ? "Private variable: " : "Missing variable: ") + name,
      );
      const value = format(found.value);
      return escape ? encodeURIComponent(value) : value;
    });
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
      changes,
      session: session.entries(),
      shared: shared.flatMap((e) => e.settings.variables),
      temporary: [...temp].map(([k, v]) => field(k, format(v))),
    };
  }
  return {
    output,
    resolve,
    api: {
      local,
      session,
      variables,
      workspace: root ? scope(root) : null,
      collection: collection ? scope(collection) : null,
      folders,
      folder: folders.at(-1) ?? null,
      environment: p.environment ? scope(p.environment) : null,
      resolve: (s: string) => resolve(s),
    },
  };
}

import { emptyPayload, part, compactHex } from "./payload.js";
function response(r: Result, editable = false) {
  const rows = r.headers.map(([k, v]) => field(k, v));
  const res = {
    ...r,
    headers: fields(
      () => rows,
      "headers",
      () => {
        check(editable, "Response is read-only");
      },
    ),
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
        true,
      );
    },
  };
  return editable ? res : freeze(res);
}

function expect(value: unknown) {
  function assert(ok: boolean, operation: string, other: unknown) {
    check(
      ok,
      "Expected " + describe(value) + " " + operation + " " + describe(other),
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
      assert(equal(value, v), "to equal", v);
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

function session(p: Program) {
  const chain = [...p.parents, p.item];
  const programs = {
    pre: scriptChain(chain, "pre"),
    post: scriptChain(chain, "post"),
  };
  const scopes = variableScopes(p);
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
  function emit(kind: EventLine["kind"], message: string) {
    if (remaining <= 0) return;
    remaining -= message.length * 3 + label.length + 96;
    if (remaining <= 0)
      events.push({
        kind: "warn",
        message: "Output truncated",
        source: label,
        phase,
      });
    else events.push({ kind, message, source: label, phase });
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
    check(phase === "pre", "The request is read-only after Send");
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
  function path() {
    const m = /^(https?:\/\/[^/]+|\{\{[^{}]+\}\})(\/.*)?$/i.exec(d.base);
    check(
      m && (!d.base.startsWith("{{") || m[2]),
      "Resolve or replace the URL before editing its path",
    );
    return { prefix: m[1] ?? "", path: m[2] ?? "/" };
  }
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
  const req = {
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
      if (attempt >= 2) {
        console.warn("Only one retry is allowed per Send");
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
      const method = string(v).toUpperCase() as Definition["method"];
      check(methods.includes(method), "Unsupported HTTP method: " + method);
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
      return path().path;
    },
    set path(v: string) {
      edit();
      check(
        v.startsWith("/") && !/[?#]/.test(v),
        "Use an absolute path without query or fragment",
      );
      d.base = path().prefix + v;
    },
    get base() {
      return d.base;
    },
    set base(v: string) {
      edit();
      check(!/[?#]/.test(v), "Use url to set query or fragment");
      d.base = string(v);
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
      oauth(name: string) {
        const c = p.oauth.find((c) => c.name === name);
        check(c, "Unknown OAuth configuration: " + name);
        select("OAuth 2.0", "", c.id);
      },
    },
    body: {
      get hex() {
        return d.mode === "Binary" && d.payload?.source === "Hex"
          ? d.payload.hex
          : undefined;
      },
      get file() {
        return d.mode === "Binary" && d.payload?.source === "File"
          ? copy(p.files?.binary ?? { available: false, size: 0 })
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
        rows() {
          return (d.payload?.parts ?? []).map((r) => ({
            ...copy(r),
            file:
              r.kind === "File"
                ? copy(p.files?.[r.id] ?? { available: false, size: 0 })
                : null,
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
          check(
            rows?.[index]?.kind === "Text",
            "Only text parts can be removed",
          );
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
  function record(kind: "pass" | "fail", name: string, message = "") {
    emit(kind, string(name) + (string(message) ? " — " + message : ""));
  }
  type TestResult = {
    pass(message?: string): void;
    fail(message?: string): void;
  };
  function test(name: string, fn: (result: TestResult) => unknown) {
    string(name);
    let kind: "pass" | "fail" = "pass",
      detail = "";
    try {
      sync(
        fn({
          pass(message = "") {
            if (kind === "pass") detail = string(message);
          },
          fail(message = "") {
            if (kind === "pass") detail = string(message);
            kind = "fail";
          },
        }),
      );
      record(kind, name, detail);
    } catch (e) {
      record("fail", name, describe(e));
    }
  }
  const api = {
    ...scopes.api,
    uuid() {
      const value = p.uuids?.shift();
      check(value, "UUID limit reached for this send");
      return value;
    },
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
    execution: freeze({
      id: p.id,
      location: p.location,
      environment: p.environment?.name ?? null,
      environmentId: p.environment?.id ?? null,
      workspace: scopes.api.workspace?.name,
      workspaceId: scopes.api.workspace?.id,
      collection: collection?.name ?? null,
      collectionId: collection?.id ?? null,
      folders: folders.map((f) => f.name),
      folderIds: folders.map((f) => f.id),
      request: p.item.name,
      requestId: p.item.id || null,
      get attempt() {
        return Math.max(1, attempt);
      },
      get phase() {
        return phase === "pre" ? "pre-request" : "post-response";
      },
    }),
    expect,
    assert(condition: unknown, msg = "Assertion failed") {
      check(condition, msg);
    },
    test: Object.assign(test, {
      pass(name: string, message?: string) {
        record("pass", name, message);
      },
      fail(name: string, message?: string) {
        record("fail", name, message);
      },
    }),
  };
  function resolved() {
    const text = (s: string) => scopes.resolve(s, true);
    d.base = resolveBase(d, text);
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
  return (end?: End) => {
    if (end) {
      phase = "post";
      attempt++;
      retry = false;
      result = end.response ? response(end.response) : null;
      error = freeze(end.error);
      verdict = { status: result?.ok ? "success" : "failure", reason: "" };
    }
    events = [];
    // Resolve a copy for each attempt. A retry uses the original pre-request
    // template with current variables, never the displayed or masked text.
    const template = d,
      templateHeaders = headerRows;
    try {
      if (end) {
        d = copy(template);
        headerRows = copy(templateHeaders);
        resolved();
      }
      for (const s of programs[phase]) {
        if (!s.active) continue;
        label = s.name;
        const now = Date.now();
        // A fresh strict function isolates declarations. Only the Wasm guest evaluates source.
        // eslint-disable-next-line @typescript-eslint/no-implied-eval
        const run = new Function(
          "tgam",
          "console",
          '"use strict";\n' + s.code,
        ) as (a: typeof api, c: typeof console) => unknown;
        sync(run(api, console));
        emit("done", String(Date.now() - now) + " ms");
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
              request: d,
              headers: [
                ...headerRows,
                ...chain.flatMap((s) =>
                  s.settings.headers.filter(
                    (h) =>
                      h.enabled &&
                      h.suppress &&
                      h.key.toLowerCase() === "content-type",
                  ),
                ),
              ].slice(0, 501),
              auth: chosen,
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
      if (end) {
        d = template;
        headerRows = templateHeaders;
      }
    }
  };
}
let current: ReturnType<typeof session> | undefined;
export default function dispatch(raw: string) {
  if (!current) {
    current = session(JSON.parse(raw) as Program);
    return current();
  }
  return current(JSON.parse(raw) as End);
}
