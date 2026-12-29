import { buffer } from "node:stream/consumers";
import { exportWorkspace, importWorkspace } from "./workspace-transfer.js";
import { readFileSync, createReadStream, statSync } from "node:fs";
import { extname } from "node:path";
import * as http from "node:http";
import * as https from "node:https";
import pg from "pg";
import { buildApp } from "./app.js";
import { runMigrations } from "./database/migrate.js";
import { provision } from "./provision.js";
import { transaction } from "./database/transaction.js";
import { issueCode, revoke } from "./account-codes.js";
import { clearFactor } from "./accounts.js";

export function validate(env: NodeJS.ProcessEnv) {
  const origin = URL.parse(env.TGAM_PUBLIC_URL ?? "");
  if (
    !origin ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password ||
    !/^\/[A-Za-z0-9_/-]*$/.test(origin.pathname) ||
    origin.pathname.includes("//")
  )
    throw Error(
      "Set TGAM_PUBLIC_URL to an HTTP(S) URL with an optional simple path prefix.",
    );
  if (
    env.TGAM_ENV !== "production" ||
    env.TGAM_FIXTURE ||
    env.TGAM_SMOKE ||
    env.TGAM_OAUTH_PASSWORD
  )
    throw Error(
      "Production does not accept development or smoke configuration.",
    );
  if (!["proxy", "direct", "local"].includes(env.TGAM_MODE ?? ""))
    throw Error("Set TGAM_MODE to local, proxy or direct.");
  if (
    env.TGAM_MODE === "local"
      ? origin.protocol !== "http:" ||
        !["localhost", "127.0.0.1"].includes(origin.hostname) ||
        env.TGAM_BIND_ADDRESS !== "127.0.0.1"
      : !["http:", "https:"].includes(origin.protocol)
  )
    throw Error("Use HTTP or HTTPS. Local mode requires loopback HTTP.");
  if (!/^[0-9a-f]{64}$/.test(env.TGAM_DB_PASSWORD ?? ""))
    throw Error("Missing or invalid TGAM_DB_PASSWORD. Run ./tgam init.");
  for (const name of [
    "TGAM_TEMP_MIB",
    "TGAM_REQUEST_MIB",
    "TGAM_RESPONSE_MIB",
  ]) {
    const n = Number(env[name]);
    if (!Number.isSafeInteger(n) || n < 1 || n > 1048576)
      throw Error("Invalid " + name + " (1–1048576 MiB).");
  }
  if (!["true", "false"].includes(env.TGAM_ALLOW_PUBLIC ?? ""))
    throw Error("Set TGAM_ALLOW_PUBLIC to true or false.");
  for (const name of [
    "TGAM_PRIVATE_TARGETS",
    "TGAM_OIDC_PRIVATE_TARGETS",
    "TGAM_TARGET_EXCEPTIONS",
  ])
    if (env[name])
      for (const pair of env[name].split(",")) {
        const m = /^(?:[a-z0-9.-]+|\[[a-f0-9:]+\]):([1-9]\d{0,4})$/i.exec(pair);
        if (!m || Number(m[1]) > 65535)
          throw Error("Invalid host:port in " + name);
      }
  return origin;
}
const mime: Record<string, string> = {
  ".css": "text/css",
  ".js": "text/javascript",
  ".html": "text/html; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};
export async function serve() {
  const origin = validate(process.env),
    prefix = origin.pathname.replace(/\/$/, "");
  const tls =
    process.env.TGAM_MODE === "direct" && origin.protocol === "https:"
      ? {
          key: readFileSync("/tls/key.pem"),
          cert: readFileSync("/tls/cert.pem"),
        }
      : null;
  const pool = new pg.Pool({
    host: "postgres",
    database: "tgam",
    user: "tgam",
    password: process.env.TGAM_DB_PASSWORD,
  });
  await runMigrations(pool);
  const setup = await provision(pool, "/var/lib/tgam", "empty", false);
  const action = process.argv[2];
  if (action === "workspace-export" || action === "workspace-import") {
    try {
      const bytes = await buffer(process.stdin);
      const end = bytes.indexOf(10);
      if (end < 0) throw Error();
      const password = bytes.subarray(0, end);
      const argument = process.argv[3] ?? "";
      if (action === "workspace-export") {
        const output = await transaction(pool, (db) =>
          exportWorkspace(db, setup.master, argument, password),
        );
        process.stdout.write(output);
      } else {
        const mapping = JSON.parse(argument) as Record<string, string>;
        const id = await transaction(pool, (db) =>
          importWorkspace(
            db,
            setup.master,
            bytes.subarray(end + 1),
            password,
            mapping,
          ),
        );
        console.log("Imported workspace " + id);
      }
    } catch {
      throw Error(
        "Workspace transfer failed. Check password, IDs, account mappings, matching versions and name conflicts.",
      );
    } finally {
      await pool.end();
    }
    return;
  }
  if (process.argv[2] === "recover-admin") {
    const username = process.argv[3];
    const result = await transaction(pool, async (db) => {
      await db.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
      const {
        rows: [u],
      } = await db.query<{ id: string; administrator: boolean }>(
        "SELECT id,administrator FROM users WHERE lower(username)=lower($1) AND activated AND enabled",
        [username],
      );
      if (
        !u ||
        (!u.administrator &&
          (
            await db.query(
              "SELECT id FROM users WHERE administrator AND enabled",
            )
          ).rowCount)
      )
        throw Error(
          "Choose an active administrator, or an existing user if there is none.",
        );
      await db.query("UPDATE users SET administrator=true WHERE id=$1", [u.id]);
      await clearFactor(db, u.id);
      await revoke(db, u.id);
      return issueCode(db, u.id, "reset", origin.href.replace(/\/$/, ""));
    });
    console.log(result.url);
    await pool.end();
    return;
  }
  const app = buildApp(pool, origin, setup, true);
  await app.ready();
  const html = readFileSync("dist/web/index.html", "utf8")
    .replace("<head>", '<head><base href="' + prefix + '/">')
    .replace('href="/icon.svg"', 'href="icon.svg"')
    .replaceAll('="/assets/', '="assets/');
  const handler: http.RequestListener = (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
    const raw = req.url ?? "",
      path = raw.split("?")[0] ?? "";
    if (path.startsWith(prefix + "/api/")) {
      req.url = raw.slice(prefix.length + 4);
      app.routing(req, res);
      return;
    }
    const relative = path.slice(prefix.length);
    if (
      (req.method !== "GET" && req.method !== "HEAD") ||
      !path.startsWith(prefix) ||
      !/^\/[a-z0-9_./@-]*$/i.test(relative) ||
      relative.includes("..") ||
      relative.includes("//")
    ) {
      if (prefix && path === prefix) {
        res.writeHead(308, { Location: prefix + "/" }).end();
        return;
      }
      res.writeHead(404).end();
      return;
    }
    if (relative === "/" || relative.startsWith("/workspaces/")) {
      res
        .writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy":
            "default-src 'self'; connect-src 'self' http://127.0.0.1:*; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'; worker-src 'self' blob:",
        })
        .end(html);
      return;
    }
    const file = "dist/web" + relative;
    if (
      relative === "/index.html" ||
      !statSync(file, { throwIfNoEntry: false })?.isFile()
    ) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader(
      "Content-Type",
      mime[extname(file)] ?? "text/plain; charset=utf-8",
    );
    createReadStream(file)
      .on("error", () => {
        res.destroy();
      })
      .pipe(res);
  };
  const server = tls
    ? https.createServer(tls, handler)
    : http.createServer(handler);
  server.requestTimeout = 3600000;
  server.listen(3000, "0.0.0.0");
  function stop() {
    const timer = setTimeout(() => {
      server.closeAllConnections();
    }, 25000);
    timer.unref();
    server.close(() => {
      void app.close().then(() => pool.end());
    });
  }
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
if (process.argv[1]?.endsWith("/production.js"))
  serve().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : "Production startup failed");
    process.exit(1);
  });
