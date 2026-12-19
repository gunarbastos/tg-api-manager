import { examples } from "./fixture.js";
import { save } from "./library.js";
import { newItem } from "../../../common/api/rest.js";
import { loadMaster } from "./personal.js";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool, PoolClient } from "pg";
import type { LoginRequest, User } from "../../../common/api/index.js";
import { transaction } from "./database/transaction.js";
import { hashPassword } from "./password.js";
import { createWorkspace } from "./workspaces.js";

export async function needsSetup(db: Pool | PoolClient) {
  const result = await db.query("SELECT 1 FROM users LIMIT 1");
  return result.rowCount === 0;
}

export async function addUser(
  db: PoolClient,
  input: LoginRequest & { displayName: string },
) {
  const {
    rows: [user],
  } = await db.query<User>(
    `
    INSERT INTO users (username,display_name,password_hash) VALUES ($1,$2,$3)
    RETURNING id, username, display_name AS "displayName"`,
    [
      input.username.trim(),
      input.displayName.trim(),
      await hashPassword(input.password),
    ],
  );
  if (!user) throw new Error("User insert failed");
  return user;
}

async function loadKey(file: string) {
  try {
    return (await readFile(file, "utf8")).trim();
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      throw error;
    const key = randomBytes(24).toString("base64url");
    await writeFile(file, key + "\n", { mode: 0o600, flag: "wx" });
    return key;
  }
}

async function seed(db: PoolClient, directory: string) {
  const credentials: string[] = [];
  async function account(displayName: string) {
    const username = displayName.toLowerCase();
    const password = randomBytes(18).toString("base64url");
    credentials.push(username + " " + password);
    const user = await addUser(db, { username, displayName, password });
    return user.id;
  }
  const alice = await account("Alice");
  const bob = await account("Bob");
  await account("Charlie");
  const privateId = await createWorkspace(db, alice, {
    name: "Alice's Workspace",
    color: "#ffba7c",
  });
  await createWorkspace(db, alice, { name: "Empty Workspace" });
  const bobId = await createWorkspace(db, bob, { name: "Bob's Workspace" });
  const shared = await createWorkspace(db, alice, {
    name: "Shared Workspace",
    color: "#ff99bb",
    description: "Shared by Alice and Bob.",
  });
  await db.query(
    "INSERT INTO workspace_members (workspace_id,user_id) VALUES ($1,$2)",
    [shared, bob],
  );
  if (!privateId || !shared || !bobId)
    throw new Error("Fixture workspace missing");
  await examples(db, shared, alice);
  await save(
    db,
    privateId,
    alice,
    newItem("collection", null, "Alice private API"),
  );
  await save(db, bobId, bob, newItem("collection", null, "Bob private API"));
  await writeFile(
    join(directory, "fixture-users"),
    credentials.join("\n") + "\n",
    { mode: 0o600 },
  );
}

export async function provision(
  pool: Pool,
  directory: string,
  fixture: string,
  development: boolean,
) {
  if (fixture !== "empty" && !(fixture === "multi-user" && development)) {
    throw new Error("Invalid fixture. multi-user requires development mode.");
  }
  const file = join(directory, "setup-key");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const clear = () => rm(file, { force: true });
  const key = await transaction(pool, async (db) => {
    await db.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
    if (await needsSetup(db)) {
      if (fixture === "empty") return loadKey(file);
      await seed(db, directory);
    }
    await clear();
    return undefined;
  });
  const master = await transaction(pool, (db) => loadMaster(directory, db));
  return { key, clear, master };
}
