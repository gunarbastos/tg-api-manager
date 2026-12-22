import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { createServer } from "node:net";
import { get, createServer as tls, request as https } from "node:https";
import { request as http } from "node:http";
import { resolve } from "node:path";
import { newItem } from "../../common/api/rest.ts";
import { version } from "./policy.ts";
const token = () => randomBytes(18).toString("base64url");
async function port() {
  const socket = createServer();
  await new Promise<void>((done, fail) =>
    socket.once("error", fail).listen(0, "127.0.0.1", done),
  );
  const addr = socket.address();
  assert.ok(addr && typeof addr !== "string");
  await new Promise<void>((done) =>
    socket.close(() => {
      done();
    }),
  );
  return String(addr.port);
}
function authorize(url: string, ca: Buffer) {
  return new Promise<string>((done, fail) =>
    get(url, { ca }, (res) => {
      res.resume();
      if (res.statusCode === 302 && res.headers.location)
        done(res.headers.location);
      else fail(Error("Unexpected issuer response"));
    }).on("error", fail),
  );
}
async function checkImportWorker(base: string) {
  const html = await (await fetch(base)).text();
  assert.ok(html.includes('<base href="/tgam/">'));
  const entry = html.match(/<script[^>]*src="([^"]+\.js)"/)?.[1];
  assert.ok(entry, "Missing web entry module");
  const moduleUrl = new URL(entry, base);
  const bundle = await (await fetch(moduleUrl)).text();
  const worker = bundle.match(
    /["'`]([^"'`\s]*reader\.worker-[\w-]+\.js)["'`]/,
  )?.[1];
  assert.ok(worker, "Missing import worker URL in web entry module");
  const workerUrl = new URL(worker, moduleUrl);
  assert.ok(
    workerUrl.href.startsWith(base),
    "Import worker escaped the configured prefix",
  );
  const response = await fetch(workerUrl, { method: "HEAD" });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /javascript/);
}
export async function install(v: string, previous?: string, keep = false) {
  const archive = (n: string) =>
    resolve("release", version(n), "tgam-server-" + n + "-linux-x86_64.tar.gz");
  const root = mkdtempSync(
    resolve(".tgam-private", keep ? "qa-" : "rehearsal-"),
  );
  const cwd = root + "/tgam-server",
    fixture = root + "/fixture";
  const p = await port(),
    q = await port(),
    origin = "http://127.0.0.1:" + p,
    url = origin + "/tgam";
  const name = "qa-" + randomBytes(8).toString("hex");
  const settings = { TGAM_MODE: "local", TGAM_PORT: p, TGAM_PUBLIC_URL: url };
  const run = (cmd: string, args: string[], input = "") =>
    execFileSync(cmd, args, {
      cwd,
      input,
      encoding: "utf8",
      env: {
        ...process.env,
        ...settings,
        COMPOSE_PROJECT_NAME: "",
        COMPOSE_FILE: cwd + "/compose.yaml",
      },
      timeout: 150000,
    }).trim();
  const cli = (...args: string[]) => run("./tgam", args);
  const docker = (...args: string[]) => run("docker", args);
  const admin = { username: "qa-admin", password: token() },
    member = { username: "qa-member", password: token() },
    pass = token(),
    secret = token();
  let cookie = "";
  async function call<T = unknown>(
    path: string,
    body?: object,
    expected?: number,
    as = cookie,
  ): Promise<T> {
    const r = await fetch(url + "/api" + path, {
      headers: {
        connection: "close",
        origin,
        cookie: as,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    if (expected !== undefined ? expected !== r.status : !r.ok)
      throw Error(
        path +
          " " +
          String(r.status) +
          " " +
          (r.ok ? "unexpected success" : text.slice(0, 150)),
      );
    if (r.headers.has("set-cookie"))
      cookie = r.headers.get("set-cookie")?.split(";")[0] ?? "";
    return (text ? JSON.parse(text) : null) as T;
  }
  console.log("Disposable installation", cwd, url);
  execFileSync("tar", ["-xzf", archive(previous ?? v), "-C", root]);
  const project = () =>
    readFileSync(cwd + "/.env", "utf8").match(
      /^COMPOSE_PROJECT_NAME=(tgam-[0-9a-f]{16})$/m,
    )?.[1] ?? "";
  let initialized = false,
    started = false,
    success = false;
  try {
    cli("init");
    assert.ok(project());
    initialized = true;
    mkdirSync(fixture, { mode: 0o700 });
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-nodes",
        "-days",
        "10",
        "-newkey",
        "rsa:2048",
        "-keyout",
        fixture + "/key.pem",
        "-out",
        fixture + "/ca.pem",
        "-subj",
        "/CN=issuer",
        "-addext",
        "subjectAltName=DNS:issuer,IP:127.0.0.1",
      ],
      { stdio: "ignore" },
    );
    copyFileSync("tools/release/issuer.ts", fixture + "/issuer.ts");
    copyFileSync(fixture + "/ca.pem", cwd + "/tls/ca.pem");
    copyFileSync(fixture + "/ca.pem", cwd + "/tls/cert.pem");
    copyFileSync(fixture + "/key.pem", cwd + "/tls/key.pem");
    appendFileSync(
      cwd + "/.env",
      "TGAM_OIDC_PRIVATE_TARGETS=issuer:8443\nTGAM_PRIVATE_TARGETS=issuer:8888\nTGAM_ALLOW_PUBLIC=false\n",
    );
    cli("start");
    cli("doctor");
    const image = readFileSync(cwd + "/IMAGE", "utf8").trim();
    assert.equal(
      docker("compose", "-p", project(), "port", "api", "3000"),
      "127.0.0.1:" + p,
    );
    assert.equal(
      docker(
        "inspect",
        docker("compose", "-p", project(), "ps", "-q", "postgres"),
        "--format",
        "{{len .HostConfig.PortBindings}}",
      ),
      "0",
    );
    docker(
      "compose",
      "-p",
      project(),
      "exec",
      "-T",
      "api",
      "sh",
      "-ec",
      `test "$(id -u)" != 0
      test ! -e /var/lib/tgam/fixture-users
      cd dist/api/apps/api/src
      for path in tests seed.js fixture.js server.js echo.js desktop-echo.js oauth-fixture.js;do test ! -e "$path";done`,
    );
    const protocol = await call<{ version: string; protocol: number }>(
      "/desktop",
    );
    assert.equal(protocol.version, previous ?? v);
    assert.equal(protocol.protocol, 2);
    docker(
      "run",
      "-d",
      "--rm",
      "--name",
      name,
      "--read-only",
      "--cap-drop",
      "ALL",
      "--network",
      project() + "_default",
      "--network-alias",
      "issuer",
      "-p",
      "127.0.0.1:" + q + ":8443",
      "-e",
      "QA_SECRET=" + secret,
      "-e",
      "QA_PORT=" + q,
      "-e",
      "QA_CALLBACK=" + url + "/api/auth/oidc/local/callback",
      "-v",
      fixture + ":/qa:ro,Z",
      image,
      "node",
      "/qa/issuer.ts",
    );
    started = true;
    assert.equal((await fetch(origin + "/api/health")).status, 404);
    await checkImportWorker(url + "/");
    assert.equal((await call<{ required: boolean }>("/setup")).required, true);
    await call(
      "/setup",
      {
        ...admin,
        displayName: "Release QA",
        confirmPassword: admin.password,
        setupKey: cli("setup-key"),
      },
      201,
    );
    assert.ok(cookie);
    const invitation = await call<{ code: string }>("/admin", {
      action: "create",
      username: member.username,
      displayName: "Teammate",
    });
    await call("/auth/recover", {
      code: invitation.code,
      password: member.password,
    });
    const html = run(process.env.CHROMIUM ?? "chromium", [
      "--headless",
      "--disable-gpu",
      "--user-data-dir=" + root + "/browser",
      "--virtual-time-budget=8000",
      "--dump-dom",
      url + "/",
    ]);
    assert.ok(html.includes("<h1>Sign in</h1>"));
    const desktop = await fetch(url + "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", "x-tgam-desktop": "1" },
      body: JSON.stringify(member),
    });
    assert.equal(desktop.status, 200);
    assert.ok(desktop.headers.get("x-tgam-session"));
    assert.ok(!desktop.headers.has("set-cookie"));
    await desktop.text();
    const owner = cookie;
    await call("/auth/login", member, 200, "");
    await call("/admin", {}, 403);
    cookie = owner;
    const w = (
      await call<{ workspace: { id: string } }>("/workspaces", {
        name: "Release QA",
        color: "#ffba7c",
      })
    ).workspace.id;
    await call("/account", {
      action: "members",
      workspace: w,
      add: member.username,
    });
    const rest = "/workspaces/" + w + "/rest";
    const collection = await call<{ id: string }>(
      rest + "/items",
      newItem("collection", null, "Release lab"),
    );
    const item = newItem("request", collection.id, "QUERY with JSON");
    Object.assign(item.request, {
      method: "QUERY",
      mode: "JSON",
      body: '{"example":42}',
      base: "http://issuer:8888/echo",
    });
    const saved = await call(rest + "/items", item);
    async function send() {
      const response = await call<{ body: string }>(rest + "/execute", {
        item: saved,
        timeout: 5,
        environment: null,
      });
      assert.deepEqual(JSON.parse(response.body), {
        body: item.request.body,
        method: "QUERY",
      });
    }
    await send();
    await call(rest + "/personal", {
      environment: null,
      key: "release",
      value: token(),
      revision: 0,
    });
    await call("/admin", {
      action: "provider",
      key: "local",
      enabled: true,
      issuer: "https://issuer:8443",
      label: "QA identity",
      client: "local-qa",
      secret,
    });
    async function identity(link: boolean) {
      const a = await call<{ receipt: string; url: string }>("/auth/start", {
        key: "local",
        link,
      });
      const callback = await authorize(
        a.url,
        readFileSync(fixture + "/ca.pem"),
      );
      assert.ok(callback.startsWith(url + "/api/auth/oidc/local/callback?"));
      const r = await fetch(callback);
      if (!r.ok) throw Error("Identity callback " + (await r.text()));
      const code = (await r.text()).trim().split("\n").at(-1);
      const body = { code, receipt: a.receipt };
      await call("/auth/finish", body, 200);
      await call("/auth/finish", body, 403);
    }
    await identity(true);
    cookie = "";
    await identity(false);
    await call("/admin", {});
    console.log("Initial setup, normal user, QUERY and OIDC passed.");
    if (keep)
      writeFileSync(
        root + "/access.txt",
        [
          url,
          admin.username + " " + admin.password,
          member.username + " " + member.password,
          "Backup " + pass,
          "Issuer " + name + " (loopback " + q + ")",
        ].join("\n") + "\n",
        { mode: 0o600 },
      );
    if (previous) {
      run("./tgam", ["upgrade", archive(v)], pass + "\n");
      assert.equal((await call<{ version: string }>("/health")).version, v);
      await send();
      run("./tgam", ["rollback"], "YES\n" + pass + "\nYES\n");
      assert.equal(
        (await call<{ version: string }>("/health")).version,
        previous,
      );
      await call("/auth/login", admin, 200, "");
      await send();
      console.log("Upgrade and rollback passed.");
    }
    run("./tgam", ["backup"], pass + "\n");
    const file =
      "backups/" +
      String(readdirSync(cwd + "/backups").find((f) => f.endsWith(".enc")));
    const bytes = readFileSync(cwd + "/" + file);
    writeFileSync(cwd + "/broken.enc", bytes.subarray(0, -1));
    assert.throws(() =>
      run("./tgam", ["restore", "broken.enc"], pass + "\nYES\n"),
    );
    rmSync(cwd + "/broken.enc");
    cli("restart");
    await send();
    if (!keep) {
      docker("compose", "-p", project(), "rm", "-sf", "api", "postgres");
      docker(
        "volume",
        "rm",
        ...["api-private", "postgres-data", "staging"].map(
          (s) => project() + "_" + s,
        ),
      );
    }
    run("./tgam", ["restore", file], pass + "\nYES\n");
    await call("/auth/me", undefined, 401);
    await call("/auth/login", admin, 200, "");
    await send();
    cookie = "";
    await identity(false);
    assert.ok(!cli("logs").includes(secret));
    cli("doctor");
    console.log("Restore, revoked sessions and encrypted provider passed.");
    if (!keep && !previous) {
      const ca = readFileSync(fixture + "/ca.pem");
      const proxy = tls(
        { cert: ca, key: readFileSync(fixture + "/key.pem") },
        (req, res) => {
          const upstream = http(
            {
              hostname: "127.0.0.1",
              port: p,
              method: req.method,
              path: req.url,
              headers: {
                ...req.headers,
                "x-forwarded-host": "invalid.example",
              },
            },
            (r) => {
              res.writeHead(r.statusCode ?? 502, r.headers);
              r.pipe(res);
            },
          );
          upstream.on("error", () => res.destroy());
          req.pipe(upstream);
        },
      );
      await new Promise<void>((done, fail) =>
        proxy.once("error", fail).listen(0, "127.0.0.1", done),
      );
      try {
        const addr = proxy.address();
        assert.ok(addr && typeof addr !== "string");
        for (const mode of ["direct", "proxy"]) {
          const base =
            "https://127.0.0.1:" + (mode === "proxy" ? String(addr.port) : p);
          settings.TGAM_MODE = mode;
          settings.TGAM_PUBLIC_URL = base + "/tgam";
          run("./tgam", ["configure"], "127.0.0.1\n");
          let header = "";
          function post(path: string, data: object) {
            return new Promise<string>((done, fail) => {
              const req = https(
                base + "/tgam/api" + path,
                {
                  ca,
                  agent: false,
                  method: "POST",
                  headers: {
                    origin: base,
                    "content-type": "application/json",
                    cookie: header,
                  },
                },
                (res) => {
                  if (res.headers["set-cookie"]) {
                    const value = res.headers["set-cookie"][0] ?? "";
                    if (
                      !value.includes("Secure") ||
                      !value.startsWith("__Host-")
                    ) {
                      fail(Error("Missing secure cookie"));
                      return;
                    }
                    header = value.split(";")[0] ?? "";
                  }
                  let text = "";
                  res.on("data", (chunk) => {
                    text += String(chunk);
                  });
                  res.on("end", () => {
                    if (res.statusCode === 200) done(text);
                    else fail(Error("HTTPS check failed " + path));
                  });
                },
              );
              req.on("error", fail);
              req.end(JSON.stringify(data));
            });
          }
          await post("/auth/login", admin);
          const response = JSON.parse(
            await post(rest + "/execute", {
              item: saved,
              timeout: 5,
              environment: null,
            }),
          ) as { body: string };
          assert.deepEqual(JSON.parse(response.body), {
            body: item.request.body,
            method: "QUERY",
          });
        }
        console.log("Direct HTTPS and prefix-preserving reverse proxy passed.");
      } finally {
        proxy.close();
      }
    }
    success = true;
  } finally {
    if (!keep || !success) {
      if (started) docker("rm", "-f", name);
      if (initialized && project())
        docker("compose", "-p", project(), "down", "--volumes");
      if (success) rmSync(root, { recursive: true });
    }
  }
  return root;
}
