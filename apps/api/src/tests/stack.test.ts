import { transaction } from "../database/transaction.js";
import { exportWorkspace, importWorkspace } from "../workspace-transfer.js";
import { readValues, openPersonal, sealPersonal } from "../personal.js";
import { detail } from "../library.js";
import { blankOAuth } from "../../../../common/api/oauth.js";
import { provider } from "../oauth-fixture.js";
import type {
  OAuthStatus,
  Confirmation,
} from "../../../../common/api/oauth.js";

import { once } from "node:events";
import { echoService } from "../fixture.js";
import {
  field,
  newItem,
  type Library,
  type Item,
  type Result,
} from "../../../../common/api/rest.js";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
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

async function instance(
  t: TestContext,
  fixture = "empty",
  providerFetch?: import("openid-client").CustomFetch,
) {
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
  const app = buildApp(db, new URL(origin), setup, false, providerFetch);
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
  return { db, dir, get, post, patch, app, origin };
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

async function members(
  t: TestContext,
  providerFetch?: import("openid-client").CustomFetch,
) {
  const stack = await instance(t, "multi-user", providerFetch);
  const { dir, get, post } = stack;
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
  assert.ok(alice && bob && charlie);
  return { ...stack, alice, bob, charlie, login, list };
}

void test("fixture access, direct links, concurrent duplicate names and owner scope", async (t) => {
  const { alice, bob, charlie, get, post, patch, login, list, db } =
    await members(t);
  assert.equal((await get("/workspaces")).statusCode, 401);
  assert.equal((await post("/workspaces", { name: "test" })).statusCode, 401);
  const a = await list(alice);
  const b = await list(bob);
  assert.equal(a.length, 3);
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

void test("import upgrade keeps visible references and identities without retaining merge data", async () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    const schema = "upgrade_" + randomBytes(8).toString("hex");
    await client.query("CREATE SCHEMA " + schema);
    await client.query("SET LOCAL search_path TO " + schema);
    await client.query(`CREATE TABLE rest_items(id uuid DEFAULT gen_random_uuid(),workspace_id uuid,kind text,settings jsonb,soap jsonb,params jsonb,path_values jsonb,form jsonb);
      CREATE TABLE import_links(workspace_id uuid,id uuid,source text,uid text,base jsonb);
      INSERT INTO rest_items(workspace_id,kind,settings,soap,params) VALUES(gen_random_uuid(),'request',
      '{"book":{"foreign":{"pre":{"source":"original","format":"Postman","events":[{}],"converted":"draft"}},"originalBody":"visible","media":"hidden"},"variables":[{"key":"foo","value":"bar","enabled":true,"valueType":"string"}]}',
      '{"contract":{"operation":"Find","baseline":"old"}}','[]');
      INSERT INTO import_links SELECT workspace_id,id,'external','pm:collection:example-id','{"source":"obsolete"}' FROM rest_items`);
    await client.query(
      await readFile(
        new URL("../../migrations/027_import_identity.sql", import.meta.url),
        "utf8",
      ),
    );
    const row = await client.query<{
      external_id: string;
      settings: unknown;
      soap: unknown;
    }>("SELECT external_id,settings,soap FROM rest_items");
    assert.deepEqual(row.rows[0], {
      external_id: "postman-example-id",
      settings: {
        book: {
          foreign: { pre: { source: "original", format: "Postman" } },
          originalBody: "visible",
        },
        variables: [{ key: "foo", value: "bar", enabled: true }],
      },
      soap: { contract: { operation: "Find" } },
    });
    assert.equal(
      (
        await client.query<{ gone: boolean }>(
          "SELECT to_regclass('import_links') IS NULL AS gone",
        )
      ).rows[0]?.gone,
      true,
    );
    assert.equal(
      (
        await client.query<{ ok: boolean }>(
          "INSERT INTO rest_items DEFAULT VALUES RETURNING external_id='tgam-'||id AS ok",
        )
      ).rows[0]?.ok,
      true,
    );
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});

void test("startup removes obsolete data from encrypted undo without losing visible references", async (t) => {
  const { db, dir } = await instance(t, "multi-user");
  const { master } = await provision(db, dir, "multi-user", true);
  const workspace = (
    await db.query<{ id: string }>("SELECT id FROM workspaces LIMIT 1")
  ).rows[0];
  assert.ok(workspace);
  const key = Buffer.from(JSON.stringify(["exchange", workspace.id, 1]));
  const item = { ...newItem("request"), id: randomUUID(), position: 0 };
  const old = {
    version: 0,
    label: "Test",
    changes: [
      {
        ...item,
        settings: {
          ...item.settings,
          book: {
            originalBody: "visible",
            foreign: {
              post: {
                format: "Postman",
                source: "hook",
                events: ["discard"],
                converted: "discard",
              },
            },
          },
        },
      },
    ],
    remove: [],
    links: [{ base: "discard" }],
    unlink: ["discard"],
  };
  const snapshot = {
    encrypted: sealPersonal(master, key, JSON.stringify(old)).toString(
      "base64",
    ),
  };
  await db.query(
    "INSERT INTO import_log(workspace_id,actor,label,version,snapshot) SELECT id,owner_id,'Test',1,$2 FROM workspaces WHERE id=$1",
    [workspace.id, snapshot],
  );
  await provision(db, dir, "multi-user", true);
  const log = async () =>
    (
      await db.query<{ snapshot: { version: number; encrypted: string } }>(
        "SELECT snapshot FROM import_log WHERE workspace_id=$1 AND label='Test'",
        [workspace.id],
      )
    ).rows[0]?.snapshot;
  const upgraded = await log();
  assert.equal(upgraded?.version, 2);
  assert.ok(upgraded.encrypted);
  const text = openPersonal(
    master,
    key,
    Buffer.from(upgraded.encrypted, "base64"),
  );
  assert.doesNotMatch(text, /discard|links|unlink/);
  assert.match(text, /visible/);
  assert.match(text, /hook/);
  await provision(db, dir, "multi-user", true);
  assert.deepEqual(await log(), upgraded);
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
    await migrate("004_rest.sql");
    await client.query(
      "INSERT INTO sessions SELECT decode('deadbeef','hex'),id,now()+interval '1 hour' FROM users",
    );
    await migrate("005_desktop.sql");
    await migrate("006_oauth.sql");
    await migrate("007_scripts.sql");
    await migrate("008_interchange.sql");
    await migrate("009_payloads.sql");
    await migrate("010_mcp.sql");
    await migrate("011_advanced_editing.sql");
    await migrate("012_accounts.sql");
    assert.equal(
      (
        await client.query(
          "SELECT 1 FROM users WHERE enabled AND activated AND NOT administrator",
        )
      ).rowCount,
      1,
    );
    assert.equal(
      (
        await client.query(
          "SELECT 1 FROM sessions JOIN users ON user_id=users.id WHERE NOT desktop AND NOT remembered AND verify_tls",
        )
      ).rowCount,
      1,
    );
    assert.equal(
      (
        await client.query(
          "SELECT 1 FROM workspaces w JOIN rest_items r ON r.id=w.id AND r.creator=w.owner_id AND r.kind='workspace' JOIN workspace_members m ON m.workspace_id=w.id AND m.user_id=w.owner_id",
        )
      ).rowCount,
      names.length,
    );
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

async function sharedFixture(t: TestContext) {
  const stack = await members(t);
  const { app, origin, list, alice, bob, get, post } = stack;
  const workspace = (await list(bob)).find((w) => w.role === "member");
  assert.ok(workspace);
  const path = "/workspaces/" + workspace.id + "/rest";
  const library = async (cookie = alice) =>
    (await get(path, cookie)).json<Library>();
  const version = async () => (await library()).version;
  const save = async (item: Item, cookie = bob) => {
    const res = await post(path + "/items", item, cookie);
    assert.equal(res.statusCode, 200, res.body);
    return res.json<Item>();
  };
  const remove = (
    url: string,
    payload: object,
    cookie: string,
    source = origin,
  ) =>
    app.inject({
      method: "DELETE",
      url: path + url,
      headers: { cookie, origin: source },
      payload,
    });
  return { ...stack, library, version, path, remove, save };
}

void test("workspace scoping, concurrent saves, movement, ordering, cycles and owner-only cascades", async (t) => {
  const {
    alice,
    bob,
    charlie,
    get,
    post,
    list,
    library,
    path,
    save,
    remove,
    version,
    db,
  } = await sharedFixture(t);
  const empty = (await list(alice)).find((w) => w.name === "Empty Workspace");
  assert.ok(empty);
  const other = "/workspaces/" + empty.id + "/rest";
  assert.deepEqual(
    (await get(other, alice)).json<Library>().entries.map((e) => e.kind),
    ["workspace"],
  );
  assert.equal((await get(path)).statusCode, 401);
  assert.equal((await get(path + "?since=0", charlie)).statusCode, 404);
  const root = await save(newItem("collection", null, "  Team  "));
  assert.equal(root.name, "Team");
  assert.equal(
    (await post(path + "/items", newItem("collection", null, "team"), alice))
      .statusCode,
    409,
  );
  const folder = await save(newItem("folder", root.id, "Nested"));
  assert.equal(
    (await post(path + "/items", newItem("folder", root.id, "NESTED"), alice))
      .statusCode,
    409,
  );
  const child = await save(newItem("folder", folder.id, "child"));
  const request = await save(newItem("request", root.id, "one"));
  const second = await save(newItem("request", root.id, "one"));
  const url = "/items/" + request.id;
  assert.equal((await get(other + url, alice)).statusCode, 404);
  assert.equal(
    (await post(other + "/items", newItem("request", root.id, "bad"), alice))
      .statusCode,
    404,
  );
  assert.equal((await get(path + url, charlie)).statusCode, 404);
  assert.equal((await post(path + "/items", request, charlie)).statusCode, 404);
  const writes = await Promise.all([
    post(path + "/items", { ...request, name: "Alice" }, alice),
    post(path + "/items", { ...request, name: "Bob" }, bob),
  ]);
  assert.deepEqual(writes.map((r) => r.statusCode).sort(), [200, 409]);
  const v = await version();
  assert.deepEqual((await get(path + "?since=" + String(v), bob)).json(), {
    version: v,
  });
  const move = (
    id: string,
    parent: string,
    before: string | null,
    version: number,
  ) => post(path + "/items/" + id + "/move", { parent, before, version }, bob);
  assert.equal((await move(folder.id, child.id, null, v)).statusCode, 400);
  assert.equal((await move(second.id, root.id, folder.id, v)).statusCode, 204);
  assert.deepEqual(
    (await library()).entries
      .filter((e) => e.parent === root.id)
      .map((e) => e.id),
    [second.id, folder.id, request.id],
  );
  assert.equal((await move(request.id, folder.id, null, v)).statusCode, 409);
  const target = await save(newItem("collection", null, "Another"));
  assert.equal(
    (await move(request.id, target.id, null, await version())).statusCode,
    204,
  );
  assert.equal((await get(path + url, alice)).json<Item>().parent, target.id);
  assert.equal(
    (
      await remove(
        url,
        { version: await version() },
        bob,
        "https://other.invalid",
      )
    ).statusCode,
    403,
  );
  assert.equal(
    (await remove(url, { version: await version() }, bob)).statusCode,
    204,
  );
  assert.equal(
    (await remove("/items/" + target.id, { version: await version() }, bob))
      .statusCode,
    403,
  );
  const nested = "/items/" + folder.id;
  assert.equal(
    (await remove(nested, { version: await version() }, bob)).statusCode,
    403,
  );
  assert.equal((await remove(nested, { version: v }, alice)).statusCode, 409);
  assert.equal(
    (await remove(nested, { version: await version() }, alice)).statusCode,
    204,
  );
  assert.equal((await get(path + "/items/" + child.id, bob)).statusCode, 404);
  const vacant = await save(newItem("folder", root.id, "vacant"));
  assert.equal(
    (await remove("/items/" + vacant.id, { version: await version() }, bob))
      .statusCode,
    204,
  );
  let parent = root.id;
  for (let i = 0; i < 32; i++)
    parent = (await save(newItem("folder", parent, "level"))).id;
  assert.equal(
    (await post(path + "/items", newItem("folder", parent, "too deep"), bob))
      .statusCode,
    400,
  );
  await save(newItem("request", parent, "allowed"));
  await db.query(
    "DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=(SELECT id FROM users WHERE username='bob')",
    [path.split("/")[2]],
  );
  assert.equal(
    (await get(path + "?since=" + String(await version()), bob)).statusCode,
    404,
  );
});

void test("environment ownership, membership, cross-session choices, moves and deletion", async (t) => {
  const { alice, bob, login, library, path, save, version, post, get, remove } =
    await sharedFixture(t);
  const collection = await save(newItem("collection", null, "APIs"));
  const a = await save(newItem("folder", collection.id, "A"));
  const b = await save(newItem("folder", collection.id, "B"));
  const nested = await save(newItem("folder", a.id, "Auth"));
  const env = await save(newItem("environment", a.id, "Development"));
  const other = await save(newItem("environment", b.id, "Development"));
  const shared = await save(
    newItem("environment", collection.id, "Development"),
  );
  const request = await save(newItem("request", nested.id, "Sign in"));
  const v = await version();
  const set = (scope: string, environment: string | null, inherit = false) =>
    post(path + "/environment", { scope, environment, inherit }, alice);
  const poll = async (cookie: string) =>
    (await get(path + "?settings=1&since=" + String(v), cookie)).json<{
      choices: Record<string, string | null>;
    }>();
  assert.equal((await set(a.id, env.id)).statusCode, 204);
  assert.equal((await set(b.id, other.id)).statusCode, 204);
  assert.equal((await set(nested.id, shared.id)).statusCode, 204);
  assert.equal((await set(request.id, env.id)).statusCode, 404);
  assert.equal((await set(a.id, other.id)).statusCode, 404);
  assert.equal((await set(collection.id, env.id)).statusCode, 404);
  assert.equal((await set(nested.id, null, true)).statusCode, 204);
  assert.equal(await version(), v);
  assert.deepEqual((await poll(await login("alice"))).choices, {
    [a.id]: env.id,
    [b.id]: other.id,
  });
  assert.deepEqual((await poll(bob)).choices, {});
  assert.equal(
    (
      await post(
        path + "/execute",
        { item: request, environment: other.id, timeout: 3 },
        alice,
      )
    ).statusCode,
    404,
  );
  assert.equal(
    (
      await post(
        path + "/oauth",
        { item: request, environment: other.id, op: "status" },
        alice,
      )
    ).statusCode,
    404,
  );
  assert.equal(
    (
      await post(
        path + "/personal",
        { environment: env.id, key: "secret", value: "demo", revision: 0 },
        alice,
      )
    ).statusCode,
    204,
  );
  const move = async (parent: string | null) =>
    post(
      path + "/items/" + env.id + "/move",
      { parent, before: null, version: await version() },
      alice,
    );
  assert.equal((await move(b.id)).statusCode, 409);
  assert.equal((await move(request.id)).statusCode, 404);
  assert.equal((await move(nested.id)).statusCode, 204);
  assert.equal((await poll(alice)).choices[a.id], null);
  assert.equal((await poll(alice)).choices[b.id], other.id);
  assert.equal((await library()).personal[0]?.environment, env.id);
  assert.equal((await set(nested.id, env.id)).statusCode, 204);
  assert.equal(
    (await remove("/items/" + env.id, { version: await version() }, alice))
      .statusCode,
    204,
  );
  assert.deepEqual((await poll(alice)).choices, {
    [a.id]: null,
    [b.id]: other.id,
    [nested.id]: null,
  });
  assert.equal((await library()).personal.length, 0);
  assert.equal(
    (
      await remove(
        "/items/" + collection.id,
        { version: await version() },
        alice,
      )
    ).statusCode,
    204,
  );
  assert.deepEqual((await poll(alice)).choices, {});
});

void test("encrypted personal overrides survive a restart, isolate users and resolve only at execution", async (t) => {
  const {
    alice,
    bob,
    charlie,
    library,
    path,
    get,
    post,
    db,
    dir,
    origin,
    remove,
  } = await sharedFixture(t);
  const server = echoService().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const authority = "127.0.0.1:" + String(address.port);
  const original = process.env.TGAM_PRIVATE_TARGETS;
  process.env.TGAM_PRIVATE_TARGETS = authority;
  t.after(() => {
    if (original === undefined) delete process.env.TGAM_PRIVATE_TARGETS;
    else process.env.TGAM_PRIVATE_TARGETS = original;
    server.close();
  });
  const tree = await library();
  const id = tree.entries.find((e) => e.name === "Find products")?.id;
  const environment = tree.entries.find((e) => e.kind === "environment")?.id;
  assert.ok(id && environment);
  const item = (await get(path + "/items/" + id, alice)).json<Item>();
  item.request.base = "http://" + authority + "/echo";
  const draft = { item, environment, timeout: 3 };
  const personal = {
    environment: environment.toUpperCase(),
    key: "token",
    value: "fictional-alice-value",
    revision: 0,
  };
  assert.equal(
    (await post(path + "/personal", personal, alice)).statusCode,
    204,
  );
  assert.equal(
    (await post(path + "/personal", personal, alice)).statusCode,
    409,
  );
  assert.equal(
    (await post(path + "/personal", personal, charlie)).statusCode,
    404,
  );
  const mine = (await library()).personal[0];
  assert.ok(mine);
  assert.equal((await library(bob)).personal.length, 0);
  assert.equal((await get(path, alice)).body.includes(personal.value), false);
  assert.equal(
    (await remove("/personal/" + mine.id, { revision: mine.revision }, bob))
      .statusCode,
    409,
  );
  const values = await db.query<{ sealed: Buffer }>(
    "SELECT sealed FROM personal_values",
  );
  assert.equal(values.rows[0]?.sealed.includes(personal.value), false);
  const restart = buildApp(
    db,
    new URL(origin),
    await provision(db, dir, "multi-user", true),
  );
  t.after(async () => {
    await restart.close();
  });
  const send = async (
    cookie: string,
    env: string | null,
    showSecrets = true,
  ) => {
    const response = await restart.inject({
      method: "POST",
      url: path + "/execute",
      payload: { ...draft, environment: env, showSecrets },
      headers: { cookie, origin },
    });
    assert.equal(response.statusCode, 200, response.body);
    const result = response.json<Result>();
    assert.equal(result.status, 200);
    const echoed = JSON.parse(result.body) as {
      method: string;
      headers: Record<string, string>;
      body: string;
    };
    assert.equal(echoed.method, "QUERY");
    assert.equal(echoed.body, item.request.body);
    assert.equal(echoed.headers["content-type"], "application/json");
    assert.equal(echoed.headers["x-client"], "tgam-web");
    assert.equal(echoed.headers["x-region"], "south");
    assert.equal(echoed.headers["x-debug"], undefined);
    assert.equal(echoed.headers.cookie, undefined);
    return echoed.headers.authorization;
  };
  assert.equal(await send(alice, environment, false), "Bearer [redacted]");
  assert.equal(await send(alice, environment), "Bearer " + personal.value);
  const editOverrides = (changes: unknown[]) =>
    post(
      path + "/variables",
      { shared: [], personal: changes, environment },
      alice,
    );
  const fallback = {
    key: "token",
    revision: 0,
    value: "all-environments",
    environment: null,
  };
  const removeSpecific = {
    key: "token",
    value: null,
    environment,
    revision: mine.revision,
  };
  assert.equal(
    (
      await editOverrides([
        fallback,
        { ...removeSpecific, revision: mine.revision + 1 },
      ])
    ).statusCode,
    409,
  );
  assert.equal((await library()).personal.length, 1);
  assert.equal((await editOverrides([fallback])).statusCode, 204);
  assert.equal(await send(alice, environment), "Bearer " + personal.value);
  assert.equal(await send(alice, null), "Bearer all-environments");
  assert.equal(
    (await editOverrides([{ ...fallback, value: null, revision: 1 }]))
      .statusCode,
    204,
  );
  const mineOnly = newItem("environment", item.parent, "Local");
  mineOnly.personal = true;
  mineOnly.settings.variables = [field("token", "personal-environment-value")];
  const created = await post(path + "/personal-environments", mineOnly, alice);
  assert.equal(created.statusCode, 200, created.body);
  const privateId = created.json<Item>().id;
  assert.equal(
    await send(alice, privateId),
    "Bearer personal-environment-value",
  );
  assert.equal(
    (await post(path + "/execute", { ...draft, environment: privateId }, bob))
      .statusCode,
    404,
  );
  assert.equal(
    (
      await post(
        path + "/execute",
        { ...draft, environment: privateId, personalRevision: 93 },
        alice,
      )
    ).statusCode,
    409,
  );
  const scripted = structuredClone(item);
  scripted.request.params.push(field("private", "{{token}}"));
  scripted.settings.auth = {
    mode: "Bearer token",
    value: "{{token}}",
    query: false,
    key: "",
  };
  const execution = randomUUID();
  scripted.settings.scripts = {
    post: {
      enabled: true,
      inheritance: {},
      code: `
    const data=tgam.response.json();
    tgam.assert(data.headers.authorization==="Bearer "+data.url.split("=")[1]);
    const sizes=tgam.response.size();
    tgam.assert(sizes.headers.accuracy==="estimated" && sizes.body.accuracy==="exact");
    tgam.assert(sizes.body.bytes===tgam.response.bytes && sizes.total.bytes===sizes.body.bytes+sizes.headers.bytes);
    tgam.assert(tgam.request.size().headers.bytes>0 && tgam.response.transfers===undefined);
    tgam.assert(tgam.variables.get("token")===undefined);
    tgam.session.set("extracted",data.headers.authorization);
  `,
    },
  };
  const begin = await post(
    path + "/scripts",
    {
      id: execution,
      seconds: 5,
      start: {
        id: execution,
        parents: [],
        item: scripted,
        environment: null,
        session: [],
        oauth: [],
        personal: ["token"],
        verify: true,
        timeout: 3,
      },
    },
    alice,
  );
  assert.equal(begin.statusCode, 200);
  const masked = await post(
    path + "/execute",
    {
      ...draft,
      item: scripted,
      script: {
        id: execution,
        hooks: true,
        shared: [],
        temporary: [],
        literal: false,
        version: (await library()).version,
      },
    },
    alice,
  );
  assert.equal(masked.statusCode, 200);
  assert.ok(!masked.body.includes(personal.value));
  assert.match(masked.json<Result>().url ?? "", /redacted/);
  const finish = {
    id: execution,
    seconds: 5,
    end: { error: null, response: masked.json<Result>() },
  };
  assert.equal((await post(path + "/scripts", finish, bob)).statusCode, 409);
  const done = await post(path + "/scripts", finish, alice);
  assert.deepEqual(done.json<{ session: unknown }>().session, [
    ["extracted", "Bearer " + personal.value],
  ]);
  assert.equal((await post(path + "/scripts", finish, alice)).statusCode, 409);
  assert.equal(await send(bob, environment), "Bearer example-token");
  assert.equal(await send(alice, null), "Bearer demo-only");
  assert.equal((await post(path + "/execute", draft, charlie)).statusCode, 404);
  assert.equal(
    (await post(path + "/execute", draft, alice, "https://other.invalid"))
      .statusCode,
    403,
  );
  assert.equal(
    (await remove("/personal/" + mine.id, { revision: mine.revision }, alice))
      .statusCode,
    204,
  );
  assert.equal(await send(alice, environment), "Bearer example-token");
  item.request.base = "{{unknown}}/echo";
  assert.match(
    (await post(path + "/execute", draft, alice)).body,
    /Missing variable: unknown/,
  );
  item.request.base = "http://169.254.169.254/";
  assert.equal((await post(path + "/execute", draft, alice)).statusCode, 403);
});

void test("Local Connector pairing is single use, session bound and limited to local execution", async (t) => {
  const { app, path, alice, post, get } = await sharedFixture(t);
  const begin = await app.inject({
    url: "/connector/begin",
    method: "POST",
    headers: { "x-tgam-desktop": "1" },
    payload: {},
  });
  assert.equal(begin.statusCode, 200);
  const { token, code } = begin.json<{ token: string; code: string }>();
  const headers = { "x-tgam-desktop": "1", authorization: "Bearer " + token };
  const me = () => app.inject({ url: "/auth/me", headers });
  assert.equal((await me()).statusCode, 401);
  assert.equal(
    (await post("/connector/approve", { code }, alice)).statusCode,
    204,
  );
  assert.equal(
    (await post("/connector/approve", { code }, alice)).statusCode,
    403,
  );
  assert.equal((await me()).statusCode, 200);
  assert.equal(
    (await app.inject({ url: "/workspaces", headers })).statusCode,
    200,
  );
  assert.notEqual((await app.inject({ url: path, headers })).statusCode, 200);
  const profile = {
    name: "Orders",
    driver: "PostgreSQL",
    host: "orders",
    database: "main",
    password: "private-test",
    overrides: { "*": { host: "never-shared" } },
  };
  assert.equal(
    (await post(path + "/connections", { profile }, alice)).statusCode,
    200,
  );
  const shared = await get(path + "/connections", alice);
  assert.equal(shared.statusCode, 200);
  assert.match(shared.body, /orders/);
  assert.doesNotMatch(shared.body, /private-test|never-shared/);
  assert.equal((await post("/auth/logout", {}, alice)).statusCode, 204);
  assert.equal((await me()).statusCode, 401);
});

void test("desktop preparation, private TLS policy, session rotation and browser isolation", async (t) => {
  const { app, db, origin, dir, path, alice, bob, library, post, get } =
    await sharedFixture(t);
  const password = (await readFile(join(dir, "fixture-users"), "utf8"))
    .split("\n")
    .find((line) => line.startsWith("alice "))
    ?.split(" ")[1];
  assert.ok(password);
  const native = { "x-tgam-desktop": "1" };
  const payload = { username: "alice", password, remember: true };
  const login = await app.inject({
    url: "/auth/login",
    method: "POST",
    payload,
    headers: native,
  });
  const token = login.headers["x-tgam-session"];
  assert.equal(login.statusCode, 200);
  assert.ok(typeof token === "string");
  assert.equal(login.headers["set-cookie"], undefined);
  const auth = { ...native, authorization: "Bearer " + token };
  const tree = await library();
  const id = tree.entries.find((e) => e.name === "Find products")?.id;
  assert.ok(id);
  const item = (await get(path + "/items/" + id, alice)).json<Item>();
  const draft = { item, environment: null, timeout: 2 };
  for (const routing of [{ proxy: "office" }, { certificate: "service" }]) {
    const result = await post(
      path + "/execute",
      { ...draft, item: { ...item, settings: { ...item.settings, routing } } },
      alice,
    );
    assert.equal(result.statusCode, 400);
    assert.match(result.body, /Local Connector/);
  }
  const send = (url: string, body: object, headers = auth) =>
    app.inject({ url, method: "POST", payload: body, headers });
  assert.equal((await post(path + "/prepare", draft, alice)).statusCode, 403);
  assert.equal((await send(path + "/execute", draft)).statusCode, 403);
  assert.equal(
    (await send(path + "/prepare", draft, { ...auth, ...{ origin } }))
      .statusCode,
    403,
  );
  const env = tree.entries.find((e) => e.kind === "environment")?.id;
  assert.ok(env);
  const secret = "fictional-desktop-value";
  assert.equal(
    (
      await post(
        path + "/personal",
        { environment: env, key: "token", value: secret, revision: 0 },
        alice,
      )
    ).statusCode,
    204,
  );
  const resolved = await send(path + "/prepare", {
    ...draft,
    environment: env,
  });
  assert.ok(
    resolved
      .json<{ headers: [string, string][] }>()
      .headers.some(
        ([k, v]) =>
          k.toLowerCase() === "authorization" && v === "Bearer " + secret,
      ),
  );
  assert.ok(!resolved.body.includes(token));
  const automation = { ...auth, "x-tgam-automation": "mcp" };
  const isolated = await send(
    path + "/prepare",
    {
      ...draft,
      environment: env,
      withoutPersonal: true,
      expectedVersion: tree.version,
    },
    automation,
  );
  assert.equal(isolated.statusCode, 200);
  assert.ok(!isolated.body.includes(secret));
  assert.equal(
    (
      await send(
        path + "/prepare",
        { ...draft, expectedVersion: tree.version + 1 },
        automation,
      )
    ).statusCode,
    409,
  );
  assert.equal(
    (await send(path + "/validate", item, automation)).statusCode,
    200,
  );
  assert.equal(
    (
      await send(
        path + "/items",
        { ...item, description: "Reviewed MCP change" },
        automation,
      )
    ).statusCode,
    200,
  );
  const audit = (await get(path + "/changes", bob)).json<
    { actor: string; operation: string; version: number }[]
  >();
  assert.equal(audit[0]?.actor, "alice");
  assert.equal(audit[0].operation, "items");
  assert.equal(audit[0].version, tree.version + 1);
  assert.equal(
    (
      await app.inject({
        url: "/settings",
        headers: { cookie: alice, "x-tgam-user": "stale-user" },
      })
    ).statusCode,
    401,
  );
  const folder = path + "/tls/" + String(item.parent);
  await post("/settings", { verify: false }, alice);
  const prepare = async () =>
    (await send(path + "/prepare", draft)).json<{
      verify: boolean;
      method: string;
      body: string;
    }>();
  assert.equal((await prepare()).verify, false);
  assert.equal((await post(folder, { verify: true }, alice)).statusCode, 204);
  const result = await prepare();
  assert.equal(result.verify, true);
  assert.equal(result.method, "QUERY");
  assert.equal(result.body, item.request.body);
  assert.deepEqual(
    (await get(path + "?settings=1", bob)).json<{ tls: object }>().tls,
    {
      verify: true,
      overrides: {},
      scriptTimeout: 5,
      scriptMemory: 54,
      scriptConcurrency: 3,
    },
  );
  assert.equal(
    (await send(path + "/prepare", { ...draft, verify: false })).json<{
      verify: boolean;
    }>().verify,
    false,
  );
  await db.query(
    "UPDATE sessions SET rotated_at=now()-interval '2 days' WHERE desktop",
  );
  const renewed = await send("/auth/renew", {});
  const next = renewed.headers["x-tgam-session"];
  assert.ok(typeof next === "string" && next !== token);
  assert.equal(
    (
      await db.query(
        "SELECT 1 FROM sessions WHERE desktop AND expires_at>now()+interval '29 days'",
      )
    ).rowCount,
    1,
  );
  assert.equal((await send(path + "/prepare", draft)).statusCode, 200);
  await db.query(
    "UPDATE sessions SET rotated_at=now()-interval '2 minutes' WHERE desktop",
  );
  assert.equal((await send(path + "/prepare", draft)).statusCode, 401);
  const rotated = { ...native, authorization: "Bearer " + next };
  assert.equal((await send("/auth/logout", {}, rotated)).statusCode, 204);
  assert.equal((await send(path + "/prepare", draft, rotated)).statusCode, 401);
  assert.equal((await send(path + "/prepare", draft)).statusCode, 401);
  assert.equal((await get("/auth/me", alice)).statusCode, 200);
});

void test("remembered cookies, desktop expiry and crossed credentials", async (t) => {
  const { db, dir, post, app, get } = await sharedFixture(t);
  const username = "alice";
  const password = (await readFile(join(dir, "fixture-users"), "utf8")).match(
    /^alice (\S+)/m,
  )?.[1];
  const payload = { username, password };
  const remembered = await post("/auth/login", { ...payload, remember: true });
  const cookie = cookieOf(remembered);
  assert.match(String(remembered.headers["set-cookie"]), /Max-Age=2592000/);
  const client = { "x-tgam-desktop": "1" };
  const login = await app.inject({
    url: "/auth/login",
    method: "POST",
    payload,
    headers: client,
  });
  const token = login.headers["x-tgam-session"];
  assert.ok(typeof token === "string");
  assert.equal(
    (await get("/auth/me", cookie.slice(0, cookie.indexOf("=") + 1) + token))
      .statusCode,
    401,
  );
  const who = (key: string) =>
    app.inject({
      url: "/auth/me",
      headers: { ...client, authorization: "Bearer " + key },
    });
  assert.equal((await who(cookie.split("=")[1] ?? "")).statusCode, 401);
  assert.equal((await who(token)).statusCode, 200);
  assert.equal(
    (
      await db.query(
        "SELECT 1 FROM sessions WHERE desktop AND NOT remembered AND expires_at BETWEEN now()+interval '23 hours' AND now()+interval '24 hours'",
      )
    ).rowCount,
    1,
  );
  await db.query(
    "UPDATE sessions SET expires_at=now()-interval '1 minute' WHERE desktop",
  );
  assert.equal((await who(token)).statusCode, 401);
  assert.equal((await get("/auth/me", cookie)).statusCode, 200);
});

void test("OAuth code, device, service grants, personal storage and concurrent rotation on actual QUERY", async (t) => {
  const {
    db,
    path,
    app,
    get,
    post,
    alice,
    bob,
    charlie,
    login,
    library,
    save,
    origin,
  } = await sharedFixture(t);
  const original = process.env.TGAM_PRIVATE_TARGETS;
  const previous = process.env.TGAM_OAUTH_PASSWORD;
  const secret = randomBytes(12).toString("hex");
  process.env.TGAM_OAUTH_PASSWORD = secret;
  t.after(() => {
    if (previous === undefined) delete process.env.TGAM_OAUTH_PASSWORD;
    else process.env.TGAM_OAUTH_PASSWORD = previous;
  });
  const fixture = echoService("server", provider("server", origin, 0)).listen(
    0,
    "127.0.0.1",
  );
  await once(fixture, "listening");
  const addr = fixture.address();
  assert.ok(addr && typeof addr !== "string");
  const authority = "127.0.0.1:" + String(addr.port);
  process.env.TGAM_PRIVATE_TARGETS = authority;
  t.after(() => {
    fixture.close();
    if (original === undefined) delete process.env.TGAM_PRIVATE_TARGETS;
    else process.env.TGAM_PRIVATE_TARGETS = original;
  });
  const tree = await library();
  const itemFor = async (name: string) => {
    const id = tree.entries.find((e) => e.name === name)?.id;
    assert.ok(id);
    return (await get(path + "/items/" + id, alice)).json<Item>();
  };
  const root = await itemFor("OAuth Playground");
  const base = "http://" + authority;
  root.settings.variables[0] = {
    key: "provider",
    value: base,
    enabled: true,
    description: "",
  };
  root.settings.familiar = ["https://example.org"];
  await save(root);
  let item = await itemFor("QUERY · Short lifetime");
  const env = tree.entries.find((e) => e.kind === "environment")?.id;
  assert.ok(env);
  const op = (op: string, params: object = {}, who = alice) =>
    post(path + "/oauth", { item, environment: null, op, ...params }, who);
  const status = async () => {
    const res = await op("status");
    assert.equal(res.statusCode, 200, res.body);
    return res.json<OAuthStatus>();
  };
  const settings = async (extra: object = {}) => {
    const { stamp } = await status();
    const res = await op("settings", { stamp, allowHttp: true, ...extra });
    assert.equal(res.statusCode, 200, res.body);
    return stamp;
  };
  const send = async (confirmed?: string) =>
    post(
      path + "/execute",
      { item, environment: null, confirmed, timeout: 3 },
      alice,
    );
  assert.equal((await op("status", {}, charlie)).statusCode, 404);
  const local = await post(
    path + "/personal-environments",
    { ...newItem("environment", null, "Local OAuth"), personal: true },
    alice,
  );
  const own = { environment: local.json<Item>().id };
  const state = await op("status", own);
  assert.equal(state.statusCode, 200, state.body);
  assert.equal(
    (
      await op("settings", {
        ...own,
        stamp: state.json<OAuthStatus>().stamp,
        allowHttp: true,
      })
    ).statusCode,
    200,
  );
  assert.equal((await op("status", own, bob)).statusCode, 404);
  assert.equal(
    (await op("get", { stamp: (await status()).stamp })).statusCode,
    400,
  );
  const stamp = await settings();
  const start = async () => {
    const res = await op("get", { stamp });
    assert.equal(res.statusCode, 200, res.body);
    const { url, attempt } = res.json<OAuthStatus>();
    assert.ok(url && attempt);
    const cookie = res.headers["set-cookie"];
    assert.equal(typeof cookie, "string");
    assert.ok(typeof cookie === "string");
    const flow = cookie.split(";")[0];
    assert.ok(flow);
    const urlObj = new URL(url);
    assert.equal(urlObj.searchParams.get("code_challenge_method"), "S256");
    const page = await fetch(base + urlObj.pathname + urlObj.search);
    const ticket = (await page.text()).match(
      /name="ticket" value="([^"]+)"/,
    )?.[1];
    assert.ok(ticket);
    const consent = async (decision: string) => {
      const result = await fetch(base + urlObj.pathname, {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({
          decision,
          ticket,
          username: "olivia",
          password: secret,
        }),
      });
      const location = result.headers.get("location");
      assert.ok(location);
      return location.slice(origin.length + 4);
    };
    return { flow, attempt, consent };
  };
  const cancelled = await start();
  assert.equal(
    (await op("cancel", { attempt: cancelled.attempt })).statusCode,
    200,
  );
  assert.equal(
    (await get(await cancelled.consent("allow"), cancelled.flow)).statusCode,
    400,
  );
  const denied = await start();
  const denial = await denied.consent("deny");
  assert.equal((await get(denial, denied.flow)).statusCode, 200);
  assert.match(
    (await op("poll", { stamp, attempt: denied.attempt })).body,
    /access_denied/,
  );
  const { flow, attempt, consent } = await start();
  const cb = await consent("allow");
  assert.equal((await get(cb)).statusCode, 400);
  assert.equal(
    (await get(cb.replace("state=", "state=x"), flow)).statusCode,
    400,
  );
  assert.equal((await get(cb, flow)).statusCode, 200);
  assert.equal((await get(cb, flow)).statusCode, 400);
  assert.equal(
    (await op("poll", { stamp, attempt }, await login("alice"))).statusCode,
    400,
  );
  const done = await op("poll", { stamp, attempt });
  assert.equal(done.statusCode, 200, done.body);
  assert.ok(done.json<OAuthStatus>().acquired);
  assert.equal((await op("poll", { stamp, attempt })).statusCode, 400);
  assert.ok(!(await op("status", {}, bob)).json<OAuthStatus>().acquired);
  assert.ok(
    !(await op("status", { environment: env })).json<OAuthStatus>().acquired,
  );
  const token = (await op("reveal", { stamp })).json<OAuthStatus>().access;
  assert.ok(token);
  const rows = await db.query<{ sealed: Buffer; environment: string | null }>(
    "SELECT sealed,environment FROM oauth_private",
  );
  assert.equal(rows.rows.length, 2);
  assert.ok(rows.rows.some((r) => r.environment === own.environment));
  assert.ok(rows.rows.some((r) => r.environment === null));
  assert.ok(rows.rows.every((r) => !r.sealed.includes(token)));
  assert.ok(!JSON.stringify(await library()).includes(token));
  const first = (await send()).json<Confirmation>();
  assert.match(first.confirm, /Unfamiliar/);
  const child = await itemFor("Short lifetime");
  child.settings.familiar = [];
  await save(child);
  const warning = (await send()).json<Confirmation>();
  assert.doesNotMatch(warning.confirm, /Unfamiliar/);
  const sent = await send(warning.stamp);
  assert.equal(sent.statusCode, 200, sent.body);
  assert.ok(!sent.body.includes(token));
  const wire = JSON.parse(sent.json<Result>().body) as {
    count: number;
    body: string;
    method: string;
    headers: Record<string, string>;
    identity: string;
  };
  assert.equal(wire.method, "QUERY");
  assert.equal(wire.identity, "olivia");
  assert.equal(wire.count, 1);
  assert.equal(wire.body, item.request.body);
  assert.equal(wire.headers["content-type"], "application/json");
  assert.equal(wire.headers["x-region"], "south");
  assert.equal(wire.headers.authorization, "Bearer [redacted]");
  await new Promise((resolve) => setTimeout(resolve, 6100));
  const expired = (await send()).json<Confirmation>();
  assert.match(expired.confirm, /Expired/);
  assert.equal((await send(expired.stamp)).json<Result>().status, 401);
  await settings({ auto: true });
  const before = (await send()).json<Confirmation>();
  const replies = await Promise.all([send(before.stamp), send(before.stamp)]);
  for (const r of replies) {
    assert.equal(r.statusCode, 200, r.body);
    const result = r.json<Result | Confirmation>();
    const response =
      "stamp" in result ? (await send(result.stamp)).json<Result>() : result;
    assert.equal(response.status, 200);
    assert.match(response.body, /"generation":2/);
  }
  item.request.method = "POST";
  item.request.base = "{{provider}}/protected/401";
  for (const count of [1, 2]) {
    const confirmation = (await send()).json<Confirmation>();
    const rejected = (await send(confirmation.stamp)).json<Result>();
    assert.equal(rejected.status, 401);
    assert.equal((JSON.parse(rejected.body) as { count: number }).count, count);
  }
  assert.equal((await op("refresh", { stamp })).statusCode, 200);
  assert.equal((await op("revoke", { stamp })).statusCode, 200);
  assert.ok(!(await status()).acquired);
  item = await itemFor("QUERY · Inventory service");
  const clientStamp = await settings({ secret: "wrong" });
  assert.match(
    (await op("get", { stamp: clientStamp })).body,
    /invalid_client/,
  );
  await settings({ secret });
  assert.ok(
    (await op("get", { stamp: clientStamp })).json<OAuthStatus>().acquired,
  );
  assert.equal((await op("remove", { stamp: clientStamp })).statusCode, 200);
  item = await itemFor("QUERY · Device code");
  const deviceConfig = tree.oauth?.find((c) => c.name === "Device code");
  assert.ok(deviceConfig);
  const custom = {
    ...deviceConfig,
    id: "",
    revision: 0,
    name: "Device custom",
    headerPrefix: "Token",
    tokenSelection: "id",
    scope: "products.read openid",
    tokenQuery: [field("phase", "exchange")],
    exchangeHeaders: [field("X-Exchange", "yes")],
    tokenParams: [field("audience", "initial")],
    refreshUrl: "{{provider}}/refresh",
    refreshQuery: [field("phase", "rotation")],
    refreshHeaders: [field("X-Refresh", "yes")],
    refreshParams: [field("audience", "renew")],
  };
  const created = await post(path + "/oauth-config", custom, alice);
  assert.equal(created.statusCode, 200, created.body);
  item.settings.auth = {
    mode: "OAuth 2.0",
    key: created.json<{ id: string }>().id,
    value: "",
    query: false,
  };
  item.request.base = "{{provider}}/protected/custom";
  const device = await settings();
  assert.equal((await status()).refreshUrl, base + "/refresh?phase=rotation");
  const d = (await op("get", { stamp: device })).json<OAuthStatus>();
  assert.ok(d.code);
  const poll = () => op("poll", { stamp: device, attempt: d.attempt });
  assert.ok((await poll()).json<OAuthStatus>().attempt);
  await fetch(base + "/activate", {
    method: "POST",
    body: new URLSearchParams({
      username: "daniel",
      password: secret,
      decision: "allow",
      code: d.code,
    }),
  });
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.ok((await poll()).json<OAuthStatus>().acquired);
  const idToken = (await op("reveal", { stamp: device })).json<OAuthStatus>()
    .access;
  assert.ok(idToken);
  for (const generation of [1, 2]) {
    if (generation === 2)
      assert.equal((await op("refresh", { stamp: device })).statusCode, 200);
    const confirmed = (await send()).json<Confirmation>();
    const result = (await send(confirmed.stamp)).json<Result>();
    assert.equal(result.status, 200);
    assert.match(result.body, /id-daniel/);
    assert.match(result.body, /Token \[redacted\]/);
    assert.ok(result.body.includes('"generation":' + String(generation)));
  }
  const manual = await post(
    path + "/oauth-config",
    {
      ...blankOAuth(),
      grant: "Manual token",
      name: "Private paste",
      headerPrefix: "",
    },
    alice,
  );
  assert.equal(manual.statusCode, 200, manual.body);
  item.settings.auth.key = manual.json<{ id: string }>().id;
  item.request.base = "{{provider}}/protected/raw";
  const m = await settings();
  assert.equal(
    (await op("get", { stamp: m, manualToken: idToken })).statusCode,
    200,
  );
  assert.equal(
    (await op("get", { stamp: m, manualToken: "bad\r\nheader" })).statusCode,
    422,
  );
  assert.equal(
    (await op("reveal", { stamp: m })).json<OAuthStatus>().access,
    idToken,
  );
  assert.ok(!JSON.stringify(await library()).includes(idToken));
  assert.ok(!(await op("status", {}, bob)).json<OAuthStatus>().acquired);
  const confirmRaw = (await send()).json<Confirmation>();
  const raw = (await send(confirmRaw.stamp)).json<Result>();
  assert.equal(raw.status, 200);
  assert.ok(!raw.body.includes(idToken));
  assert.equal((await op("remove", { stamp: m })).statusCode, 200);
  const variableConfig = {
    ...blankOAuth(),
    name: "Variable credential",
    grant: "Manual token",
    placement: "query",
    credentialRefs: { manualToken: "{{sample}}" },
  };
  assert.equal(
    (
      await post(
        path + "/oauth-config",
        { ...variableConfig, credentialRefs: { manualToken: idToken } },
        alice,
      )
    ).statusCode,
    400,
  );
  const ref = await post(path + "/oauth-config", variableConfig, alice);
  assert.equal(ref.statusCode, 200, ref.body);
  item.settings.auth.key = ref.json<{ id: string }>().id;
  item.request.base = "{{provider}}/protected/query";
  // A shared secure credential is the fallback, followed by a user override.
  // An explicitly supplied OAuth token still takes precedence over both.
  const sharedEnv = await save(
    newItem("environment", null, "Credential precedence"),
  );
  sharedEnv.settings.variables = [
    { ...field("sample", "shared-default"), secure: true },
  ];
  await save(sharedEnv);
  const selected = { environment: sharedEnv.id };
  const useToken = async (expected: string, explicit?: string) => {
    const stamp = (await op("status", selected)).json<OAuthStatus>().stamp;
    const obtained = await op("get", {
      ...selected,
      stamp,
      manualToken: explicit,
    });
    assert.equal(obtained.statusCode, 200, obtained.body);
    assert.equal(
      (await op("reveal", { ...selected, stamp })).json<OAuthStatus>().access,
      expected,
    );
  };
  await useToken("shared-default");
  assert.equal(
    (
      await post(
        path + "/personal",
        { ...selected, key: "sample", value: "private-override", revision: 0 },
        alice,
      )
    ).statusCode,
    204,
  );
  await useToken("private-override");
  await useToken("oauth-explicit", "oauth-explicit");
  const personal = local.json<Item>();
  personal.settings.variables = [field("sample", idToken)];
  const updated = await post(path + "/personal-environments", personal, alice);
  assert.equal(updated.statusCode, 200, updated.body);
  const variableStatus = async () =>
    (await op("status", own)).json<OAuthStatus>();
  const viaVariable = await variableStatus();
  assert.ok(viaVariable.hasVariableToken);
  assert.ok(!JSON.stringify(viaVariable).includes(idToken));
  assert.equal(
    (await op("get", { ...own, stamp: viaVariable.stamp })).statusCode,
    200,
  );
  const querySend = async (confirmed?: string) =>
    post(path + "/execute", { item, ...own, confirmed, timeout: 3 }, alice);
  const queryConfirm = (await querySend()).json<Confirmation>();
  const resultByQuery = (await querySend(queryConfirm.stamp)).json<Result>();
  assert.equal(resultByQuery.status, 200);
  assert.ok(!JSON.stringify(resultByQuery).includes(idToken));
  const reset = updated.json<Item>();
  reset.settings.variables = [];
  assert.equal(
    (await post(path + "/personal-environments", reset, alice)).statusCode,
    200,
  );
  const changedVariable = await variableStatus();
  assert.ok(changedVariable.changed);
  assert.equal(
    (
      await op("get", {
        ...own,
        stamp: changedVariable.stamp,
        manualToken: idToken,
      })
    ).statusCode,
    200,
  );
  assert.ok(!JSON.stringify(await library()).includes(idToken));
  item = await itemFor("QUERY · Device code");
  await settings();
  const cfg = tree.oauth?.find((c) => c.name === "Device code");
  assert.ok(cfg);
  assert.equal(
    (await post(path + "/oauth-config", { ...cfg, secret }, alice)).statusCode,
    400,
  );
  assert.equal(
    (await post(path + "/oauth-config", { ...cfg, scope: "changed" }, alice))
      .statusCode,
    200,
  );
  assert.equal(
    (await post(path + "/oauth-config", cfg, alice)).statusCode,
    409,
  );
  assert.equal((await status()).changed, true);
  assert.equal((await send()).statusCode, 400);
  assert.equal(
    (
      await app.inject({
        method: "DELETE",
        url: path + "/oauth-config",
        headers: { origin, cookie: alice },
        payload: { ...cfg, revision: 2 },
      })
    ).statusCode,
    400,
  );
});

void test("script workers stay bound to web session, workspace and phase deadline", async (t) => {
  const { alice, bob, charlie, path, post } = await sharedFixture(t);
  const item = newItem("request", null, "worker");
  const start = (code: string) => {
    const id = randomUUID();
    item.settings.scripts = {
      pre: { code, enabled: true, inheritance: {} },
      post: { code: "console.log(tgam.run.x)", enabled: true, inheritance: {} },
    };
    return {
      id,
      seconds: 1,
      start: {
        id,
        parents: [],
        item,
        session: [],
        oauth: [],
        environment: null,
        personal: [],
        verify: true,
        timeout: 30,
        location: "desktop",
      },
    };
  };
  const url = path + "/scripts";
  assert.equal(
    (await post("/settings", { verify: true, scriptTimeout: 3601 }, alice))
      .statusCode,
    400,
  );
  assert.equal(
    (await post("/settings", { verify: true, scriptTimeout: 61 }, alice))
      .statusCode,
    204,
  );
  const first = start(
    'console.log(tgam.execution.location);tgam.run.x="first"',
  );
  assert.equal((await post(url, first, charlie)).statusCode, 404);
  const pre = await post(url, first, alice);
  assert.equal(pre.statusCode, 200, pre.body);
  assert.match(pre.body, /"message":"server"/);
  const end = {
    id: first.id,
    seconds: 1,
    end: {
      error: {
        type: "timeout",
        code: "TIMEOUT",
        message: "Timed out",
        elapsed: 1000,
      },
    },
  };
  assert.equal((await post(url, end, bob)).statusCode, 409);
  assert.match((await post(url, end, alice)).body, /"message":"first"/);
  assert.equal((await post(url, end, alice)).statusCode, 409);
  const waiting = await post(url, start("await tgam.sleep(5000)"), alice);
  assert.match(waiting.body, /timed out/);
  const stuck = await post(url, start("while(true){}"), alice);
  assert.match(stuck.body, /timed out/);
  const next = start('console.log("alive")');
  assert.match((await post(url, next, alice)).body, /alive/);
  await post(url, { id: next.id }, alice);
  assert.equal(
    (await post(url, { ...end, id: next.id }, alice)).statusCode,
    409,
  );
});

void test("shared script writes merge independent keys and roll back conflicting sets", async (t) => {
  const { alice, bob, charlie, library, save, path, post } =
    await sharedFixture(t);
  const a = await save(newItem("collection", null, "State"));
  const b = await save(newItem("environment", null, "Scope"));
  const write = (id: string, key: string, value: string) => ({
    id,
    key,
    before: null,
    after: field(key, value),
  });
  const url = path + "/variables";
  const left = write(a.id, "a", "one"),
    right = write(a.id, "a", "two");
  assert.equal((await post(url, [left], charlie)).statusCode, 404);
  const race = await Promise.all([
    post(url, [left], alice),
    post(url, [right], bob),
  ]);
  assert.deepEqual(race.map((r) => r.statusCode).sort(), [204, 409]);
  const losing = race[0].statusCode === 204 ? right : left;
  assert.equal(
    (await post(url, [write(b.id, "rollback", "x"), losing], bob)).statusCode,
    409,
  );
  assert.equal(
    (await post(url, [write(a.id, "b", "three")], alice)).statusCode,
    204,
  );
  const tree = await library(bob);
  assert.deepEqual(
    tree.entries.find((e) => e.id === b.id)?.settings.variables,
    [],
  );
  assert.deepEqual(
    tree.entries
      .find((e) => e.id === a.id)
      ?.settings.variables.map((f) => f.key),
    ["a", "b"],
  );
});

void test("target JWT survives masking collisions, shared extraction and later QUERY authentication", async (t) => {
  const { alice, library, path, post } = await sharedFixture(t);
  const server = echoService().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const authority = "127.0.0.1:" + String(address.port);
  const previous = process.env.TGAM_PRIVATE_TARGETS;
  process.env.TGAM_PRIVATE_TARGETS = authority;
  t.after(() => {
    server.close();
    if (previous === undefined) delete process.env.TGAM_PRIVATE_TARGETS;
    else process.env.TGAM_PRIVATE_TARGETS = previous;
  });
  const tree = await library();
  const env = tree.entries.find((e) => e.kind === "environment");
  assert.ok(env);
  const item = newItem("request", null, "Login");
  item.request.base = "http://" + authority + "/auth-check";
  // A one-character credential deliberately collides with the ID and token.
  item.settings.auth = {
    mode: "API key",
    key: "X-Demo",
    value: "1",
    query: false,
  };
  item.settings.scripts = {
    post: {
      enabled: true,
      inheritance: {},
      code: `
    const data=tgam.response.json();
    tgam.assert(data.id===123);
    tgam.assert(tgam.response.headers.get("Authorization")==="Bearer "+data.token);
    tgam.assert(tgam.response.headers.getAll("Set-Cookie").length===2);
    tgam.environment.set("labJwt",data.token);
    tgam.request.pass("token received");
  `,
    },
  };
  const id = randomUUID();
  const begin = await post(
    path + "/scripts",
    {
      id,
      seconds: 5,
      start: {
        id,
        item,
        parents: [],
        environment: env,
        personal: [],
        session: [],
        oauth: [],
        timeout: 3,
        verify: true,
      },
    },
    alice,
  );
  assert.equal(begin.statusCode, 200);
  const draft = { item, environment: env.id, timeout: 3 };
  const result = await post(
    path + "/execute",
    {
      ...draft,
      script: {
        id,
        hooks: true,
        version: tree.version,
        shared: [],
        temporary: [],
        literal: false,
      },
    },
    alice,
  );
  assert.equal(result.statusCode, 200);
  assert.equal(result.json<Result>().status, 401);
  assert.match(result.json<Result>().body, /\*23/);
  const finished = await post(
    path + "/scripts",
    { id, seconds: 5, end: { error: null } },
    alice,
  );
  const output = finished.json<{
    changes: object[];
    verdict: { status: string };
  }>();
  assert.equal(output.verdict.status, "success");
  assert.equal(
    (await post(path + "/variables", output.changes, alice)).statusCode,
    204,
  );
  item.request.method = "QUERY";
  item.settings.auth = {
    mode: "Bearer token",
    value: "{{labJwt}}",
    key: "",
    query: false,
  };
  delete item.settings.scripts;
  const authenticated = await post(path + "/execute", draft, alice);
  assert.equal(authenticated.json<Result>().status, 200);
});

void test("interchange is scoped, atomic, revision checked and reversible", async (t) => {
  const { alice, bob, charlie, path, get, post, save } = await sharedFixture(t);
  const endpoint = path + "/exchange";
  type Snapshot = import("../../../../common/api/interchange.js").Snapshot;
  const snapshot = async () => (await get(endpoint, alice)).json<Snapshot>();
  const start = await snapshot();
  assert.equal((await get(endpoint, charlie)).statusCode, 404);
  assert.ok(!JSON.stringify(start).includes("personal_values"));
  const root = {
    ...newItem("collection", null, "Import test"),
    position: 1,
    id: randomUUID(),
  };
  const q = {
    ...newItem("request", root.id, "Find"),
    externalId: "postman-example-id",
    position: 2,
    id: randomUUID(),
  };
  q.request.method = "QUERY";
  q.request.mode = "JSON";
  q.request.body = '{"ok":true}';
  q.request.paths = [field("id", "a/b")];
  q.settings.book = { docs: "notes", examples: [] };
  const batch = {
    version: start.version,
    label: "Native",
    changes: [
      q,
      {
        ...newItem("environment", root.id, "Imported"),
        position: 3,
        id: randomUUID(),
      },
      root,
    ],

    remove: [],
  };
  const bad = {
    ...root,
    settings: { ...root.settings, book: { examples: "bad" } },
  };
  assert.equal(
    (await post(endpoint, { ...batch, changes: [q, bad] }, alice)).statusCode,
    400,
  );
  assert.deepEqual(await snapshot(), start);
  const accepted = await post(endpoint, batch, alice);
  assert.equal(accepted.statusCode, 200, accepted.body);
  const saved = await snapshot();
  assert.equal(saved.version, start.version + 1);
  assert.equal(
    saved.items.find((x) => x.id === q.id)?.externalId,
    q.externalId,
  );
  assert.equal(
    saved.items.find((x) => x.id === root.id)?.externalId,
    "tgam-" + root.id,
  );
  assert.ok(!("links" in saved));
  assert.deepEqual(saved.items.find((x) => x.id === q.id)?.request, q.request);
  assert.equal(saved.items.find((x) => x.name === "Imported")?.parent, root.id);
  assert.equal((await post(endpoint, batch, bob)).statusCode, 409);
  const history = async () =>
    (await get(path + "/imports", alice)).json<{ id: string }[]>()[0]?.id ?? "";
  const undo = path + "/imports/" + (await history()) + "/undo";
  assert.equal((await post(undo, {}, bob)).statusCode, 403);
  const restored = await post(undo, {}, alice);
  assert.equal(restored.statusCode, 200, restored.body);
  assert.deepEqual((await snapshot()).items, start.items);
  assert.ok(!("links" in (await snapshot())));
  batch.version = (await snapshot()).version;
  assert.equal((await post(endpoint, batch, alice)).statusCode, 200);
  await save(newItem("collection", null, "Concurrent edit"), bob);
  assert.equal(
    (await post(path + "/imports/" + (await history()) + "/undo", {}, alice))
      .statusCode,
    409,
  );
});

void test("server rejects file staging, accepts generated multipart and isolates downloads", async (t) => {
  const { app, alice, bob, path, library, get, post, origin, remove } =
    await sharedFixture(t);
  const server = echoService().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const authority = "127.0.0.1:" + String(address.port),
    target = "http://" + authority;
  const before = process.env.TGAM_PRIVATE_TARGETS;
  process.env.TGAM_PRIVATE_TARGETS = authority;
  t.after(() => {
    server.close();
    if (before) process.env.TGAM_PRIVATE_TARGETS = before;
    else delete process.env.TGAM_PRIVATE_TARGETS;
  });
  const itemId = (await library()).entries.find(
    (e) => e.name === "Mixed parts",
  )?.id;
  assert.ok(itemId);
  const item = (await get(path + "/items/" + itemId, alice)).json<Item>();
  const parts = item.request.payload?.parts;
  assert.ok(parts);
  const id = randomUUID(),
    endpoint = "/payload/" + id;
  const files: Record<
    string,
    { name: string; size: number; generated?: string }
  > = {};
  const draft = {
    item,
    environment: null,
    timeout: 4,
    transfer: { id, files, origin: target },
  };
  const pdf = Buffer.from("2550444600ff", "hex");
  const preview = await post(
    path + "/transfer",
    {
      method: "POST",
      address: target + "/payload/inspect",
      headers: [],
      body: "",
      binary: pdf.toString("base64"),
    },
    alice,
  );
  assert.equal(preview.statusCode, 200);
  assert.equal(
    (JSON.parse(preview.json<Result>().body) as { hex: string }).hex,
    pdf.toString("hex"),
  );
  item.request.base = target + "/payload/307";
  assert.equal((await post(path + "/execute", draft, alice)).statusCode, 400);
  for (const p of parts.filter((p) => p.enabled && p.kind === "File")) {
    const data = p.key === "document" ? pdf : Buffer.alloc(0);
    files[p.id] = { name: "private.bin", size: data.length };
    const response = await app.inject({
      method: "POST",
      url: path + endpoint + "?slot=" + p.id,
      payload: data,
      headers: {
        origin,
        cookie: alice,
        "content-type": "application/octet-stream",
      },
    });
    assert.ok([404, 415].includes(response.statusCode));
    assert.equal((await post(path + "/execute", draft, alice)).statusCode, 400);
    files[p.id] = {
      name: "private.bin",
      size: data.length,
      generated: data.toString("base64"),
    };
  }
  const result = await post(path + "/execute", draft, alice);
  assert.equal(result.statusCode, 200, result.body.slice(0, 256));
  const body = result.json<Result>();
  const wire = JSON.parse(body.body) as {
    method: string;
    parts: { hex: string; headers: string[] }[];
  };
  assert.equal(wire.method, "QUERY");
  assert.deepEqual(
    wire.parts.map((p) => p.hex),
    [
      Buffer.from("invoice").toString("hex"),
      pdf.toString("hex"),
      Buffer.from("urgent").toString("hex"),
      "",
    ],
  );
  assert.match(wire.parts[1]?.headers[0] ?? "", /invoice.pdf/);
  assert.deepEqual(
    body.trace?.map((x) => x.status),
    [307, 200],
  );
  assert.equal(
    (await get(path + endpoint + "?download=1", bob)).statusCode,
    404,
  );
  assert.equal(
    (await get(path + endpoint + "?download=1", alice)).body,
    body.body,
  );
  assert.doesNotMatch(
    (await get(path + "/exchange", alice)).body,
    /private.bin/,
  );
  await remove(endpoint, {}, alice);
  assert.equal((await get(path + endpoint, alice)).statusCode, 404);
  item.request.mode = "None";
  item.request.base = target + "/payload/error.zip";
  const error = (await post(path + "/execute", draft, alice)).json<Result>();
  assert.equal(error.status, 422);
  assert.equal(
    (await get(path + endpoint + "?download=1", alice)).rawPayload.toString(
      "base64",
    ),
    error.raw,
  );
  await remove(endpoint, {}, alice);
  item.request.base = target + "/payload/large";
  const large = (await post(path + "/execute", draft, alice)).json<Result>();
  assert.equal(large.bytes, 8388608);
  assert.ok(large.truncated && !large.incomplete);
  assert.equal(Buffer.from(large.raw ?? "", "base64").length, 2097152);
  assert.ok(
    (await get(path + endpoint + "?download=1", alice)).rawPayload.equals(
      Buffer.alloc(8388608, 171),
    ),
  );
  await remove(endpoint, {}, alice);
  item.request.base = target + "/payload/303";
  const redirect = (await post(path + "/execute", draft, alice)).json<Result>();
  assert.equal(redirect.status, 303);
  assert.equal(redirect.trace?.length, 1);
  await remove(endpoint, {}, alice);
});

void test("app skins persist per account independently of other settings", async (t) => {
  const { alice, bob, post, get, login } = await sharedFixture(t);
  const settings = async (cookie: string) =>
    (await get("/settings", cookie)).json<{
      skin: string;
      verify: boolean;
      editor: unknown;
    }>();
  const before = await settings(alice);
  assert.equal(before.skin, "tgam");
  assert.equal(
    (await post("/settings/skin", { skin: "nord" })).statusCode,
    401,
  );
  assert.equal(
    (await post("/settings/skin", { skin: "nord" }, alice)).statusCode,
    204,
  );
  for (const skin of ["constructor", "missing", null, ["dark"]])
    assert.equal(
      (await post("/settings/skin", { skin }, alice)).statusCode,
      400,
    );
  assert.deepEqual(await settings(await login("alice")), {
    ...before,
    skin: "nord",
  });
  assert.equal((await settings(bob)).skin, "tgam");
  const editor = { account: { theme: "High Contrast Dark" } };
  assert.equal(
    (await post("/settings", { verify: false, editor }, alice)).statusCode,
    204,
  );
  assert.equal((await settings(alice)).skin, "nord");
  assert.equal(
    (await post("/settings/skin", { skin: "tgam" }, alice)).statusCode,
    204,
  );
  assert.deepEqual(await settings(alice), { ...before, verify: false, editor });
});

void test("native export migration changes only retired defaults and preserves personal settings", async (t) => {
  const { db } = await instance(t);
  const settings = {
    applicationLanguage: "ja-JP",
    timeout: 45,
    warnPublish: false,
  };
  const current = { ...settings, format: "TGAM Native JSON" };
  const other = { ...settings, format: "OpenAPI 3.2.0" };
  const cases = [
    { ...settings, format: "TGAM Native JSON 1.0" },
    { ...settings, format: "TGAM Native JSON 1.1" },
    { ...settings, format: "TGAM Native JSON 1.2" },
    current,
    other,
    settings,
  ];
  for (const [i, preferences] of cases.entries()) {
    await db.query(
      "INSERT INTO users(username, display_name, password_hash, preferences) VALUES ($1, 'Migration', 'unused', $2)",
      ["migration" + String(i), preferences],
    );
  }
  await db.query(
    await readFile(
      new URL("../../migrations/018_native_export_format.sql", import.meta.url),
      "utf8",
    ),
  );
  const { rows } = await db.query<{ preferences: unknown }>(
    "SELECT preferences FROM users WHERE username LIKE 'migration%' ORDER BY username",
  );
  assert.deepEqual(
    rows.map((r) => r.preferences),
    [current, current, current, current, other, settings],
  );
});

void test("account defaults and individual warning choices merge only for the signed-in user", async (t) => {
  const { alice, bob, post, get, login } = await sharedFixture(t);
  const read = async (cookie: string) =>
    (await get("/settings", cookie)).json<{
      preferences: unknown;
      verify: boolean;
      skin: string;
    }>();
  const before = await read(bob);
  const preferences = {
    applicationLanguage: "ja-JP",
    scriptingLanguage: "en-US",
    timeout: 45,
    otherTab: "Headers",
    response: "Formatted",
    grouping: "Paths",
    warnPublish: false,
  };
  assert.equal((await post("/settings", { preferences })).statusCode, 401);
  assert.equal(
    (
      await post(
        "/settings",
        { verify: false, skin: "nord", preferences },
        alice,
      )
    ).statusCode,
    204,
  );
  assert.equal(
    (await post("/settings", { preferences: { warnCancel: false } }, alice))
      .statusCode,
    204,
  );
  for (const bad of [
    null,
    [],
    { timeout: 0 },
    { timeout: 3601 },
    { getTab: "Variables" },
    { applicationLanguage: "application" },
    { scriptingLanguage: "system" },
    { applicationLanguage: "xx" },
    { warnCancel: 1 },
    { loadRemote: true },
    { allow: "*" },
    { format: "other" },
    { format: "TGAM Native JSON 1.2" },
  ])
    assert.equal(
      (await post("/settings", { preferences: bad }, alice)).statusCode,
      400,
    );
  const result = await read(await login("alice"));
  assert.deepEqual(result.preferences, { ...preferences, warnCancel: false });
  for (const key of ["Postman:w:c", "Requestly:w:c", "Postman:w:d"])
    assert.equal(
      (
        await post(
          "/settings",
          { preferences: { scriptTranslation: { [key]: true } } },
          alice,
        )
      ).statusCode,
      204,
    );
  assert.equal(
    (
      await post(
        "/settings",
        { preferences: { scriptTranslation: { "Postman:w:c": "yes" } } },
        alice,
      )
    ).statusCode,
    400,
  );
  assert.deepEqual((await read(alice)).preferences, {
    ...(result.preferences as object),
    scriptTranslation: {
      "Postman:w:c": true,
      "Postman:w:d": true,
      "Requestly:w:c": true,
    },
  });
  assert.equal(result.verify, false);
  assert.equal(result.skin, "nord");
  assert.deepEqual(await read(bob), before);
});

void test("editor settings are personal and Markdown, images and comments follow request revisions", async (t) => {
  const { alice, bob, path, post, get, library, save } = await sharedFixture(t);
  const editor = { account: { size: 15 }, desktop: { numbers: false } };
  assert.equal(
    (await post("/settings", { verify: true, editor }, alice)).statusCode,
    204,
  );
  assert.deepEqual(
    (await get("/settings", alice)).json<{ editor: unknown }>().editor,
    editor,
  );
  assert.deepEqual(
    (await get("/settings", bob)).json<{ editor: unknown }>().editor,
    {},
  );
  const id = (await library()).entries.find(
    (e) => e.name === "Commented QUERY",
  )?.id;
  assert.ok(id);
  const read = async () =>
    (await get(path + "/items/" + id, alice)).json<Item>();
  const original = await read(),
    draft = structuredClone(original);
  assert.equal(original.request.stripComments, true);
  assert.equal(original.request.method, "QUERY");
  assert.ok(draft.settings.book?.docs?.includes("\r\n"));
  assert.ok(draft.settings.book);
  draft.settings.book.docs =
    (draft.settings.book.docs ?? "") + "\r\n<private>\r\n";
  draft.request.body = "/* unfinished";
  await save(draft, bob);
  assert.equal((await post(path + "/items", original, alice)).statusCode, 409);
  const current = await read();
  assert.deepEqual(current.settings.book, draft.settings.book);
  assert.equal(current.request.body, draft.request.body);
  assert.equal(current.request.stripComments, true);
  current.settings.book = {
    assets: { "../escape.png": { type: "image/png", data: "AAAA" } },
  };
  assert.equal((await post(path + "/items", current, alice)).statusCode, 400);
});

import { TOTP } from "otpauth";
import { writeFile } from "node:fs/promises";

void test("activation, least privilege, recovery, TOTP replay and session revocation", async (t) => {
  const { dir, post, get, db } = await instance(t);
  const password = randomBytes(24).toString("hex");
  const admin = cookieOf(
    await post("/setup", {
      username: "owner",
      displayName: "Owner",
      password,
      confirmPassword: password,
      setupKey: (await readFile(join(dir, "setup-key"), "utf8")).trim(),
    }),
  );
  const manage = (body: object) => post("/admin", body, admin);
  const login = { username: "member", password };
  const activate = (
    await manage({
      action: "create",
      username: login.username,
      displayName: "Member",
    })
  ).json<{ code: string }>();
  assert.ok(activate.code);
  assert.equal((await post("/auth/login", login)).statusCode, 401);
  const reset = (code: string) => post("/auth/recover", { code, password });
  assert.equal((await reset(activate.code)).statusCode, 200);
  assert.equal((await reset(activate.code)).statusCode, 403);
  const member = cookieOf(await post("/auth/login", login));
  assert.equal((await post("/admin", {}, member)).statusCode, 403);
  const policy = (await manage({})).json<
    import("../../../../common/api/accounts.js").Directory
  >().policy;
  assert.equal(policy.rememberHours, 720);
  assert.equal(policy.hours, 24);
  assert.equal(policy.logging, "errors");
  const update = {
    action: "policy",
    policy: { ...policy, remember: false, hours: 2 },
  };
  assert.equal((await post("/admin", update, member)).statusCode, 403);
  assert.equal((await manage(update)).statusCode, 200);
  assert.deepEqual((await get("/session-policy")).json(), { remember: false });
  const transient = await post("/auth/login", { ...login, remember: true });
  assert.equal(transient.statusCode, 200);
  assert.doesNotMatch(String(transient.headers["set-cookie"]), /Max-Age=/i);
  assert.equal((await manage({ action: "policy", policy })).statusCode, 200);
  const account = (action: string, code?: string) =>
    post("/account", { action, password, code }, member);
  const recovery = (await account("recovery")).json<{ code: string }>();
  const secret = (await account("begin")).json<{ secret: string }>().secret;
  assert.ok(secret);
  const totp = new TOTP({ secret });
  const codes = (
    await account("enable", totp.generate({ timestamp: Date.now() - 30000 }))
  ).json<{ codes: string[] }>().codes;
  assert.equal(codes.length, 10);
  async function challenge() {
    const r = await post("/auth/login", login);
    assert.equal(r.statusCode, 202);
    assert.equal(r.headers["set-cookie"], undefined);
    return r.json<{ challenge: string }>().challenge;
  }
  const factor = (challenge: string, code: string | undefined) =>
    post("/auth/factor", { challenge, code });
  const pending = await challenge();
  assert.equal((await reset(recovery.code)).statusCode, 200);
  assert.equal((await get("/auth/me", member)).statusCode, 401);
  assert.equal((await factor(pending, codes[0])).statusCode, 403);
  const a = await challenge(),
    b = await challenge(),
    code = totp.generate();
  const results = await Promise.all([factor(a, code), factor(b, code)]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 403]);
  const fresh = cookieOf(await factor(await challenge(), codes[0]));
  assert.equal((await factor(await challenge(), codes[0])).statusCode, 403);
  const id = (await get("/auth/me", fresh)).json<{ user: { id: string } }>()
    .user.id;
  assert.equal((await manage({ action: "disable", id })).statusCode, 200);
  assert.equal((await get("/auth/me", fresh)).statusCode, 401);
  assert.equal((await post("/auth/login", login)).statusCode, 401);
  const provider = {
    action: "provider",
    label: "QA",
    key: "test",
    issuer: "https://identity.invalid",
    client: "test",
    secret: password,
    enabled: true,
  };
  assert.equal((await manage(provider)).statusCode, 200);
  for (const r of [await manage({}), await get("/auth/providers")])
    assert.ok(!r.body.includes(password));
  const raw = await db.query<{ secret: Buffer }>(
    "SELECT secret FROM providers",
  );
  assert.equal(raw.rows[0]?.secret.includes(password), false);
  await writeFile(join(dir, "personal.key"), randomBytes(32));
  await assert.rejects(provision(db, dir, "empty", false), /key mismatch/);
});
void test("migration history fails closed on modified, newer and failed SQL", async (t) => {
  const { db } = await instance(t);
  await db.query(
    "INSERT INTO tgam_schema_migrations(name,checksum) VALUES('999_future.sql','x')",
  );
  await assert.rejects(runMigrations(db), /Unsupported/);
  await db.query(
    "DELETE FROM tgam_schema_migrations WHERE name='999_future.sql'; UPDATE tgam_schema_migrations SET checksum='changed' WHERE name='012_accounts.sql'",
  );
  await assert.rejects(runMigrations(db), /modified/);
  await db.query(
    "DELETE FROM tgam_schema_migrations WHERE name>='012_accounts.sql'; ALTER TABLE users DROP COLUMN administrator",
  );
  await assert.rejects(runMigrations(db), /already exists/);
  await assert.rejects(
    db.query("SELECT administrator FROM users"),
    /does not exist/,
  );
});

void test("personal environments stay private across membership, deletion, reassignment and publication", async (t) => {
  const {
    alice,
    bob,
    path,
    save,
    version,
    get,
    post,
    remove,
    db,
    login,
    origin,
    app,
  } = await sharedFixture(t);
  const w = path.split("/")[2];
  assert.ok(w);
  const url = path + "/personal-environments";
  const collection = await save(newItem("collection", null, "Internal"));
  const folder = await save(newItem("folder", collection.id, "Old"));
  const api = await save(newItem("folder", folder.id, "API"));
  const peer = await save(newItem("folder", collection.id, "Target"));
  const base = await version();
  const create = async (name: string) => {
    const item = newItem("environment", api.id, name);
    item.personal = true;
    item.description = "not published";
    item.settings.variables = [
      field("region", "us"),
      {
        ...field("token", "private-test-token"),
        raw: "raw secret",
        description: "not published",
      },
    ];
    const result = await post(url, item, bob);
    assert.equal(result.statusCode, 200, result.body);
    return result.json<Item>();
  };
  const first = await create("Laptop"),
    second = await create("Local");
  const detail = path + "/items/" + first.id;
  const list = async (cookie = bob) =>
    (await get(path + "?settings=1", cookie)).json<
      Library & { choices: Record<string, string | null> }
    >();
  const initial = await list();
  const poll = async () =>
    (
      await get(
        path +
          "?settings=1&since=" +
          String(base) +
          "&personalStamp=" +
          String(initial.personalStamp),
        bob,
      )
    ).json<Partial<Library>>();
  assert.equal((await poll()).entries, undefined);
  const update = await post(url, { ...second, name: "Local copy" }, bob);
  assert.equal(update.statusCode, 200, update.body);
  assert.ok((await poll()).entries?.some((i) => i.name === "Local copy"));
  assert.ok(initial.entries.find((i) => i.id === first.id)?.personal);
  assert.equal(JSON.stringify(initial).includes("private-test-token"), false);
  assert.equal(
    (
      await db.query<{ sealed: Buffer }>(
        "SELECT sealed FROM personal_environments WHERE id=$1",
        [first.id],
      )
    ).rows[0]?.sealed.includes("private-test-token"),
    false,
  );
  assert.equal(
    (await get(detail, await login("bob"))).json<Item>().settings.variables[1]
      ?.value,
    "private-test-token",
  );
  assert.equal((await get(detail, alice)).statusCode, 404);
  assert.equal(
    (await list(alice)).entries.some((i) => i.id === first.id),
    false,
  );
  assert.equal(
    (await get(path + "/exchange", bob)).body.includes(first.id),
    false,
  );
  assert.equal(
    (await get(path + "/exchange", alice)).body.includes("Laptop"),
    false,
  );
  const select = (scope: string, cookie: string) =>
    post(path + "/environment", { scope, environment: first.id }, cookie);
  assert.equal((await select(api.id, alice)).statusCode, 404);
  assert.equal((await select(peer.id, bob)).statusCode, 404);
  assert.equal((await select(api.id, bob)).statusCode, 204);
  assert.equal((await list(await login("bob"))).choices[api.id], first.id);
  const robot = await app.inject({
    url: path + "?settings=1",
    headers: { cookie: bob, origin, "x-tgam-automation": "mcp" },
  });
  assert.equal(robot.body.includes(first.id), false);
  assert.equal(
    (
      await post(
        path + "/personal",
        { key: "token", value: "override", revision: 0, environment: first.id },
        alice,
      )
    ).statusCode,
    404,
  );
  assert.equal(
    (
      await post(
        path + "/personal",
        { key: "token", value: "override", revision: 0, environment: first.id },
        bob,
      )
    ).statusCode,
    204,
  );
  assert.equal(await version(), base);
  const renamed = await save({ ...folder, name: "Renamed" });
  await save({ ...api, parent: peer.id });
  assert.equal((await list()).choices[api.id], first.id);
  await save({ ...api, revision: api.revision + 1, parent: renamed.id });
  const {
    rows: [membership],
  } = await db.query<{ user_id: string }>(
    "DELETE FROM workspace_members WHERE user_id=(SELECT id FROM users WHERE username='bob') AND workspace_id=$1 RETURNING user_id",
    [w],
  );
  assert.ok(membership);
  assert.equal((await get(detail, bob)).statusCode, 404);
  assert.equal((await get(path + "?settings=1", bob)).statusCode, 404);
  assert.equal(
    (await remove("/items/" + renamed.id, { version: await version() }, alice))
      .statusCode,
    204,
  );
  await db.query(
    "INSERT INTO workspace_members(workspace_id,user_id) VALUES($1,$2)",
    [w, membership.user_id],
  );
  const orphan = await list();
  assert.equal(orphan.unassigned?.length, 2);
  assert.equal(orphan.unassigned[0]?.formerPath, "Internal / Renamed / API");
  assert.equal((await list(alice)).unassigned?.length, 0);
  assert.equal((await select(w, bob)).statusCode, 404);
  assert.equal((await get(detail, bob)).statusCode, 404);
  const reassign = (items: unknown, scope: string | null, cookie = bob) =>
    post(url + "/reassign", { items, scope }, cookie);
  const refs = orphan.unassigned;
  assert.ok(refs);
  assert.equal((await reassign(refs, peer.id, alice)).statusCode, 409);
  assert.equal(
    (await reassign([refs[0], { id: second.id, revision: -1 }], peer.id))
      .statusCode,
    409,
  );
  assert.equal((await list()).unassigned?.length, 2);
  const moved = await reassign(refs, peer.id);
  assert.equal(moved.statusCode, 200, moved.body);
  assert.equal((await list()).choices[peer.id], undefined);
  const undone = await reassign(moved.json(), null);
  assert.equal(undone.statusCode, 200, undone.body);
  assert.equal((await reassign(undone.json(), peer.id)).statusCode, 200);
  const restored = (await get(detail, bob)).json<Item>();
  assert.equal(restored.parent, peer.id);
  assert.equal(restored.settings.variables[1]?.value, "private-test-token");
  const publish = {
    id: first.id,
    revision: restored.revision,
    name: "Laptop",
    include: ["region"],
    parent: peer.id,
    keep: true,
  };
  assert.equal((await post(url + "/publish", publish, alice)).statusCode, 404);
  const shared = await post(url + "/publish", publish, bob);
  assert.equal(shared.statusCode, 200, shared.body);
  assert.notEqual(shared.json<Item>().id, first.id);
  assert.deepEqual(shared.json<Item>().settings.variables, [
    field("region", "us"),
    field("token", ""),
  ]);
  assert.equal(
    (await get(path + "/exchange", bob)).body.includes("private-test-token"),
    false,
  );
  assert.equal(
    (await post(url + "/publish", { ...publish, keep: false }, bob)).statusCode,
    409,
  );
  assert.equal((await get(detail, bob)).statusCode, 200);
  assert.equal(
    (
      await post(
        url + "/publish",
        { ...publish, name: "Public", keep: false },
        bob,
      )
    ).statusCode,
    200,
  );
  assert.equal((await get(detail, bob)).statusCode, 404);
  assert.equal(
    (await list()).entries.some((e) => e.id === second.id),
    true,
  );
});

void test("deleting unassigned environments is private, selective and atomic", async (t) => {
  const { alice, bob, path, save, post, get, remove, version } =
    await sharedFixture(t);
  const root = await save(newItem("collection", null, "Retired"));
  const url = path + "/personal-environments";
  for (const name of ["Dev", "Local", "QA"]) {
    const created = await post(
      url,
      { ...newItem("environment", root.id, name), personal: true },
      bob,
    );
    assert.equal(created.statusCode, 200, created.body);
  }
  assert.equal(
    (await remove("/items/" + root.id, { version: await version() }, alice))
      .statusCode,
    204,
  );
  const base = await version();
  const list = async () =>
    (await get(path + "?settings=1", bob)).json<Library>();
  const initial = await list();
  const [first, second, third] = initial.unassigned ?? [];
  assert.ok(first && second && third);
  const discard = (items: unknown, user = bob) =>
    post(url + "/delete-unassigned", { items }, user);
  assert.equal((await discard([])).statusCode, 400);
  assert.equal((await discard([first], alice)).statusCode, 409);
  assert.equal(
    (await discard([first, { ...second, revision: second.revision + 1 }]))
      .statusCode,
    409,
  );
  assert.deepEqual((await list()).unassigned, initial.unassigned);
  const moved = await post(
    url + "/reassign",
    { items: [third], scope: path.split("/")[2] },
    bob,
  );
  assert.equal(moved.statusCode, 200, moved.body);
  const assigned = moved.json<{ id: string; revision: number }[]>();
  assert.equal((await discard([first, ...assigned])).statusCode, 409);
  assert.deepEqual((await list()).unassigned, [first, second]);
  assert.equal((await discard([first])).statusCode, 204);
  assert.deepEqual((await list()).unassigned, [second]);
  const undo = await post(
    url + "/reassign",
    { items: assigned, scope: null },
    bob,
  );
  assert.equal(undo.statusCode, 200, undo.body);
  const remaining = await list();
  assert.equal(remaining.unassigned?.length, 2);
  assert.equal((await discard(remaining.unassigned)).statusCode, 204);
  const after = await list();
  assert.deepEqual(after.unassigned, []);
  assert.notEqual(after.personalStamp, remaining.personalStamp);
  assert.equal(await version(), base);
});

void test("undoing a shared import retains private environments under their original path", async (t) => {
  const { path, get, post, version, bob, alice } = await sharedFixture(t);
  const root = {
    ...newItem("collection", null, "Imported"),
    id: randomUUID(),
    position: 0,
  };
  const child = {
    ...newItem("folder", root.id, "Nested"),
    id: randomUUID(),
    position: 0,
  };
  const batch = {
    version: await version(),
    label: "New API",
    changes: [root, child],
    remove: [],
  };
  const result = await post(path + "/exchange", batch, alice);
  assert.equal(result.statusCode, 200, result.body);
  const mine = await post(
    path + "/personal-environments",
    { ...newItem("environment", child.id, "Test"), personal: true },
    bob,
  );
  assert.equal(mine.statusCode, 200, mine.body);
  const id = (await get(path + "/imports", alice)).json<{ id: string }[]>()[0]
    ?.id;
  assert.ok(id);
  const undo = await post(path + "/imports/" + id + "/undo", {}, alice);
  assert.equal(undo.statusCode, 200, undo.body);
  const after = (await get(path + "?settings=1", bob)).json<Library>();
  assert.equal(after.unassigned?.[0]?.formerPath, "Imported / Nested");
  assert.equal(after.unassigned[0].id, mine.json<Item>().id);
});

void test("inline environment overrides save privately and roll back the entire edit on conflict", async (t) => {
  const { path, alice, bob, charlie, library, version, post, get } =
    await sharedFixture(t);
  const url = path + "/environment-values";
  const original = newItem("environment", null, "Inline");
  original.settings.variables = [field("region", "Shared"), field("token")];
  const override = { key: "region", value: "private-region-418", revision: 0 };
  const payload = { environment: original, overrides: [override] };
  assert.equal((await post(url, payload, charlie)).statusCode, 404);
  const created = await post(url, payload, alice);
  assert.equal(created.statusCode, 200);
  assert.ok(!created.body.includes(override.value));
  const item = created.json<Item>();
  const ref = { id: item.id, revision: item.revision };
  const before = await version();
  assert.equal((await library(bob)).personal.length, 0);
  assert.equal(
    (await library()).personal.find((x) => x.environment === item.id)?.key,
    "region",
  );
  const updated = await post(
    url,
    {
      environment: ref,
      overrides: [{ ...override, revision: 1, value: "replacement" }],
    },
    alice,
  );
  assert.equal(updated.statusCode, 200);
  assert.equal(await version(), before);
  assert.equal(updated.json<Item>().revision, item.revision);
  assert.equal(
    (
      await post(
        url,
        {
          environment: { ...item, name: "Failed rename" },
          overrides: [{ ...override, key: "token" }, override],
        },
        alice,
      )
    ).statusCode,
    409,
  );
  assert.equal(
    (await get(path + "/items/" + item.id, bob)).json<Item>().name,
    "Inline",
  );
  assert.equal(
    (await library()).personal.filter((x) => x.environment === item.id).length,
    1,
  );
  assert.equal(await version(), before);
  assert.equal(
    (
      await post(
        url,
        { environment: ref, overrides: [{ ...override, key: "missing" }] },
        alice,
      )
    ).statusCode,
    400,
  );
  const privateEnv = await post(
    url,
    {
      environment: { ...original, personal: true, name: "My inline" },
      overrides: [override],
    },
    alice,
  );
  assert.equal(privateEnv.statusCode, 200);
  assert.equal(await version(), before);
  assert.equal(
    (await get(path + "/items/" + privateEnv.json<Item>().id, bob)).statusCode,
    404,
  );
});

void test("variable grids save overrides in the chosen environment or across environments", async (t) => {
  const { path, alice, bob, library, version, post, get, save } =
    await sharedFixture(t);
  const url = path + "/environment-values";
  const env = await save(newItem("environment", null, "Variable grid test"));
  const root = (await library()).entries.find((e) => e.kind === "workspace");
  assert.ok(root);
  const workspace = (await get(path + "/items/" + root.id, alice)).json<Item>();
  const override = { key: "region", value: "mine-only", revision: 0 };
  const overrides = [override];
  const write = async (source: Item, target: string | null) => {
    source.settings.variables = [field("region", "shared")];
    const result = await post(url, { source, target, overrides }, alice);
    assert.equal(result.statusCode, 200);
    assert.ok(!result.body.includes(override.value));
    return result.json<Item>();
  };
  await write(workspace, null);
  const api = await write(newItem("collection", null, "Shop"), env.id);
  const personal = await post(
    path + "/personal-environments",
    { ...newItem("environment", api.id, "Local"), personal: true },
    alice,
  );
  assert.equal(personal.statusCode, 200);
  const target = personal.json<Item>().id;
  const folder = await write(newItem("folder", api.id, "Orders"), target);
  assert.deepEqual(
    new Set(
      (await get(path + "?settings=1", alice))
        .json<Library>()
        .personal.map((p) => p.environment),
    ),
    new Set([null, env.id, target]),
  );
  assert.equal((await library(bob)).personal.length, 0);
  const before = await version();
  const source = { id: folder.id, revision: folder.revision };
  assert.equal(
    (
      await post(
        url,
        { source, target, overrides: [{ ...override, revision: 1 }] },
        alice,
      )
    ).statusCode,
    200,
  );
  assert.equal(
    (await post(url, { source, target, overrides }, bob)).statusCode,
    404,
  );
  assert.equal((await post(url, { source, overrides }, alice)).statusCode, 400);
  assert.equal(
    (
      await post(
        url,
        { source: { ...folder, name: "Bad rename" }, target, overrides },
        alice,
      )
    ).statusCode,
    409,
  );
  assert.equal(
    (await get(path + "/items/" + folder.id, bob)).json<Item>().name,
    "Orders",
  );
  assert.equal(await version(), before);
});
void test("Swagger dismissals are private, versioned and expire after another member fixes a finding", async (t) => {
  const { alice, bob, charlie, path, get, post, save } = await sharedFixture(t);
  const { diagnose } = await import("../../../../common/api/swagger-check.js");
  const root = newItem("collection", null, "Store");
  root.settings.book = { publish: { included: true } };
  const api = await save(root);
  const item = newItem("request", api.id, "Get product");
  item.settings.book = { publish: { included: true, path: "/product" } };
  let req = await save(item);
  const load = async (cookie: string) =>
    (await get(path + "/exchange", cookie)).json<
      import("../../../../common/api/interchange.js").Snapshot
    >();
  const initial = await load(alice);
  const key = diagnose(initial.items, api.id).find(
    (d) => d.code === "fallback_response",
  )?.key;
  assert.ok(key);
  const mark = { key, root: api.id, dismiss: true, version: initial.version };
  const url = path + "/swagger-dismissals";
  assert.equal((await post(url, mark, charlie)).statusCode, 404);
  assert.equal(
    (await post(url, { ...mark, key: "0123456789abcdef" }, alice)).statusCode,
    409,
  );
  assert.equal((await post(url, mark, alice)).statusCode, 200);
  assert.deepEqual((await load(bob)).dismissed, []);
  assert.equal((await load(alice)).version, initial.version);
  assert.equal(
    (await post(url, { ...mark, dismiss: false }, alice)).statusCode,
    200,
  );
  assert.deepEqual((await load(alice)).dismissed, []);
  await post(url, mark, alice);
  req = await save({ ...req, name: "Updated name" });
  assert.deepEqual((await load(alice)).dismissed, [key]);
  const before = req.settings;
  req = await save({
    ...req,
    settings: {
      ...req.settings,
      book: {
        publish: {
          ...req.settings.book?.publish,
          responses: '{"200":{"description":"OK"}}',
        },
      },
    },
  });
  await save({ ...req, settings: before });
  assert.deepEqual((await load(alice)).dismissed, []);
  assert.equal((await post(url, mark, alice)).statusCode, 409);
});

void test("Vault protects conversions, script writes, private renames, moves, copies and import undo", async (t) => {
  const {
    db,
    path,
    alice,
    bob,
    charlie,
    get,
    post,
    save,
    library,
    login,
    version,
  } = await sharedFixture(t);
  const token = randomUUID(),
    own = randomUUID(),
    other = randomUUID();
  const source = newItem("environment", null, "Secure scope");
  source.settings.variables = [{ ...field("sample", token), raw: token }];
  let item = await save(source);
  const url = path + "/items/" + item.id;
  const read = async (cookie = alice) => (await get(url, cookie)).json<Item>();
  const base = { ...item, position: 0 };
  const imported = await post(
    path + "/exchange",
    {
      label: "before",
      version: await version(),
      changes: [base],

      remove: [],
    },
    alice,
  );
  assert.equal(imported.statusCode, 200, imported.body);
  item = await read();
  const first = item.settings.variables[0];
  assert.ok(first);
  first.secure = true;
  item = await save(item);
  const inspect = async () => {
    const rows = await db.query(
      "SELECT settings AS data FROM rest_items UNION ALL SELECT snapshot FROM import_log",
    );
    for (const text of [
      JSON.stringify(rows.rows),
      JSON.stringify(await library()),
      (await get(path + "/exchange", bob)).body,
    ]) {
      for (const value of [token, own, other]) assert.ok(!text.includes(value));
    }
  };
  await inspect();
  assert.equal(
    (await read(await login("bob"))).settings.variables[0]?.value,
    token,
  );
  assert.equal((await get(url, charlie)).statusCode, 404);
  const placeholder = (await library()).entries.find((e) => e.id === item.id)
    ?.settings.variables[0];
  assert.ok(
    placeholder?.secure &&
      placeholder.hasValue &&
      !placeholder.value &&
      !("sealed" in placeholder),
  );
  const copy = await save({
    ...item,
    id: "",
    revision: 0,
    name: "Secure copy",
  });
  assert.equal(copy.settings.variables[0]?.value, token);
  assert.notEqual(copy.settings.variables[0].secureId, placeholder.secureId);
  for (const [user, value] of [
    [alice, own],
    [bob, other],
  ] as const)
    assert.equal(
      (
        await post(
          path + "/personal",
          { environment: item.id, key: "sample", value, revision: 0 },
          user,
        )
      ).statusCode,
      204,
    );
  const scope = await save(newItem("collection", null, "Destination"));
  const saved = item.settings.variables[0];
  assert.ok(saved);
  saved.key = "renamed";
  item = await save({ ...item, parent: scope.id });
  assert.equal(item.settings.variables[0]?.value, token);
  for (const user of [alice, bob]) {
    const vars = (await library(user)).personal;
    assert.ok(
      vars.some((v) => v.environment === item.id && v.key === "renamed"),
    );
    assert.ok(!vars.some((v) => v.environment === copy.id));
  }
  const before = item.settings.variables[0];
  assert.ok(before);
  const changes = await post(
    path + "/variables",
    [{ id: item.id, key: "renamed", before, after: field("renamed", other) }],
    alice,
  );
  assert.equal(changes.statusCode, 204, changes.body);
  item = await read();
  assert.equal(item.settings.variables[0]?.value, other);
  assert.equal(item.settings.variables[0].secure, true);
  const snap = (await get(path + "/exchange", bob)).json<
    import("../../../../common/api/interchange.js").Snapshot
  >();
  const unit = snap.items.find((e) => e.id === item.id);
  assert.ok(unit);
  unit.name = "Imported name";
  const plan = {
    label: "after",
    version: snap.version,
    changes: [unit],

    remove: [],
  };
  const apply = await post(path + "/exchange", plan, alice);
  assert.equal(apply.statusCode, 200, apply.body);
  assert.equal((await read()).settings.variables[0]?.value, other);
  await inspect();
  const log = (await get(path + "/imports", alice))
    .json<{ id: string }[]>()
    .find((x) => x.id);
  assert.ok(log);
  const undo = await post(path + "/imports/" + log.id + "/undo", {}, alice);
  assert.equal(undo.statusCode, 200, undo.body);
  await inspect();
  const restored = await read();
  const row = restored.settings.variables[0];
  assert.ok(row?.secure && row.value === other);
  row.secure = false;
  assert.equal((await save(restored)).settings.variables[0]?.value, other);
  assert.ok(JSON.stringify(await library()).includes(other));
});

void test("Desktop secure operations are write-only and undo binds the unchanged conversion", async (t) => {
  const { app, dir, alice, path, save, db, get } = await sharedFixture(t);
  const password = (await readFile(join(dir, "fixture-users"), "utf8")).match(
    /^alice (\S+)/m,
  )?.[1];
  const login = await app.inject({
    url: "/auth/login",
    method: "POST",
    headers: { "x-tgam-desktop": "1" },
    payload: { username: "alice", password },
  });
  const token = login.headers["x-tgam-session"];
  assert.ok(typeof token === "string");
  const headers = {
    "x-tgam-desktop": "1",
    "x-tgam-automation": "mcp",
    authorization: "Bearer " + token,
  };
  const source = newItem("collection", null, "MCP secrets");
  const secret = randomUUID();
  source.settings.variables = [field("sample", secret)];
  const { id, revision } = await save(source);
  const op = async (
    action: string,
    rev: number,
    key = "sample",
    options: object = {},
    status = 200,
  ) => {
    const result = await app.inject({
      method: "POST",
      url: path + "/secure-variable",
      headers,
      payload: { action, id, key, revision: rev, ...options },
    });
    assert.equal(result.statusCode, status, result.body);
    assert.ok(!result.body.includes(secret));
    return result.json<{ revision: number; receipt: string }>();
  };
  const converted = await op("secure_variable", revision);
  assert.ok(converted.receipt);
  const url = path + "/items/" + id;
  const masked = await app.inject({ url, headers });
  assert.equal(masked.statusCode, 200);
  assert.ok(!masked.body.includes(secret));
  const draft = masked.json<Item>();
  draft.settings.variables = [field("sample", "")];
  assert.equal(
    (
      await app.inject({
        url: path + "/items",
        method: "POST",
        headers,
        payload: draft,
      })
    ).statusCode,
    400,
  );
  await op("undo_secure_variable", converted.revision, "sample", {}, 409);
  const undo = await op("undo_secure_variable", converted.revision, "sample", {
    receipt: converted.receipt,
  });
  assert.ok((await get(url, alice)).body.includes(secret));
  const second = await op("secure_variable", undo.revision);
  const created = await op("create_secure_variable", second.revision, "empty");
  const set = await op("set_secure_variable", created.revision, "empty", {
    value: secret,
  });
  for (const key of ["sample", "empty"])
    await op(
      "undo_secure_variable",
      set.revision,
      key,
      { receipt: second.receipt },
      409,
    );
  assert.ok(
    !JSON.stringify(
      (await db.query("SELECT * FROM mcp_changes")).rows,
    ).includes(secret),
  );
});

void test("encrypted workspace transfer rebinds shared and personal values to a different installation", async (t) => {
  const source = await sharedFixture(t);
  const target = await members(t);
  const { alice, bob, save, path, post } = source;
  const workspace = path.split("/")[2];
  assert.ok(workspace);
  const token = randomUUID(),
    mine = randomUUID();
  const env = newItem("environment", null, "Transfer");
  env.settings.variables = [{ ...field("sample", token), secure: true }];
  const item = await save(env);
  assert.equal(
    (
      await post(
        path + "/personal",
        { key: "sample", value: mine, environment: item.id, revision: 0 },
        bob,
      )
    ).statusCode,
    204,
  );
  const env2 = { ...env, personal: true, name: "Personal transfer" };
  const privateItem = await post(path + "/personal-environments", env2, alice);
  assert.equal(privateItem.statusCode, 200);
  const master = await readFile(join(source.dir, "personal.key"));
  const dest = await readFile(join(target.dir, "personal.key"));
  assert.ok(!dest.equals(master));
  const password = Buffer.from(randomUUID());
  const archive = await transaction(source.db, (db) =>
    exportWorkspace(db, master, workspace, password),
  );
  assert.ok(
    !archive.includes(token) &&
      !archive.includes(mine) &&
      !archive.includes(master),
  );
  await target.db.query(
    "UPDATE workspaces SET name='Existing shared workspace' WHERE name='Shared Workspace'",
  );
  const accounts = async (pool: pg.Pool) =>
    new Map(
      (
        await pool.query<{ id: string; username: string }>(
          "SELECT id,username FROM users",
        )
      ).rows.map((row) => [row.username, row.id]),
    );
  const from = await accounts(source.db),
    to = await accounts(target.db);
  const a = to.get("alice"),
    b = to.get("bob");
  assert.ok(a && b);
  const mapping = {
    [String(from.get("alice"))]: a,
    [String(from.get("bob"))]: b,
  };
  const restore = (map: Record<string, string>, key = password) =>
    transaction(target.db, (db) =>
      importWorkspace(db, dest, archive, key, map),
    );
  await assert.rejects(restore(mapping, Buffer.from(randomUUID())));
  await assert.rejects(restore({}));
  await assert.rejects(restore({ ...mapping, [String(from.get("bob"))]: a }));
  assert.equal(await restore(mapping), workspace);
  await assert.rejects(restore(mapping));
  await transaction(target.db, async (db) => {
    const restored = await detail(db, workspace, item.id, dest);
    assert.equal(restored.settings.variables[0]?.value, token);
    assert.deepEqual(await readValues(db, dest, workspace, a, item.id), []);
    assert.deepEqual(await readValues(db, dest, workspace, b, item.id), [
      field("sample", mine),
    ]);
    await assert.rejects(detail(db, workspace, item.id, master));
  });
  const url = path + "/items/" + privateItem.json<Item>().id;
  assert.equal(
    (await target.get(url, target.alice)).json<Item>().settings.variables[0]
      ?.value,
    token,
  );
  assert.equal((await target.get(url, target.bob)).statusCode, 404);
});

void test("Secure script writes use Vault conversion, preserve conflicts and reject supplied identities", async (t) => {
  const { db, path, alice, library, post, save, get } = await sharedFixture(t);
  const source = newItem("collection", null, "Script credentials");
  const secret = randomUUID();
  source.settings.variables = [{ ...field("old", secret), raw: secret }];
  const item = await save(source);
  const before = item.settings.variables[0];
  assert.ok(before);
  const url = path + "/variables";
  const request = {
    id: item.id,
    key: "old",
    before,
    after: { ...before, secure: true },
  };
  const create = {
    id: item.id,
    key: "new",
    before: null,
    after: { ...field("new", secret), secure: true },
  };
  assert.equal(
    (
      await post(
        url,
        [{ ...create, after: { ...create.after, secureId: randomUUID() } }],
        alice,
      )
    ).statusCode,
    400,
  );
  const write = await post(url, [request, create], alice);
  assert.equal(write.statusCode, 204, write.body);
  const stored = await db.query("SELECT settings FROM rest_items WHERE id=$1", [
    item.id,
  ]);
  assert.ok(!JSON.stringify(stored.rows).includes(secret));
  assert.ok(!JSON.stringify(await library()).includes(secret));
  const rows = (await get(path + "/items/" + item.id, alice)).json<Item>()
    .settings.variables;
  assert.equal(rows.length, 2);
  assert.ok(
    rows.every(
      (row) => row.secure && row.secureId && row.value === secret && !row.raw,
    ),
  );
  assert.notEqual(rows[0]?.secureId, rows[1]?.secureId);
  assert.equal((await post(url, [request], alice)).statusCode, 409);
});

void test("personal snippets, shared snippets and package revisions are scoped and concurrency checked", async (t) => {
  const { path, post, alice, bob, charlie } = await sharedFixture(t);
  const snippet = {
    name: "Order",
    id: "",
    revision: 0,
    shared: false,
    source: "tgam.assert(true)",
    phase: "both",
  };
  const snippets = (command: object, user = alice) =>
    post(path + "/snippets", command, user);
  const saved = (await snippets({ action: "save", snippet })).json<
    (typeof snippet)[]
  >()[0];
  assert.ok(saved);
  assert.deepEqual((await snippets({ action: "list" }, bob)).json(), []);
  assert.equal(
    (await snippets({ action: "delete", snippet: saved }, bob)).statusCode,
    409,
  );
  assert.equal((await snippets({ action: "list" }, charlie)).statusCode, 404);
  assert.equal(
    (await snippets({ action: "save", snippet: { ...snippet, shared: true } }))
      .statusCode,
    200,
  );
  const shared = (await snippets({ action: "list" }, bob)).json<
    (typeof snippet)[]
  >()[0];
  assert.ok(shared?.shared);
  assert.equal(
    (
      await snippets(
        { action: "save", snippet: { ...shared, source: "changed" } },
        bob,
      )
    ).statusCode,
    200,
  );
  assert.equal(
    (await snippets({ action: "save", snippet: shared })).statusCode,
    409,
  );
  const packages = (command: object, user = alice) =>
    post(path + "/packages", command, user);
  const preview = await packages({
    action: "preview",
    revision: "0",
    manifest: {},
  });
  assert.equal(preview.statusCode, 200, preview.body);
  const token = preview.json<{ token: string }>().token;
  const activate = { action: "activate", revision: "0", token };
  assert.equal((await packages(activate, bob)).statusCode, 409);
  const active = await packages(activate);
  assert.equal(active.statusCode, 200, active.body);
  const revision = active.json<{ revision: string }>().revision;
  assert.notEqual(revision, "0");
  assert.equal((await packages(activate)).statusCode, 409);
  assert.equal(
    (
      await packages({
        action: "preview",
        revision,
        manifest: { bad: { version: "^1", locked: false } },
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (await packages({ action: "pin", names: [] })).json<{ revision: string }>()
      .revision,
    revision,
  );
  assert.equal(
    (await packages({ action: "restore", revision, source: "0" }, bob))
      .statusCode,
    200,
  );
  assert.equal((await packages({ action: "list" }, charlie)).statusCode, 404);
});

void test("SOAP definitions persist and send with inherited auth, action, complete trace and unchanged XML", async (t) => {
  const { alice, save, get, post, path, version } = await sharedFixture(t);
  const server = echoService().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const authority = "127.0.0.1:" + String(address.port);
  const before = process.env.TGAM_PRIVATE_TARGETS;
  process.env.TGAM_PRIVATE_TARGETS = authority;
  t.after(() => {
    server.close();
    if (before) process.env.TGAM_PRIVATE_TARGETS = before;
    else delete process.env.TGAM_PRIVATE_TARGETS;
  });
  const root = newItem("collection", null, "SOAP stack");
  root.settings.protocol = "SOAP";
  root.settings.auth = {
    mode: "Basic",
    key: "demo",
    value: "lab",
    query: false,
  };
  root.settings.variables = [field("action", "urn:Lookup")];
  const group = newItem("folder", (await save(root)).id, "Group");
  group.settings.protocol = "SOAP";
  const folder = await save(group);
  const item = newItem("request", folder.id, "Query by ID");
  const origin = "http://" + authority;
  const source =
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>' +
    " ".repeat(9000) +
    '<Lookup xmlns="urn:tgam:lab"><id>missing</id></Lookup></s:Body></s:Envelope>';
  item.request = {
    ...item.request,
    base: origin + "/soap/auth",
    method: "POST",
    mode: "SOAP",
    soap: { version: "1.1", action: "{{action}}" },
    body: source,
  };
  const id = (await save(item)).id;
  const saved = (await get(path + "/items/" + id, alice)).json<Item>();
  assert.deepEqual(saved.request.soap, item.request.soap);
  const rest = await save(newItem("collection", null, "REST stack"));
  for (const invalid of [
    { ...saved, parent: rest.id },
    { ...folder, parent: rest.id },
    newItem("request", folder.id, "Wrong protocol"),
    { ...rest, settings: { ...rest.settings, protocol: "SOAP" } },
  ]) {
    const rejected = await post(path + "/items", invalid, alice);
    assert.equal(rejected.statusCode, 400);
    assert.match(rejected.body, /protocol/);
  }
  async function send() {
    const res = await post(
      path + "/execute",
      {
        item: saved,
        environment: null,
        timeout: 4,
        transfer: { id: randomUUID(), files: {}, origin },
      },
      alice,
    );
    assert.equal(res.statusCode, 200, res.body.slice(0, 200));
    return res.json<Result>();
  }
  const fault = await send();
  assert.equal(fault.status, 500);
  assert.match(fault.body, /Unknown product/);
  // The credential also occurs in the namespace. Only the trace is masked.
  assert.equal(
    fault.trace?.[0]?.preview,
    source.replace("urn:tgam:lab", "urn:tgam:*"),
  );
  assert.equal(saved.request.body, source);
  assert.doesNotMatch(JSON.stringify(fault.trace), /ZGVtbzpsYWI/);
  // Capture the actual bytes. Verification must fail after an intentional
  // post-signing edit and succeed if we undo just that edit.
  const { generateKeyPairSync } = await import("node:crypto");
  const { xmlJob } = await import("../soap-message.js");
  const keys = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const hookId = randomUUID();
  const hooked = structuredClone(saved);
  hooked.settings.auth = root.settings.auth;
  hooked.request.soap = { version: "1.1", action: "urn:Lookup" };
  hooked.settings.scripts = {
    transmit: {
      enabled: true,
      inheritance: {},
      code: 'tgam.assert(tgam.request.body.raw.includes("SignatureValue")); tgam.request.body.setRaw(tgam.request.body.raw.replace(">missing<",">42<"));',
    },
  };
  const beforeSend = await post(
    path + "/scripts",
    {
      id: hookId,
      seconds: 5,
      start: {
        id: hookId,
        item: hooked,
        parents: [],
        environment: null,
        personal: [],
        session: [],
        oauth: [],
        timeout: 5,
        verify: true,
      },
    },
    alice,
  );
  assert.equal(beforeSend.statusCode, 200);
  const signed: Buffer[] = [];
  server.once("request", (req) => {
    req.on("data", (chunk: Buffer) => {
      signed.push(chunk);
    });
  });
  hooked.settings.messageSecurity = { mode: "Enabled", sign: keys.privateKey };
  const secured = await post(
    path + "/execute",
    {
      item: hooked,
      environment: null,
      timeout: 5,
      script: {
        id: hookId,
        hooks: true,
        transmit: true,
        version: await version(),
        shared: [],
        temporary: [],
        literal: false,
      },
    },
    alice,
  );
  assert.equal(secured.statusCode, 200, secured.body.slice(0, 150));
  assert.equal(secured.json<Result>().status, 200);
  const sent = Buffer.concat(signed).toString();
  assert.match(sent, />42</);
  await assert.rejects(xmlJob("verify", sent, keys.publicKey));
  assert.equal(
    await xmlJob("verify", sent.replace(">42<", ">missing<"), keys.publicKey),
    "Signature verified",
  );
  const finished = await post(
    path + "/scripts",
    { id: hookId, seconds: 5, end: { error: null } },
    alice,
  );
  assert.equal(
    finished.json<{ verdict: { status: string } }>().verdict.status,
    "success",
  );
  const wire: Buffer[] = [];
  let mime = "";
  server.once("request", (req) => {
    mime = req.headers["content-type"] ?? "";
    req.on("data", (chunk: Buffer) => {
      wire.push(chunk);
    });
  });
  const original = saved.request.soap;
  saved.request.soap = {
    version: "1.2",
    action: "urn:Lookup",
    mtom: true,
    attachments: [
      { id: "file", type: "application/octet-stream", data: "AP8=" },
    ],
  };
  await send();
  const bytes = Buffer.concat(wire);
  assert.match(mime, /multipart\/related/);
  assert.ok(mime.includes("urn:Lookup"));
  assert.ok(bytes.includes(Buffer.from([0, 255])));
  assert.ok(bytes.includes(source));
  assert.ok(bytes.includes("Content-ID: <file>"));
  assert.ok(original);
  saved.request.soap = original;
  saved.request.body = "<broken>";
  assert.equal((await send()).status, 400);
  saved.settings.auth.mode = "No Auth";
  assert.equal((await send()).status, 401);
  delete saved.request.soap;
  assert.equal((await post(path + "/items", saved, alice)).statusCode, 400);
});

void test("Vault destinations use the final origin, scoped identities and personal choices", async (t) => {
  const { alice, bob, charlie, post, path, save, list, db, version } =
    await sharedFixture(t);
  const echo = echoService().listen(0, "127.0.0.1");
  await once(echo, "listening");
  const address = echo.address();
  assert.ok(address && typeof address !== "string");
  const authority = "127.0.0.1:" + String(address.port);
  const origin = "http://" + authority;
  const original = process.env.TGAM_PRIVATE_TARGETS;
  process.env.TGAM_PRIVATE_TARGETS = authority;
  let received = 0;
  echo.on("request", () => {
    received++;
  });
  t.after(() => {
    echo.close();
    if (original === undefined) delete process.env.TGAM_PRIVATE_TARGETS;
    else process.env.TGAM_PRIVATE_TARGETS = original;
  });
  const endpoint = path + "/destinations";
  type List = import("../../../../common/api/rest.js").DestinationList;
  const other = (await list(alice)).find((w) => w.name === "Empty Workspace");
  assert.ok(other);
  const a = randomUUID(),
    b = randomUUID();
  const create = await post(
    endpoint,
    {
      action: "save",
      list: {
        name: "Orders",
        id: "",
        revision: 0,
        origins: ["https://example.org"],
      },
    },
    alice,
  );
  assert.equal(create.statusCode, 200, create.body);
  const named = create.json<{ lists: List[] }>().lists[0];
  assert.ok(named);
  assert.equal(
    (await post(endpoint, { action: "list" }, charlie)).statusCode,
    404,
  );
  const collection = newItem("collection", null, "Destination checks");
  collection.settings.destinationList = named.id;
  collection.settings.variables = [
    { ...field("alpha", a), secure: true },
    { ...field("beta", b), secure: true },
    field("alias", "{{vault:beta}}"),
  ];
  const root = await save(collection);
  let folder = await save(newItem("folder", root.id, "Inherit"));
  const item = newItem("request", folder.id, "Echo");
  item.request.base = origin + "/echo";
  item.settings.headers = [
    field("X-A", "{{vault:alpha}}"),
    field("X-B", "{{alias}}"),
  ];
  const send = (cookie = alice, extra: object = {}) =>
    post(
      path + "/execute",
      { item, environment: null, timeout: 3, ...extra },
      cookie,
    );
  const warning = async (cookie = alice) => {
    const r = await send(cookie);
    assert.equal(r.statusCode, 200, r.body);
    const data = r.json<{ unfamiliar: true; stamp: string; confirm: string }>();
    assert.ok(data.unfamiliar, r.body);
    assert.ok(
      data.confirm.includes(origin) &&
        data.confirm.includes("alpha") &&
        data.confirm.includes("beta"),
    );
    assert.ok(!r.body.includes(a) && !r.body.includes(b));
    return data.stamp;
  };
  const stamp = await warning();
  assert.equal(received, 0);
  assert.equal((await send(charlie)).statusCode, 404);
  const onceResponse = await send(alice, {
    destinationChoice: { stamp, remember: false },
  });
  assert.equal(onceResponse.json<Result>().status, 200, onceResponse.body);
  assert.ok(!onceResponse.body.includes(a) && !onceResponse.body.includes(b));
  assert.match(onceResponse.body, /redacted/);
  await warning();
  const remembered = await send(alice, {
    destinationChoice: { stamp, remember: true },
  });
  assert.equal(remembered.json<Result>().status, 200);
  assert.equal((await send()).json<Result>().status, 200);
  await warning(bob);
  const status = (
    await post(
      "/workspaces/" + other.id + "/rest/destinations",
      { action: "list" },
      alice,
    )
  ).json<{ lists: List[]; remembered: number }>();
  assert.deepEqual(status, { lists: [], remembered: 0 });
  await post(endpoint, { action: "reset" }, alice);
  await warning();
  const edit = await post(
    endpoint,
    { action: "save", list: { ...named, origins: [origin] } },
    bob,
  );
  assert.equal(edit.statusCode, 200, edit.body);
  assert.equal((await send()).json<Result>().status, 200);
  assert.equal(
    (await post(endpoint, { action: "save", list: named }, bob)).statusCode,
    409,
  );
  folder.settings.familiar = ["https://other.invalid"];
  folder = await save(folder);
  await warning();
  folder.settings.familiar = [];
  folder = await save(folder);
  const full = await send(alice, { showSecrets: true });
  assert.ok(full.body.includes(a) && full.body.includes(b));
  const alpha = root.settings.variables[0],
    beta = root.settings.variables[1];
  assert.ok(alpha && beta);
  alpha.familiar = ["https://custom.invalid"];
  beta.familiar = [];
  await save(root);
  const custom = (await send()).json<{ confirm: string }>();
  assert.match(custom.confirm, /alpha/);
  assert.doesNotMatch(custom.confirm, /beta/);
  const count = received;
  item.settings.headers = [field("X-A", "{{vault?:alpha}}")];
  assert.equal((await send()).statusCode, 400);
  item.settings.headers = [
    field("X-A", "{{vault#" + randomUUID() + ":alpha}}"),
  ];
  assert.equal((await send()).statusCode, 400);
  assert.equal(received, count);
  item.settings.headers = [field("X-A", "{{vault:alpha}}")];
  const scripted = {
    id: randomUUID(),
    version: await version(),
    hooks: false,
    nested: "inline",
    shared: root.settings.variables,
    temporary: [],
    literal: false,
  };
  assert.match((await send(alice, { script: scripted })).body, /Unfamiliar/);
  // An approval for the original target cannot authorize a rewritten URL.
  const approved = (await send(alice, { script: scripted })).json<{
    stamp: string;
  }>();
  item.request.base = "https://changed.invalid/api";
  const changed = await send(alice, {
    script: scripted,
    destinationChoice: { stamp: approved.stamp, remember: true },
  });
  assert.match(changed.body, /changed\.invalid/);
  assert.equal(received, count);

  // Remove membership in the interval between the first send and a 307.
  item.request.base = origin + "/redirect";
  item.settings.headers = [field("X-B", "{{vault:beta}}")];
  echo.removeAllListeners("request");
  echo.on("request", (_req, res) => {
    received++;
    void db
      .query(
        "DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=(SELECT id FROM users WHERE username='bob')",
        [path.split("/")[2]],
      )
      .then(
        () => {
          res.writeHead(307, { location: "/again" }).end();
        },
        () => res.destroy(),
      );
  });
  const revoked = await send(bob);
  assert.equal(revoked.statusCode, 404, revoked.body);
  assert.equal(received, count + 1);
  assert.equal((await send(bob)).statusCode, 404);
});

void test("Exchange enforces ownership, separates overrides and encrypts undo", async (t) => {
  const { get, post, db, alice, bob, path, version } = await sharedFixture(t);
  const shared = randomUUID(),
    mine = randomUUID(),
    own = randomUUID();
  const id = randomUUID();
  const item = {
    ...newItem("environment", null, "Shared vault"),
    position: 0,
    id,
  };
  item.settings.variables = [{ ...field("key"), secure: true }];
  const incoming = {
    label: "Vault import",
    version: await version(),
    changes: [item],

    remove: [],
    variableEdits: [{ id, key: "key", secure: true, value: shared }],
    overrides: [{ environment: id, key: "key", value: mine, revision: 0 }],
  };
  const imported = await post(path + "/exchange", incoming, bob);
  assert.equal(imported.statusCode, 200, imported.body);
  const priv = {
    ...newItem("environment", null, "Private credentials"),
    personal: true,
  };
  priv.settings.variables = [{ ...field("key", own), secure: true }];
  const saved = await post(path + "/personal-environments", priv, bob);
  assert.equal(saved.statusCode, 200, saved.body);
  const privateId = saved.json<Item>().id;
  const exportAs = async (cookie: string, ids: string[], secure = true) =>
    post(
      path + "/exchange-values",
      { version: await version(), ids, secure, overrides: true },
      cookie,
    );
  assert.equal((await exportAs(bob, [id])).statusCode, 403);
  const member = await exportAs(bob, [id], false);
  assert.ok(member.body.includes(mine) && !member.body.includes(shared));
  const owner = await exportAs(alice, [id]);
  assert.ok(owner.body.includes(shared) && !owner.body.includes(mine));
  assert.ok((await exportAs(bob, [privateId])).body.includes(own));
  assert.equal((await exportAs(alice, [privateId])).statusCode, 404);
  const records = await db.query(
    "SELECT settings FROM rest_items UNION ALL SELECT snapshot FROM import_log",
  );
  const recorded =
    JSON.stringify(records.rows) + (await get(path + "/exchange", alice)).body;
  for (const value of [shared, mine, own]) assert.ok(!recorded.includes(value));
  const latest = (await get(path + "/imports", bob)).json<
    { id: string }[]
  >()[0];
  assert.ok(latest);
  const undo = path + "/imports/" + latest.id + "/undo";
  assert.equal((await post(undo, {}, alice)).statusCode, 403);
  const rolledBack = await post(undo, {}, bob);
  assert.equal(rolledBack.statusCode, 200, rolledBack.body);
  assert.equal((await get(path + "/items/" + id, bob)).statusCode, 404);
});

void test("workspace assignments, Secure permissions and scoped npm sources", async (t) => {
  const { alice, bob, charlie, list, post, get } = await members(t);
  const workspace = (await list(bob)).find((w) => w.role === "member")?.id;
  assert.ok(workspace);
  const change = (cookie: string, body: object) =>
    post("/account", { action: "members", workspace, ...body }, cookie);
  const roster = (await change(alice, {})).json<{
    members: { id: string; username: string }[];
  }>();
  const id = roster.members.find((m) => m.username === "bob")?.id;
  assert.ok(id);
  assert.equal(
    (await change(alice, { assign: id, role: "manager" })).statusCode,
    200,
  );
  assert.equal(
    (await change(bob, { add: "charlie", role: "guest" })).statusCode,
    200,
  );
  assert.equal(
    (await change(bob, { assign: id, role: "guest" })).statusCode >= 400,
    true,
  );
  const path = "/workspaces/" + workspace + "/rest";
  assert.equal(
    (await get(path, charlie)).json<{ access: { role: string } }>().access.role,
    "guest",
  );
  assert.equal((await post(path + "/items", {}, charlie)).statusCode, 403);
  const permission = { permission: "export", role: "member", enabled: true };
  assert.ok((await change(bob, permission)).statusCode >= 400);
  assert.equal((await change(alice, permission)).statusCode, 200);
  const source = {
    scope: "@example",
    url: "https://registry.example.test/",
    token: "fixture-token",
  };
  const registry = { action: "registries", source };
  assert.ok((await post(path + "/packages", registry, bob)).statusCode >= 400);
  const accepted = await post(path + "/packages", registry, alice);
  assert.equal(accepted.statusCode, 200, accepted.body);
  assert.ok(!accepted.body.includes(source.token));
  assert.equal(
    (await change(alice, { assign: id, role: "member" })).statusCode,
    200,
  );
  assert.ok(
    (await change(bob, { add: "charlie", role: "member" })).statusCode >= 400,
  );
  const secure = newItem("collection", null, "Restricted");
  secure.settings.variables = [
    { ...field("token", "original-private-value"), secure: true },
  ];
  const created = await post(path + "/items", secure, alice);
  assert.equal(created.statusCode, 200, created.body);
  const url = path + "/items/" + created.json<Item>().id;
  assert.equal(
    (
      await change(alice, {
        permission: "reveal",
        role: "member",
        enabled: false,
      })
    ).statusCode,
    200,
  );
  const masked = await get(url, bob);
  assert.ok(!masked.body.includes("original-private-value"));
  const editable = masked.json<Item>();
  const variable = editable.settings.variables[0];
  assert.ok(variable?.hasValue);
  delete variable.hasValue;
  variable.value = "new-private-value";
  const replaced = await post(path + "/items", editable, bob);
  assert.equal(replaced.statusCode, 200, replaced.body);
  assert.ok(!replaced.body.includes(variable.value));
  assert.ok((await get(url, alice)).body.includes(variable.value));
  assert.equal(
    (
      await change(alice, {
        permission: "replace",
        role: "member",
        enabled: false,
      })
    ).statusCode,
    200,
  );
  const blocked = replaced.json<Item>();
  blocked.settings.variables = [];
  assert.equal((await post(path + "/items", blocked, bob)).statusCode, 403);
  assert.ok((await get(url, alice)).body.includes(variable.value));
});

import {
  registrationDefaults,
  type Directory,
  type Members,
  type ProviderSignup,
} from "../../../../common/api/accounts.js";
import { createServer as smtpServer } from "node:net";
import { generateKeyPairSync, sign } from "node:crypto";

void test("temporary passwords restrict web and desktop sign-in until one client replaces the password", async (t) => {
  const { app, alice, bob, post, get, db } = await members(t);
  const manage = (body: object) => post("/admin", body, alice);
  const users = async () => (await manage({})).json<Directory>().users;
  const id = (await users()).find((u) => u.username === "bob")?.id;
  assert.ok(id);
  const pair = (
    await app.inject({
      method: "POST",
      url: "/connector/begin",
      headers: { "x-tgam-desktop": "1" },
    })
  ).json<{ token: string; code: string }>();
  assert.equal(
    (await post("/connector/approve", { code: pair.code }, bob)).statusCode,
    204,
  );
  const connector = () =>
    app.inject({
      method: "GET",
      url: "/workspaces",
      headers: { "x-tgam-desktop": "1", authorization: "Bearer " + pair.token },
    });
  assert.equal((await connector()).statusCode, 200);
  const password = randomBytes(20).toString("hex");
  const temporary = { action: "temporary", id, password };
  assert.equal((await post("/admin", temporary, bob)).statusCode, 403);
  assert.equal((await manage(temporary)).statusCode, 200);
  assert.equal((await connector()).statusCode, 401);
  assert.equal((await get("/auth/me", bob)).statusCode, 401);
  const credentials = { username: "bob", password, remember: true };
  const login = async () => {
    const r = await post("/auth/login", credentials);
    assert.equal(r.statusCode, 202, r.body);
    assert.equal(r.headers["set-cookie"], undefined);
    return r.json<{ change: string }>().change;
  };
  const change = await login(),
    other = await login();
  assert.ok(change && other);
  for (const path of ["/auth/me", "/settings", "/workspaces"])
    assert.equal(
      (await get(path, "tgam_session_5173=" + change)).statusCode,
      401,
    );
  assert.equal(
    (await post("/auth/factor", { challenge: change })).statusCode,
    403,
  );
  assert.equal(
    (await post("/auth/change", { change, password })).statusCode,
    400,
  );
  const fresh = randomBytes(20).toString("hex");
  const desktopPost = (url: string, payload: object) =>
    app.inject({
      method: "POST",
      url,
      payload,
      headers: { "x-tgam-desktop": "1" },
    });
  assert.equal(
    (await desktopPost("/auth/change", { change, password: fresh })).statusCode,
    403,
  );
  const cookie = cookieOf(
    await post("/auth/change", { change, password: fresh }),
  );
  assert.equal((await get("/auth/me", cookie)).statusCode, 200);
  for (const key of [change, other])
    assert.equal(
      (await post("/auth/change", { change: key, password: fresh })).statusCode,
      403,
    );
  assert.equal((await post("/auth/login", credentials)).statusCode, 401);
  assert.equal((await manage({ action: "logout", id })).statusCode, 200);
  assert.equal((await get("/auth/me", cookie)).statusCode, 401);
  assert.equal(
    (
      await manage({
        action: "registration",
        registration: { ...registrationDefaults, temporaryHours: 1 },
      })
    ).statusCode,
    200,
  );
  assert.equal((await manage(temporary)).statusCode, 200);
  const pending = await login();
  await db.query(
    "UPDATE users SET temporary_until=now()-interval '1 minute' WHERE id=$1",
    [id],
  );
  assert.equal((await post("/auth/login", credentials)).statusCode, 403);
  assert.equal(
    (await post("/auth/change", { change: pending, password: fresh }))
      .statusCode,
    403,
  );
  await manage(temporary);
  const r = await desktopPost("/auth/login", credentials);
  assert.equal(r.statusCode, 202);
  assert.equal(r.headers["x-tgam-session"], undefined);
  const result = await desktopPost("/auth/change", {
    ...r.json<{ change: string }>(),
    password: fresh,
  });
  assert.equal(result.statusCode, 200);
  assert.ok(result.headers["x-tgam-session"]);
});

void test("workspace administration preserves access and history after blocking, transfer and deletion", async (t) => {
  const { alice, bob, charlie, get, post, list, db } = await members(t);
  const admin = (body: object) => post("/admin", body, alice);
  const { workspaces, users } = (await admin({})).json<Directory>();
  const self = users.find((u) => u.username === "alice");
  assert.ok(self);
  assert.equal(
    (await admin({ action: "disable", id: self.id.toUpperCase() })).statusCode,
    400,
  );
  const owner = users.find((u) => u.username === "bob")?.id,
    next = users.find((u) => u.username === "charlie")?.id;
  const workspace = workspaces.find((w) => w.owner === owner)?.id;
  assert.ok(owner && next && workspace);
  const body = { action: "workspace", workspace, owner };
  assert.equal(
    (
      await admin({
        ...body,
        operation: "transfer",
        next: owner.toUpperCase(),
        role: "member",
      })
    ).statusCode,
    403,
  );
  const roster = async (cookie: string) =>
    (
      await post("/account", { action: "members", workspace }, cookie)
    ).json<Members>();
  assert.equal(
    (await roster(bob)).candidates?.some((u) => u.id === next),
    true,
  );
  assert.equal(
    (
      await post(
        "/account",
        { action: "members", workspace, add: "charlie" },
        bob,
      )
    ).statusCode,
    200,
  );
  assert.equal(
    (await roster(bob)).candidates?.some((u) => u.id === next),
    false,
  );
  assert.equal(
    (
      await post(
        "/admin",
        { ...body, operation: "rename", name: "Other" },
        charlie,
      )
    ).statusCode,
    403,
  );
  assert.equal((await admin({ action: "disable", id: owner })).statusCode, 200);
  assert.equal((await get("/workspaces", bob)).statusCode, 401);
  assert.equal(
    (await get("/workspaces/" + workspace, charlie)).statusCode,
    200,
  );
  assert.equal((await get("/workspaces/" + workspace, alice)).statusCode, 404);
  const remove = { action: "delete", id: owner, username: "bob" };
  assert.equal((await admin(remove)).statusCode, 400);
  assert.equal(
    (await admin({ ...body, operation: "transfer", next, role: "member" }))
      .statusCode,
    200,
  );
  assert.equal(
    (await roster(charlie)).members.find((u) => u.id === owner)?.role,
    "member",
  );
  assert.equal((await list(charlie))[0]?.role, "owner");
  assert.equal(
    (await admin({})).json<Directory>().users.find((u) => u.id === owner)
      ?.enabled,
    false,
  );
  await db.query(
    "INSERT INTO import_log(workspace_id,actor,label,version,snapshot) VALUES($1,$2,'test',1,'{}')",
    [workspace, owner],
  );
  assert.equal((await admin(remove)).statusCode, 200);
  assert.equal(
    (
      await db.query(
        "SELECT 1 FROM import_log WHERE actor=$1 AND snapshot IS NULL",
        [owner],
      )
    ).rowCount,
    1,
  );
  assert.equal(
    (await db.query("SELECT 1 FROM users WHERE id=$1", [owner])).rowCount,
    0,
  );
  assert.equal(
    (
      await db.query(
        "SELECT 1 FROM rest_items r JOIN attribution a ON r.creator=a.id WHERE a.former_username='bob' AND r.workspace_id=$1",
        [workspace],
      )
    ).rows.length > 0,
    true,
  );
  assert.equal(
    (
      await admin({
        ...body,
        owner: next,
        operation: "rename",
        name: "Transferred",
      })
    ).statusCode,
    200,
  );
  assert.equal(
    (
      await admin({
        ...body,
        owner: next,
        operation: "delete",
        name: "Transferred",
      })
    ).statusCode,
    200,
  );
  assert.equal((await list(charlie)).length, 0);
});

void test("Save settings applies only the submitted administrator changes and rolls back the whole update on error", async (t) => {
  const { alice, bob, get, post } = await members(t);
  const directory = async () =>
    (await post("/admin", {}, alice)).json<Directory>();
  const initial = await directory();
  const policy = { ...initial.policy, hours: 38 };
  const provider = {
    key: "combined",
    issuer: "https://example.test",
    client: "client",
    label: "Company",
    secret: randomBytes(16).toString("hex"),
  };
  const providers = [provider, { ...provider, key: "other-company" }];
  const registration = { ...initial.registration, temporaryHours: 72 };
  const save = (administration: object, cookie = alice) =>
    post("/settings", { verify: false, administration }, cookie);
  const original = (await get("/settings", alice)).json<unknown>();
  assert.equal((await save({ policy }, bob)).statusCode, 403);
  assert.equal(
    (
      await save({
        policy,
        providers,
        registration: { ...registration, verify: true },
      })
    ).statusCode,
    400,
  );
  assert.deepEqual(await directory(), initial);
  assert.deepEqual((await get("/settings", alice)).json(), original);
  assert.equal(
    (await save({ providers: [provider, provider] })).statusCode,
    400,
  );
  assert.equal(
    (await save({ policy, providers, registration })).statusCode,
    204,
  );
  const updated = await directory();
  assert.equal(updated.policy.hours, 38);
  assert.equal(updated.registration.temporaryHours, 72);
  assert.equal(updated.providers.length, initial.providers.length + 2);
  assert.ok(!JSON.stringify(updated).includes(provider.secret));
  assert.equal(
    (await get("/settings", alice)).json<{ verify: boolean }>().verify,
    false,
  );
  assert.equal(
    (
      await save({
        providers: [
          { ...provider, label: "Team", secret: "" },
          { key: "other-company", remove: true },
        ],
      })
    ).statusCode,
    204,
  );
  const after = await directory();
  assert.equal(after.providers.length, initial.providers.length + 1);
  assert.equal(
    after.providers.find((x) => x.key === provider.key)?.label,
    "Team",
  );
  assert.deepEqual(after.registration, updated.registration);
  assert.deepEqual(after.policy, updated.policy);
});

void test("registration, verification expiry, single approval notifications and SMTP recovery", async (t) => {
  const { alice, post, get, db } = await members(t);
  const messages: string[] = [];
  const server = smtpServer((socket) => {
    socket.setEncoding("utf8");
    socket.write("220 mail.test ready\r\n");
    let buffer = "",
      data: string | null = null;
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      while (buffer.includes("\r\n")) {
        const i = buffer.indexOf("\r\n"),
          line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (data !== null) {
          if (line !== ".") {
            data += line + "\n";
            continue;
          }
          messages.push(data);
          data = null;
        } else if (line === "DATA") {
          data = "";
          socket.write("354 continue\r\n");
          continue;
        } else if (line === "QUIT") {
          socket.end("221 bye\r\n");
          return;
        }
        socket.write("250 OK\r\n");
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const smtp = {
    host: "127.0.0.1",
    port: addr.port,
    encryption: "None",
    name: "TGAM",
    sender: "tgam@example.test",
    username: "",
  };
  const admin = (body: object) => post("/admin", body, alice);
  const directory = async () => (await admin({})).json<Directory>();
  const config = {
    ...registrationDefaults,
    signup: true,
    verify: true,
    approval: true,
    verificationHours: 2,
    notify: true,
    domains: "example.test",
  };
  const credentials = {
    username: "person",
    displayName: "New user",
    email: "person@example.test",
    password: randomBytes(18).toString("hex"),
  };
  assert.equal((await post("/auth/register", credentials)).statusCode, 403);
  assert.equal(
    (await admin({ action: "registration", registration: config })).statusCode,
    400,
  );
  await admin({
    action: "registration",
    registration: {
      ...registrationDefaults,
      signup: true,
      domains: "example.test",
    },
  });
  assert.equal(
    (await get("/auth/registration")).json<{ signup: boolean }>().signup,
    false,
  );
  const combined = (administration: object) =>
    post("/settings", { preferences: {}, administration }, alice);
  assert.equal(
    (await combined({ smtp: { ...smtp, password: "" }, registration: config }))
      .statusCode,
    204,
  );
  assert.equal((await directory()).registration.verify, true);
  assert.equal((await combined({ smtp: null })).statusCode, 400);
  assert.equal(
    (
      await combined({
        smtp: null,
        registration: {
          ...registrationDefaults,
          signup: true,
          domains: "example.test",
        },
      })
    ).statusCode,
    204,
  );
  assert.equal((await directory()).smtp, null);
  assert.equal((await admin({ action: "smtp", smtp })).statusCode, 200);
  assert.equal(
    (await get("/auth/registration")).json<{ signup: boolean }>().signup,
    true,
  );
  assert.equal(
    (await admin({ action: "testEmail", smtp, to: "admin@example.test" }))
      .statusCode,
    200,
  );
  assert.equal(messages.length, 1);
  messages.length = 0;
  const root = (await directory()).users.find((u) => u.username === "alice");
  assert.ok(root);
  await admin({
    action: "edit",
    id: root.id,
    username: root.username,
    displayName: "Alice",
    email: "admin@example.test",
  });
  assert.equal(
    (await admin({ action: "registration", registration: config })).statusCode,
    200,
  );
  assert.equal(
    (
      await post("/auth/register", {
        ...credentials,
        email: "user@another.test",
      })
    ).statusCode,
    400,
  );
  const join = await post("/auth/register", credentials);
  assert.equal(join.statusCode, 200, join.body);
  assert.deepEqual(join.json(), { pending: "email" });
  const user = (await directory()).users.find((u) => u.username === "person");
  assert.ok(user);
  const approve = { action: "approve", id: user.id };
  const code = (kind: string) => {
    const match = messages
      .at(-1)
      ?.replaceAll("=\n", "")
      .replaceAll("=3D", "=")
      .match(new RegExp("#" + kind + "=([A-Za-z0-9_-]+)"));
    assert.ok(match?.[1]);
    return match[1];
  };
  const verify = (value: string) => post("/auth/verify-email", { code: value });
  assert.equal(messages.length, 1);
  assert.equal((await admin(approve)).statusCode, 403);
  const first = code("verify");
  await db.query(
    "UPDATE email_confirmations SET expires_at=now()-interval '1 minute'",
  );
  assert.equal((await verify(first)).statusCode, 403);
  await post("/auth/email", { username: "person", resend: true });
  assert.equal((await verify(first)).statusCode, 403);
  const second = code("verify");
  assert.deepEqual((await verify(second)).json(), { pending: "approval" });
  assert.equal(messages.length, 3);
  assert.match(messages.at(-1) ?? "", /admin@example.test/);
  assert.equal((await verify(second)).statusCode, 403);
  assert.equal((await post("/auth/login", credentials)).statusCode, 403);
  await admin(approve);
  const cookie = cookieOf(await post("/auth/login", credentials));
  assert.deepEqual((await get("/workspaces", cookie)).json(), {
    workspaces: [],
  });
  assert.equal(messages.length, 3);
  await post("/auth/email", { username: "person" });
  assert.equal(
    (
      await post("/auth/recover", {
        code: code("reset"),
        password: randomBytes(16).toString("hex"),
      })
    ).statusCode,
    200,
  );
  assert.equal((await get("/auth/me", cookie)).statusCode, 401);
  await admin({
    action: "registration",
    registration: { ...registrationDefaults, signup: true, notify: true },
  });
  await admin({ action: "create", username: "manual", displayName: "Manual" });
  assert.equal(messages.length, 4);
  assert.deepEqual(
    (
      await post("/auth/register", {
        ...credentials,
        username: "local",
        email: "",
      })
    ).json(),
    { pending: "ready" },
  );
  assert.equal(messages.length, 5);
});

void test("GitHub and OpenID Connect register only when enabled and preserve provider identity across sign-ins", async (t) => {
  const issuer = "https://id.example.test",
    client = "test-app";
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  let nonce = "";
  const { alice, post, get } = await members(t, (url, options) =>
    Promise.resolve(providerResponse(url, options)),
  );
  function providerResponse(
    url: string,
    options: import("openid-client").CustomFetchOptions,
  ) {
    switch (url) {
      case issuer + "/.well-known/openid-configuration":
        return Response.json({
          issuer,
          authorization_endpoint: issuer + "/authorize",
          token_endpoint: issuer + "/token",
          jwks_uri: issuer + "/keys",
          id_token_signing_alg_values_supported: ["RS256"],
        });
      case issuer + "/keys":
        return Response.json({
          keys: [
            {
              ...publicKey.export({ format: "jwk" }),
              kid: "key",
              alg: "RS256",
              use: "sig",
            },
          ],
        });
      case issuer + "/token": {
        const iat = Math.floor(Date.now() / 1000);
        const body =
          encode({ alg: "RS256", kid: "key" }) +
          "." +
          encode({
            iss: issuer,
            aud: client,
            sub: "123",
            iat,
            exp: iat + 3600,
            nonce,
            preferred_username: "oidc-user",
            email: "oidc@example.test",
            email_verified: true,
          });
        return Response.json({
          id_token:
            body +
            "." +
            sign("sha256", Buffer.from(body), privateKey).toString("base64url"),
          access_token: "demo",
          token_type: "Bearer",
        });
      }
      case "https://github.com/login/oauth/access_token":
        assert.ok(
          options.body instanceof URLSearchParams &&
            options.body.get("code_verifier"),
        );
        return Response.json({ access_token: "demo", token_type: "bearer" });
      case "https://api.github.com/user":
        assert.equal(options.headers.authorization, "Bearer demo");
        return Response.json({ id: 123, login: "git-user" });
      case "https://api.github.com/user/emails":
        return Response.json([
          { primary: true, verified: true, email: "git@example.test" },
        ]);
      default:
        throw new Error("Unexpected provider request");
    }
  }
  for (const key of ["github", "oidc"]) {
    const config = {
      action: "provider",
      key,
      label: key,
      github: key === "github",
      issuer,
      client,
      secret: "fixture",
      enabled: true,
    };
    const finish = async () => {
      const start = await post("/auth/start", { key });
      assert.equal(start.statusCode, 200, start.body);
      const { url, receipt } = start.json<{ url: string; receipt: string }>();
      const params = new URL(url).searchParams;
      assert.ok(params.get("code_challenge"));
      nonce = params.get("nonce") ?? "";
      const callback = await get(
        "/auth/oidc/" +
          key +
          "/callback?code=demo&state=" +
          (params.get("state") ?? ""),
      );
      assert.equal(callback.statusCode, 200, callback.body);
      return post("/auth/finish", {
        receipt,
        code: callback.body.split("\n").at(-1),
      });
    };
    assert.equal((await post("/admin", config, alice)).statusCode, 200);
    assert.equal((await finish()).statusCode, 403);
    await post("/admin", { ...config, registration: true }, alice);
    const proposal = await finish();
    assert.equal(proposal.statusCode, 202, proposal.body);
    const signup = proposal.json<ProviderSignup>();
    assert.equal(
      (await post("/auth/finish", { ...signup, username: "alice" })).statusCode,
      409,
    );
    const created = await post("/auth/finish", signup);
    assert.equal(created.statusCode, 200, created.body);
    const cookie = cookieOf(created);
    const user = (await post("/admin", {}, alice))
      .json<Directory>()
      .users.find((u) => u.username === signup.username);
    assert.ok(user?.verified && user.providers.includes(key));
    assert.equal((await post("/auth/finish", signup)).statusCode, 403);
    assert.equal(
      (await finish()).json<{ user: { id: string } }>().user.id,
      user.id,
    );
    await post(
      "/admin",
      {
        action: "temporary",
        id: user.id,
        password: randomBytes(20).toString("hex"),
      },
      alice,
    );
    assert.equal((await get("/auth/me", cookie)).statusCode, 401);
    const restricted = await finish();
    assert.equal(restricted.statusCode, 202);
    assert.ok(restricted.json<{ change: string }>().change);
    assert.equal(restricted.headers["set-cookie"], undefined);
  }
});
