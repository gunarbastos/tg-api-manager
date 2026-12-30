import { seal, unseal } from "./account-codes.js";
import { policy } from "./execute.js";
import type { Registry } from "../../../common/api/packages.js";
type RegistryRow = {
  scope: string;
  url: string;
  token: Buffer | null;
  workspace_id: string | null;
};
async function sources(c: Scope, key: Buffer): Promise<Registry[]> {
  const { rows } = await c.db.query<RegistryRow>(
    "SELECT * FROM package_registries WHERE workspace_id IS NULL OR workspace_id=$1 ORDER BY workspace_id NULLS LAST",
    [c.w],
  );
  return rows.map((r) => ({
    scope: r.scope,
    url: r.url,
    ...(r.token
      ? {
          token: unseal(
            key,
            JSON.stringify([r.workspace_id, r.scope, r.url]),
            r.token,
          ),
        }
      : {}),
  }));
}
import { execFile, fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import type { PoolClient } from "pg";
import type {
  PackageInfo,
  PackageRequest,
  PackageState,
  BundleIndex,
} from "../../../common/api/packages.js";
import {
  packageCalls,
  validPackageName,
} from "../../../common/api/packages.js";
import { newItem, type Settings } from "../../../common/api/rest.js";
import {
  search,
  versions,
  type BuildInput,
  type Prepared,
} from "./package-builder.js";
import { conflict, Problem, unavailable } from "./library.js";

type Revision = PackageInfo & { revision: string };
type Scope = { db: PoolClient; w: string; user: string };
type Access = <T>(
  action: "read" | "write",
  run: (c: Scope) => Promise<T>,
) => Promise<T>;
const pending = new Map<
  string,
  { user: string; workspace: string; base: string; prepared: Prepared }
>();
let active = 0;
const empty: Revision = { revision: "0", manifest: {}, lock: {}, bundles: {} };
async function revision({ db, w }: Scope, id?: string): Promise<Revision> {
  if (id === "0") return empty;
  if (id !== undefined && !/^\d{1,18}$/.test(id)) unavailable();
  const query = await db.query<Revision>(
    "SELECT revision::text AS revision,manifest,lockfile AS lock,bundles FROM script_package_revisions r WHERE workspace_id=$1 AND ($2::bigint IS NULL OR revision=$2) ORDER BY r.revision DESC LIMIT 1",
    [w, id ?? null],
  );
  if (!query.rows[0] && id !== undefined) unavailable();
  return query.rows[0] ?? empty;
}

async function state(c: Scope): Promise<PackageState> {
  const current = await revision(c);
  const history = await c.db.query<{ revision: string }>(
    "SELECT revision FROM script_package_revisions WHERE workspace_id=$1 ORDER BY revision DESC",
    [c.w],
  );
  const rows = await c.db.query<{
    name: string;
    scripts: Settings["scripts"];
    libraries: Settings["libraries"];
  }>(
    "SELECT name,settings->'scripts' AS scripts,settings->'libraries' AS libraries FROM rest_items WHERE workspace_id=$1",
    [c.w],
  );
  const used = new Map<string, Set<string>>();
  function collect(name: string, source: string) {
    for (const call of packageCalls(source)) {
      if (call.library) continue;
      for (const key of call.name === null
        ? Object.keys(current.manifest)
        : [call.name]) {
        const names = used.get(key) ?? new Set<string>();
        names.add(name);
        used.set(key, names);
      }
    }
  }
  for (const row of rows.rows) {
    for (const [phase, hook] of Object.entries(row.scripts ?? {}))
      collect(row.name + " · " + phase, hook.code);
    for (const lib of row.libraries ?? [])
      collect(row.name + " / " + lib.name, lib.code);
  }
  return {
    ...current,
    usedBy: Object.fromEntries(
      [...used].map(([name, names]) => [name, [...names]]),
    ),
    revisions: [...history.rows.map((r) => r.revision), "0"],
  };
}

// Exercise initialization in the same isolated runtime used by Send. This
// worker has no credentials, network callbacks, workspace data or script hooks.
export async function checkBundle(name: string, source: string) {
  const item = newItem("request", null, "Package");
  item.request.base = "https://example.invalid";
  const input = {
    id: "check",
    item,
    parents: [newItem("workspace", null, "Home")],
    session: [],
    oauth: [],
    environment: null,
    personal: [],
    verify: true,
    timeout: 5,
    location: "server",
    packages: { [name]: source },
  };
  return new Promise<void>((accept, reject) => {
    const child = execFile(
      resolve("common/engine/target/release/tgam-script"),
      [],
      {
        encoding: "utf8",
        env: {},
        maxBuffer: 65536,
        timeout: 5000,
        killSignal: "SIGKILL",
      },
      (error, output) => {
        try {
          const reply = JSON.parse(output) as {
            failure?: string;
            events?: unknown[];
          };
          if (reply.failure) reject(new Problem(reply.failure));
          else if (!error && Array.isArray(reply.events)) accept();
          else reject(new Problem("Cannot initialize package " + name));
        } catch {
          reject(
            new Problem(
              "Package " +
                name +
                " exceeded runtime limits or could not initialize.",
            ),
          );
        }
      },
    );
    child.stdin?.on("error", () => {
      child.kill("SIGKILL");
    });
    child.stdin?.end(JSON.stringify(input) + "\n");
  });
}
export async function buildPackages(input: BuildInput) {
  if (active >= 2 || pending.size >= 12)
    throw new Problem("Package preparation is busy.", 429);
  active++;
  try {
    const prepared = await new Promise<Prepared>((accept, reject) => {
      const builder = fork(
        new URL("./package-process.js", import.meta.url),
        [],
        {
          env: {},
          silent: true,
          execArgv: [
            "--max-old-space-size=256",
            "--permission",
            "--allow-net",
            "--allow-addons",
            ...["node_modules", "package.json", "dist/api"].map(
              (dir) => "--allow-fs-read=" + resolve(dir),
            ),
          ],
        },
      );
      builder.stderr?.resume();
      builder.stdout?.resume();
      const timer = setTimeout(() => {
        finish(undefined, "Package preparation timed out.");
      }, 90000);
      function finish(result?: Prepared, message?: string) {
        clearTimeout(timer);
        builder.kill("SIGKILL");
        if (result) accept(result);
        else reject(new Problem(message || "Package preparation failed."));
      }
      builder.once("message", (msg: { result?: Prepared; error?: string }) => {
        finish(msg.result, msg.error);
      });
      builder.once("error", () => {
        finish();
      });
      builder.once("exit", () => {
        finish();
      });
      builder.send(input);
    });
    for (const [name, info] of Object.entries(prepared.bundles)) {
      const source = prepared.artifacts[info.hash];
      if (!source) throw new Problem("Missing package bundle " + name);
      await checkBundle(name, source);
    }
    return prepared;
  } finally {
    active--;
  }
}

export async function packages(
  access: Access,
  request: PackageRequest,
  master: Buffer,
) {
  if (request.action === "registries")
    return access("read", async (c) => {
      const global = !!(
        await c.db.query("SELECT 1 FROM users WHERE id=$1 AND administrator", [
          c.user,
        ])
      ).rowCount;
      const workspace = !!(
        await c.db.query(
          "SELECT 1 FROM workspaces WHERE id=$1 AND owner_id=$2",
          [c.w, c.user],
        )
      ).rowCount;
      const id = request.global ? null : c.w;
      if (request.source) {
        if (!(request.global ? global : workspace)) unavailable();
        const { scope, url, token } = request.source;
        const endpoint = URL.parse(url);
        if (
          typeof scope !== "string" ||
          !/^@[a-z0-9_-][a-z0-9._-]{0,212}$/.test(scope) ||
          typeof url !== "string" ||
          !endpoint ||
          endpoint.protocol !== "https:" ||
          endpoint.username ||
          endpoint.password ||
          endpoint.search ||
          endpoint.hash ||
          url.length > 2048 ||
          (token !== undefined &&
            (typeof token !== "string" ||
              token.length > 4096 ||
              /[\r\n]/.test(token)))
        )
          throw new Problem("Enter an npm scope and HTTPS registry URL.");
        if (request.remove)
          await c.db.query(
            "DELETE FROM package_registries WHERE workspace_id IS NOT DISTINCT FROM $1 AND scope=$2",
            [id, scope],
          );
        else
          await c.db.query(
            "INSERT INTO package_registries(workspace_id,scope,url,token) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id,scope) DO UPDATE SET url=excluded.url,token=excluded.token",
            [
              id,
              scope,
              url,
              token
                ? seal(master, JSON.stringify([id, scope, url]), token)
                : null,
            ],
          );
      }
      const rows = await c.db.query<Registry>(
        "SELECT scope,url FROM package_registries WHERE workspace_id IS NOT DISTINCT FROM $1 ORDER BY scope",
        [id],
      );
      return { sources: rows.rows, workspace, global };
    });
  if (Object.is(request, null) || typeof request !== "object")
    throw new Problem("Invalid package command.");
  if (request.action === "activate" || request.action === "restore") {
    return access("write", async (c) => {
      if ((await revision(c)).revision !== request.revision) conflict();
      let source: PackageInfo;
      if (request.action === "restore") {
        if (typeof request.source !== "string") unavailable();
        source = await revision(c, request.source);
      } else {
        const row = pending.get(request.token);
        if (
          !row ||
          row.workspace !== c.w ||
          row.base !== request.revision ||
          row.user !== c.user
        )
          throw new Problem(
            "Preview expired. Prepare the packages again.",
            409,
          );
        source = row.prepared;
        pending.delete(request.token);
        for (const [hash, code] of Object.entries(row.prepared.artifacts)) {
          await c.db.query(
            "INSERT INTO script_package_artifacts(workspace_id,hash,source) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
            [c.w, hash, code],
          );
        }
      }
      await c.db.query(
        "INSERT INTO script_package_revisions(workspace_id,manifest,lockfile,bundles) VALUES ($1,$2,$3,$4)",
        [c.w, source.manifest, source.lock, source.bundles],
      );
      return state(c);
    });
  }
  if (request.action === "list") return access("read", state);
  if (request.action === "pin")
    return access("read", async (c) => {
      const current = await revision(c);
      const requested = request.names ?? Object.keys(current.bundles);
      if (!Array.isArray(requested) || requested.length > 64)
        throw new Problem("Invalid package list.");
      const bundles: BundleIndex = {};
      for (const name of requested) {
        if (!validPackageName(name) || !Object.hasOwn(current.bundles, name))
          throw new Problem("Missing workspace package: " + name);
        const bundle = current.bundles[name];
        if (bundle) bundles[name] = bundle;
      }
      return { revision: current.revision, bundles };
    });
  if (request.action === "bundle")
    return access("read", async (c) => {
      if (!validPackageName(request.name)) unavailable();
      const info = await revision(c, request.revision);
      const hash = info.bundles[request.name]?.hash;
      if (!hash) unavailable();
      const result = await c.db.query<{ source: string }>(
        "SELECT source FROM script_package_artifacts WHERE workspace_id=$1 AND hash=$2",
        [c.w, hash],
      );
      return result.rows[0] ?? unavailable();
    });
  const { user, w, base, registries } = await access("read", async (c) => ({
    user: c.user,
    w: c.w,
    base: await revision(c),
    registries: await sources(c, master),
  }));
  try {
    if (request.action === "search")
      return await search(request.query, registries);
    if (request.action === "versions")
      return await versions(request.name, registries);
    if (!Object.is(request.action, "preview"))
      throw new Problem("Unknown package command.");
    if (request.revision !== base.revision) conflict();
    const prepared = await buildPackages({
      registries,
      network: policy(),
      manifest: request.manifest,
      lock: request.lock ?? base.lock,
      importing: request.lock !== undefined,
    });
    const token = randomUUID();
    for (const [key, value] of pending)
      if (value.user === user && value.workspace === w) pending.delete(key);
    pending.set(token, { workspace: w, user, base: base.revision, prepared });
    setTimeout(() => pending.delete(token), 300000).unref();
    return {
      token,
      manifest: prepared.manifest,
      lock: prepared.lock,
      bundles: prepared.bundles,
    };
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(
      error instanceof Error ? error.message : "Registry unavailable.",
      502,
    );
  }
}
