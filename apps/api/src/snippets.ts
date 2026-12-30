import type { PoolClient } from "pg";
import type {
  ScriptSnippet,
  SnippetCommand,
} from "../../../common/api/snippets.js";
import { isText, Problem, conflict, uuid } from "./library.js";

export async function snippets(
  { db, user, w }: { db: PoolClient; user: string; w: string },
  command: SnippetCommand,
) {
  if (command.action !== "list") {
    const s = command.snippet;
    if (
      !["save", "delete"].includes(command.action) ||
      Object.is(s, null) ||
      typeof s !== "object" ||
      typeof s.shared !== "boolean" ||
      !isText(s.id, 36) ||
      (s.id && !uuid.test(s.id)) ||
      !Number.isSafeInteger(s.revision) ||
      !isText(s.name, 128) ||
      !s.name.trim() ||
      !isText(s.source, 131072) ||
      !["both", "pre", "post"].includes(s.phase)
    )
      throw new Problem("Invalid script snippet.");
    const owner = s.shared ? null : user;
    const key = [w, owner, s.id, s.revision];
    try {
      const result =
        command.action === "delete"
          ? s.id &&
            (await db.query(
              "DELETE FROM script_snippets WHERE workspace_id=$1 AND owner_id IS NOT DISTINCT FROM $2 AND id=$3 AND revision=$4",
              key,
            ))
          : s.id
            ? await db.query(
                "UPDATE script_snippets SET name=$5, phase=$6, source=$7, revision=revision+1 WHERE workspace_id=$1 AND owner_id IS NOT DISTINCT FROM $2 AND id=$3 AND revision=$4",
                [...key, s.name.trim(), s.phase, s.source],
              )
            : await db.query(
                "INSERT INTO script_snippets(workspace_id,owner_id,name,phase,source) VALUES ($1,$2,$3,$4,$5)",
                [w, owner, s.name.trim(), s.phase, s.source],
              );
      if (!result || !result.rowCount) conflict();
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "23505"
      )
        throw new Problem("A snippet already uses this name.", 409);
      throw error;
    }
  }
  return (
    await db.query<ScriptSnippet>(
      "SELECT id, revision, owner_id IS NULL AS shared, name, phase, source FROM script_snippets WHERE workspace_id=$1 AND (owner_id=$2 OR owner_id IS NULL) ORDER BY name, id",
      [w, user],
    )
  ).rows;
}
