import {
  normalizeItem,
  retainReferences,
} from "../../../common/api/import-data.js";
import { isSoap } from "../../../common/api/rest.js";
import { personalDetail, savePersonal } from "./personal-environments.js";
import {
  associated,
  openPersonal,
  sealPersonal,
  storeValue,
} from "./personal.js";
import type {
  ExchangeRequest,
  ExportValues,
} from "../../../common/api/interchange.js";
import { pack, prepareVariables, unpack } from "./vault.js";
import type { PoolClient } from "pg";
import type { OAuth } from "../../../common/api/oauth.js";
import { newItem, type Item } from "../../../common/api/rest.js";
import {
  validTree,
  type Snapshot,
  type Unit,
  type ImportPlan,
} from "../../../common/api/interchange.js";
import {
  clearUnavailableChoices,
  unassign,
  Problem,
  validate,
  uuid,
  conflict,
  isText,
} from "./library.js";
import { configure } from "./oauth-config.js";

interface Context {
  db: PoolClient;
  w: string;
  user: string;
  rights: { version: number; owner: boolean; secure?: string[] };
}
export async function snapshot(
  { db, w, rights }: Context,
  internal = false,
): Promise<Snapshot> {
  const rows = await db.query<Unit>(
    `SELECT id,parent,name,kind,description,revision,settings,position,external_id AS "externalId",
 (json_build_object('base',base,'paths',path_values,'method',method,'params',params,'fragment',fragment,'mode',mode,'body',body,'form',form)::jsonb || CASE WHEN payload IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('payload',payload) END || CASE WHEN strip_comments IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('stripComments',strip_comments) END || CASE WHEN soap IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('soap',soap) END || CASE WHEN transport IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('transport',transport) END) AS request FROM rest_items WHERE workspace_id=$1 ORDER BY position,id`,
    [w],
  );
  if (!internal)
    for (const item of rows.rows)
      item.settings.variables = unpack(item.settings.variables, w, item.id);
  const configs = await db.query<{ o: OAuth }>(
    `SELECT definition || jsonb_build_object('id',id,'revision',revision,'name',name) AS o FROM oauth_configurations WHERE workspace_id=$1 ORDER BY id`,
    [w],
  );
  return {
    version: rights.version,
    items: [
      ...rows.rows,
      ...configs.rows.map(({ o }): Unit => ({
        ...newItem("environment", null, o.name),
        id: o.id,
        revision: o.revision,
        kind: "oauth",
        position: 0,
        oauth: o,
      })),
    ],
  };
}
export async function exportValues(
  c: Context,
  master: Buffer,
  r: ExchangeRequest | null,
): Promise<ExportValues> {
  if (
    !r ||
    !Array.isArray(r.ids) ||
    r.ids.length > 10000 ||
    r.ids.some((id) => typeof id !== "string" || !uuid.test(id)) ||
    typeof r.secure !== "boolean" ||
    typeof r.overrides !== "boolean"
  )
    invalid("Invalid export selection.");
  if (r.version !== c.rights.version) conflict();
  const ids = new Set(r.ids);
  const variables: ExportValues["variables"] = [];
  const { db, w, user } = c;
  const shared = await db.query<Pick<Unit, "id" | "settings">>(
    "SELECT id,settings FROM rest_items WHERE workspace_id=$1 AND id=ANY($2::uuid[])",
    [w, r.ids],
  );
  for (const item of shared.rows) {
    ids.delete(item.id);
    if (!r.secure) continue;
    if (
      !(c.rights.secure?.includes("export") ?? c.rights.owner) &&
      item.settings.variables.some((v) => v.secure)
    )
      throw new Problem("Your role cannot export shared Secure values.", 403);
    variables.push({
      id: item.id,
      rows: unpack(item.settings.variables, w, item.id, master),
    });
  }
  for (const id of ids) {
    const env = await personalDetail(c, master, id);
    if (!env) throw new Problem("Environment unavailable.", 404);
    variables.push({
      id,
      rows: env.settings.variables.map((v) =>
        v.secure && !r.secure ? { ...v, value: "" } : v,
      ),
    });
  }
  const overrides: ExportValues["overrides"] = [];
  if (r.overrides) {
    const result = await db.query<{
      environment: string | null;
      key: string;
      sealed: Buffer;
    }>(
      "SELECT environment,key,sealed FROM personal_values WHERE workspace_id=$1 AND user_id=$2 AND (environment IS NULL OR environment=ANY($3::uuid[]))",
      [w, user, r.ids],
    );
    for (const { environment, key, sealed } of result.rows)
      overrides.push({
        environment,
        key,
        value: openPersonal(
          master,
          associated(w, user, environment, key),
          sealed,
        ),
      });
  }
  return { variables, overrides };
}
function invalid(message: string): never {
  throw new Problem(message);
}
async function write(
  c: Context,
  old: Snapshot,
  plan: ImportPlan,
  master: Buffer,
  undo = false,
) {
  const { db, w, user, rights } = c;
  const { changes, remove } = plan;
  const edits = Map.groupBy(plan.variableEdits ?? [], (v) => v.id);
  const prior = new Map(old.items.map((i) => [i.id, i]));
  const next = new Map(prior);
  const affected = new Set([...changes.map((i) => i.id), ...remove]);
  if (affected.size !== changes.length + remove.length)
    invalid("Duplicate import targets.");
  for (const id of remove) {
    const prev = prior.get(id);
    if (!prev || prev.kind === "workspace") invalid("Invalid removal.");
    if (
      !undo &&
      !rights.owner &&
      (prev.kind === "collection" || old.items.some((i) => i.parent === id))
    )
      throw new Problem("Owner permission required to delete this item.", 403);
    next.delete(id);
  }
  for (const i of changes) {
    const prev = prior.get(i.id);
    if (
      "personal" in i ||
      !uuid.test(i.id) ||
      i.id !== i.id.toLowerCase() ||
      !Number.isSafeInteger(i.position) ||
      i.position < 0 ||
      i.position > 2147483646 ||
      ![
        "workspace",
        "collection",
        "folder",
        "request",
        "environment",
        "oauth",
      ].includes(i.kind) ||
      (prev && prev.kind !== i.kind) ||
      (i.kind === "workspace" && i.id !== w)
    )
      invalid("Invalid import target.");
    if (!undo && (prev?.revision ?? 0) !== i.revision) conflict();
    if (i.kind !== "oauth") {
      if (
        i.externalId !== undefined &&
        (!isText(i.externalId, 4096) ||
          !/^(?:tgam|postman|requestly|openapi|swagger)-[\s\S]*\S/.test(
            i.externalId,
          ))
      )
        invalid("Invalid external ID.");
      validate(i as Item);
      normalizeItem(i, undo);
      if (!undo) retainReferences(i.settings, prev?.settings);
    }
    if (prev && isSoap(prev) !== isSoap(i))
      invalid("Cannot change the saved protocol.");
    if (!undo && i.kind !== "oauth") {
      const previous = prev?.settings.variables ?? [];
      const decisions = new Map(edits.get(i.id)?.map((e) => [e.key, e]));
      const rows = i.settings.variables;
      if (
        rows.some((v) => "sealed" in v) ||
        previous.some(
          (old) => old.secure && !rows.some((v) => v.key === old.key),
        )
      )
        invalid("Invalid Secure variable.");
      for (const row of rows) {
        const old = previous.find((v) => v.key === row.key);
        const change = decisions.get(row.key);
        if (change) {
          if (
            typeof change.secure !== "boolean" ||
            (change.value !== undefined && !isText(change.value, 65536))
          )
            invalid("Invalid variable choice.");
          row.value =
            change.value ??
            (old ? unpack([old], w, i.id, master)[0]?.value : "") ??
            "";
          row.secure = change.secure;
          if (old?.secureId) row.secureId = old.secureId;
          else delete row.secureId;
          delete row.hasValue;
          delete row.raw;
        } else if (row.secure || old?.secure) {
          if (
            !row.secure ||
            row.value !== "" ||
            !old?.secure ||
            row.secureId !== old.secureId
          )
            invalid("Review secure variables before import.");
          Object.assign(row, unpack([old], w, i.id, master)[0]);
          delete row.hasValue;
        } else if (row.secureId) invalid("Invalid variable identity.");
      }
      await prepareVariables(db, w, master, i as Item, prev);
      validate(i as Item);
      i.settings.variables = pack(rows, w, i.id, master);
    }
    next.set(i.id, i);
  }
  for (const i of next.values()) {
    if (i.kind === "oauth") continue;
    if (
      i.kind !== "environment" &&
      (i.kind === "folder" || i.kind === "request") !== !!i.parent
    )
      invalid("Missing or invalid destination for " + i.name);
    let id = i.parent,
      depth = i.kind === "folder" ? 1 : 0;
    while (id) {
      const p = next.get(id);
      if (!p || !(p.kind === "collection" || p.kind === "folder"))
        invalid("Include or relocate the parent of " + i.name);
      if (p.kind === "folder" && ++depth > 32)
        invalid("Folder cycle or more than 32 levels for " + i.name);
      if (i.kind !== "environment" && isSoap(i) !== isSoap(p))
        invalid("Select a collection with the same protocol.");
      id = p.parent;
    }
    const a = i.settings.auth;
    if (a.mode === "OAuth 2.0" && next.get(a.key)?.kind !== "oauth")
      invalid("Resolve OAuth for " + i.name);
  }
  await unassign(db, w, remove);
  // Release unique names for swaps. Temporary names never leave this transaction.
  await db.query(
    "UPDATE rest_items SET name=gen_random_uuid()::text WHERE workspace_id=$1 AND id=ANY($2::uuid[]) AND kind<>'request'",
    [w, [...affected]],
  );
  await db.query(
    "UPDATE oauth_configurations SET name=gen_random_uuid()::text WHERE workspace_id=$1 AND id=ANY($2::uuid[])",
    [w, [...affected]],
  );
  for (const i of changes)
    if (i.kind === "oauth") {
      if (!i.oauth) invalid("Missing OAuth configuration.");
      const prev = prior.get(i.id);
      await configure(
        db,
        w,
        {
          ...i.oauth,
          name: i.name,
          id: prev?.id ?? "",
          revision: prev?.revision ?? 0,
        },
        false,
        i.id,
      );
    }
  const items = changes.filter((i) => i.kind !== "oauth");
  // One statement keeps sibling order and permits child-before-parent files.
  if (items.length) {
    const result = await db.query(
      `INSERT INTO rest_items(workspace_id,id,parent,kind,name,description,creator,revision,position,settings,method,base,fragment,params,mode,body,form,path_values,payload,strip_comments,soap,transport,external_id)
 SELECT $1,x.id,x.parent,x.kind,btrim(x.name),x.description,$2,$4,x.position,x.settings,x.request->>'method',x.request->>'base',x.request->>'fragment',x.request->'params',x.request->>'mode',x.request->>'body',x.request->'form',coalesce(x.request->'paths','[]'::jsonb),x.request->'payload',(x.request->>'stripComments')::boolean,x.request->'soap',x.request->'transport',x."externalId"
 FROM jsonb_to_recordset($3) AS x(id uuid,parent uuid,kind text,name text,description text,position integer,settings jsonb,request jsonb,"externalId" text)
 ON CONFLICT(id) DO UPDATE SET name=excluded.name,parent=excluded.parent,description=excluded.description,position=excluded.position,settings=excluded.settings,method=excluded.method,base=excluded.base,fragment=excluded.fragment,params=excluded.params,mode=excluded.mode,body=excluded.body,form=excluded.form,path_values=excluded.path_values,payload=excluded.payload,strip_comments=excluded.strip_comments,soap=excluded.soap,transport=excluded.transport,revision=rest_items.revision+1
 WHERE rest_items.workspace_id=$1`,
      [w, user, JSON.stringify(items), rights.version + 1],
    );
    if (result.rowCount !== items.length) conflict();
    if (
      items.some((i) => prior.has(i.id) && prior.get(i.id)?.parent !== i.parent)
    )
      await clearUnavailableChoices(db, w);
  }
  // Never cascade an import deletion into a collaborator's credentials.
  if (remove.length) {
    const privateRows = await db.query(
      `SELECT 1 FROM personal_values WHERE workspace_id=$1 AND environment=ANY($2::uuid[]) UNION ALL SELECT 1 FROM oauth_private WHERE workspace_id=$1 AND (environment=ANY($2::uuid[]) OR configuration=ANY($2::uuid[])) UNION ALL SELECT 1 FROM personal_tls WHERE workspace_id=$1 AND item_id=ANY($2::uuid[]) LIMIT 1`,
      [w, remove],
    );
    if (privateRows.rowCount)
      invalid("Cannot delete an item with personal settings through import.");
    await db.query(
      "DELETE FROM rest_items WHERE workspace_id=$1 AND id=ANY($2::uuid[])",
      [w, remove],
    );
    await db.query(
      "DELETE FROM oauth_configurations WHERE workspace_id=$1 AND id=ANY($2::uuid[])",
      [w, remove],
    );
  }
}
interface Reverse extends ImportPlan {
  created?: string[];
  personal?: {
    key: string;
    environment: string | null;
    revision: number;
    prior: string | null;
  }[];
}
function undoKey(c: Context, version: number) {
  return Buffer.from(JSON.stringify(["exchange", c.w, version]));
}
export async function applyImport(
  c: Context,
  plan: ImportPlan | null,
  master: Buffer,
) {
  if (!plan || plan.version !== c.rights.version) conflict();
  if (
    !validTree(plan) ||
    !isText(plan.label, 200) ||
    !Array.isArray(plan.changes) ||
    !Array.isArray(plan.remove) ||
    !plan.changes.every((i: unknown) => !!i && typeof i === "object") ||
    !plan.remove.every((id) => typeof id === "string" && uuid.test(id)) ||
    ![
      plan.variableEdits ?? [],
      plan.overrides ?? [],
      plan.privateEnvironments ?? [],
    ].every(
      (a) =>
        Array.isArray(a) &&
        a.every((x: unknown) => !!x && typeof x === "object"),
    ) ||
    !(
      plan.changes.length ||
      plan.remove.length ||
      plan.overrides?.length ||
      plan.privateEnvironments?.length
    ) ||
    plan.changes.length + plan.remove.length > 10000
  )
    invalid("Invalid import plan.");
  const previous = await snapshot(c, true);
  const ids = new Set([...plan.changes.map((i) => i.id), ...plan.remove]);
  const reverse: Reverse = {
    version: previous.version,
    label: plan.label,
    changes: previous.items.filter((i) => ids.has(i.id)),
    remove: plan.changes
      .filter((i) => !previous.items.some((b) => b.id === i.id))
      .map((i) => i.id),
  };
  await write(c, previous, plan, master);
  const privateIds = new Map<string, string>();
  for (const env of plan.privateEnvironments ?? []) {
    if (!env.personal || env.kind !== "environment" || !uuid.test(env.id))
      invalid("Invalid private environment.");
    const saved = await savePersonal(c, master, {
      ...env,
      kind: "environment",
      id: "",
      revision: 0,
    });
    if (!saved) conflict();
    privateIds.set(env.id, saved.id);
    (reverse.created ??= []).push(saved.id);
  }
  for (const entry of plan.overrides ?? []) {
    const environment =
      entry.environment === null
        ? null
        : (privateIds.get(entry.environment) ?? entry.environment);
    if (environment !== null && !uuid.test(environment))
      invalid("Invalid override.");
    const old = await c.db.query<{ sealed: Buffer }>(
      "SELECT sealed FROM personal_values WHERE workspace_id=$1 AND user_id=$2 AND environment IS NOT DISTINCT FROM $3 AND key=$4",
      [c.w, c.user, environment, entry.key],
    );
    await storeValue(c.db, master, c.w, c.user, { ...entry, environment });
    (reverse.personal ??= []).push({
      environment,
      key: entry.key,
      revision: entry.revision + 1,
      prior: old.rows[0]?.sealed.toString("base64") ?? null,
    });
  }
  await c.db.query(
    "INSERT INTO import_log(workspace_id,actor,label,version,snapshot) VALUES($1,$2,$3,$4,$5)",
    [
      c.w,
      c.user,
      plan.label,
      previous.version + 1,
      {
        version: 2,
        encrypted: sealPersonal(
          master,
          undoKey(c, previous.version + 1),
          JSON.stringify(reverse),
        ).toString("base64"),
      },
    ],
  );
  await c.db.query(
    "UPDATE import_log SET snapshot=NULL WHERE workspace_id=$1 AND version<$2",
    [c.w, previous.version + 1],
  );
  return { version: previous.version + 1 };
}
export async function undoImport(c: Context, id: string, master: Buffer) {
  if (!uuid.test(id)) invalid("Invalid import record.");
  const {
    rows: [log],
  } = await c.db.query<{
    snapshot: Reverse | { encrypted: string };
    actor: string;
  }>(
    "SELECT snapshot,actor FROM import_log WHERE workspace_id=$1 AND id=$2 AND version=$3 AND NOT undone",
    [c.w, id, c.rights.version],
  );
  if (!log?.snapshot)
    throw new Problem(
      "Workspace changed since import. Undo would overwrite later changes.",
      409,
    );
  if (!c.rights.owner && log.actor !== c.user)
    throw new Problem("Only the importer or workspace owner can undo.", 403);
  const reverse =
    "encrypted" in log.snapshot
      ? (JSON.parse(
          openPersonal(
            master,
            undoKey(c, c.rights.version),
            Buffer.from(log.snapshot.encrypted, "base64"),
          ),
        ) as Reverse)
      : log.snapshot;
  if (
    (reverse.personal?.length || reverse.created?.length) &&
    log.actor !== c.user
  )
    throw new Problem("Only the importer can undo personal changes.", 403);
  for (const v of reverse.personal ?? []) {
    const where =
      " WHERE workspace_id=$1 AND user_id=$2 AND environment IS NOT DISTINCT FROM $3 AND key=$4 AND revision=$5";
    const params = [c.w, c.user, v.environment, v.key, v.revision];
    const deleted =
      v.prior === null
        ? await c.db.query("DELETE FROM personal_values" + where, params)
        : await c.db.query(
            "UPDATE personal_values SET sealed=$6,revision=revision+1" + where,
            [...params, Buffer.from(v.prior, "base64")],
          );
    if (!deleted.rowCount) conflict();
  }
  for (const id of reverse.created ?? []) {
    if (
      !(
        await c.db.query(
          "DELETE FROM personal_environments WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND revision=1",
          [c.w, c.user, id],
        )
      ).rowCount
    )
      conflict();
  }
  await write(c, await snapshot(c, true), reverse, master, true);
  await c.db.query(
    "UPDATE import_log SET undone=true,snapshot=NULL WHERE id=$1",
    [id],
  );
  return { undone: true };
}

// Undo is encrypted with the installation key, available only after provision.
// Migrate once, under row locks, without retaining historical merge data.
export async function upgradeImportUndo(db: PoolClient, master: Buffer) {
  const logs = await db.query<{
    id: string;
    workspace_id: string;
    version: number;
    snapshot: Reverse | { encrypted: string };
  }>(
    "SELECT id,workspace_id,version,snapshot FROM import_log WHERE snapshot IS NOT NULL AND (snapshot->>'version' IS DISTINCT FROM '2' OR NOT (snapshot ? 'encrypted')) FOR UPDATE",
  );
  for (const log of logs.rows) {
    const key = Buffer.from(
      JSON.stringify(["exchange", log.workspace_id, log.version]),
    );
    const old = log.snapshot;
    const reverse =
      "encrypted" in old
        ? (JSON.parse(
            openPersonal(master, key, Buffer.from(old.encrypted, "base64")),
          ) as Reverse)
        : old;
    Reflect.deleteProperty(reverse, "links");
    Reflect.deleteProperty(reverse, "unlink");
    for (const item of reverse.changes) normalizeItem(item, true);
    await db.query("UPDATE import_log SET snapshot=$1 WHERE id=$2", [
      {
        version: 2,
        encrypted: sealPersonal(master, key, JSON.stringify(reverse)).toString(
          "base64",
        ),
      },
      log.id,
    ]);
  }
}
