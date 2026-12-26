import { unpack } from "./vault.js";
import type { PoolClient } from "pg";
import type { OAuth } from "../../../common/api/oauth.js";
import { newItem, type Item } from "../../../common/api/rest.js";
import {
  validTree,
  type Snapshot,
  type Unit,
  type ImportPlan,
  type Link,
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
  rights: { version: number; owner: boolean };
}
export async function snapshot(
  { db, w, rights }: Context,
  internal = false,
): Promise<Snapshot> {
  const rows = await db.query<Unit>(
    `SELECT id,parent,name,kind,description,revision,settings,position,
 (json_build_object('base',base,'paths',path_values,'method',method,'params',params,'fragment',fragment,'mode',mode,'body',body,'form',form)::jsonb || CASE WHEN payload IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('payload',payload) END || CASE WHEN strip_comments IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('stripComments',strip_comments) END) AS request FROM rest_items WHERE workspace_id=$1 ORDER BY position,id`,
    [w],
  );
  if (!internal)
    for (const item of rows.rows)
      item.settings.variables = unpack(item.settings.variables, w, item.id);
  const configs = await db.query<{ o: OAuth }>(
    `SELECT definition || jsonb_build_object('id',id,'revision',revision,'name',name) AS o FROM oauth_configurations WHERE workspace_id=$1 ORDER BY id`,
    [w],
  );
  const { rows: links } = await db.query<Link>(
    "SELECT id,uid,source,base FROM import_links WHERE workspace_id=$1",
    [w],
  );
  return {
    version: rights.version,
    links,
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
function invalid(message: string): never {
  throw new Problem(message);
}
async function write(
  c: Context,
  old: Snapshot,
  plan: ImportPlan,
  undo = false,
) {
  const { db, w, user, rights } = c;
  const { changes, remove, links } = plan;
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
    if (i.kind !== "oauth") validate(i as Item);
    if (!undo && i.kind !== "oauth") {
      // Interchange receives placeholders. Carry protected values through
      // unrelated edits without accepting ciphertext or a downgrade.
      const protectedRows =
        prev?.settings.variables.filter((v) => v.secure) ?? [];
      const variables = i.settings.variables;
      if (
        variables.some(
          (v) =>
            "sealed" in v ||
            (v.secure &&
              (v.value !== "" ||
                !protectedRows.some(
                  (old) => old.secureId === v.secureId && old.key === v.key,
                ))),
        ) ||
        protectedRows.some(
          (old) =>
            !variables.some(
              (v) =>
                v.secure && v.secureId === old.secureId && v.key === old.key,
            ),
        )
      )
        invalid("Edit secure variables in the variable editor.");
      i.settings.variables = variables.map((v) =>
        v.secure
          ? (protectedRows.find((old) => old.secureId === v.secureId) ??
            conflict())
          : v,
      );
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
      `INSERT INTO rest_items(workspace_id,id,parent,kind,name,description,creator,revision,position,settings,method,base,fragment,params,mode,body,form,path_values,payload,strip_comments)
 SELECT $1,x.id,x.parent,x.kind,btrim(x.name),x.description,$2,$4,x.position,x.settings,x.request->>'method',x.request->>'base',x.request->>'fragment',x.request->'params',x.request->>'mode',x.request->>'body',x.request->'form',coalesce(x.request->'paths','[]'::jsonb),x.request->'payload',(x.request->>'stripComments')::boolean
 FROM jsonb_to_recordset($3) AS x(id uuid,parent uuid,kind text,name text,description text,position integer,settings jsonb,request jsonb)
 ON CONFLICT(id) DO UPDATE SET name=excluded.name,parent=excluded.parent,description=excluded.description,position=excluded.position,settings=excluded.settings,method=excluded.method,base=excluded.base,fragment=excluded.fragment,params=excluded.params,mode=excluded.mode,body=excluded.body,form=excluded.form,path_values=excluded.path_values,payload=excluded.payload,strip_comments=excluded.strip_comments,revision=rest_items.revision+1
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
  for (const l of links) {
    if (
      !undo &&
      l.base?.settings.variables.some(
        (v) => v.secure && (v.value || "sealed" in v),
      )
    )
      invalid("Cannot import secure values.");
    if (
      !uuid.test(l.id) ||
      !isText(l.uid, 1024) ||
      !l.uid ||
      !isText(l.source, 1024) ||
      (!next.has(l.id) &&
        !prior.has(l.id) &&
        !old.links.some((b) => b.id === l.id)) ||
      (l.base && l.base.id !== l.id)
    )
      invalid("Invalid import association.");
  }
  if (links.length)
    await db.query(
      `INSERT INTO import_links(workspace_id,id,uid,source,base)
 SELECT $1,x.* FROM jsonb_to_recordset($2) AS x(id uuid,uid text,source text,base jsonb)
 ON CONFLICT(workspace_id,id) DO UPDATE SET base=excluded.base,source=excluded.source,uid=excluded.uid`,
      [w, JSON.stringify(links)],
    );
}
export async function applyImport(c: Context, plan: ImportPlan | null) {
  if (!plan || plan.version !== c.rights.version) conflict();
  if (
    !validTree(plan) ||
    !isText(plan.label, 200) ||
    !Array.isArray(plan.links) ||
    !Array.isArray(plan.changes) ||
    !Array.isArray(plan.remove) ||
    !plan.changes.every((i: unknown) => !!i && typeof i === "object") ||
    !plan.links.every((l: unknown) => !!l && typeof l === "object") ||
    !plan.remove.every((id) => typeof id === "string" && uuid.test(id)) ||
    !(plan.changes.length || plan.remove.length || plan.links.length) ||
    plan.changes.length + plan.remove.length > 10000 ||
    plan.links.length > 10000
  )
    invalid("Invalid import plan.");
  const previous = await snapshot(c, true);
  const ids = new Set([...plan.changes.map((i) => i.id), ...plan.remove]);
  const touched = new Set(plan.links.map((l) => l.id));
  const reverse = {
    changes: previous.items.filter((i) => ids.has(i.id)),
    remove: plan.changes
      .filter((i) => !previous.items.some((b) => b.id === i.id))
      .map((i) => i.id),
    links: previous.links.filter((l) => touched.has(l.id)),
    unlink: [...touched],
  };
  await write(c, previous, plan);
  await c.db.query(
    "INSERT INTO import_log(workspace_id,actor,label,version,snapshot) VALUES($1,$2,$3,$4,$5)",
    [c.w, c.user, plan.label, previous.version + 1, reverse],
  );
  await c.db.query(
    "UPDATE import_log SET snapshot=NULL WHERE workspace_id=$1 AND version<$2",
    [c.w, previous.version + 1],
  );
  return { version: previous.version + 1 };
}
export async function undoImport(c: Context, id: string) {
  if (!uuid.test(id)) invalid("Invalid import record.");
  const {
    rows: [log],
  } = await c.db.query<{
    snapshot: ImportPlan & { unlink: string[] };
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
  await c.db.query(
    "DELETE FROM import_links WHERE workspace_id=$1 AND id=ANY($2::uuid[])",
    [c.w, log.snapshot.unlink],
  );
  await write(c, await snapshot(c, true), log.snapshot, true);
  await c.db.query(
    "UPDATE import_log SET undone=true,snapshot=NULL WHERE id=$1",
    [id],
  );
  return { undone: true };
}
