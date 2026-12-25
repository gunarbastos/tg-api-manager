import type {
  Snapshot,
  Unit,
  Publication,
} from "../../../../common/api/interchange";
import { need, type Args, type Access } from "../../../../common/api/mcp";
import type { Client, Tab } from "../client";
import { branch, overlay, publicationDrafts } from "../exchange/publication";
import { compileDocument, initial } from "../exchange/write";
import {
  OperationError,
  fragment,
  hierarchy,
  publication,
} from "../exchange/spec";

export interface SwaggerContext {
  saved: Snapshot;
  snapshot: Snapshot;
  source: "saved" | "draft";
  root: string;
  scope: string;
  client: Client | undefined;
  drafts: Tab[];
}

// A workspace can be open more than once. Never merge edits across contexts.
export async function swaggerContext(
  c: Client,
  clients: Client[],
  access: Access,
  args: Args,
  defaultSource = "saved",
): Promise<SwaggerContext> {
  const source =
    args.source ?? (args.draft !== undefined ? "draft" : defaultSource);
  if (source !== "saved" && source !== "draft")
    throw Error("Choose saved or draft.");
  const draft = source === "draft";
  if (draft) need(access, "get_draft");
  if (!draft && args.draft !== undefined)
    throw Error("A draft key requires source draft.");
  const saved = await c.call<Snapshot>("/exchange");
  const client =
    draft && args.draft !== undefined
      ? clients.find((x) => x.tabs.some((t) => t.key === args.draft))
      : (clients.find((x) => x.visible) ?? clients[0]);
  const anchor = client?.tabs.find((t) => t.key === args.draft);
  if (
    args.draft !== undefined &&
    (!anchor ||
      anchor.historical ||
      anchor.item.personal ||
      anchor.preview ||
      (args.revision !== undefined &&
        args.revision !== (anchor.generation ?? 0)))
  )
    throw Error("Draft changed or unavailable.");
  if (args.revision !== undefined && !anchor)
    throw Error("Use revision with a draft key.");
  if (draft && !anchor && clients.length > 1 && !client?.visible)
    throw Error("Select a workspace tab using a draft key.");
  const scope = args.id ?? (anchor?.item.id || anchor?.key);
  const candidates =
    draft && client
      ? client.tabs.filter(
          (t) =>
            t.modified &&
            !t.historical &&
            !t.item.personal &&
            t.item.kind !== "environment",
        )
      : [];
  const items = candidates.length
    ? overlay(saved, candidates).items
    : saved.items;
  const target = items.find((u) => u.id === scope);
  if (!target || !["request", "folder", "collection"].includes(target.kind))
    throw Error("Supply an API, folder or request id or draft.");
  const api = hierarchy(items, target).find((u) => u.kind === "collection");
  if (!api) throw Error("Item has no API.");
  const root = api.id;
  const drafts = draft && client ? publicationDrafts(client, root) : [];
  const keys = drafts.map((t) =>
    JSON.stringify([t.item.id || t.key, t.example]),
  );
  if (new Set(keys).size !== keys.length)
    throw Error(
      "Multiple modified tabs for the same item. Resolve the drafts first.",
    );
  const snapshot = drafts.length ? overlay(saved, drafts) : saved;
  if (!snapshot.items.some((u) => u.id === scope))
    throw Error("Draft unavailable in this workspace tab.");
  return { saved, snapshot, root, scope: target.id, source, client, drafts };
}

export function contextInfo(ctx: SwaggerContext) {
  return {
    source: ctx.source,
    version: ctx.saved.version,
    api: ctx.root,
    id: ctx.scope,
    ...(ctx.source === "draft"
      ? {
          drafts: ctx.drafts.map((t) => ({
            draft: t.key,
            id: t.item.id || t.key,
            revision: t.generation ?? 0,
            example: t.example,
          })),
        }
      : {}),
  };
}

function decoded(text?: string) {
  try {
    return fragment(text);
  } catch {
    return { invalidJson: true, source: text };
  }
}
function settings(p: Publication) {
  return {
    ...p,
    body: decoded(p.body),
    responses: decoded(p.responses),
    schemes: decoded(p.schemes),
    security: decoded(p.security),
    servers: decoded(p.servers),
    tagDefinitions: decoded(p.tagDefinitions),
    params: p.params?.map(
      ({ key, location, type, enabled, required, description, schema }) => ({
        key,
        location,
        type,
        enabled,
        required,
        description,
        schema: decoded(schema),
      }),
    ),
  };
}
function identity({ id, name, kind, revision }: Unit) {
  return { id, name, kind, revision };
}
export function configuration(
  ctx: SwaggerContext,
  args: Args,
  visibility: Access["visibility"],
) {
  const {
    snapshot: { items },
    scope,
  } = ctx;
  const unit = items.find((i) => i.id === scope);
  if (!unit) throw Error("Missing scope.");
  const detail =
    args.detail ?? (unit.kind === "request" ? "effective" : "summary");
  if (
    typeof detail !== "string" ||
    !["summary", "effective", "full"].includes(detail)
  )
    throw Error("Choose summary, effective or full.");
  const full = detail === "full";
  const rows = branch(items, scope).map((r) => r.unit);
  function describe(item: Unit) {
    const chain = hierarchy(items, item);
    const parents = chain.slice(0, -1);
    const blockedBy = parents
      .filter(
        (i) => i.kind !== "workspace" && !i.settings.book?.publish?.included,
      )
      .map(identity);
    const book = item.settings.book;
    const included = !!book?.publish?.included;
    const request = item.kind === "request";
    const path = chain.findLast(
      (i) => i.settings.book?.publish?.path !== undefined,
    )?.settings.book?.publish?.path;
    const prefix =
      chain.findLast((i) => i.settings.book?.publish?.prefix !== undefined)
        ?.settings.book?.publish?.prefix ?? "";
    const summary = {
      ...identity(item),
      parent: item.parent,
      included,
      effectiveInclusion: included && !blockedBy.length,
      blockedBy: blockedBy.length ? blockedBy : undefined,
      ...(request
        ? {
            method: item.request.method,
            publicPath: path ? prefix + path : null,
          }
        : {}),
    };
    if (detail === "summary") return summary;
    const origins = new Map<string, string>();
    const schemas = new Map<
      string,
      { id: string; source: string; owner: string }
    >();
    for (const owner of chain)
      for (const m of owner.settings.book?.schemas ?? [])
        schemas.set(m.name, { ...m, owner: owner.id });
    let effective;
    try {
      const { p, params, schemes, responses, tags } = publication(
        chain,
        origins,
      );
      if (request && book?.publish?.description === undefined) {
        delete p.description;
        origins.delete("description");
      }
      effective = {
        ...settings({ ...p, params, included: summary.effectiveInclusion }),
        tags,
        responses,
        schemes,
      };
    } catch {
      effective = {
        invalidJson: true,
        action:
          "Check response and security scheme JSON in local and inherited settings.",
      };
    }
    const examples = book?.examples?.map((e) => {
      const input = e.publicInput ?? e.input,
        output = e.publicOutput ?? e.output;
      const show = full && visibility !== "Metadata only";
      return {
        id: e.id,
        name: e.name,
        publication: e.publication,
        request: input
          ? {
              source: e.publicInput ? "public" : "original",
              body: show ? input.request.body : undefined,
            }
          : undefined,
        response: output
          ? {
              source: e.publicOutput ? "public" : "original",
              status: output.status,
              body: show ? output.body : undefined,
            }
          : undefined,
      };
    });
    return {
      ...summary,
      ancestors: parents.map(identity),
      effective,
      origins: Object.fromEntries(origins),
      schemas: [...schemas].map(([name, m]) => ({
        name,
        id: m.id,
        owner: m.owner,
        schema: decoded(m.source),
      })),
      examples,
      ...(full ? { local: settings(book?.publish ?? {}) } : {}),
    };
  }
  const requests = [unit, ...rows].filter((x) => x.kind === "request");
  const offset = Number(args.offset ?? 0),
    limit = Math.min(200, Math.max(1, Number(args.limit ?? 100)));
  const published = branch(items, ctx.root).filter(
    (r) =>
      !r.blocked &&
      r.unit.kind === "request" &&
      r.unit.settings.book?.publish?.included,
  );
  const ids = new Set(requests.map((i) => i.id));
  return {
    ...contextInfo(ctx),
    detail,
    item: describe(unit),
    coverage: {
      requests: requests.length,
      included: published.filter((r) => ids.has(r.unit.id)).length,
    },
    total: rows.length,
    items: rows.slice(offset, offset + limit).map(describe),
  };
}

export function validateSwagger(
  ctx: SwaggerContext,
  format: unknown = "OpenAPI 3.2.0",
) {
  if (format !== "OpenAPI 3.2.0" && format !== "OpenAPI 3.1.0")
    throw Error("Choose OpenAPI 3.2.0 or OpenAPI 3.1.0.");
  const { snapshot, scope, root } = ctx;
  const rows = branch(snapshot.items, root);
  const scoped = new Set([
    scope,
    ...branch(snapshot.items, scope).map((r) => r.unit.id),
  ]);
  const diagnostics: {
    severity: "error" | "warning" | "info";
    code: string;
    id: string;
    section: string;
    message: string;
    action: string;
  }[] = [];
  const report = (error: unknown, id: string, section: string) => {
    const message =
      error instanceof SyntaxError
        ? "Invalid JSON in documentation."
        : error instanceof Error
          ? error.message
          : "Cannot publish this document.";
    if (error instanceof OperationError) section = error.section;
    const [code, action] =
      error instanceof SyntaxError
        ? [
            "invalid_json",
            "Correct the JSON fragment in the indicated section.",
          ]
        : error instanceof OperationError
          ? error.section === "Parameters"
            ? [
                "missing_path_parameter",
                "Add the required path parameter or correct the path.",
              ]
            : message.startsWith("Duplicate")
              ? [
                  "duplicate_operation",
                  "Change the public path or exclude one operation.",
                ]
              : [
                  "invalid_path",
                  "Set a public path beginning with / and check the prefix.",
                ]
          : section === "Schemas"
            ? ["invalid_schema", "Check schema names and local references."]
            : message.startsWith("QUERY")
              ? [
                  "unsupported_method",
                  "Use OpenAPI 3.2.0 or exclude this operation.",
                ]
              : message.startsWith("Enable publication")
                ? [
                    "no_operations",
                    "Include at least one request and all its ancestors.",
                  ]
                : [
                    "publication_error",
                    "Review this item's Swagger UI settings.",
                  ];
    diagnostics.push({ severity: "error", code, id, section, message, action });
  };
  let operations = 0,
    imageReview = false;
  try {
    const out = compileDocument(
      snapshot,
      new Set([root, ...rows.map((r) => r.unit.id)]),
      { ...initial, format },
      undefined,
      report,
    );
    operations = out.operations.length;
    imageReview = !!(out.embedded.length || Object.keys(out.assets).length);
    for (const message of out.issues)
      diagnostics.push({
        severity: "warning",
        code: "publication_warning",
        id: root,
        section: "Publication",
        message,
        action: "Review the export warning.",
      });
  } catch (e) {
    report(e, root, "Publication");
  }
  for (const { unit, blocked } of rows) {
    if (
      unit.kind !== "request" ||
      !scoped.has(unit.id) ||
      (!blocked && unit.settings.book?.publish?.included)
    )
      continue;
    diagnostics.push({
      severity: "info",
      code: blocked ? "excluded_ancestor" : "excluded",
      id: unit.id,
      section: "Operations",
      message: blocked ? "Excluded by " + blocked : unit.name + " is excluded.",
      action: "To publish, include the request and its ancestors.",
    });
  }
  const errors = diagnostics.filter((d) => d.severity === "error").length;
  return {
    ...contextInfo(ctx),
    format,
    valid: errors === 0,
    operations,
    imageReview,
    errors,
    warnings: diagnostics.filter((d) => d.severity === "warning").length,
    diagnostics,
  };
}
