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
export function pack(s: Snapshot, selection: Set<string>): Packet {
  const ids = new Map(s.links.map((l) => [l.id, l.uid]));
  const workspace = s.items.find((i) => i.kind === "workspace");
  if (!workspace) throw Error("Workspace missing.");
  return {
    format: "TGAM",
    version: "1.3",
    source: workspace.id,
    complete: s.items.every((i) => selection.has(i.id)),
    items: s.items.filter((i) => selection.has(i.id)).map((i) => remap(i, ids)),
  };
}
export interface Difference {
  path: string;
  local: unknown;
  incoming: unknown;
  base: unknown;
}
type ObjectMap = Record<string, unknown>;
const object = (x: unknown): x is ObjectMap =>
  !!x && typeof x === "object" && !Array.isArray(x);
export type Choice = {
  mode?: "skip" | "keep" | "replace" | "copy" | "delete" | "merge";
  target?: string;
  name?: string;
  environmentParent?: string | null;
  fields?: Record<string, "local" | "incoming" | { value: unknown }>;
};
export type Decisions = Record<string, Choice>;
export function reconcile(
  base: unknown,
  local: unknown,
  incoming: unknown,
  choice: Choice = {},
  diff: Difference[] = [],
  path = "",
): unknown {
  if (equal(local, incoming) || equal(base, incoming)) return local;
  if (equal(local, base)) return incoming;
  if (
    object(local) &&
    object(incoming) &&
    (object(base) || base === undefined) &&
    !path.endsWith(".auth")
  ) {
    const out: ObjectMap = {};
    for (const k of new Set([
      ...Object.keys(local),
      ...Object.keys(incoming),
      ...Object.keys(base ?? {}),
    ])) {
      const v = reconcile(
        base?.[k],
        local[k],
        incoming[k],
        choice,
        diff,
        path ? path + "." + k : k,
      );
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (
    Array.isArray(local) &&
    Array.isArray(incoming) &&
    Array.isArray(base) &&
    /\.(schemas|examples|variables)$/.test(path)
  ) {
    const key = path.endsWith(".variables") ? "key" : "id";
    const index = (a: unknown[]) =>
      new Map(a.filter(object).map((x) => [String(x[key]), x]));
    const [a, b, d] = [index(base), index(local), index(incoming)] as const;
    const oldOrder = [...a.keys()].filter((k) => b.has(k) && d.has(k));
    const changed = (m: typeof a) =>
      !equal(
        [...m.keys()].filter((k) => a.has(k) && b.has(k) && d.has(k)),
        oldOrder,
      );
    if (!changed(b) || !changed(d)) {
      const keys = changed(d)
        ? [...d.keys(), ...b.keys()]
        : [...b.keys(), ...d.keys()];
      return [...new Set(keys)]
        .map((k) =>
          reconcile(
            a.get(k),
            b.get(k),
            d.get(k),
            choice,
            diff,
            path + "[" + JSON.stringify(k) + "]",
          ),
        )
        .filter((v) => v !== undefined);
    }
  }
  const f = choice.fields?.[path];
  diff.push({ path, local, incoming, base });
  return f === "incoming" ? incoming : object(f) ? f.value : local;
}
export interface PreviewRow {
  uid: string;
  item: Unit;
  local?: Unit | undefined;
  status: string;
  diff: Difference[];
  blocked: string;
  result?: Unit;
  deletion?: boolean;
}
export function plan(
  s: Snapshot,
  p: Pick<Packet, "items" | "source" | "complete">,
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
    links: [],
    remove: [],
  };
  const links = new Map(s.links.map((l) => [l.uid, l]));
  const existing = new Map(s.items.map((i) => [i.id, i]));
  const root = s.items.find((i) => i.kind === "workspace")?.id;
  function fresh(k: string) {
    if (!assigned.has(k)) assigned.set(k, crypto.randomUUID());
    return assigned.get(k) ?? "";
  }
  for (const i of p.items) {
    const opt = choices[i.id];
    if (ids.has(i.id)) throw Error("Duplicate identity in import: " + i.name);
    const id =
      i.kind === "workspace"
        ? root
        : opt?.mode === "copy"
          ? fresh("copy:" + i.id)
          : opt?.target || links.get(i.id)?.id || existing.get(i.id)?.id;
    ids.set(i.id, id ?? fresh("new:" + i.id));
  }
  for (const i of p.items) {
    const opt = choices[i.id] ?? {},
      copy = opt.mode === "copy";
    const raw = remap(i, ids);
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
    const link = copy ? undefined : links.get(i.id);
    const base = link?.id === raw.id ? (link.base ?? undefined) : undefined;
    const value = structuredClone(raw);
    if (opt.name !== undefined) value.name = opt.name;
    for (const phase of ["pre", "post"] as const) {
      const hook = value.settings.scripts?.[phase];
      if (
        hook &&
        !activate &&
        (!base ||
          base.settings.scripts?.[phase]?.code !== hook.code ||
          base.settings.scripts[phase].enabled !== hook.enabled)
      )
        hook.enabled = false;
    }
    const diff: Difference[] = [];
    let result = value;
    if (local && opt.mode !== "replace") {
      if (base) result = reconcile(base, local, value, opt, diff) as Unit;
      else if (!equal(local, value)) {
        if (i.kind === "workspace") {
          const blank = {
            ...local,
            settings: {
              variables: [],
              headers: [],
              auth: { mode: "Inherit", key: "", value: "", query: false },
            },
          };
          const incoming = { ...local, settings: { ...value.settings } };
          result = reconcile(blank, local, incoming, opt, diff) as Unit;
        } else diff.push({ path: "Entire item", local, incoming: value, base });
      }
    }
    if (!local && base && !opt.mode && !equal(base, raw))
      diff.push({ path: "Deleted locally", local, incoming: value, base });
    const skipped = opt.mode === "skip",
      keep =
        opt.mode === "keep" ||
        (!prev && !!base && !opt.mode && equal(base, raw));
    // A local activation must never carry over to a newly imported program.
    if (!activate && !keep && !skipped)
      for (const phase of ["pre", "post"] as const) {
        const hook = result.settings.scripts?.[phase],
          prior = local?.settings.scripts?.[phase];
        if (hook?.enabled && (!prior?.enabled || prior.code !== hook.code))
          hook.enabled = false;
      }
    // An absent Secure definition is not a request to delete a local credential.
    for (const row of local?.settings.variables ?? [])
      if (
        row.secure &&
        !result.settings.variables.some((v) => v.key === row.key)
      )
        result.settings.variables.push(row);
    const unchanged = equal(result, local);
    const row: PreviewRow = {
      uid: i.id,
      item: raw,
      local,
      status: skipped
        ? "Skipped"
        : keep
          ? "Keep local"
          : diff.length
            ? "Conflict"
            : unchanged
              ? "Unchanged"
              : prev
                ? "Updated"
                : "New",
      diff,
      blocked: "",
    };
    rows.push(row);
    if (skipped) continue;
    if (opt.target && link && link.id !== opt.target && !copy)
      row.blocked = "Already linked. Import a copy or use automatic identity.";
    if (!keep) {
      if (diff.some((d) => !opt.fields?.[d.path]))
        row.blocked = "Choose a resolution.";
      if (prev && prev.kind !== raw.kind)
        row.blocked = "Choose a different destination or import a copy.";
      if (!unchanged) {
        result.revision = prev?.revision ?? 0;
        row.result = result;
        output.changes.push(result);
      }
    }
    const next = {
      id: raw.id,
      uid: copy ? raw.id : i.id,
      source: p.source,
      base: raw,
    };
    if (
      !equal(link, next) &&
      (!keep || prev || link) &&
      !(i.kind === "workspace" && root === i.id)
    )
      output.links.push(next);
  }
  if (p.complete)
    for (const l of s.links) {
      const item = existing.get(l.id);
      if (
        !item ||
        l.source !== p.source ||
        ids.has(l.uid) ||
        !l.base ||
        item.kind === "workspace"
      )
        continue;
      const remove = choices[l.uid]?.mode === "delete";
      rows.push({
        item,
        uid: l.uid,
        status: remove ? "Delete" : "Local only",
        deletion: true,
        diff: [],
        blocked: "",
      });
      if (remove) {
        output.remove.push(l.id);
        output.links.push({ ...l, base: null });
      }
    }
  const linked = new Set<string>();
  for (const row of rows) {
    if (row.status === "Skipped") continue;
    if (linked.has(row.item.id))
      row.blocked =
        "Multiple inputs target this item. Skip one or import a copy.";
    linked.add(row.item.id);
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
      row.blocked = "Name conflict. Rename or associate with an existing item.";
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
