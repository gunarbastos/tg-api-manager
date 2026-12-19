import {
  workspaceIcons,
  workspaceColorPattern,
} from "../../../common/api/index.js";
import type { Pool, PoolClient } from "pg";
import type {
  CreateWorkspaceRequest,
  Workspace,
  UpdateWorkspaceRequest,
} from "../../../common/api/index.js";

export function validateFields(input: UpdateWorkspaceRequest) {
  if (
    input.name !== undefined &&
    (typeof input.name !== "string" ||
      !input.name.trim() ||
      input.name.includes("\0") ||
      Array.from(input.name.trim()).length > 100)
  )
    return "Enter a workspace name of up to 100 characters.";
  if (
    input.description !== undefined &&
    (typeof input.description !== "string" ||
      input.description.includes("\0") ||
      Array.from(input.description).length > 1000)
  )
    return "Use up to 1,000 characters for the description.";
  if (input.icon !== undefined && !workspaceIcons.includes(input.icon))
    return "Select a workspace icon.";
  if (
    input.color !== undefined &&
    (typeof input.color !== "string" ||
      !workspaceColorPattern.test(input.color))
  )
    return "Enter a color in #RRGGBB format.";
  return undefined;
}

export async function createWorkspace(
  db: PoolClient,
  ownerId: string,
  input: CreateWorkspaceRequest,
) {
  const {
    rows: [row],
  } = await db.query<{ id: string }>(
    `
    INSERT INTO workspaces (owner_id, name, description, icon, color) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (owner_id, lower(btrim(name))) DO NOTHING RETURNING id`,
    [
      ownerId,
      input.name.trim(),
      input.description?.trim() ?? "",
      input.icon ?? "box",
      input.color?.toLowerCase() ?? "#84adff",
    ],
  );
  if (!row) return undefined;
  await db.query(
    "INSERT INTO workspace_members (workspace_id, user_id) VALUES ($1, $2)",
    [row.id, ownerId],
  );
  await db.query(
    "INSERT INTO rest_items(id,workspace_id,kind,name,creator) VALUES ($1,$1,'workspace','Workspace variables',$2)",
    [row.id, ownerId],
  );
  return row.id;
}

export async function visibleWorkspaces(
  db: Pool | PoolClient,
  userId: string,
  id?: string,
): Promise<Workspace[]> {
  const result = await db.query<Workspace>(
    `
    SELECT w.id, w.name, w.description, w.icon, w.color,
           json_build_object('id', u.id, 'username', u.username, 'displayName', u.display_name) AS owner,
           CASE WHEN w.owner_id = m.user_id THEN 'owner' ELSE 'member' END AS role
    FROM workspace_members m
    JOIN workspaces w ON w.id = m.workspace_id
    JOIN users u ON u.id = w.owner_id
    WHERE m.user_id = $1 AND ($2::uuid IS NULL OR w.id = $2)
    ORDER BY lower(w.name), u.username, w.id`,
    [userId, id ?? null],
  );
  return result.rows;
}

export async function updateWorkspace(
  db: PoolClient,
  ownerId: string,
  id: string,
  input: UpdateWorkspaceRequest,
) {
  const updated = await db.query(
    `
    UPDATE workspaces SET
      name=coalesce($3,name), description=coalesce($4,description),
      icon=coalesce($5,icon), color=coalesce($6,color)
    WHERE id=$1 AND owner_id=$2`,
    [
      id,
      ownerId,
      input.name?.trim(),
      input.description?.trim(),
      input.icon,
      input.color?.toLowerCase(),
    ],
  );
  if (updated.rowCount === 0) return undefined;
  return (await visibleWorkspaces(db, ownerId, id))[0];
}
