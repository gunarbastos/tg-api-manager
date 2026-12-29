import { editSwagger } from "./mcp-swagger.js";
import { languageChoices } from "./languages.js";
import {
  equal,
  validTree,
  type Unit,
  type Snapshot,
  type ImportPlan,
} from "./interchange.js";
import { newItem, type Kind, type Item } from "./rest.js";
import { blankOAuth } from "./oauth.js";

export type Args = Record<string, unknown>;
export type Mode = "Observer" | "Assisted" | "Full access";
export interface Access {
  enabled: boolean;
  mode: Mode;
  scope: "All" | "None" | "Selected";
  selected: string[];
  methods: string[];
  visibility: "Metadata only" | "Masked content" | "Original content";
  restricted: boolean;
  origins: string[];
  calls: number;
  http: number;
  retention: number;
}
export type Overrides = Partial<Access> & { tools?: Record<string, boolean> };
export function effectiveAccess(base: Access, overrides?: Overrides): Access {
  const { tools: changes, ...rest } = overrides ?? {};
  const methods = new Set(base.methods);
  for (const [name, enabled] of Object.entries(changes ?? {})) {
    if (enabled) methods.add(name);
    else methods.delete(name);
  }
  return {
    ...base,
    ...rest,
    origins: [...(rest.origins ?? base.origins)],
    methods: [...methods],
  };
}
export function changedAccess(
  base: Access,
  next: Access,
  previous: Overrides = {},
): Overrides {
  const out: Overrides = { ...previous };
  const before = effectiveAccess(base, previous);
  for (const k of Object.keys(next) as (keyof Access)[]) {
    if (k === "methods") continue;
    if (JSON.stringify(before[k]) !== JSON.stringify(next[k]))
      Object.assign(out, { [k]: next[k] });
  }
  for (const key of new Set([...before.methods, ...next.methods])) {
    if (before.methods.includes(key) !== next.methods.includes(key))
      out.tools = { ...out.tools, [key]: next.methods.includes(key) };
  }
  return out;
}
export interface Activity {
  registration?: string;
  time: number;
  agent: string;
  tool: string;
  workspace: string;
  resource: string;
  outcome: string;
  approval: string;
  elapsed: number;
  run?: string;
}
export interface Command {
  registration?: string;
  id: string;
  epoch: string;
  name: string;
  args: Args;
  agent: string;
}
export interface WorkspaceAudit {
  version: number;
  actor: string;
  created: string;
  operation: string;
}
const pagination = "offset limit";
const target = "id draft revision environment";
const operations = "changes";
const swaggerEdit =
  " Use patch.swagger for public fields (summary, description, path, included, tags, servers, security, body), maps (responses by status, schemes and schemas by name, examples by ID to publication mode) and parameters [{in,name,type?,required?,description?,remove?}]. Only named entries change.";
const swaggerTarget = "id draft revision source";
const list = [
  [
    "Account",
    "get_language_preferences",
    "Read supported, configured and effective account languages. Use preferredContentLanguage for generated descriptions and documentation unless instructed otherwise. This does not set the conversation language.",
    "",
    false,
  ],
  [
    "Account",
    "set_language_preferences",
    "Change one or both account language preferences for web and desktop.",
    "applicationLanguage scriptingLanguage",
    true,
  ],
  [
    "Discovery",
    "list_workspaces",
    "List authorized workspaces and roles",
    "",
    false,
  ],
  [
    "Discovery",
    "list_items",
    "Browse saved API (collection), folder, request, environment, workspace and OAuth IDs, names, revisions and workspace version.",
    "kind parent search " + pagination,
    false,
  ],
  [
    "Discovery",
    "get_item",
    "Read a saved definition, its inherited settings and revision. Internal Markdown lives in settings.book.docs. For public documentation use get_swagger_configuration.",
    "id!",
    false,
  ],
  [
    "Discovery",
    "list_overrides",
    "Personal variable names and IDs only.",
    "",
    false,
  ],
  [
    "Discovery",
    "delete_override",
    "Remove a personal value after human confirmation.",
    "id! revision!",
    true,
  ],
  [
    "Editing",
    "create_secure_variable",
    "Create a shared secure variable on a saved scope. Omit value to leave it empty.",
    "id! revision! key! value",
    true,
  ],
  [
    "Editing",
    "secure_variable",
    "Convert a regular variable on a saved scope without returning its value.",
    "id! revision! key!",
    true,
  ],
  [
    "Editing",
    "set_secure_variable",
    "Set a secure variable. Omit value for private entry inside TGAM. Replacement requires review.",
    "id! revision! key! value",
    true,
  ],
  [
    "Editing",
    "undo_secure_variable",
    "Undo only this session’s unchanged MCP conversion using the revision it returned. The variable becomes readable.",
    "id! revision! key!",
    true,
  ],
  ["Discovery", "list_changes", "Shared MCP change history.", "", false],
  [
    "Editing",
    "preview_changes",
    "Preview an atomic batch. changes entries: {op: create|update|move|duplicate|delete, kind?, id?, revision?, parent?, before?, alias?, patch?}. Use $alias as parent. Patch item fields recursively. Arrays replace in order. Use get_item for shape. Creates need patch.name. Returns expiring proposal." +
      swaggerEdit,
    "version! " + operations + "!",
    false,
  ],
  [
    "Editing",
    "apply_changes",
    "Commit the exact previewed batch, import or saved Swagger setup by proposal ID. For live Swagger drafts use stage_swagger_setup.",
    "proposal!",
    true,
  ],
  [
    "Editing",
    "undo_changes",
    "Undo latest MCP batch at current workspace version after confirmation.",
    "version!",
    true,
  ],
  [
    "Drafts",
    "list_drafts",
    "List open tabs, draft IDs, local revisions and active state.",
    "",
    false,
  ],
  [
    "Drafts",
    "get_draft",
    "Inspect a live draft and execution context, including file slots.",
    "draft!",
    false,
  ],
  [
    "Drafts",
    "create_draft",
    "Open a new unsaved item. Use id for an existing saved item.",
    "kind id parent patch",
    true,
  ],
  [
    "Drafts",
    "update_draft",
    "Patch a live draft using its local revision. Omitted fields are retained." +
      swaggerEdit,
    "draft! revision! patch!",
    true,
  ],
  [
    "Drafts",
    "undo_draft",
    "Revert the last MCP draft edit if still current.",
    "draft! revision!",
    true,
  ],
  [
    "Drafts",
    "save_draft",
    "Explicitly persist the current draft.",
    "draft! revision!",
    true,
  ],
  [
    "Drafts",
    "discard_draft",
    "Close a draft after confirmation.",
    "draft! revision!",
    true,
  ],
  [
    "Execution",
    "preview_request",
    "Check preparation without sending or executing scripts. Use a saved id or draft, optional temporary patch, or patch alone.",
    target + " patch",
    false,
  ],
  [
    "Execution",
    "send_request",
    "Run on Desktop by saved id, draft and revision, or temporary patch. Optional attachments [{slot,name,text OR base64}]. Set background to return a run ID immediately. No automatic replay on uncertain outcome.",
    target + " patch attachments skipScripts background timeout",
    true,
  ],
  [
    "Execution",
    "get_result",
    "Inspect a run or an open tab result, assertions and attempts. Use run or draft.",
    "run draft",
    false,
  ],
  [
    "Execution",
    "read_response",
    "Read permitted response bytes in text, hex or base64, or JSON pointer in preview. Original file ranges require Original content.",
    "run draft offset limit encoding pointer",
    false,
  ],
  [
    "Execution",
    "cancel_request",
    "Cancel an MCP run. Target effects may remain.",
    "run!",
    true,
  ],
  [
    "Execution",
    "list_history",
    "List local execution history summaries.",
    pagination,
    false,
  ],
  ["Execution", "get_history", "Read a local historical result.", "id!", false],
  [
    "Files",
    "pick_file",
    "Ask the user to bind a file to an open draft slot using the native picker.",
    "draft! revision! slot!",
    true,
  ],
  [
    "OAuth",
    "oauth_status",
    "Inspect grant availability and expiry without tokens.",
    target,
    false,
  ],
  [
    "OAuth",
    "oauth_grant",
    "Ask Desktop to get, refresh, revoke or remove the effective grant. Interactive authorization uses the native user interface.",
    target + " action!",
    true,
  ],
  [
    "Swagger UI",
    "get_swagger_configuration",
    "Inspect Swagger UI by API (collection), folder or request id. source: saved (default) or draft (optionally anchor a workspace tab with draft key and revision). detail: summary (coverage), effective (values and origins) or full (also local definitions and examples). Page descendants with offset/limit.",
    swaggerTarget + " detail " + pagination,
    false,
  ],
  [
    "Swagger UI",
    "preview_swagger_setup",
    "Suggest Swagger UI changes for an API, folder or request id. source: draft (default, stage_swagger_setup) or saved (apply_changes). Optional ids select requests or whole folders. mode: initial or incremental (preserve exclusions). areas: inclusion, paths, pathParameters, queryParameters, requestBodies, responses, schemas, examples (opt-in). Revise with proposal and choices keyed by suggestion, e.g. {s1:false,s2:{value:'/products/{id}'},s3:{accept:true,schemaName:'Product'}}. Review indirect effects before applying.",
    swaggerTarget + " mode ids areas proposal choices",
    false,
  ],
  [
    "Swagger UI",
    "stage_swagger_setup",
    "Stage a draft preview_swagger_setup proposal across editor tabs. Returns draft keys and revisions. Does not save. Recheck with validate_swagger using source draft.",
    "proposal!",
    true,
  ],
  [
    "Swagger UI",
    "open_swagger_preview",
    "Open or refresh the owning API's in-app Swagger UI tab for human review, focusing a request id if included. source: saved (default) or draft. Available in Observer. Images may require human review. Never sends a request.",
    swaggerTarget,
    false,
  ],
  [
    "Swagger UI",
    "validate_swagger",
    "Check API publication without exporting. Use saved or draft, OpenAPI 3.1.0 or 3.2.0, severity error, warning or suggestion and includeDismissed to review hidden findings.",
    swaggerTarget + " format severity includeDismissed",
    false,
  ],
  [
    "Swagger UI",
    "dismiss_swagger_finding",
    "Only on explicit user request, dismiss or restore one saved Swagger warning or suggestion for this account. Pass id, version and key from validate_swagger, dismiss and requestedByUser=true.",
    "id! version! key! dismiss! requestedByUser! format",
    true,
  ],
  [
    "Interchange",
    "preview_import",
    "Parse supplied sources [{name,content}] locally, including a .wsdl file and accompanying XSD files for SOAP collections. Detect the TGAM Native JSON version automatically. Review issues. Use choices by incoming ID, e.g. {mode: keep|replace|merge|copy|skip}. For merge, set fields by returned path to local or incoming. Matching is relative to parent. Set options.mergeSpec=true to match Swagger/OpenAPI operationIds. WSDL always creates items.",
    "sources! choices activate parent options",
    false,
  ],
  [
    "Interchange",
    "export_definitions",
    "Export selected item IDs or the workspace. TGAM Native JSON always uses the current version. Other formats include Postman Collection 2.1, Requestly Collection 1.1.0 or 1.0.0, Postman Environment, Requestly Environment, Requestly 1.1.0 Environment, Postman Globals, Requestly Globals, OpenAPI 3.2.0, OpenAPI 3.1.0 or Swagger UI ZIP. Set options.externalIds=true to export unprefixed external record IDs. Set options.translate=true for script translation. Use options.scriptChoices by returned script key with action Translate, As written, Comment out or Omit and optional replacement code.",
    "ids format yaml options",
    false,
  ],
  [
    "Discovery",
    "read_page",
    "Read more text from a bounded result using its page ID and character offset.",
    "page! offset!",
    false,
  ],
] as const;
export const controls: Record<string, string> = {
  create: "Create definitions",
  update: "Update definitions",
  move: "Move and reorder",
  duplicate: "Duplicate",
  delete: "Delete definitions",
  scripts: "Edit scripts",
  documentation: "Edit Markdown and publication",
  examples: "Edit examples and schemas",
  variables: "Edit shared variables",
  run_scripts: "Execute scripts",
  use_files: "Send bound files",
  generate_files: "Supply temporary attachments",
  use_oauth: "Send with OAuth",
  use_overrides: "Use personal overrides",
  import: "Apply imports",
};
export const tools = list.map(([group, name, description, fields, write]) => {
  const required: string[] = [];
  const properties: Args = {};
  for (const token of (
    (name === "list_workspaces" || group === "Account" ? "" : "workspace! ") +
    fields
  )
    .trim()
    .split(" ")
    .filter(Boolean)) {
    const k = token.replace(/!$/, "");
    if (k !== token) required.push(k);
    if (k === "applicationLanguage" || k === "scriptingLanguage") {
      properties[k] = { type: "string", enum: languageChoices[k] };
      continue;
    }
    properties[k] = [
      "offset",
      "limit",
      "timeout",
      "version",
      "revision",
    ].includes(k)
      ? { type: "integer", minimum: 0 }
      : [
            "dismiss",
            "requestedByUser",
            "includeDismissed",
            "yaml",
            "activate",
            "skipScripts",
            "background",
          ].includes(k)
        ? { type: "boolean" }
        : ["patch", "choices", "options"].includes(k)
          ? { type: "object" }
          : ["attachments", "changes", "sources", "ids", "areas"].includes(k)
            ? {
                type: "array",
                items: {
                  type: k === "ids" || k === "areas" ? "string" : "object",
                },
              }
            : k === "environment"
              ? { type: ["string", "null"] }
              : { type: "string" };
  }
  return {
    group,
    name,
    write,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: !write && name !== "open_swagger_preview",
      openWorldHint: name === "send_request" || name === "oauth_grant",
      destructiveHint: write,
    },
  };
});
export function defaults(): Access {
  return {
    enabled: false,
    mode: "Assisted",
    scope: "All",
    selected: [],
    methods: [...tools.map((t) => t.name), ...Object.keys(controls)],
    visibility: "Masked content",
    restricted: false,
    origins: [],
    calls: 0,
    http: 0,
    retention: 1000,
  };
}
export function permitted(a: Access, name: string) {
  const tool = tools.find((t) => t.name === name);
  return (
    !!tool &&
    a.enabled &&
    a.methods.includes(name) &&
    (!tool.write || a.mode !== "Observer")
  );
}
export function allowed(a: Access, w: string) {
  return (
    a.scope === "All" || (a.scope === "Selected" && a.selected.includes(w))
  );
}
export function object(v: unknown): Args {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw Error("Object required.");
  return v as Args;
}
export function validateArgs(a: Access, name: string, args: Args) {
  const schema = tools.find((t) => t.name === name)?.inputSchema;
  if (!schema || !permitted(a, name)) throw Error("Method not authorized.");
  if (name === "dismiss_swagger_finding" && args.requestedByUser !== true)
    throw Error("Explicit user request required.");
  if (!validTree(args)) throw Error("Invalid input.");
  if (name === "set_language_preferences" && !Object.keys(args).length)
    throw Error("Choose at least one language preference.");
  for (const key of schema.required)
    if (!Object.hasOwn(args, key)) throw Error("Required: " + key);
  for (const [k, v] of Object.entries(args)) {
    if (!Object.hasOwn(schema.properties, k))
      throw Error("Invalid argument: " + k);
    const { type, enum: values } = object(schema.properties[k]);
    if (Array.isArray(values) && !values.includes(v))
      throw Error("Unsupported language.");
    if (
      k === "environment"
        ? v !== null && typeof v !== "string"
        : type === "array"
          ? !Array.isArray(v)
          : type === "integer"
            ? !Number.isSafeInteger(v) || Number(v) < 0
            : type === "object"
              ? !v || Array.isArray(v) || typeof v !== "object"
              : typeof v !== type
    )
      throw Error("Invalid argument: " + k);
  }
}
export function need(access: Access, name: string) {
  if (!access.methods.includes(name))
    throw Error("Permission required: " + name);
}
export const masked = "[TGAM masked]";
function merge(x: unknown, y: unknown): unknown {
  if (typeof y === "string" && y.includes(masked))
    throw Error("Omit masked values or supply a replacement.");
  if (Array.isArray(y)) return y.map((v) => merge(undefined, v));
  if (!y || typeof y !== "object") return y;
  const o: Args =
    x && typeof x === "object" && !Array.isArray(x) ? { ...object(x) } : {};
  for (const [k, v] of Object.entries(y)) o[k] = merge(o[k], v);
  return o;
}
export function patch<T extends Unit | Item>(item: T, changes: unknown): T {
  if (changes === undefined) return item;
  if (validTree(changes) && Object.hasOwn(object(changes), "swagger")) {
    const { swagger, ...other } = object(changes);
    if (
      !["collection", "folder", "request", "workspace"].includes(item.kind) ||
      (other.settings !== undefined &&
        Object.hasOwn(object(other.settings), "book"))
    )
      throw Error(
        "Use Swagger fields on a documentation item without settings.book.",
      );
    const next = patch(item, other);
    if (next.settings.protocol === "SOAP" || next.request.mode === "SOAP")
      throw Error("Swagger UI requires a REST collection.");
    const book = editSwagger(next.settings.book, merge(undefined, swagger));
    return { ...next, settings: { ...next.settings, book } };
  }
  if (
    !validTree(changes) ||
    Object.keys(object(changes)).some(
      (k) =>
        ![
          "name",
          "description",
          "settings",
          "request",
          ...(item.kind === "oauth" ? ["oauth"] : []),
        ].includes(k),
    )
  )
    throw Error(
      "Patch name, description, settings or request. Use move for parent changes.",
    );
  const next = merge(item, changes) as T;
  if (
    typeof next.name !== "string" ||
    typeof next.description !== "string" ||
    !Object.hasOwn(next.settings, "auth") ||
    typeof next.request !== "object" ||
    !Array.isArray(next.settings.variables) ||
    !Array.isArray(next.settings.headers) ||
    !Array.isArray(next.request.params)
  )
    throw Error("Incomplete item structure.");
  return next;
}
export function fields(
  a: Access,
  old: Item | Unit | undefined,
  item: Item | Unit,
) {
  const before = old?.settings,
    after = item.settings;
  if (
    !equal(before?.scripts, after.scripts) ||
    !equal(before?.libraries, after.libraries) ||
    !equal(before?.datasets, after.datasets)
  )
    need(a, "scripts");
  if (!equal(before?.variables ?? [], after.variables)) {
    need(a, "variables");
    if (
      !equal(
        before?.variables.filter((v) => v.secure) ?? [],
        after.variables.filter((v) => v.secure),
      )
    )
      throw Error("Use the secure variable tools.");
  }
  if (
    !equal(before?.book?.docs, after.book?.docs) ||
    !equal(before?.book?.assets, after.book?.assets) ||
    !equal(before?.book?.publish, after.book?.publish) ||
    item.description !== (old?.description ?? "")
  )
    need(a, "documentation");
  if (
    !equal(before?.book?.examples, after.book?.examples) ||
    !equal(before?.book?.schemas, after.book?.schemas)
  )
    need(a, "examples");
}
export function checkPlan(a: Access, s: Snapshot, p: ImportPlan) {
  for (const item of p.changes) {
    const old = s.items.find((i) => i.id === item.id);
    need(a, old ? "update" : "create");
    if (old && (item.parent !== old.parent || item.position !== old.position))
      need(a, "move");
    fields(a, old, item);
  }
  if (p.remove.length) need(a, "delete");
}
export function batch(a: Access, s: Snapshot, args: Args): ImportPlan {
  if (s.version !== args.version)
    throw Error("Workspace changed. Refresh before editing.");
  if (
    !Array.isArray(args.changes) ||
    !args.changes.length ||
    args.changes.length > 500
  )
    throw Error("Supply 1–500 changes.");
  const aliases = new Map<string, string>(),
    items = new Map(s.items.map((i) => [i.id, i]));
  const resolve = (s: unknown) =>
    typeof s === "string" ? (aliases.get(s) ?? s) : null;
  for (const change of args.changes) {
    const c = object(change);
    const op = String(c.op);
    if (!["create", "duplicate", "move", "update", "delete"].includes(op))
      throw Error("Unknown operation.");
    need(a, op);
    const old = items.get(String(c.id));
    if (op !== "create" && (!old || old.revision !== c.revision))
      throw Error("Item changed or missing. Read the current revision.");
    if (op === "delete" && old) {
      const gone = new Set([old.id]);
      for (let i = 0; i < 34; i++)
        for (const entry of items.values())
          if (entry.parent && gone.has(entry.parent)) gone.add(entry.id);
      for (const id of gone) items.delete(id);
      continue;
    }
    const kind = op === "create" ? String(c.kind) : (old?.kind ?? "");
    if (
      op === "create" &&
      !["request", "collection", "folder", "environment", "oauth"].includes(
        kind,
      )
    )
      throw Error("Unknown definition kind.");
    if (op === "duplicate" && kind !== "request")
      throw Error("Duplicate requires a request.");
    const fresh = op === "create" || op === "duplicate";
    const src =
      op === "create"
        ? {
            ...newItem((kind === "oauth" ? "environment" : kind) as Kind),
            kind: kind as Unit["kind"],
            position: 0,
            ...(kind === "oauth" ? { oauth: blankOAuth() } : {}),
          }
        : old;
    if (!src) throw Error("Unknown item.");
    const item = patch(structuredClone(src), c.patch);
    if (fresh) {
      item.id = crypto.randomUUID();
      item.revision = 0;
      if (typeof c.alias === "string") aliases.set("$" + c.alias, item.id);
    }
    if (fresh || op === "move") {
      if (c.parent !== undefined) item.parent = resolve(c.parent);
      const siblings = [...items.values()]
        .filter(
          (i) =>
            i.id !== item.id &&
            i.parent === item.parent &&
            i.kind !== "workspace" &&
            i.kind !== "oauth",
        )
        .sort((a, b) => a.position - b.position);
      item.position = (siblings.at(-1)?.position ?? -1) + 1;
      if (c.before) {
        const index = siblings.findIndex((i) => i.id === resolve(c.before));
        if (index < 0) throw Error("Missing sibling.");
        siblings.splice(index, 0, item);
        siblings.forEach((i, position) => items.set(i.id, { ...i, position }));
        item.position = index;
      }
    }
    items.set(item.id, item);
  }
  const changes = [...items.values()].filter(
    (i) =>
      !equal(
        i,
        s.items.find((x) => x.id === i.id),
      ),
  );
  const plan = {
    changes,
    version: s.version,
    label: "MCP changes",

    remove: s.items.filter((i) => !items.has(i.id)).map((i) => i.id),
  };
  checkPlan(a, s, plan);
  return plan;
}
