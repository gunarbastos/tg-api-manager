import {
  operations,
  defaultPermissions,
  type Operation,
  type Permissions,
  type WorkspaceRole,
} from "../../../common/api/workspaces.js";
import { retainReferences } from "../../../common/api/import-data.js";
import { validDatasets, validLibraries } from "../../../common/api/scripts.js";
import { randomUUID } from "node:crypto";
import { pack, unpack, prepareVariables } from "./vault.js";
import { validPayload } from "../../../common/api/payload.js";
import { validTree } from "../../../common/api/interchange.js";
import type { PoolClient } from "pg";
import {
  isSoap,
  messageFields,
  validMethod,
  validTransport,
  newItem,
  bodyModes,
  authModes,
  lineage,
  type Field,
  type Item,
  type Entry,
  type Library,
  type Move,
} from "../../../common/api/rest.js";
export class Problem extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export function unavailable(): never {
  throw new Problem("Item unavailable.", 404);
}
export function conflict(): never {
  throw new Problem("This item changed. Reload or save a copy.", 409);
}
export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function isText(s: unknown, max = 8192): s is string {
  return (
    typeof s === "string" &&
    s.length <= max &&
    !s.includes("\0") &&
    s.isWellFormed()
  );
}
export function validRows(rows: (Field | null)[]) {
  return (
    Array.isArray(rows) &&
    rows.length <= 500 &&
    rows.every(
      (r) =>
        r &&
        isText(r.key, 256) &&
        isText(r.value, 65536) &&
        isText(r.description, 1000) &&
        typeof r.enabled === "boolean" &&
        (r.suppress === undefined || typeof r.suppress === "boolean") &&
        (r.bare === undefined || typeof r.bare === "boolean") &&
        (r.raw === undefined || isText(r.raw, 65536)),
    )
  );
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
import { validPicture } from "../../../common/api/images.js";
function validBook(b: unknown) {
  if (!record(b) || !validTree(b)) return false;
  const text = (v: unknown) => isText(v, 1048576);
  for (const [key, value] of Object.entries(b)) {
    if (key === "assets") {
      if (
        !record(value) ||
        Object.keys(value).length > 64 ||
        Object.values(value).reduce<number>(
          (n, v) =>
            n + (record(v) && typeof v.data === "string" ? v.data.length : 0),
          0,
        ) > 16777216 ||
        !Object.entries(value).every(([path, img]) => validPicture(path, img))
      )
        return false;
    } else if (key === "wsdl") {
      if (
        !record(value) ||
        !Object.entries(value).every(([k, v]) =>
          k === "included" || k === "tryIt"
            ? typeof v === "boolean"
            : k === "version"
              ? v === "1.1" || v === "1.2"
              : [
                  "service",
                  "namespace",
                  "description",
                  "port",
                  "binding",
                  "endpoint",
                  "operation",
                  "action",
                  "authentication",
                  "input",
                  "output",
                  "faults",
                  "schemas",
                ].includes(k) && text(v),
        )
      )
        return false;
    } else if (key === "publish") {
      if (!record(value)) return false;
      for (const [k, v] of Object.entries(value)) {
        if (k === "params") {
          if (
            !Array.isArray(v) ||
            !validRows(v as Field[]) ||
            !v.every(
              (p: unknown) =>
                record(p) &&
                typeof p.required === "boolean" &&
                isText(p.type) &&
                isText(p.location) &&
                (p.schema === undefined || text(p.schema)),
            )
          )
            return false;
        } else if (
          ["included", "deprecated", "tryIt"].includes(k)
            ? typeof v !== "boolean"
            : !text(v)
        )
          return false;
      }
    } else if (key === "foreign") {
      if (
        !record(value) ||
        !Object.values(value).every(
          (p) => record(p) && text(p.format) && text(p.source),
        )
      )
        return false;
    } else if (key === "examples" || key === "schemas") {
      if (!Array.isArray(value) || value.length > 1000) return false;
      const ids = new Set<string>();
      for (const e of value as unknown[]) {
        if (
          !record(e) ||
          !isText(e.id) ||
          !e.id ||
          ids.has(e.id) ||
          !isText(e.name)
        )
          return false;
        ids.add(e.id);
        if (key === "schemas") {
          if (!text(e.source)) return false;
          continue;
        }
        if (
          !text(e.description) ||
          !isText(e.publication) ||
          !["None", "Full", "Request Only", "Response Only"].includes(
            e.publication,
          )
        )
          return false;
        for (const v of [e.input, e.publicInput, e.output, e.publicOutput])
          if (
            v !== undefined &&
            (!record(v) ||
              !Array.isArray(v.headers) ||
              !validRows(v.headers as Field[]))
          )
            return false;
        for (const v of [e.input, e.publicInput])
          if (v !== undefined) {
            if (!record(v) || !record(v.request)) return false;
            validate({
              ...newItem("request", null, "Example"),
              request: v.request as unknown as Item["request"],
            });
          }
        for (const v of [e.output, e.publicOutput])
          if (
            v !== undefined &&
            (!record(v) ||
              !Number.isInteger(v.status) ||
              !text(v.reason) ||
              (v.bytes !== undefined &&
                (!Number.isSafeInteger(v.bytes) || Number(v.bytes) < 0)) ||
              (v.hex !== undefined &&
                (!isText(v.hex, 8192) ||
                  !/^(?:[a-f0-9]{2})*$/i.test(v.hex.replace(/\s/g, "")))) ||
              !text(v.body))
          )
            return false;
      }
    } else if (!text(value)) return false;
  }
  return true;
}

function validContract(c: unknown) {
  if (!record(c) || "baseline" in c) return false;
  return (
    ["operation", "service", "port", "binding", "style", "documentation"].every(
      (k) => isText(c[k], 32768),
    ) &&
    [c.policies, c.schemas].every(
      (v) =>
        Array.isArray(v) &&
        v.length <= 128 &&
        v.every((x) => isText(x, 1048576)),
    ) &&
    JSON.stringify(c).length <= 2097152
  );
}
export function validate(
  item:
    | (Omit<Item, "settings" | "request"> & {
        settings?: Partial<Item["settings"]>;
        request?: Item["request"];
      })
    | null,
  send = false,
) {
  if (
    !item ||
    !["workspace", "environment", "collection", "folder", "request"].includes(
      item.kind,
    ) ||
    !isText(item.id, 36) ||
    (item.id !== "" && !uuid.test(item.id)) ||
    !Number.isInteger(item.revision) ||
    !(
      item.parent === null ||
      (isText(item.parent, 36) && uuid.test(item.parent))
    )
  )
    throw new Problem("Invalid item.");
  if (!isText(item.name, 150) || (!send && !item.name.trim()))
    throw new Problem("Enter a name of up to 150 characters.");
  if (!isText(item.description, 4000))
    throw new Problem("Use up to 4,000 characters for the description.");
  const { settings: s, request: d } = item;
  if (s?.book !== undefined && !validBook(s.book))
    throw new Problem("Invalid documentation, examples or schema.");
  if (
    s?.protocol !== undefined &&
    (!Object.is(s.protocol, "SOAP") ||
      !["folder", "collection"].includes(item.kind))
  )
    throw new Problem("Invalid collection protocol.");
  if (
    s?.soapVersion !== undefined &&
    (!s.protocol || !["1.1", "1.2"].includes(s.soapVersion))
  )
    throw new Problem("Invalid SOAP version.");
  if (s?.book?.wsdl && !s.protocol && d?.mode !== "SOAP")
    throw new Problem("WSDL Web requires a SOAP collection.");
  if ((s?.protocol || d?.mode === "SOAP") && s?.book?.publish)
    throw new Problem("Swagger UI requires a REST collection.");
  const security = s?.messageSecurity;
  if (
    security !== undefined &&
    (!record(security) ||
      !["Enabled", "None"].includes(security.mode) ||
      Object.entries(security).some(([k, v]) =>
        k === "mode"
          ? false
          : ["digest", "timestamp"].includes(k)
            ? typeof v !== "boolean"
            : !messageFields.some((field) => field === k) || !isText(v, 65536),
      ))
  )
    throw new Problem("Invalid message security.");
  const a = s?.auth;
  if (
    !s ||
    (s.decompress !== undefined && typeof s.decompress !== "boolean") ||
    !s.variables ||
    !validRows(s.variables) ||
    !s.headers ||
    !validRows(s.headers) ||
    !a ||
    !authModes.includes(a.mode) ||
    !isText(a.key) ||
    !isText(a.value, 65536) ||
    typeof a.query !== "boolean"
  )
    throw new Problem("Invalid headers, authorization or variables.");
  if (
    !d ||
    !validTransport(d.transport) ||
    !validMethod(d.method) ||
    !bodyModes.includes(d.mode) ||
    (d.mode === "SOAP" && !d.soap) ||
    (d.soap !== undefined &&
      (!record(d.soap) ||
        !["1.1", "1.2"].includes(d.soap.version) ||
        !isText(d.soap.action, 32768) ||
        [d.soap.addressing, d.soap.mtom].some(
          (v) => v !== undefined && typeof v !== "boolean",
        ) ||
        (d.soap.attachments !== undefined &&
          (!Array.isArray(d.soap.attachments) ||
            d.soap.attachments.length > 64 ||
            d.soap.attachments.some(
              (a) =>
                !record(a) ||
                !isText(a.id, 256) ||
                !isText(a.type, 256) ||
                !isText(a.data, 2097152),
            ) ||
            JSON.stringify(d.soap.attachments).length > 4194304)) ||
        (d.soap.contract !== undefined && !validContract(d.soap.contract)) ||
        Object.keys(d.soap).some(
          (k) =>
            ![
              "version",
              "action",
              "contract",
              "addressing",
              "attachments",
              "mtom",
            ].includes(k),
        ))) ||
    !isText(d.base, 32768) ||
    !isText(d.fragment, 32768) ||
    !validRows(d.params) ||
    (d.paths !== undefined && !validRows(d.paths)) ||
    !validRows(d.form) ||
    (d.stripComments !== undefined && typeof d.stripComments !== "boolean") ||
    !validPayload(d, validRows) ||
    !isText(d.body, 1048576)
  )
    throw new Problem("Invalid request definition or body too large.");
  if (
    s.variables.some((v) => !v.key.trim() || v.key.trim() !== v.key) ||
    new Set(s.variables.map((v) => v.key)).size !== s.variables.length
  )
    throw new Problem(
      "Use distinct, nonempty variable names without surrounding spaces.",
    );
  if (
    (item.kind === "workspace" || item.kind === "environment") &&
    (s.headers.length || a.mode !== "Inherit")
  )
    throw new Problem("Only variables are supported at this level.");
  if (
    s.model !== undefined &&
    (item.kind !== "environment" || typeof s.model !== "boolean")
  )
    throw new Problem("Invalid Model environment.");
  if (
    s.routing !== undefined &&
    (Object.is(s.routing, null) ||
      typeof s.routing !== "object" ||
      Array.isArray(s.routing) ||
      Object.entries(s.routing).some(
        ([k, v]) =>
          !["proxy", "certificate"].includes(k) || !isText(v, 128) || !v.trim(),
      ))
  )
    throw new Problem("Invalid routing profile.");
  if (!validDatasets(item.kind, s.datasets))
    throw new Problem(
      "Invalid dataset. Use a unique name and a JSON array of up to 1048576 characters.",
    );
  if (!validLibraries(item.kind, s.libraries))
    throw new Problem("Invalid script library.");
  if (s.scripts !== undefined) {
    if (
      Object.is(s.scripts, null) ||
      typeof s.scripts !== "object" ||
      Array.isArray(s.scripts) ||
      item.kind === "environment"
    )
      throw new Problem("Invalid script location.");
    for (const [phase, hook] of Object.entries(s.scripts)) {
      if (
        !["pre", "post", "transmit"].includes(phase) ||
        Object.is(hook, null) ||
        !isText(hook.code, 131072) ||
        typeof hook.enabled !== "boolean" ||
        Object.is(hook.inheritance, null) ||
        typeof hook.inheritance !== "object" ||
        Array.isArray(hook.inheritance) ||
        Object.entries(hook.inheritance).some(
          ([id, v]) => !uuid.test(id) || typeof v !== "boolean",
        )
      )
        throw new Problem(
          "Invalid script. Limit each phase to 131072 characters.",
        );
    }
  }
  if (
    a.mode === "OAuth 2.0" &&
    (a.value ||
      a.query ||
      (!uuid.test(a.key) && !(send && !a.key)) ||
      Object.keys(a).some(
        (k) => !["mode", "key", "value", "query"].includes(k),
      ))
  )
    throw new Problem("Choose an OAuth configuration.");
  for (const policy of [s, ...s.variables]) {
    if (policy.familiar === undefined && policy.destinationList === undefined)
      continue;
    if (
      (policy === s
        ? !["collection", "folder"].includes(item.kind)
        : !("secure" in policy && policy.secure)) ||
      (policy.destinationList !== undefined
        ? typeof policy.destinationList !== "string" ||
          !uuid.test(policy.destinationList) ||
          policy.familiar !== undefined
        : !Array.isArray(policy.familiar) ||
          policy.familiar.length > 100 ||
          policy.familiar.some((v) => !isText(v, 2048)))
    )
      throw new Problem("Invalid familiar destinations.");
  }
  if (s.headers.some((h) => !h.key.trim() || h.key.trim() !== h.key))
    throw new Problem("Enter a header name without surrounding spaces.");
}
interface Access {
  role: WorkspaceRole;
  secure: Operation[];
  permissions: Permissions;
  owner: boolean;
  version: number;
}
export async function access(
  db: PoolClient,
  workspace: string,
  user: string,
  write: boolean,
) {
  if (!uuid.test(workspace)) unavailable();
  const {
    rows: [a],
  } = await db.query<Access>(
    `SELECT w.owner_id=m.user_id AS owner,w.rest_version AS version,CASE WHEN w.owner_id=m.user_id THEN 'owner' ELSE m.role END AS role,w.secure_permissions as permissions
 FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id
 WHERE w.id=$1 AND m.user_id=$2 ${write ? "FOR UPDATE OF w,m" : "FOR SHARE OF w,m"}`,
    [workspace, user],
  );
  if (!a) unavailable();
  a.permissions = { ...defaultPermissions, ...a.permissions };
  a.secure = a.role === "owner" ? [...operations] : a.permissions[a.role];
  return a;
}
const columns = "id,parent,kind,name,description,revision";
export async function entries(
  db: PoolClient,
  w: string,
  execution?: {
    master: Buffer;
    parent: string | null;
    environment: string | null;
  },
) {
  const rows = (
    await db.query<Entry>(
      `SELECT ${columns},method,
       COALESCE(settings #>> '{auth,mode}'='OAuth 2.0' AND settings #>> '{auth,key}'<>'',false) AS "oauthBound",
       (SELECT json_agg(json_build_object('id',e->>'id','name',e->>'name',
         'status',e#>'{output,status}','hasInput',e ? 'input')) FROM jsonb_array_elements(settings#>'{book,examples}') e) AS "exampleNames",
       CASE WHEN kind='request' THEN $2::jsonb || CASE WHEN mode='SOAP' THEN '{"protocol":"SOAP"}'::jsonb ELSE '{}'::jsonb END ELSE settings #- '{book,assets}' END AS settings
       FROM rest_items WHERE workspace_id=$1 ORDER BY position,id`,
      [w, newItem("request").settings],
    )
  ).rows;
  const active = new Set<string | null>();
  if (execution) {
    active.add(w);
    active.add(execution.environment);
    let parent = execution.parent;
    while (parent && !active.has(parent)) {
      active.add(parent);
      parent = rows.find((e) => e.id === parent)?.parent ?? null;
    }
  }
  for (const e of rows)
    e.settings.variables = unpack(
      e.settings.variables,
      w,
      e.id,
      active.has(e.id) ? execution?.master : undefined,
    );
  return rows;
}
export async function detail(
  db: PoolClient,
  w: string,
  id: string,
  master?: Buffer,
) {
  if (!uuid.test(id)) unavailable();
  const {
    rows: [row],
  } = await db.query<Item>(
    `SELECT ${columns},settings,(json_build_object('method',method,'base',base,'params',params,'fragment',fragment,'mode',mode,'body',body,'form',form,'paths',path_values)::jsonb || CASE WHEN payload IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('payload',payload) END || CASE WHEN strip_comments IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('stripComments',strip_comments) END || CASE WHEN soap IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('soap',soap) END || CASE WHEN transport IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('transport',transport) END) AS request FROM rest_items WHERE workspace_id=$1 AND id=$2`,
    [w, id],
  );
  if (!row) unavailable();
  row.settings.variables = unpack(row.settings.variables, w, row.id, master);
  return row;
}
export async function library(
  db: PoolClient,
  w: string,
  user: string,
  version: number,
): Promise<Library> {
  const personal = await db.query<Library["personal"][number]>(
    "SELECT id,key,environment,revision FROM personal_values WHERE workspace_id=$1 AND user_id=$2 ORDER BY key",
    [w, user],
  );
  const oauth = (
    await db.query<{ data: import("../../../common/api/oauth.js").OAuth }>(
      `SELECT definition || jsonb_build_object('id',id,'name',name,'revision',revision) AS data FROM oauth_configurations WHERE workspace_id=$1 ORDER BY lower(name)`,
      [w],
    )
  ).rows;
  return {
    entries: await entries(db, w),
    workspaceName:
      (
        await db.query<{ name: string }>(
          "SELECT name FROM workspaces WHERE id=$1",
          [w],
        )
      ).rows[0]?.name ?? "Workspace",
    personal: personal.rows,
    version,
    oauth: oauth.map((row) => row.data),
  };
}
function height(tree: Entry[], id: string): number {
  return tree
    .filter((e) => e.parent === id && e.kind === "folder")
    .reduce((h, e) => Math.max(h, 1 + height(tree, e.id)), 1);
}
function destination(tree: Entry[], item: Item | Entry, parent: string | null) {
  if (item.kind === "environment" && parent === null) return;
  if (["collection", "workspace"].includes(item.kind)) {
    if (parent !== null) throw new Problem("Invalid destination.");
    return;
  }
  if (!parent) throw new Problem("Select a collection or folder.");
  if (
    !tree.some(
      (e) => e.id === parent && ["collection", "folder"].includes(e.kind),
    )
  )
    unavailable();
  const path = lineage(tree, parent);
  if (
    item.kind !== "environment" &&
    path[0] &&
    isSoap(path[0]) !== isSoap(item)
  )
    throw new Problem("Select a collection with the same protocol.");
  if (path.some((e) => e.id === item.id))
    throw new Problem("Cannot move a folder into itself.");
  if (item.kind === "folder" && path.length - 1 + height(tree, item.id) > 32)
    throw new Problem("Folders can nest up to 32 levels.");
}
export async function save(
  db: PoolClient,
  w: string,
  user: string,
  item: Item,
  master?: Buffer,
  automated = false,
  hidden = false,
) {
  validate(item);
  if (item.personal)
    throw new Problem("Publish personal environments explicitly.");
  if (
    item.settings.auth.mode === "OAuth 2.0" &&
    !(
      await db.query(
        "SELECT 1 FROM oauth_configurations WHERE workspace_id=$1 AND id=$2",
        [w, item.settings.auth.key],
      )
    ).rowCount
  )
    unavailable();
  const tree = await entries(db, w);
  const old = tree.find((e) => e.id === item.id);
  if (item.id && !old) unavailable();
  if (old && old.revision !== item.revision) conflict();
  if ((old && old.kind !== item.kind) || (!old && item.kind === "workspace"))
    throw new Problem("Invalid item type.");
  if (old && isSoap(old) !== isSoap(item))
    throw new Problem("Cannot change the saved protocol.");
  if (old && item.kind === "request") {
    // The tree omits request settings. Read only the legacy reference fields.
    const existing = await db.query<{ book: Item["settings"]["book"] | null }>(
      "SELECT settings->'book' AS book FROM rest_items WHERE workspace_id=$1 AND id=$2 AND settings->'book' ?| ARRAY['foreign','originalBody','unsupportedBody','unsupportedAuth']",
      [w, old.id],
    );
    const book = existing.rows[0]?.book;
    retainReferences(
      item.settings,
      book ? { ...item.settings, book } : undefined,
    );
  } else retainReferences(item.settings, old?.settings);
  destination(tree, item, item.parent);
  const siblings = tree.filter((e) => e.parent === item.parent);
  const pos = old && item.parent === old.parent ? null : siblings.length;
  const id = old?.id ?? randomUUID();
  const previous =
    old && item.kind === "request" ? await detail(db, w, id) : old;
  if (automated || hidden) {
    const secured = previous?.settings.variables.filter((v) => v.secure) ?? [];
    const incoming = item.settings.variables.filter((v) => v.secure);
    if (
      automated &&
      (incoming.length !== secured.length ||
        secured.some(
          (v) =>
            !incoming.some(
              (x) =>
                x.key === v.key &&
                x.secureId === v.secureId &&
                x.value === "" &&
                x.hasValue === v.hasValue,
            ),
        ))
    )
      throw new Problem("Use the secure variable tools.");
    if (secured.length) {
      const current = await detail(db, w, id, master);
      item.settings.variables = item.settings.variables.map((v) =>
        v.secure && (automated || v.hasValue !== undefined)
          ? (current.settings.variables.find(
              (x) => x.secureId === v.secureId,
            ) ?? conflict())
          : v,
      );
    }
  }
  await prepareVariables(db, w, master, item, previous, tree);
  const d = item.request;
  const fields = [
    w,
    item.parent,
    item.name.trim(),
    item.description,
    {
      ...item.settings,
      variables: pack(item.settings.variables, w, id, master),
    },
    d.method,
    d.base,
    d.fragment,
    JSON.stringify(d.params),
    d.mode,
    d.body,
    JSON.stringify(d.form),
    pos,
    JSON.stringify(d.paths ?? []),
    d.payload ?? null,
    d.stripComments ?? null,
    d.soap ?? null,
    d.transport ?? null,
  ];
  const {
    rows: [row],
  } = old
    ? await db.query<{ id: string }>(
        `UPDATE rest_items SET parent=$2,name=$3,description=$4,settings=$5,method=$6,base=$7,fragment=$8,params=$9,mode=$10,body=$11,form=$12,position=COALESCE($13,position),path_values=$14,payload=$15,strip_comments=$16,soap=$17,transport=$18,revision=revision+1 WHERE workspace_id=$1 AND id=$19 RETURNING id`,
        [...fields, item.id],
      )
    : await db.query<{ id: string }>(
        `INSERT INTO rest_items(workspace_id,parent,name,description,settings,method,base,fragment,params,mode,body,form,position,path_values,payload,strip_comments,soap,transport,creator,kind,id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
        [...fields, user, item.kind, id],
      );
  if (!row) unavailable();
  if (old && old.parent !== item.parent) {
    if (item.kind === "environment" || item.kind === "folder")
      await clearUnavailableChoices(db, w);
    await reorder(
      db,
      w,
      tree.filter((e) => e.parent === old.parent && e.id !== old.id),
    );
  }
  return detail(db, w, row.id, automated || hidden ? undefined : master);
}
// A moved folder can invalidate descendant choices. Clear them permanently
// so moving back later cannot silently reactivate a previously selected API.
export async function clearUnavailableChoices(db: PoolClient, w: string) {
  await db.query(
    `WITH RECURSIVE ancestors(scope,id) AS (
    SELECT DISTINCT scope,scope FROM environment_choices
      WHERE workspace_id=$1 AND environment IS NOT NULL
    UNION ALL
    SELECT a.scope,i.parent FROM ancestors a
      JOIN rest_items i ON i.workspace_id=$1 AND i.id=a.id
      WHERE i.parent IS NOT NULL
  )
  UPDATE environment_choices c SET environment=NULL FROM (
    SELECT id,coalesce(parent,workspace_id) AS scope FROM rest_items WHERE workspace_id=$1 AND kind='environment'
    UNION ALL
    SELECT id,scope FROM personal_environments WHERE workspace_id=$1
  ) e WHERE c.workspace_id=$1 AND c.environment=e.id
    AND (e.scope IS NULL
      OR e.scope<>$1 AND NOT EXISTS (SELECT 1 FROM ancestors a WHERE a.scope=c.scope AND a.id=e.scope))`,
    [w],
  );
}
async function reorder(db: PoolClient, w: string, items: Entry[]) {
  await db.query(
    `UPDATE rest_items i SET position=r.n-1 FROM unnest($2::uuid[]) WITH ORDINALITY AS r(id,n) WHERE i.workspace_id=$1 AND i.id=r.id AND i.position<>r.n-1`,
    [w, items.map((e) => e.id)],
  );
}
export async function move(
  db: PoolClient,
  w: string,
  id: string,
  m: Move | null,
  access: Access,
) {
  if (m?.version !== access.version) conflict();
  const tree = await entries(db, w),
    old = tree.find((e) => e.id === id);
  if (!old || old.kind === "workspace") unavailable();
  destination(tree, old, m.parent);
  const siblings = tree.filter((e) => e.parent === m.parent && e.id !== id);
  const index =
    m.before === null
      ? siblings.length
      : siblings.findIndex(
          (e) =>
            e.id === m.before &&
            (old.kind !== "collection" || e.kind === "collection"),
        );
  if (index < 0) throw new Problem("Invalid position.");
  siblings.splice(index, 0, old);
  await db.query(
    "UPDATE rest_items SET parent=$3,revision=revision+1 WHERE workspace_id=$1 AND id=$2",
    [w, id, m.parent],
  );
  if (old.parent !== m.parent) {
    if (old.kind === "environment" || old.kind === "folder")
      await clearUnavailableChoices(db, w);
    await reorder(
      db,
      w,
      tree.filter((e) => e.parent === old.parent && e.id !== id),
    );
  }
  await reorder(db, w, siblings);
}
// Capture the original path before a cascading delete or temporary import rename.
// A surviving folder moved by an import keeps its own UUID and assignments.
export async function unassign(db: PoolClient, w: string, ids: string[]) {
  if (!ids.length) return;
  await db.query(
    `WITH RECURSIVE paths(id,parent,path) AS (
      SELECT id,parent,name FROM rest_items WHERE workspace_id=$1 AND id=ANY($2::uuid[])
      UNION ALL SELECT p.id,i.parent,i.name || ' / ' || p.path FROM paths p
        JOIN rest_items i ON i.workspace_id=$1 AND i.id=p.parent
    ) UPDATE personal_environments e SET scope=NULL,former_path=p.path,revision=e.revision+1
      FROM paths p WHERE e.workspace_id=$1 AND e.scope=p.id AND p.parent IS NULL`,
    [w, ids],
  );
  await clearUnavailableChoices(db, w);
}
export async function remove(
  db: PoolClient,
  w: string,
  id: string,
  version: number,
  access: Access,
) {
  if (version !== access.version) conflict();
  const tree = await entries(db, w),
    old = tree.find((e) => e.id === id);
  if (!old || old.kind === "workspace") unavailable();
  if (
    !access.owner &&
    (old.kind === "collection" || tree.some((e) => e.parent === id))
  )
    throw new Problem(
      "Only the owner can delete collections and nonempty folders.",
      403,
    );
  if (old.kind === "folder" || old.kind === "collection") {
    const ids = new Set([old.id]);
    for (const parent of ids)
      for (const e of tree)
        if (e.parent === parent && e.kind === "folder") ids.add(e.id);
    await unassign(db, w, [...ids]);
  }
  await db.query("DELETE FROM rest_items WHERE workspace_id=$1 AND id=$2", [
    w,
    id,
  ]);
  await reorder(
    db,
    w,
    tree.filter((e) => e.parent === old.parent && e.id !== id),
  );
}
