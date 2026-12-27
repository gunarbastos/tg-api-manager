import { retainReferences } from "./import-data.js";
import {
  equal,
  type Unit,
  type ImportPlan,
  type Packet,
  type Snapshot,
} from "./interchange.js";

export function remap(src: Unit, ids: Map<string, string>): Unit {
  const u = structuredClone(src);
  const id = (s: string) => ids.get(s) ?? s;
  u.id = id(u.id);
  u.parent = u.parent ? id(u.parent) : null;
  u.revision = 0;
  u.request.paths ??= [];
  if (u.oauth) {
    u.oauth.id = u.id;
    u.oauth.revision = 0;
  }
  if (u.settings.auth.mode === "OAuth 2.0")
    u.settings.auth.key = id(u.settings.auth.key);
  for (const hook of Object.values(u.settings.scripts ?? {}))
    hook.inheritance = Object.fromEntries(
      Object.entries(hook.inheritance).map(([k, v]) => [id(k), v]),
    );
  return u;
}
export function exportIds(items: Unit[], external = false) {
  const ids = new Map<string, string>(),
    seen = new Set<string>();
  for (const u of items) {
    const id =
      external && u.externalId
        ? u.externalId.slice(u.externalId.indexOf("-") + 1)
        : u.id;
    if (!id || Object.hasOwn(Object.prototype, id) || seen.has(id))
      throw Error("Invalid or duplicate export ID: " + id);
    seen.add(id);
    ids.set(u.id, id);
  }
  return ids;
}
export function pack(
  s: Snapshot,
  selection: Set<string>,
  external = false,
): Packet {
  const items = s.items.filter((i) => selection.has(i.id));
  const ids = exportIds(items, external);
  const workspace = s.items.find((i) => i.kind === "workspace");
  if (!workspace) throw Error("Workspace missing.");
  return {
    format: "TGAM",
    version: "1.3",
    source: workspace.id,
    complete: s.items.every((i) => selection.has(i.id)),
    items: items.map((i) => {
      const item = remap(i, ids);
      delete item.externalId;
      return item;
    }),
  };
}

export interface Difference {
  path: string;
  local: unknown;
  incoming: unknown;
}
export type Choice = {
  mode?: "skip" | "keep" | "replace" | "copy" | "merge";
  name?: string;
  environmentParent?: string | null;
  localParent?: string;
  fields?: Record<string, "local" | "incoming">;
};
export type Decisions = Record<string, Choice>;
type ObjectMap = Record<string, unknown>;
const object = (v: unknown): v is ObjectMap =>
  !!v && typeof v === "object" && !Array.isArray(v);

// Keep the representation and its editor state together. A mixed body can
// otherwise silently send stale form rows, file slots or a SOAP contract.
const bodyKeys = ["mode", "body", "form", "payload", "soap", "stripComments"];
function splitBody(d: ObjectMap) {
  const rest = { ...d },
    body: ObjectMap = {};
  for (const k of bodyKeys)
    if (Object.hasOwn(rest, k)) {
      body[k] = rest[k];
      Reflect.deleteProperty(rest, k);
    }
  return { rest, body };
}
export function compareItems(local: Unit, incoming: Unit, choice: Choice = {}) {
  const diff: Difference[] = [];
  function pick(path: string, a: unknown, b: unknown) {
    if (equal(a, b)) return a;
    diff.push({ path, local: a, incoming: b });
    return choice.fields?.[path] === "incoming" ? b : a;
  }
  function compare(a: unknown, b: unknown, path: string): unknown {
    if (equal(a, b)) return a;
    if (path === "settings.variables" && Array.isArray(a) && Array.isArray(b)) {
      const index = (rows: unknown[]) =>
        new Map(rows.filter(object).map((r) => [String(r.key), r]));
      const x = index(a),
        y = index(b);
      if (x.size !== a.length || y.size !== b.length) return pick(path, a, b);
      return [...new Set([...x.keys(), ...y.keys()])]
        .map((k) =>
          pick(path + "[" + JSON.stringify(k) + "]", x.get(k), y.get(k)),
        )
        .filter((v) => v !== undefined);
    }
    if (path === "request" && object(a) && object(b)) {
      const l = splitBody(a),
        r = splitBody(b);
      return {
        ...fields(l.rest, r.rest, path),
        ...(pick("request.body", l.body, r.body) as ObjectMap),
      };
    }
    if (
      [
        "settings.scripts",
        "settings.book",
        "settings.book.publish",
        "settings.book.wsdl",
      ].includes(path)
    ) {
      const value = fields(object(a) ? a : {}, object(b) ? b : {}, path);
      return Object.keys(value).length ? value : undefined;
    }
    if (object(a) && object(b) && !path.startsWith("settings.scripts."))
      return fields(a, b, path);
    return pick(path, a, b);
  }
  function fields(a: ObjectMap, b: ObjectMap, path: string) {
    const out: ObjectMap = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const value = compare(a[k], b[k], path ? path + "." + k : k);
      if (value !== undefined) out[k] = value;
    }
    return out;
  }
  const result = structuredClone(compare(local, incoming, "") as Unit);
  return { diff, result };
}
export interface PreviewRow {
  uid: string;
  item: Unit;
  local?: Unit | undefined;
  status: string;
  diff: Difference[];
  blocked: string;
  result?: Unit;
}
type Input = Pick<Packet, "items" | "source" | "complete"> & {
  // Analysis-only handles. These never travel to the server.
  noMerge?: string[];
  specItems?: string[];
  mergeSpec?: boolean;
};
const named = (kind: Unit["kind"], parent: string | null, name: string) =>
  JSON.stringify([kind, parent, name.trim().toLowerCase()]);
const identity = (parent: string | null, id: string) =>
  JSON.stringify([parent, id]);

// Resolve parents first, including out-of-order Native files. Import handles
// are only for wiring references within a batch, never workspace-wide matches.
export function matchItems(
  s: Snapshot,
  p: Input,
  choices: Decisions,
  destination = "",
) {
  const existing = new Map(s.items.map((i) => [i.id, i]));
  const incoming = new Map(p.items.map((i) => [i.id, i]));
  const names = new Map<string, string>(),
    requests = new Map<string, string>();
  const ambiguous = new Set<string>(),
    linked = new Map<string, string>();
  const disabled = new Set([
    ...(p.noMerge ?? []),
    ...(p.mergeSpec ? [] : (p.specItems ?? [])),
  ]);
  const root = s.items.find((i) => i.kind === "workspace");
  for (const u of s.items) {
    if (u.kind !== "request") names.set(named(u.kind, u.parent, u.name), u.id);
    else {
      const key = identity(u.parent, u.externalId ?? "tgam-" + u.id);
      requests.set(key, requests.has(key) ? "" : u.id);
    }
  }
  const visited = new Set<string>();
  function resolve(i: Unit, depth = 0): string | undefined {
    if (visited.has(i.id)) return linked.get(i.id);
    visited.add(i.id);
    const opt = choices[i.id];
    if (depth > 34 || disabled.has(i.id) || i.personal || opt?.mode === "copy")
      return;
    let parent =
      i.kind === "environment" && opt?.environmentParent !== undefined
        ? opt.environmentParent
        : i.parent;
    if (parent) {
      const up = incoming.get(parent);
      const owner = up
        ? resolve(up, depth + 1)
        : opt?.localParent === parent || opt?.environmentParent === parent
          ? existing.get(parent)?.id
          : undefined;
      if (!owner) return;
      parent = owner;
    } else if (
      destination &&
      (["request", "folder", "collection"].includes(i.kind) ||
        (i.kind === "environment" &&
          p.source === "external" &&
          opt?.environmentParent === undefined))
    )
      parent = destination;
    const kind = destination && i.kind === "collection" ? "folder" : i.kind;
    let id: string | undefined;
    if (kind === "workspace") id = root?.id;
    else if (kind === "request") {
      if (i.externalId) id = requests.get(identity(parent, i.externalId));
      if (id === "") ambiguous.add(i.id);
    } else id = names.get(named(kind, parent, opt?.name ?? i.name));
    if (id) linked.set(i.id, id);
    return id;
  }
  for (const i of p.items) resolve(i);
  return { linked, ambiguous };
}
export function plan(
  s: Snapshot,
  p: Input,
  choices: Decisions,
  assigned: Map<string, string>,
  activate = false,
  destination = "",
) {
  const rows: PreviewRow[] = [],
    ids = new Map<string, string>();
  const output: ImportPlan = {
    version: s.version,
    label:
      p.items.find((i) => i.kind === "collection")?.name.slice(0, 150) ??
      "Interchange",
    changes: [],
    remove: [],
  };
  const { linked: matches, ambiguous } = matchItems(s, p, choices, destination);
  const existing = new Map(s.items.map((i) => [i.id, i]));
  function fresh(key: string) {
    const value = assigned.get(key) ?? crypto.randomUUID();
    assigned.set(key, value);
    return value;
  }
  for (const i of p.items) {
    if (ids.has(i.id)) throw Error("Duplicate identity in import: " + i.name);
    ids.set(
      i.id,
      matches.get(i.id) ??
        fresh((choices[i.id]?.mode === "copy" ? "copy:" : "new:") + i.id),
    );
  }
  for (const i of p.items) {
    const opt = choices[i.id] ?? {};
    const raw = remap(i, ids);
    // File handles never authorize an implicit jump to a saved parent.
    const missingParent =
      i.parent &&
      !ids.has(i.parent) &&
      opt.localParent !== i.parent &&
      !(i.kind === "environment" && opt.environmentParent !== undefined);
    if (
      destination &&
      !raw.parent &&
      (raw.kind === "request" || raw.kind === "folder")
    )
      raw.parent = destination;
    if (raw.kind === "environment") {
      if (opt.environmentParent !== undefined)
        raw.parent =
          opt.environmentParent === null
            ? null
            : (ids.get(opt.environmentParent) ?? opt.environmentParent);
      else if (!raw.parent && destination && p.source === "external")
        raw.parent = destination;
    }
    if (destination && raw.kind === "collection") {
      raw.parent = destination;
      raw.kind = "folder";
    }
    const prev = existing.get(raw.id),
      local = prev ? remap(prev, new Map()) : undefined;
    if (raw.kind === "oauth") delete raw.externalId;
    else if (local) {
      if (local.externalId) raw.externalId = local.externalId;
      else delete raw.externalId;
    } else
      raw.externalId =
        (opt.mode === "copy" ? undefined : i.externalId) ?? "tgam-" + raw.id;
    if (opt.name !== undefined) raw.name = opt.name;
    if (local) {
      raw.position = local.position;
      if (raw.kind === "workspace") raw.name = local.name;
      retainReferences(raw.settings, local.settings);
      for (const v of local.settings.variables)
        if (v.secure && !raw.settings.variables.some((r) => r.key === v.key))
          raw.settings.variables.push(v);
    }
    if (!activate)
      for (const phase of ["pre", "transmit", "post"] as const) {
        const hook = raw.settings.scripts?.[phase],
          prior = local?.settings.scripts?.[phase];
        if (hook && (!prior?.enabled || prior.code !== hook.code))
          hook.enabled = false;
      }
    const keep = opt.mode === "keep",
      skipped = opt.mode === "skip";
    const { diff, result } =
      local && !keep && !skipped && opt.mode !== "replace"
        ? compareItems(local, raw, opt)
        : { diff: [], result: raw };
    const unchanged = equal(result, local);
    const row: PreviewRow = {
      uid: i.id,
      item: raw,
      local,
      diff,
      blocked: "",
      status: skipped
        ? "Skipped"
        : keep
          ? "Keep local"
          : diff.some((d) => !opt.fields?.[d.path])
            ? "Conflict"
            : unchanged
              ? "Unchanged"
              : prev
                ? "Updated"
                : "New",
    };
    rows.push(row);
    if (skipped) continue;
    if (missingParent)
      row.blocked = "Select the parent or choose a destination.";
    if (ambiguous.has(i.id))
      row.blocked = "Multiple matches. Skip or import a copy.";
    if (!keep) {
      if (row.status === "Conflict") row.blocked = "Choose a resolution.";
      if (!unchanged) {
        result.revision = prev?.revision ?? 0;
        row.result = result;
        output.changes.push(result);
      }
    }
  }
  const linked = new Set<string>();
  const seenRequests = new Set<string>();
  for (const row of rows) {
    if (row.status === "Skipped") continue;
    if (linked.has(row.item.id))
      row.blocked =
        "Multiple inputs target this item. Skip one or import a copy.";
    linked.add(row.item.id);
    if (row.item.kind === "request" && row.item.externalId) {
      const key = identity(row.item.parent, row.item.externalId);
      if (seenRequests.has(key))
        row.blocked =
          "Multiple inputs target this item. Skip one or import a copy.";
      seenRequests.add(key);
    }
  }
  const targets = new Map(existing);
  for (const id of output.remove) targets.delete(id);
  for (const u of output.changes) targets.set(u.id, u);
  const names = new Map<string, string>();
  const key = (u: Unit) =>
    JSON.stringify([u.kind, u.parent, u.name.trim().toLowerCase()]);
  for (const u of targets.values())
    if (u.kind !== "request") names.set(key(u), names.has(key(u)) ? "" : u.id);
  for (const row of rows) {
    const u = row.result;
    if (!u) continue;
    if (!u.name.trim() || u.name.length > 150)
      row.blocked = "Enter a name of 1–150 characters.";
    else if (u.kind !== "request" && !names.get(key(u)))
      row.blocked = "Name conflict. Rename or skip this item.";
    else if ((u.kind === "request" || u.kind === "folder") && !u.parent)
      row.blocked = "Choose a destination for this item.";
    else if (
      u.parent &&
      !["collection", "folder"].includes(targets.get(u.parent)?.kind ?? "")
    )
      row.blocked = "Select the parent or choose a destination.";
    else if (
      u.parent &&
      (u.kind === "folder" || u.kind === "request") &&
      (u.settings.protocol === "SOAP" || u.request.mode === "SOAP") !==
        (targets.get(u.parent)?.settings.protocol === "SOAP")
    )
      row.blocked = "Select a collection with the same protocol.";
    else if (
      u.settings.auth.mode === "OAuth 2.0" &&
      !targets.has(u.settings.auth.key)
    )
      row.blocked = "Resolve or disconnect missing OAuth configuration.";
  }
  return { rows, output };
}
