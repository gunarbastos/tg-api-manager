import type { PoolClient } from "pg";
import type { Snapshot } from "../../../common/api/interchange.js";
import { diagnose } from "../../../common/api/swagger-check.js";
import { conflict, Problem, uuid } from "./library.js";
import { snapshot } from "./interchange.js";

type Context = Parameters<typeof snapshot>[0];
export async function dismissed(db: PoolClient, w: string, user: string) {
  return (
    await db.query<{ finding: string }>(
      "SELECT finding FROM swagger_dismissals WHERE workspace_id=$1 AND user_id=$2",
      [w, user],
    )
  ).rows.map((r) => r.finding);
}
function active(data: Snapshot, root: string) {
  if (!data.items.some((i) => i.kind === "collection" && i.id === root))
    return new Set<string>();
  return new Set(
    ["3.1.0", "3.2.0"].flatMap((v) =>
      diagnose(data.items, root, v)
        .filter((d) => d.severity !== "error")
        .map((d) => d.key),
    ),
  );
}
export async function dismiss(
  c: Context,
  body: { root: string; key: string; dismiss: boolean; version: number } | null,
) {
  const { w, user, db } = c;
  if (
    !body ||
    typeof body.root !== "string" ||
    !uuid.test(body.root) ||
    typeof body.key !== "string" ||
    !/^[0-9a-f]{16}$/.test(body.key) ||
    typeof body.dismiss !== "boolean"
  )
    throw new Problem("Invalid Swagger finding.");
  if (body.version !== c.rights.version) conflict();
  const args = [w, user, body.root, body.key];
  if (body.dismiss) {
    if (!active(await snapshot(c), body.root).has(body.key)) conflict();
    await db.query(
      "INSERT INTO swagger_dismissals(workspace_id,user_id,root_id,finding) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      args,
    );
  } else
    await db.query(
      "DELETE FROM swagger_dismissals WHERE workspace_id=$1 AND user_id=$2 AND root_id=$3 AND finding=$4",
      args,
    );
  return { dismissed: await dismissed(db, w, user) };
}
// Evaluate saved state in the same transaction as a workspace change. This also
// observes fixes by other members while the person who dismissed is offline.
export async function expireDismissals(c: Context) {
  const { db, w } = c;
  const roots = await db.query<{ root_id: string }>(
    "SELECT DISTINCT root_id FROM swagger_dismissals WHERE workspace_id=$1",
    [w],
  );
  if (!roots.rows.length) return;
  const data = await snapshot(c);
  for (const { root_id: root } of roots.rows) {
    const keys = active(data, root);
    await db.query(
      "DELETE FROM swagger_dismissals WHERE workspace_id=$1 AND root_id=$2 AND NOT (finding=ANY($3::text[]))",
      [w, root, [...keys]],
    );
  }
}
