import {
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PoolClient } from "pg";
import { field } from "../../../common/api/rest.js";
import { Problem, conflict, isText, unavailable, uuid } from "./library.js";

export async function loadMaster(directory: string, db: PoolClient) {
  const key = await loadKey(directory, db);
  const fingerprint = createHash("sha256").update(key).digest("hex");
  await db.query(
    "INSERT INTO tgam_metadata(key,value) VALUES('master_digest',$1) ON CONFLICT DO NOTHING",
    [fingerprint],
  );
  if (
    !(
      await db.query(
        "SELECT 1 FROM tgam_metadata WHERE key='master_digest' AND value=$1",
        [fingerprint],
      )
    ).rowCount
  )
    throw Error(
      "Personal key mismatch. Restore the original key with its database.",
    );
  return key;
}
async function loadKey(directory: string, db: PoolClient) {
  const path = join(directory, "personal.key");
  try {
    const key = await readFile(path);
    if (key.length !== 32) throw new Error("Invalid personal key");
    return key;
  } catch (err) {
    if (!(err instanceof Error && "code" in err && err.code === "ENOENT"))
      throw err;
    if (
      (
        await db.query(
          "SELECT 1 FROM tgam_metadata WHERE key='master_digest' UNION ALL SELECT 1 FROM personal_values UNION ALL SELECT 1 FROM personal_environments UNION ALL SELECT 1 FROM oauth_private UNION ALL SELECT 1 FROM users WHERE factor IS NOT NULL UNION ALL SELECT 1 FROM providers LIMIT 1",
        )
      ).rowCount
    )
      throw new Error("Restore the personal key before starting TGAM.");
    const key = randomBytes(32);
    await writeFile(path, key, { mode: 0o600, flag: "wx" });
    return key;
  }
}
interface Personal {
  key: string;
  environment: string | null;
  value: string;
  revision: number;
}
export function associated(
  w: string,
  user: string,
  env: string | null,
  key: string,
) {
  return Buffer.from(
    JSON.stringify([w, user, env?.toLowerCase() ?? null, key]),
  );
}
export async function storeValue(
  db: PoolClient,
  master: Buffer,
  w: string,
  user: string,
  input: Personal | null,
) {
  if (
    !input ||
    !isText(input.key, 256) ||
    !input.key ||
    input.key.trim() !== input.key ||
    !isText(input.value, 65536) ||
    !Number.isInteger(input.revision) ||
    input.revision < 0 ||
    input.revision > 2147483647
  )
    throw new Problem("Enter a personal variable name and value.");
  const { key, environment: env, value, revision } = input;
  if (
    env !== null &&
    (!isText(env, 36) ||
      !uuid.test(env) ||
      !(
        await db.query(
          "SELECT 1 FROM rest_items WHERE workspace_id=$1 AND id=$2 AND kind='environment' UNION ALL SELECT 1 FROM personal_environments WHERE workspace_id=$1 AND id=$2 AND user_id=$3 AND scope IS NOT NULL",
          [w, env, user],
        )
      ).rowCount)
  )
    unavailable();
  const sealed = sealPersonal(master, associated(w, user, env, key), value);
  const params = [w, user, env, key, sealed];
  const result =
    revision === 0
      ? await db.query(
          "INSERT INTO personal_values(workspace_id,user_id,environment,key,sealed) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
          params,
        )
      : await db.query(
          "UPDATE personal_values SET sealed=$5,revision=revision+1 WHERE workspace_id=$1 AND user_id=$2 AND environment IS NOT DISTINCT FROM $3 AND key=$4 AND revision=$6",
          [...params, revision],
        );
  if (!result.rowCount) conflict();
}
export async function readValues(
  db: PoolClient,
  master: Buffer,
  w: string,
  user: string,
  environment: string | null,
  changes: PersonalChange[] = [],
) {
  validateOverrides(changes, environment);
  const { rows } = await db.query<{
    key: string;
    environment: string | null;
    sealed: Buffer;
  }>(
    "SELECT key,environment,sealed FROM personal_values WHERE workspace_id=$1 AND user_id=$2 AND (environment IS NULL OR environment=$3) ORDER BY environment NULLS FIRST",
    [w, user, environment],
  );
  const output: ReturnType<typeof field>[] = [];
  for (const scope of new Set([null, environment?.toLowerCase() ?? null])) {
    const edits = changes.filter((c) => c.environment === scope);
    for (const { sealed, environment: env, key } of rows) {
      if (env !== scope || edits.some((c) => c.key === key)) continue;
      output.push(
        field(key, openPersonal(master, associated(w, user, env, key), sealed)),
      );
    }
    for (const { key, value } of edits)
      if (value !== null) output.push(field(key, value));
  }
  return output;
}

export function sealPersonal(master: Buffer, aad: Buffer, value: string) {
  const nonce = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", master, nonce);
  cipher.setAAD(aad);
  return Buffer.concat([
    nonce,
    cipher.update(value, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}
export function openPersonal(master: Buffer, aad: Buffer, sealed: Buffer) {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    master,
    sealed.subarray(0, 12),
  );
  decipher.setAAD(aad);
  decipher.setAuthTag(sealed.subarray(-16));
  return Buffer.concat([
    decipher.update(sealed.subarray(12, -16)),
    decipher.final(),
  ]).toString("utf8");
}

export async function renameOverrides(
  db: PoolClient,
  master: Buffer,
  w: string,
  environment: string | null,
  from: string,
  to: string,
  keepOriginal: boolean,
) {
  const { rows } = await db.query<{
    id: string;
    user_id: string;
    environment: string | null;
    sealed: Buffer;
  }>(
    "SELECT id,user_id,environment,sealed FROM personal_values WHERE workspace_id=$1 AND key=$2 AND ($3::uuid IS NULL OR environment=$3) FOR UPDATE",
    [w, from, environment],
  );
  for (const row of rows) {
    const { user_id: user, environment: env } = row;
    const value = openPersonal(
      master,
      associated(w, user, env, from),
      row.sealed,
    );
    const sealed = sealPersonal(master, associated(w, user, env, to), value);
    const result = await db.query(
      "INSERT INTO personal_values(workspace_id,user_id,environment,key,sealed,revision) SELECT workspace_id,user_id,environment,$2,$3,revision FROM personal_values WHERE id=$1 ON CONFLICT DO NOTHING",
      [row.id, to, sealed],
    );
    if (!result.rowCount)
      throw new Problem(
        "A personal override already exists for the new name.",
        409,
      );
    if (!keepOriginal)
      await db.query("DELETE FROM personal_values WHERE id=$1", [row.id]);
  }
}

import type { PersonalChange } from "../../../common/api/script-personal.js";
export function validateOverrides(
  changes: PersonalChange[],
  environment: string | null,
) {
  if (
    !Array.isArray(changes) ||
    changes.length > 500 ||
    (environment !== null &&
      (typeof environment !== "string" || !uuid.test(environment)))
  )
    throw new Problem("Invalid override scope.");
  const seen = new Set<string>();
  for (const row of changes) {
    if (
      Object.is(row, null) ||
      !isText(row.key, 256) ||
      !row.key ||
      row.key !== row.key.trim() ||
      (row.environment !== null && row.environment !== environment) ||
      !Number.isInteger(row.revision) ||
      row.revision < 0 ||
      row.revision > 2147483647 ||
      (row.value === null ? row.revision === 0 : !isText(row.value, 65536))
    )
      throw new Problem("Invalid personal override.");
    const id = JSON.stringify([row.environment, row.key]);
    if (seen.has(id)) throw new Problem("Duplicate personal override.");
    seen.add(id);
  }
}
export async function commitOverrides(
  db: PoolClient,
  master: Buffer,
  w: string,
  user: string,
  changes: PersonalChange[],
  environment: string | null,
) {
  validateOverrides(changes, environment);
  for (const change of changes) {
    const { value, key, revision } = change;
    if (value !== null)
      await storeValue(db, master, w, user, { ...change, value });
    else if (
      !(
        await db.query(
          "DELETE FROM personal_values WHERE workspace_id=$1 AND user_id=$2 AND environment IS NOT DISTINCT FROM $3 AND key=$4 AND revision=$5",
          [w, user, change.environment, key, revision],
        )
      ).rowCount
    )
      conflict();
  }
}
