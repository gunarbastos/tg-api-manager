import { exampleModes } from "../../../../common/api/mcp-swagger";
import {
  equal,
  type Book,
  type ImportPlan,
} from "../../../../common/api/interchange";
import {
  fields,
  need,
  type Access,
  masked,
  object,
  type Args,
} from "../../../../common/api/mcp";
import { branch, overlay, publicationDrafts } from "../exchange/publication";
import {
  setupData,
  setupError,
  setupChanges,
  syncPath,
  types,
  type Change,
  type Area,
  type Target,
} from "../exchange/setup";
import { contextInfo, validateSwagger, type SwaggerContext } from "./swagger";

const keys: Record<Area, string> = {
  "Include in Swagger UI": "inclusion",
  "Public paths": "paths",
  "Path parameters": "pathParameters",
  "Query parameters": "queryParameters",
  "Request body": "requestBodies",
  Responses: "responses",
  Examples: "examples",
};

function selection(value: unknown, valid: string[]) {
  if (value === undefined) return;
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.some((x) => typeof x !== "string" || !valid.includes(x))
  )
    throw Error("Choose a non-empty selection within the requested scope.");
  return new Set(value as string[]);
}
function decide(c: Change, raw: unknown, names: Map<Target, string>) {
  const choice = typeof raw === "boolean" ? { accept: raw } : object(raw);
  if (
    Object.keys(choice).some(
      (k) => !["accept", "value", "schemaName"].includes(k),
    ) ||
    !Object.keys(choice).length
  )
    throw Error("Use accept, value or schemaName.");
  const { accept, value, schemaName } = choice;
  if (accept !== undefined && typeof accept !== "boolean")
    throw Error("Invalid acceptance.");
  if (schemaName !== undefined) {
    if (
      typeof schemaName !== "string" ||
      !c.target ||
      c.target.existing ||
      schemaName.includes(masked)
    )
      throw Error("Only new schema names can be edited.");
    const prior = names.get(c.target);
    if (prior && prior !== schemaName)
      throw Error("Choose one name per schema.");
    names.set(c.target, schemaName);
  }
  if (value !== undefined) {
    if (
      typeof value !== "string" ||
      value.includes(masked) ||
      (c.example
        ? !exampleModes(c.example).some((m) => m === value)
        : c.parameter || c.target
          ? !types.includes(value)
          : c.area !== "Public paths")
    )
      throw Error("Invalid suggestion value.");
    c.value = value;
  }
  c.selected = accept ?? true;
  if (c.example && c.selected && c.value === "None")
    throw Error("Choose the example sides to publish explicitly.");
}

export function draftStamp(ctx: SwaggerContext) {
  if (ctx.source === "saved") return "";
  const ids = new Set([
    ctx.root,
    ...branch(ctx.snapshot.items, ctx.root).map((r) => r.unit.id),
  ]);
  // Include drafts created or moved into the API while approval is pending.
  if (ctx.client)
    for (const t of publicationDrafts(ctx.client, ctx.root))
      ids.add(t.item.id || t.key);
  return JSON.stringify(
    ctx.client?.tabs
      .filter(
        (t) =>
          !t.historical &&
          !t.item.personal &&
          (ids.has(t.item.id || t.key) || t.item.kind === "workspace"),
      )
      .map((t) => [
        t.key,
        t.item.id,
        t.generation ?? 0,
        t.modified,
        t.conflict,
        t.saving,
        t.example,
      ]) ?? [],
  );
}

export interface SetupReview {
  args: Args;
  keys: Map<string, string>;
  client: SwaggerContext["client"];
  stamp: string;
  source: SwaggerContext["source"];
  blocked: boolean;
  summary: unknown;
}
export function assertFresh(ctx: SwaggerContext, prior: SetupReview) {
  if (
    prior.source !== ctx.source ||
    (ctx.source === "draft" &&
      (ctx.client !== prior.client || draftStamp(ctx) !== prior.stamp))
  )
    throw Error("Draft context changed. Preview again.");
}

export function reviewSetup(
  ctx: SwaggerContext,
  args: Args,
  prior?: SetupReview,
) {
  if (prior) assertFresh(ctx, prior);
  const { saved, scope, root, drafts } = ctx;
  const data = setupData(saved, drafts, root, scope);
  const valid = [scope, ...branch(data.items, scope).map((r) => r.unit.id)];
  const ids = selection(args.ids, valid);
  const included = new Set<string>();
  for (const id of ids ?? [scope]) {
    included.add(id);
    for (const row of branch(data.items, id)) included.add(row.unit.id);
  }
  const plans = data.plans.filter((p) => included.has(p.unit.id));
  const mode =
    args.mode ??
    (plans.some((p) => p.unit.settings.book?.publish)
      ? "incremental"
      : "initial");
  if (mode !== "initial" && mode !== "incremental")
    throw Error("Choose initial or incremental setup.");
  const areas =
    selection(args.areas, [...Object.values(keys), "schemas"]) ??
    new Set(Object.values(keys).filter((k) => k !== "examples"));
  const sections = new Set(
    (Object.keys(keys) as Area[]).filter((k) => areas.has(keys[k])),
  );
  // A new model must be linked from a body or response. Schemas alone updates existing models.
  if (areas.has("schemas")) {
    sections.add("Request body");
    sections.add("Responses");
  }
  const choices = object(args.choices ?? {});
  const unused = new Set(Object.keys(choices));
  if (prior) {
    const known = new Set(prior.keys.values());
    if (Object.keys(choices).some((k) => !known.has(k)))
      throw Error("Unknown suggestion. Preview again.");
  }
  const names = new Map<Target, string>();
  const handles = new Map(prior?.keys);
  const suggestions: Args[] = [];
  const schemaRows = new Map<Args, Target>();
  const preserved: Args[] = [];
  const unchanged: string[] = [];
  for (const p of plans) {
    const id = p.unit.id;
    const before = suggestions.length;
    function consider(c: Change) {
      if (
        !sections.has(c.area) ||
        (!areas.has(keys[c.area]) && !c.target?.existing)
      ) {
        c.selected = false;
        return;
      }
      const signature = JSON.stringify([
        id,
        c.area,
        c.name,
        c.target?.status,
        c.target?.media,
        c.example?.id,
      ]);
      const key = handles.get(signature) ?? "s" + String(handles.size + 1);
      handles.set(signature, key);
      if (c.area === "Include in Swagger UI" && mode === "incremental")
        c.selected = false;
      const original = c.value;
      if (Object.hasOwn(choices, key)) {
        unused.delete(key);
        decide(c, choices[key], names);
      }
      const suggestion: Args = {
        key,
        id,
        area: keys[c.area],
        name: c.name,
        current: c.current,
        proposed: original === c.value ? undefined : original,
        value: c.value,
        selected: c.selected && c.value !== c.current,
        status: c.current === undefined ? "new" : "changed",
        ...(c.target
          ? {
              schemaName: c.target.name,
              media: c.target.media,
              response: c.target.status || undefined,
            }
          : {}),
        ...(c.example
          ? {
              example: c.example.id,
              options: exampleModes(c.example),
              request: !c.example.input
                ? undefined
                : c.example.publicInput
                  ? "public"
                  : "original",
              response: !c.example.output
                ? undefined
                : c.example.publicOutput
                  ? "public"
                  : "original",
            }
          : {}),
      };
      suggestions.push(suggestion);
      if (c.target) schemaRows.set(suggestion, c.target);
    }
    const path = p.changes.find((c) => c.area === "Public paths");
    if (path) {
      consider(path);
      const fresh = syncPath(p, sections.has("Public paths"));
      p.changes = fresh.changes;
      p.kept = fresh.kept;
    }
    for (const c of p.changes) if (c !== path) consider(c);
    for (const kept of p.kept)
      if (
        sections.has(kept.area) ||
        (kept.area === "Examples" && sections.has("Responses"))
      )
        preserved.push({ id, area: keys[kept.area], reason: kept.detail });
    if (before === suggestions.length) unchanged.push(id);
  }
  // A revised path can remove previously accepted parameters. Retire their choices.
  if (unused.size) {
    const active = { ...choices };
    for (const k of unused) {
      if (!prior || !Object.hasOwn(object(prior.args.choices ?? {}), k))
        throw Error("Unknown or obsolete suggestion. Preview again.");
      Reflect.deleteProperty(active, k);
    }
    args = { ...args, choices: active };
  }
  for (const [row, target] of schemaRows)
    row.schemaName = names.get(target) ?? target.name;
  const conflict = setupError(data.items, root, plans, sections, names);
  // Keep the affected destinations visible even when the wizard blocks applying.
  const changes = setupChanges(data.items, plans, sections, names);
  const changed = data.items.flatMap((u) => {
    const book = changes.get(u.id);
    return book && !equal(book, u.settings.book)
      ? [{ ...u, settings: { ...u.settings, book } }]
      : [];
  });
  const plan: ImportPlan = {
    label: "MCP Swagger UI setup",
    version: saved.version,
    changes: changed,
    remove: [],
    links: [],
  };
  const after = new Map(changed.map((u) => [u.id, u]));
  const next = overlay(
    { ...saved, items: data.items.map((u) => after.get(u.id) ?? u) },
    drafts.filter((t) => t.example),
  );
  const blocked = new Set(
    branch(data.items, root)
      .filter((r) => r.blocked)
      .map((r) => r.unit.id),
  );
  const explicitInclusions = new Set(
    suggestions
      .filter((s) => s.area === "inclusion" && s.selected)
      .map((s) => s.id),
  );
  const indirect = branch(next.items, root)
    .filter(
      (r) =>
        r.unit.kind === "request" &&
        blocked.has(r.unit.id) &&
        !r.blocked &&
        r.unit.settings.book?.publish?.included &&
        !explicitInclusions.has(r.unit.id),
    )
    .map((r) => ({ id: r.unit.id, name: r.unit.name }));
  const targets = changed.map(({ id, name, kind }) => ({
    id,
    name,
    kind,
    ancestor: kind !== "request",
  }));
  const validation = validateSwagger({ ...ctx, snapshot: next });
  const summary = {
    targets,
    indirect,
    selected: suggestions.filter((s) => s.selected),
    conflicts: conflict ? [conflict] : [],
    errors: validation.diagnostics.filter((d) => d.severity === "error"),
    warnings: validation.diagnostics.filter((d) => d.severity === "warning"),
  };
  const review: SetupReview = {
    args,
    keys: handles,
    stamp: draftStamp(ctx),
    source: ctx.source,
    client: ctx.client,
    blocked: !!conflict,
    summary,
  };
  return {
    plan,
    review,
    result: {
      ...contextInfo(ctx),
      mode,
      targets,
      indirect,
      suggestions,
      preserved,
      unchanged,
      conflicts: summary.conflicts,
      errors: summary.errors,
      warnings: summary.warnings,
      blocked: !!conflict,
      selected: summary.selected.length,
    },
  };
}

export function checkDraftPlan(
  ctx: SwaggerContext,
  plan: ImportPlan,
  a: Access,
) {
  need(a, "get_draft");
  need(a, "update_draft");
  const { items } = overlay(
    ctx.saved,
    ctx.drafts.filter((t) => !t.example),
  );
  const originals = new Map(items.map((i) => [i.id, i]));
  const books = new Map<string, Book>();
  for (const unit of plan.changes) {
    const old = originals.get(unit.id);
    if (!old || !unit.settings.book) throw Error("Draft unavailable.");
    const tabs =
      ctx.client?.tabs.filter(
        (t) => !t.historical && !t.example && (t.item.id || t.key) === unit.id,
      ) ?? [];
    if (tabs.length > 1)
      throw Error("Multiple open drafts of the same item. Resolve them first.");
    if (!tabs.length) need(a, "create_draft");
    fields(a, old, unit);
    books.set(unit.id, unit.settings.book);
  }
  return { items, books };
}
