import { examples } from "./fixture.js";
import { save } from "./library.js";
import { newItem } from "../../../common/api/rest.js";
import { addUser } from "./provision.js";
import { createWorkspace } from "./workspaces.js";
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PoolClient } from "pg";
export async function seed(db: PoolClient, directory: string) {
  const credentials: string[] = [];
  async function account(displayName: string) {
    const username = displayName.toLowerCase();
    const password = randomBytes(18).toString("base64url");
    credentials.push(username + " " + password);
    const user = await addUser(db, { username, displayName, password });
    return user.id;
  }
  const alice = await account("Alice");
  await db.query("UPDATE users SET administrator=true WHERE id=$1", [alice]);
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
