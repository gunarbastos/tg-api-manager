import {
  type Snapshot,
  type Book,
  type Example,
  type Model,
  type Parameter,
  type Unit,
  equal,
} from "../../../../common/api/interchange";
import { activeJson } from "../../../../common/api/json";
import { field, type Field } from "../../../../common/api/rest";
import { pathRows } from "../../../../common/api/prepare";
import { obj, str, json, uid, type Obj } from "./data";
import { fragment, hierarchy, infer } from "./spec";
import { branch, includeParents, overlay } from "./publication";

export const areas = [
  "Include in Swagger UI",
  "Public paths",
  "Path parameters",
  "Query parameters",
  "Request body",
  "Responses",
  "Examples",
] as const;
export type Area = (typeof areas)[number];
export const types = [
  "string",
  "integer",
  "number",
  "boolean",
  "object",
  "array",
  "null",
];
export interface Target {
  status: string;
  media: string;
  name: string;
  existing?: Model;
  schema: Obj;
  document: Obj;
}
export interface Change {
  area: Area;
  name: string;
  value: string;
  selected: boolean;
  current?: string;
  target?: Target;
  property?: Obj;
  whole?: boolean;
  parameter?: Parameter;
  example?: Example;
}
export interface Proposal {
  unit: Unit;
  parents: Unit[];
  prefix: string;
  changes: Change[];
  kept: { area: Area; detail: string }[];
}
const reference = "#/components/schemas/";
export function publicPath(base: string, prefix: string) {
  // Work from the template, never resolve a selected environment or credentials.
  let path = (base.split(/[?#]/)[0] ?? "")
    .trim()
    .replace(/^(?:https?:)?\/\/[^/]+/i, "")
    .replace(/^\{\{[^{}]+\}\}(?=\/|$)/, "")
    .replace(/\/:([\w.-]+)(?=\/|$)/g, "/{$1}")
    .replace(/\{\{([^{}\/]+)\}\}/g, "{$1}");
  if (!path && base.trim()) path = "/";
  if (prefix && path.startsWith(prefix + "/")) path = path.slice(prefix.length);
  return path.startsWith("/") ? path : "";
}
function valueType(row: Field) {
  if (row.valueType && types.includes(row.valueType)) return row.valueType;
  const v = row.value.trim();
  if (/^(true|false)$/i.test(v)) return "boolean";
  if (/^-?(0|[1-9]\d*)$/.test(v)) return "integer";
  if (/^-?(0|[1-9]\d*)\.\d+$/.test(v)) return "number";
  return "string";
}
function parameters(plan: Proposal, path: string) {
  const { unit, parents, changes, kept } = plan;
  const all = new Map<string, Parameter>();
  for (const row of [...parents, unit])
    for (const p of row.settings.book?.publish?.params ?? [])
      all.set(p.location + ":" + p.key, p);
  for (const location of ["path", "query"] as const) {
    const area = location === "path" ? "Path parameters" : "Query parameters";
    const rows =
      location === "path"
        ? pathRows(plan.prefix + path, unit.request.paths)
        : unit.request.params;
    const byName = Map.groupBy(
      rows.filter((r) => r.enabled && r.key.trim() && !r.key.includes("{{")),
      (r) => r.key,
    );
    for (const [name, list] of byName) {
      const old = all.get(location + ":" + name);
      const value = list.length > 1 ? "array" : valueType(list[0] ?? field());
      if (old && (!old.enabled || old.schema || old.type === value)) {
        if (!old.enabled) kept.push({ area, detail: name + " · Excluded" });
        continue;
      }
      const parameter = old ?? {
        ...field(name),
        location,
        type: value,
        required: location === "path",
      };
      changes.push({
        area,
        name,
        value,
        selected: !old,
        parameter,
        ...(old ? { current: old.type } : {}),
      });
    }
    for (const p of all.values())
      if (p.location === location && p.enabled && !byName.has(p.key))
        kept.push({ area, detail: p.key + " · Missing from request" });
  }
}
// A path can be edited, unchecked or suppressed by going back to Suggestions.
export function syncPath(plan: Proposal, useSuggestion: boolean): Proposal {
  const path = plan.changes.find((c) => c.area === "Public paths");
  if (!path) return plan;
  const fresh: Proposal = { ...plan, changes: [], kept: [] };
  parameters(
    fresh,
    useSuggestion && path.selected ? path.value : (path.current ?? ""),
  );
  const prior = new Map(
    plan.changes
      .filter((c) => c.area === "Path parameters")
      .map((c) => [c.name, c]),
  );
  return {
    ...plan,
    changes: [
      ...plan.changes.filter((c) => c.area !== "Path parameters"),
      ...fresh.changes
        .filter((c) => c.area === "Path parameters")
        .map((c) => prior.get(c.name) ?? c),
    ],
    kept: [
      ...plan.kept.filter((c) => c.area !== "Path parameters"),
      ...fresh.kept.filter((c) => c.area === "Path parameters"),
    ],
  };
}
function asObject(value: unknown): Obj {
  if (value === undefined) return {};
  if (obj(value) !== value) throw Error("Advanced definition");
  return obj(value);
}
function chooseName(used: Set<string>, base: string) {
  let name = base;
  for (let n = 2; used.has(name); n++) name = base + String(n);
  used.add(name);
  return name;
}
function mediaType(headers: Field[]) {
  const type = headers
    .find((h) => h.enabled && h.key.toLowerCase() === "content-type")
    ?.value.split(";")[0]
    ?.trim();
  return type && /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : "application/json";
}

function schemas(
  plan: Proposal,
  used: Set<string>,
  references: Map<string, number>,
) {
  const { unit, parents, changes, kept } = plan;
  const book = unit.settings.book;
  const samples = new Map<
    string,
    { media: string; status: string; schema: Obj }
  >();
  function collect(
    text: string,
    headers: Field[],
    status: string,
    strip = false,
  ) {
    const media = mediaType(headers);
    try {
      const source = fragment(strip ? activeJson(text) : text);
      if (source === undefined) return;
      const schema = infer(source),
        key = status + " " + media;
      const previous = samples.get(key);
      if (!previous) samples.set(key, { media, status, schema });
      else if (previous.schema.type === "object" && schema.type === "object")
        previous.schema.properties = {
          ...obj(schema.properties),
          ...obj(previous.schema.properties),
        };
    } catch {
      kept.push({
        area: status ? "Responses" : "Request body",
        detail:
          (status ? status + " · " : "") +
          "Cannot infer fields from invalid JSON",
      });
    }
  }
  if (unit.request.mode === "JSON" && unit.request.body.trim())
    collect(
      unit.request.body,
      unit.settings.headers,
      "",
      unit.request.stripComments,
    );
  for (const ex of book?.examples ?? []) {
    const out = ex.publicOutput ?? ex.output;
    if (
      out &&
      out.bytes === undefined &&
      out.body.trim() &&
      (/json/i.test(mediaType(out.headers)) || /^\s*[\[{]/.test(out.body))
    )
      collect(out.body, out.headers, String(out.status));
  }
  for (const { media, status, schema: inferred } of samples.values()) {
    const area = status ? "Responses" : "Request body";
    const where = (status ? status + " · " : "") + media;
    try {
      const chain = [...parents, unit];
      let document: Obj = {};
      for (const item of chain) {
        const p = item.settings.book?.publish;
        const value = status
          ? asObject(fragment(p?.responses))[status]
          : fragment(p?.body);
        if (value === null) {
          document = {};
          if (item === unit) throw Error("Excluded response");
        } else if (value !== undefined) document = asObject(value);
      }
      if (document.$ref) throw Error("Reference");
      const entry = asObject(asObject(document.content)[media]);
      const link = asObject(entry.schema);
      const ref = str(link.$ref);
      const existing = ref.startsWith(reference)
        ? book?.schemas?.find((m) => m.name === ref.slice(reference.length))
        : undefined;
      // Never rewrite a shared definition, inline schema or unresolved reference.
      if (
        entry.schema !== undefined &&
        (!existing || (references.get(ref) ?? 0) > 1)
      ) {
        kept.push({
          area,
          detail:
            where +
            " · " +
            (ref ? "Shared or unresolved schema" : "Inline schema"),
        });
        continue;
      }
      const schema = existing ? asObject(fragment(existing.source)) : {};
      if (
        existing &&
        (schema.$ref || schema.allOf || schema.oneOf || schema.anyOf)
      )
        throw Error("Advanced schema");
      const stem =
        unit.name
          .split(/[^a-zA-Z0-9]+/)
          .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
          .join("") || "Operation";
      const name =
        existing?.name ??
        chooseName(used, stem + (status ? "Response" + status : "Request"));
      const target: Target = {
        status,
        media,
        name,
        document,
        schema,
        ...(existing ? { existing } : {}),
      };
      const props = asObject(schema.properties),
        incoming = obj(inferred.properties);
      if (inferred.type !== "object" || !Object.keys(incoming).length) {
        if (!existing)
          changes.push({
            area,
            name: "Schema type",
            value: str(inferred.type),
            target,
            property: inferred,
            whole: true,
            selected: true,
          });
        else kept.push({ area, detail: name + " · Existing schema" });
        continue;
      }
      if (schema.type !== undefined && schema.type !== "object")
        throw Error("Non-object schema");
      for (const [key, value] of Object.entries(incoming)) {
        const property = obj(value),
          type = str(property.type);
        const prev = props[key],
          old = str(obj(prev).type);
        if (Object.hasOwn(props, key)) {
          if (type === old) continue;
          if (!old || obj(prev).$ref) {
            kept.push({ area, detail: name + " · " + key + " · Custom type" });
            continue;
          }
        }
        changes.push({
          area,
          name: key,
          value: type,
          target,
          property,
          selected: !old,
          ...(old ? { current: old } : {}),
        });
      }
      for (const key of Object.keys(props))
        if (!Object.hasOwn(incoming, key))
          kept.push({
            area,
            detail: name + " · " + key + " · Missing from sample",
          });
    } catch {
      kept.push({
        area,
        detail: where + " · Existing definition left unchanged",
      });
    }
  }
}
// Component names are shared by operations in a single OpenAPI document.
function documentItems(items: Unit[], root: string) {
  return [
    ...items.filter((u) => u.kind === "workspace" || u.id === root),
    ...branch(items, root).map((r) => r.unit),
  ];
}
export function proposals(items: Unit[], root: string, scope: string) {
  const sources = documentItems(items, root);
  const used = new Set(
    sources.flatMap((i) => i.settings.book?.schemas?.map((m) => m.name) ?? []),
  );
  const references = new Map<string, number>();
  for (const i of sources) {
    const b = i.settings.book;
    for (const text of [
      b?.publish?.body,
      b?.publish?.responses,
      ...(b?.publish?.params ?? []).map((p) => p.schema),
      ...(b?.schemas ?? []).map((m) => m.source),
    ]) {
      if (!text) continue;
      for (const match of text.matchAll(/"\$ref"\s*:\s*"([^"]+)"/g)) {
        const key = match[1] ?? "";
        references.set(key, (references.get(key) ?? 0) + 1);
      }
    }
  }
  const ids = new Set([scope, ...branch(items, scope).map((r) => r.unit.id)]);
  return branch(items, root)
    .filter((r) => r.unit.kind === "request" && ids.has(r.unit.id))
    .map(({ unit, blocked, prefix }) => {
      const parents = hierarchy(items, unit).slice(0, -1);
      const plan: Proposal = { unit, parents, prefix, changes: [], kept: [] };
      const { changes } = plan;
      const book = unit.settings.book,
        pub = book?.publish;
      if (blocked || !pub?.included)
        changes.push({
          area: "Include in Swagger UI",
          name: unit.name,
          value: "Include",
          selected: true,
        });
      const path = publicPath(unit.request.base, prefix);
      if (!pub?.path || (path && path !== pub.path))
        changes.push({
          area: "Public paths",
          name: "Public path",
          value: path,
          selected: !pub?.path,
          ...(pub?.path ? { current: pub.path } : {}),
        });
      parameters(plan, pub?.path || path);
      schemas(plan, used, references);
      for (const example of book?.examples ?? [])
        if (example.publication === "None" && (example.input || example.output))
          changes.push({
            area: "Examples",
            name: example.name,
            example,
            value: "None",
            selected: false,
          });
      return plan;
    });
}

// The wizard deliberately leaves independently edited examples out of setup.
export function setupData(
  snapshot: Snapshot,
  drafts: Parameters<typeof overlay>[1],
  root: string,
  scope: string,
) {
  const base = overlay(
    snapshot,
    drafts.filter((t) => !t.example),
  );
  const scopeItem = base.items.find((x) => x.id === scope);
  if (!scopeItem) throw Error("This folder or API is no longer available.");
  const plans = proposals(base.items, root, scope);
  for (const p of plans)
    if (drafts.some((t) => t.example && t.item.id === p.unit.id)) {
      p.changes = p.changes.filter((x) => !x.example && x.area !== "Responses");
      p.kept.push({
        area: "Examples",
        detail:
          "Save the open example before updating its publication and responses.",
      });
    }
  return { ...base, scopeItem, plans };
}

export type Names = ReadonlyMap<Target, string>;
export function selectedChanges(p: Proposal, sections: ReadonlySet<Area>) {
  return p.changes.filter(
    (c) => sections.has(c.area) && c.selected && c.value !== c.current,
  );
}
export function setupError(
  items: Unit[],
  root: string,
  plans: Proposal[],
  sections: ReadonlySet<Area>,
  names: Names,
) {
  const used = new Set(
    documentItems(items, root).flatMap(
      (i) => i.settings.book?.schemas?.map((m) => m.name) ?? [],
    ),
  );
  const routes = new Map<string, { name: string; changed: boolean }>();
  const targets = new Set<Target>();
  const byId = new Map(plans.map((p) => [p.unit.id, p]));
  // Enabling an ancestor can also expose previously blocked siblings.
  const enabled = new Map<string, Book>();
  for (const plan of plans)
    if (
      selectedChanges(plan, sections).some(
        (c) => c.area === "Include in Swagger UI",
      )
    )
      enabled.set(plan.unit.id, { publish: { included: true } });
  includeParents(items, enabled);
  const after = items.map((item) =>
    enabled.has(item.id)
      ? {
          ...item,
          settings: {
            ...item.settings,
            book: {
              ...item.settings.book,
              publish: { ...item.settings.book?.publish, included: true },
            },
          },
        }
      : item,
  );
  const previouslyBlocked = new Set(
    branch(items, root)
      .filter((r) => r.blocked)
      .map((r) => r.unit.id),
  );
  for (const { unit, blocked, prefix } of branch(after, root)) {
    if (unit.kind !== "request") continue;
    const plan = byId.get(unit.id);
    const chosen = plan ? selectedChanges(plan, sections) : [];
    for (const { target } of chosen) {
      if (!target || target.existing || targets.has(target)) continue;
      targets.add(target);
      const name = names.get(target) ?? target.name;
      if (!/^[\w.-]+$/.test(name) || Object.hasOwn(Object.prototype, name))
        return "Enter a valid schema name for " + unit.name + ".";
      if (used.has(name))
        return (
          "Schema " +
          name +
          " already exists. Choose another name for " +
          unit.name +
          "."
        );
      used.add(name);
    }
    const edit = chosen.find((c) => c.area === "Public paths");
    const path = edit?.value ?? unit.settings.book?.publish?.path;
    if (
      edit &&
      (!path?.startsWith("/") || /[?#\s]/.test(path) || path.includes("{{"))
    )
      return "Enter a public path starting with / for " + unit.name + ".";
    if (!path || blocked || !unit.settings.book?.publish?.included) continue;
    const route = unit.request.method + " " + prefix + path;
    const other = routes.get(route);
    const changed =
      !!edit || enabled.has(unit.id) || previouslyBlocked.has(unit.id);
    if (other && (changed || other.changed))
      return (
        "Duplicate operation · " +
        route +
        ". Check the public path for " +
        (changed ? unit.name : other.name) +
        "."
      );
    routes.set(route, { name: unit.name, changed });
  }
  return "";
}

function updateSchema(
  book: Book,
  target: Target,
  fields: Change[],
  name: string,
) {
  const { schema, status, media, existing, document } = target;
  const props = { ...obj(schema.properties) };
  let next: Obj = { type: "object", ...schema, properties: props };
  for (const change of fields) {
    const proposed = change.property ?? {};
    const shape =
      proposed.type === change.value
        ? proposed
        : {
            type: change.value,
            ...(change.value === "array" ? { items: {} } : {}),
          };
    if (change.whole) next = shape;
    else props[change.name] = { ...obj(props[change.name]), ...shape };
  }
  const model = { id: existing?.id ?? uid(), name, source: json(next) };
  const models = book.schemas ?? [];
  if (existing) {
    book.schemas = models.map((m) => (m.id === existing.id ? model : m));
    return;
  }
  book.schemas = [...models, model];
  const p = (book.publish ??= {});
  const responses = status ? obj(fragment(p.responses)) : {};
  const current = status ? responses[status] : fragment(p.body);
  const doc = { ...document, ...obj(current) };
  const content = { ...obj(doc.content) };
  content[media] = {
    ...obj(content[media]),
    schema: { $ref: reference + name },
  };
  if (status)
    p.responses = json({
      ...responses,
      [status]: { description: "Response", ...doc, content },
    });
  else p.body = json({ ...doc, content });
}
export function setupChanges(
  items: Unit[],
  plans: Proposal[],
  sections: ReadonlySet<Area>,
  names: Names,
) {
  const changes = new Map<string, Book>();
  const include = new Map<string, Book>();
  for (const plan of plans) {
    const selected = selectedChanges(plan, sections);
    if (!selected.length) continue;
    const unit = plan.unit;
    const book = { ...unit.settings.book };
    const p = { ...book.publish };
    for (const c of selected) {
      if (c.area === "Include in Swagger UI") {
        p.included = true;
        include.set(unit.id, book);
      }
      if (c.area === "Public paths") p.path = c.value;
      if (c.parameter) {
        const row = { ...c.parameter, type: c.value };
        const params = p.params ?? [];
        p.params = params.includes(c.parameter)
          ? params.map((x) => (x === c.parameter ? row : x))
          : [...params, row];
      }
      if (c.example) {
        const publication = c.value as Example["publication"];
        book.examples = (book.examples ?? []).map((e) =>
          e.id === c.example?.id ? { ...e, publication } : e,
        );
      }
    }
    if (Object.keys(p).length) book.publish = p;
    for (const [target, fields] of Map.groupBy(selected, (c) => c.target)) {
      if (target)
        updateSchema(book, target, fields, names.get(target) ?? target.name);
    }
    if (
      !equal(unit.settings.book, book) ||
      selected.some((c) => c.area === "Include in Swagger UI")
    )
      changes.set(unit.id, book);
  }
  includeParents(items, include);
  for (const [id, book] of include) changes.set(id, book);
  return changes;
}
