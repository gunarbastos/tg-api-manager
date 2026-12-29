import type { PoolClient } from "pg";
import type {
  Account,
  ManagedWorkspace,
} from "../../../common/api/accounts.js";
import {
  assignedRoles,
  type AssignedRole,
} from "../../../common/api/workspaces.js";
import { Problem, uuid } from "./library.js";
import { required, deny, issueCode, revoke } from "./account-codes.js";
import {
  settings,
  address,
  passwordHash,
  sendVerification,
} from "./registration.js";
import { validateFields } from "./workspaces.js";
type Body = Record<string, unknown>;

export async function accounts(db: PoolClient) {
  return (
    await db.query<Account>(`SELECT id,username,display_name AS "displayName",enabled,activated,administrator,factor IS NOT NULL AS factor,
 email,verified,temporary,temporary_until AS "temporaryUntil",created_at AS created,last_login AS "lastLogin",
 awaiting_approval AS "awaitingApproval",awaiting_email AS "awaitingEmail",
 ARRAY(SELECT p.label FROM identities i JOIN providers p ON p.key=i.provider WHERE i.user_id=u.id ORDER BY 1) AS providers,
 ARRAY(SELECT w.name FROM workspaces w WHERE w.owner_id=u.id ORDER BY 1) AS owned FROM users u ORDER BY lower(username)`)
  ).rows;
}
export async function workspaces(db: PoolClient) {
  return (
    await db.query<ManagedWorkspace>(`SELECT w.id,w.name,w.owner_id AS owner,w.created_at AS created,count(m.user_id)::int AS members FROM workspaces w
 JOIN workspace_members m ON m.workspace_id=w.id GROUP BY w.id ORDER BY lower(w.name)`)
  ).rows;
}
export async function manageWorkspace(db: PoolClient, b: Body) {
  const id = required(b.workspace);
  if (!uuid.test(id)) deny();
  const {
    rows: [w],
  } = await db.query<{ owner: string; name: string }>(
    "SELECT name,owner_id AS owner FROM workspaces WHERE id=$1 FOR UPDATE",
    [id],
  );
  if (!w || b.owner !== w.owner)
    throw new Problem("Workspace ownership changed. Reopen Settings.");
  if (b.operation === "rename") {
    const name = required(b.name, 200).trim(),
      error = validateFields({ name });
    if (error) throw new Problem(error);
    await db.query("UPDATE workspaces SET name=$2 WHERE id=$1", [id, name]);
  } else if (b.operation === "delete") {
    if (b.name !== w.name) deny();
    await db.query("DELETE FROM workspaces WHERE id=$1", [id]);
  } else if (b.operation === "transfer") {
    const owner = required(b.next).toLowerCase(),
      role = required(b.role);
    if (
      !uuid.test(owner) ||
      owner === w.owner ||
      (role !== "remove" && !assignedRoles.includes(role as AssignedRole))
    )
      deny();
    if (
      !(
        await db.query(
          "SELECT id FROM users WHERE id=$1 AND enabled AND activated AND NOT awaiting_approval AND NOT awaiting_email FOR SHARE",
          [owner],
        )
      ).rowCount
    )
      throw new Problem("Select an active account.");
    await db.query(
      "INSERT INTO workspace_members(workspace_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [id, owner],
    );
    await db.query(
      "UPDATE workspaces SET owner_id=$2,rest_version=rest_version+1 WHERE id=$1",
      [id, owner],
    );
    if (role === "remove")
      await db.query(
        "DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2",
        [id, w.owner],
      );
    else
      await db.query(
        "UPDATE workspace_members SET role=$3 WHERE workspace_id=$1 AND user_id=$2",
        [id, w.owner, role],
      );
  } else deny();
  return {};
}
async function temporary(db: PoolClient, id: string, password: unknown) {
  const { registration: r } = await settings(db);
  const hash = await passwordHash(password);
  await db.query(
    `UPDATE users SET activated=true,temporary=true,password_hash=$2,
 temporary_until=CASE WHEN $3::int=0 THEN NULL ELSE now()+$3::int*interval '1 hour' END WHERE id=$1`,
    [id, hash, r.temporaryHours],
  );
  await db.query(
    "DELETE FROM account_codes WHERE user_id=$1 AND purpose<>'factor'",
    [id],
  );
  await revoke(db, id);
  return {};
}
export async function createAccount(db: PoolClient, b: Body, base: string) {
  const {
    rows: [user],
  } = await db.query<{ id: string }>(
    "INSERT INTO users(username,display_name,password_hash,activated,email) VALUES($1,$2,'!',false,$3) RETURNING id",
    [
      required(b.username, 64).trim(),
      required(b.displayName, 100).trim(),
      address(b.email),
    ],
  );
  if (!user) deny();
  if (b.password !== undefined) return temporary(db, user.id, b.password);
  return issueCode(db, user.id, "activate", base);
}
export async function manageAccount(
  db: PoolClient,
  b: Body,
  id: string,
  master: Buffer,
  base: string,
) {
  const {
    rows: [u],
  } = await db.query<{
    email: string | null;
    enabled: boolean;
    awaiting_email: boolean;
    username: string;
    verified: boolean;
  }>(
    "SELECT username,email,enabled,awaiting_email,verified FROM users WHERE id=$1 FOR UPDATE",
    [id],
  );
  if (!u) deny();
  switch (b.action) {
    case "approve":
      if (u.awaiting_email || !u.enabled) deny();
      await db.query("UPDATE users SET awaiting_approval=false WHERE id=$1", [
        id,
      ]);
      break;
    case "verifyEmail":
      if (!u.email || !u.enabled || u.verified) deny();
      await sendVerification(db, await settings(db), master, base, id, u.email);
      break;
    case "edit": {
      const email = address(b.email, u.awaiting_email);
      await db.query(
        "UPDATE users SET username=$2,display_name=$3,email=$4,verified=verified AND email IS NOT DISTINCT FROM $4 WHERE id=$1",
        [
          id,
          required(b.username, 64).trim(),
          required(b.displayName, 100).trim(),
          email,
        ],
      );
      if (email !== u.email) {
        await db.query("DELETE FROM email_confirmations WHERE user_id=$1", [
          id,
        ]);
        await db.query(
          "DELETE FROM account_codes WHERE user_id=$1 AND purpose='reset'",
          [id],
        );
      }
      break;
    }
    case "temporary":
      if (!u.enabled) deny();
      return temporary(db, id, b.password);
    case "logout":
      await revoke(db, id);
      break;
    case "delete":
      if (u.username !== b.username) deny();
      if (
        (await db.query("SELECT id FROM workspaces WHERE owner_id=$1", [id]))
          .rowCount
      )
        throw new Problem("Transfer or delete owned workspaces first.");
      await db.query(
        "UPDATE workspaces SET rest_version=rest_version+1 WHERE id IN (SELECT workspace_id FROM workspace_members WHERE user_id=$1)",
        [id],
      );
      await db.query("DELETE FROM workspace_members WHERE user_id=$1", [id]);
      // Undo snapshots can include encrypted private overrides. Keep only attribution.
      await db.query(
        "UPDATE import_log SET snapshot=NULL WHERE actor=$1 AND snapshot IS NOT NULL",
        [id],
      );
      await db.query("DELETE FROM users WHERE id=$1", [id]);
      break;
    default:
      deny();
  }
  return {};
}
