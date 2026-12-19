import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import pg from "pg";
import type {
  WorkspaceList,
  WorkspaceResponse,
} from "../../../../common/api/index.js";
import { buildApp } from "../app.js";
import { runMigrations } from "../database/migrate.js";
import { provision } from "../provision.js";

async function instance(t: TestContext, fixture = "empty") {
  assert.equal(process.env.TGAM_ENV, "development");
  const schema = "test_" + randomBytes(8).toString("hex");
  const db = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    options: "-c search_path=" + schema,
  });
  const dir = await mkdtemp(join(tmpdir(), "tgam-"));
  t.after(async () => {
    await db.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await db.end();
    await rm(dir, { recursive: true, force: true });
  });
  await db.query("CREATE SCHEMA " + schema);
  await runMigrations(db);
  await runMigrations(db);
  await assert.rejects(provision(db, dir, "multi-user", false));
  await provision(db, dir, fixture, true);
  const setup = await provision(db, dir, fixture, true);
  const origin = "http://127.0.0.1:5173";
  const app = buildApp(db, new URL(origin), setup);
  t.after(async () => {
    await app.close();
  });
  function get(url: string, cookie = "") {
    return app.inject({ method: "GET", url, headers: { cookie } });
  }
  function post(url: string, payload: object, cookie = "", source = origin) {
    return app.inject({
      method: "POST",
      url,
      payload,
      headers: { cookie, origin: source },
    });
  }
  function patch(url: string, payload: object, cookie = "", source = origin) {
    return app.inject({
      method: "PATCH",
      url,
      payload,
      headers: { cookie, origin: source },
    });
  }
  return { db, dir, get, post, patch };
}

function cookieOf(response: { headers: Record<string, unknown> }) {
  const header = response.headers["set-cookie"];
  assert.ok(typeof header === "string");
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Strict/);
  return header.split(";")[0] ?? "";
}

void test("one-time setup, origin, authentication, revocation and expiry", async (t) => {
  const { dir, get, post, db } = await instance(t);
  const setupKey = (await readFile(join(dir, "setup-key"), "utf8")).trim();
  const password = randomBytes(24).toString("hex");
  const login = { username: "test-user", password };
  const input = {
    ...login,
    setupKey,
    displayName: "Test",
    confirmPassword: password,
  };
  assert.deepEqual((await get("/setup")).json(), { required: true });
  assert.equal(
    (await post("/setup", { ...input, setupKey: "wrong" })).statusCode,
    403,
  );
  assert.equal(
    (await post("/setup", { ...input, confirmPassword: "wrong" })).statusCode,
    400,
  );
  assert.equal(
    (await post("/setup", input, "", "https://other.invalid")).statusCode,
    403,
  );
  const results = await Promise.all([
    post("/setup", input),
    post("/setup", { ...input, username: "racing" }),
  ]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [201, 409]);
  const winner = results.find((r) => r.statusCode === 201);
  assert.ok(winner);
  const cookie = cookieOf(winner);
  login.username = winner.json<{ user: { username: string } }>().user.username;
  assert.deepEqual((await get("/setup")).json(), { required: false });
  await assert.rejects(readFile(join(dir, "setup-key")));
  assert.equal((await post("/setup", input)).statusCode, 409);
  assert.equal((await get("/auth/me", cookie)).statusCode, 200);
  assert.equal(
    (await get("/auth/me", cookie.replace("5173", "5174"))).statusCode,
    401,
  );
  assert.equal((await post("/auth/logout", {}, cookie)).statusCode, 204);
  assert.equal((await get("/auth/me", cookie)).statusCode, 401);
  assert.equal(
    (await post("/auth/login", { ...login, password: "bad" })).statusCode,
    401,
  );
  const second = cookieOf(await post("/auth/login", login));
  assert.equal((await get("/auth/me", second)).statusCode, 200);
  assert.equal(
    (await post("/auth/logout", {}, second, "https://other.invalid"))
      .statusCode,
    403,
  );
  assert.equal((await get("/auth/me", second)).statusCode, 200);
  assert.notEqual(second, cookie);
  await db.query(
    "UPDATE sessions SET expires_at = now() - interval '1 minute'",
  );
  assert.equal((await get("/workspaces", second)).statusCode, 401);
  for (let i = 0; i < 8; i++) {
    assert.equal(
      (await post("/auth/login", { ...login, password: "invalid" })).statusCode,
      401,
    );
  }
  assert.equal((await post("/auth/login", login)).statusCode, 429);
});

void test("fixture access, direct links, concurrent duplicate names and owner scope", async (t) => {
  const { dir, get, post, patch, db } = await instance(t, "multi-user");
  const contents = await readFile(join(dir, "fixture-users"), "utf8");
  const accounts = new Map(
    contents
      .trim()
      .split("\n")
      .map((line) => {
        const [name, password] = line.split(" ");
        return [name, password];
      }),
  );
  async function login(username: string) {
    return cookieOf(
      await post("/auth/login", { username, password: accounts.get(username) }),
    );
  }
  const [alice, bob, charlie] = await Promise.all(
    ["alice", "bob", "charlie"].map(login),
  );
  const list = async (cookie?: string) =>
    (await get("/workspaces", cookie)).json<WorkspaceList>().workspaces;
  assert.equal((await get("/workspaces")).statusCode, 401);
  assert.equal((await post("/workspaces", { name: "test" })).statusCode, 401);
  const a = await list(alice);
  const b = await list(bob);
  assert.equal(a.length, 2);
  assert.equal(b.length, 2);
  assert.deepEqual(await list(charlie), []);
  const shared = b.find((w) => w.role === "member");
  assert.ok(shared && a.some((w) => w.id === shared.id && w.role === "owner"));
  assert.equal((await get("/workspaces/" + shared.id, bob)).statusCode, 200);
  assert.equal(
    (await get("/workspaces/" + shared.id, charlie)).statusCode,
    404,
  );
  const personal = a.find((w) => w.id !== shared.id);
  assert.ok(personal);
  assert.equal((await get("/workspaces/" + personal.id, bob)).statusCode, 404);
  assert.equal(
    (
      await post(
        "/workspaces",
        { name: "Blocked" },
        alice,
        "http://127.0.0.1:5174",
      )
    ).statusCode,
    403,
  );
  assert.equal(
    (await post("/workspaces", { name: "  " }, alice)).statusCode,
    400,
  );
  const path = "/workspaces/" + shared.id;
  const changes = {
    name: "Service",
    description: "Modified",
    icon: "server",
    color: "#00AdF0",
  };
  assert.equal((await patch(path, changes)).statusCode, 401);
  assert.equal((await patch(path, changes, bob)).statusCode, 404);
  assert.equal((await patch(path, changes, charlie)).statusCode, 404);
  assert.equal(
    (await patch(path, changes, alice, "http://127.0.0.1:5174")).statusCode,
    403,
  );
  for (const invalid of [
    { color: "#000" },
    { color: "red" },
    { icon: "constructor" },
    { name: "   " },
    { description: null },
    { ownerId: shared.owner.id },
    {},
  ]) {
    assert.equal((await patch(path, invalid, alice)).statusCode, 400);
  }
  assert.equal(
    (
      await patch(
        path,
        { ...changes, name: personal.name.toUpperCase() },
        alice,
      )
    ).statusCode,
    409,
  );
  assert.deepEqual(
    (await get(path, bob)).json<WorkspaceResponse>().workspace,
    shared,
  );
  const result = await patch(path, changes, alice);
  assert.equal(result.statusCode, 200);
  assert.equal(result.json<WorkspaceResponse>().workspace.role, "owner");
  assert.equal((await patch(path, { name: "Renamed" }, alice)).statusCode, 200);
  assert.deepEqual((await get(path, bob)).json<WorkspaceResponse>().workspace, {
    ...shared,
    ...changes,
    name: "Renamed",
    color: "#00adf0",
  });
  assert.equal(
    (await post("/workspaces", { name: "Test", icon: "unknown" }, bob))
      .statusCode,
    400,
  );
  assert.equal(
    (await post("/workspaces", { name: "Test", color: "invalid" }, bob))
      .statusCode,
    400,
  );
  const results = await Promise.all(
    [" Team ", "team"].map((name) => post("/workspaces", { name }, alice)),
  );
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [201, 409]);
  const created = await post(
    "/workspaces",
    { name: "TEAM", ownerId: shared.owner.id, icon: "globe", color: "#123456" },
    charlie,
  );
  assert.equal(created.statusCode, 201);
  const { workspace } = created.json<WorkspaceResponse>();
  assert.equal(workspace.icon, "globe");
  assert.equal(workspace.color, "#123456");
  assert.equal(workspace.owner.username, "charlie");
  assert.equal(workspace.role, "owner");
  assert.equal(
    (await get("/workspaces/" + workspace.id, alice)).statusCode,
    404,
  );
  await assert.rejects(
    db.query(
      "DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2",
      [workspace.id, workspace.owner.id],
    ),
    { code: "23503" },
  );
  assert.deepEqual(await list(await login("charlie")), [workspace]);
});

void test("appearance migration preserves original colors including supplementary Unicode", async () => {
  assert.equal(process.env.TGAM_ENV, "development");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    const schema = "upgrade_" + randomBytes(8).toString("hex");
    await client.query("CREATE SCHEMA " + schema);
    await client.query("SET LOCAL search_path TO " + schema);
    const migrate = async (name: string) =>
      client.query(
        await readFile(
          new URL("../../migrations/" + name, import.meta.url),
          "utf8",
        ),
      );
    await migrate("002_local_workspaces.sql");
    await client.query(
      "INSERT INTO users(username, display_name, password_hash) VALUES ('owner', 'Owner', 'unused')",
    );
    const names = [
      "Team A",
      "Team B",
      "Team C",
      "Team D",
      "Team E",
      "São Paulo 🐈",
    ];
    await client.query(
      "INSERT INTO workspaces(name,owner_id) SELECT name,id FROM unnest($1::text[]) AS names(name) CROSS JOIN users",
      [names],
    );
    await client.query(
      "INSERT INTO workspace_members SELECT id,owner_id FROM workspaces",
    );
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    await migrate("003_workspace_appearance.sql");
    const { rows } = await client.query<{
      name: string;
      color: string;
      icon: string;
    }>("SELECT name,color,icon FROM workspaces");
    assert.equal(rows.length, names.length);
    for (const row of rows) {
      const formerIndex =
        Array.from(row.name).reduce((sum, c) => sum + c.charCodeAt(0), 0) % 5;
      assert.equal(
        row.color,
        ["#84adff", "#60d4c3", "#ffba7c", "#baa2ff", "#ff99bb"][formerIndex],
      );
      assert.equal(row.icon, "box");
    }
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});
