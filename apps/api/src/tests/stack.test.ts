import { once } from "node:events";
import { echoService } from "../fixture.js";
import {
  newItem,
  type Library,
  type Item,
  type Result,
} from "../../../../common/api/rest.js";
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

async function members(t: TestContext) {
  const stack = await instance(t, "multi-user");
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
  const send = async (cookie: string, env: string | null) => {
    const response = await restart.inject({
      method: "POST",
      url: path + "/execute",
      payload: { ...draft, environment: env },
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
  assert.equal(await send(alice, environment), "Bearer " + personal.value);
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
