import { prepareVariables } from "./vault.js";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  newItem,
  field,
  type Item,
  type Entry,
  type Field,
  type Library,
} from "../../../common/api/rest.js";
import type {
  PersonalRef,
  PersonalEnvironmentSelection,
  ReassignEnvironments,
  PublishEnvironment,
} from "../../../common/api/environments.js";
import {
  Problem,
  uuid,
  validate,
  save,
  unavailable,
  conflict,
  clearUnavailableChoices,
} from "./library.js";
import { sealPersonal, openPersonal } from "./personal.js";

type Context = { db: PoolClient; w: string; user: string };
interface Definition extends PersonalRef {
  name: string;
  scope: string | null;
  formerPath: string | null;
  sealed: Buffer;
}
const columns = 'id,name,scope,revision,former_path AS "formerPath",sealed';
function aad(c: Context, id: string) {
  return Buffer.from(JSON.stringify(["personal-environment", c.w, c.user, id]));
}
function decode(c: Context, master: Buffer, r: Definition): Item {
  const { description, variables } = JSON.parse(
    openPersonal(master, aad(c, r.id), r.sealed),
  ) as { description: string; variables: Field[] };
  const item = newItem("environment", r.scope === c.w ? null : r.scope, r.name);
  item.settings.variables = variables;
  return {
    ...item,
    personal: true,
    description,
    id: r.id,
    revision: r.revision,
  };
}
export async function personalStamp({ db, w, user }: Context) {
  const result = await db.query<{ stamp: string }>(
    "SELECT md5(coalesce(string_agg(id::text || ':' || revision::text, ',' ORDER BY id),'')) AS stamp FROM personal_environments WHERE workspace_id=$1 AND user_id=$2",
    [w, user],
  );
  return result.rows[0]?.stamp;
}
export async function addPersonal(
  c: Context,
  master: Buffer,
  library: Library,
) {
  const { rows } = await c.db.query<Definition>(
    `SELECT ${columns} FROM personal_environments WHERE workspace_id=$1 AND user_id=$2 ORDER BY lower(name),id`,
    [c.w, c.user],
  );
  library.unassigned = [];
  for (const row of rows) {
    if (row.scope === null) {
      library.unassigned.push({
        id: row.id,
        name: row.name,
        formerPath: row.formerPath ?? "",
        revision: row.revision,
      });
      continue;
    }
    // The shared script runtime and completion UI only need key metadata.
    const item = decode(c, master, row);
    item.settings.variables = item.settings.variables.map((v) => ({
      ...field(v.key),
      enabled: v.enabled,
      ...(v.secure ? { secure: true } : {}),
    }));
    library.entries.push({
      id: item.id,
      name: item.name,
      kind: "environment",
      personal: true,
      method: "GET",
      parent: item.parent,
      revision: item.revision,
      description: "",
      settings: item.settings,
    });
  }
}
export async function personalDetail(c: Context, master: Buffer, id: string) {
  if (!uuid.test(id)) unavailable();
  const {
    rows: [r],
  } = await c.db.query<Definition>(
    `SELECT ${columns} FROM personal_environments WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND scope IS NOT NULL`,
    [c.w, c.user, id],
  );
  return r ? decode(c, master, r) : undefined;
}
export async function appendSelected(
  c: Context,
  master: Buffer,
  tree: Entry[],
  id: string | null,
) {
  if (!id || tree.some((e) => e.id === id)) return;
  const item = await personalDetail(c, master, id);
  if (item) tree.push({ ...item, method: "GET" });
}
async function destination({ db, w }: Context, scope: string) {
  if (
    !uuid.test(scope) ||
    !(
      await db.query(
        "SELECT 1 FROM rest_items WHERE workspace_id=$1 AND id=$2 AND kind IN ('workspace','collection','folder')",
        [w, scope],
      )
    ).rowCount
  )
    unavailable();
}
export async function savePersonal(c: Context, master: Buffer, item: Item) {
  validate(item);
  if (item.kind !== "environment" || item.personal !== true)
    throw new Problem("Expected a personal environment.");
  const scope = item.parent ?? c.w;
  await destination(c, scope);
  const id = item.id.toLowerCase() || randomUUID();
  await prepareVariables(
    c.db,
    c.w,
    master,
    item,
    item.id ? await personalDetail(c, master, id) : undefined,
  );
  const sealed = sealPersonal(
    master,
    aad(c, id),
    JSON.stringify({
      description: item.description,
      variables: item.settings.variables,
    }),
  );
  const params = [c.w, c.user, id, scope, item.name.trim(), sealed];
  if (item.id) {
    const res = await c.db.query(
      "UPDATE personal_environments SET scope=$4,name=$5,sealed=$6,revision=revision+1,former_path=NULL WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND revision=$7 AND scope IS NOT NULL",
      [...params, item.revision],
    );
    if (!res.rowCount) conflict();
    await clearUnavailableChoices(c.db, c.w);
  } else {
    if (item.revision !== 0) conflict();
    await c.db.query(
      "INSERT INTO personal_environments(workspace_id,user_id,id,scope,name,sealed) VALUES($1,$2,$3,$4,$5,$6)",
      params,
    );
  }
  return personalDetail(c, master, id);
}
export async function removePersonal(
  { db, w, user }: Context,
  ref: PersonalRef,
) {
  if (!uuid.test(ref.id) || !Number.isInteger(ref.revision)) unavailable();
  const res = await db.query(
    "DELETE FROM personal_environments WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND revision=$4",
    [w, user, ref.id, ref.revision],
  );
  if (!res.rowCount) conflict();
}
export async function publish(
  c: Context,
  master: Buffer,
  input: PublishEnvironment | null,
) {
  if (
    !input ||
    typeof input.keep !== "boolean" ||
    !Array.isArray(input.include) ||
    !input.include.every((k) => typeof k === "string")
  )
    throw new Problem("Review the values to publish.");
  if (
    !input.name ||
    typeof input.name !== "string" ||
    !(input.parent === null || typeof input.parent === "string")
  )
    throw new Problem("Choose a name and location.");
  const source = await personalDetail(c, master, input.id);
  if (!source) unavailable();
  if (input.revision !== source.revision) conflict();
  const item = newItem("environment", input.parent, input.name);
  const keys = new Set(input.include);
  // Allowlist the published fields. No descriptions, overrides, raw representations or saved grants are copied.
  item.settings.variables = source.settings.variables.map((v) => ({
    ...field(v.key, keys.has(v.key) ? v.value : ""),
    enabled: v.enabled,
    ...(v.secure ? { secure: true } : {}),
  }));
  const result = await save(c.db, c.w, c.user, item, master);
  if (!input.keep) await removePersonal(c, input);
  return result;
}
function validateSelection(
  input: PersonalEnvironmentSelection | null,
): asserts input is PersonalEnvironmentSelection {
  if (
    !input ||
    !Array.isArray(input.items) ||
    !input.items.length ||
    input.items.some(
      (i) =>
        Object.is(i, null) ||
        typeof i.id !== "string" ||
        !uuid.test(i.id) ||
        !Number.isInteger(i.revision) ||
        i.revision < -2147483648 ||
        i.revision > 2147483647,
    )
  )
    throw new Problem("Select personal environments.");
}
export async function deleteUnassigned(
  { db, w, user }: Context,
  input: PersonalEnvironmentSelection | null,
) {
  validateSelection(input);
  const deleted = await db.query(
    `DELETE FROM personal_environments e
    USING jsonb_to_recordset($3) AS r(id uuid,revision int)
    WHERE e.workspace_id=$1 AND e.user_id=$2 AND e.scope IS NULL
    AND e.id=r.id AND e.revision=r.revision`,
    [w, user, JSON.stringify(input.items)],
  );
  if (deleted.rowCount !== input.items.length) conflict();
}
export async function reassign(c: Context, input: ReassignEnvironments | null) {
  validateSelection(input);
  if (input.scope !== null) await destination(c, input.scope);
  const updated = await c.db.query<PersonalRef>(
    `UPDATE personal_environments e SET scope=$3,revision=e.revision+1
    FROM jsonb_to_recordset($4) AS r(id uuid,revision int)
    WHERE e.workspace_id=$1 AND e.user_id=$2 AND e.id=r.id AND e.revision=r.revision
    AND e.former_path IS NOT NULL AND (e.scope IS NULL) <> ($3::uuid IS NULL)
    RETURNING e.id,e.revision`,
    [c.w, c.user, input.scope, JSON.stringify(input.items)],
  );
  if (updated.rowCount !== input.items.length) conflict();
  if (input.scope === null) await clearUnavailableChoices(c.db, c.w);
  return updated.rows;
}
