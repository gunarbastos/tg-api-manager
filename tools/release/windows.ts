import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { hash, randomBytes } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { unzipSync } from "fflate";
import { rolldown } from "rolldown";
import { windowsEnv, windowsTarget } from "./windows-openssl.ts";
import { runVm } from "./windows-vm.ts";

async function port(used: Set<number>) {
  for (;;) {
    await using server = createServer();
    await new Promise<void>((done, fail) => {
      server.once("error", fail).listen(0, "127.0.0.1", done);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    if (!used.has(address.port)) {
      used.add(address.port);
      return address.port;
    }
  }
}

async function bundle(input: string, file: string) {
  await using build = await rolldown({ input, platform: "node" });
  await build.write({ file, format: "esm" });
}

function buildTests(folder: string, file: string) {
  const target = resolve(".tgam-private/win-target");
  const env = { ...process.env, CARGO_TARGET_DIR: target, TGAM_TEST_ENV: file };
  execFileSync("npm", ["run", "build:api"], { stdio: "inherit", env });
  execFileSync(
    "npm",
    [
      "run",
      "desktop:smoke:build",
      "--",
      "--runner",
      "cargo-xwin",
      "--target",
      windowsTarget,
    ],
    { stdio: "inherit", env },
  );
  const debug = target + "/" + windowsTarget + "/debug/";
  for (const name of ["tgam.exe", "tgam-mcp.exe"])
    copyFileSync(debug + name, folder + "/" + name);
  const output = execFileSync(
    "cargo",
    [
      "xwin",
      "test",
      "--no-run",
      "--lib",
      "--locked",
      "--target",
      windowsTarget,
      "--manifest-path",
      "apps/desktop/src-tauri/Cargo.toml",
      "--message-format=json",
    ],
    {
      env: windowsEnv(process.cwd(), env),
      encoding: "utf8",
      maxBuffer: 64_000_000,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const tests = output
    .trim()
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map(
      (line) =>
        JSON.parse(line) as {
          reason: string;
          target?: { name: string };
          profile?: { test: boolean };
          executable?: string;
        },
    )
    .find(
      (item) =>
        item.reason === "compiler-artifact" &&
        item.target?.name === "tgam_lib" &&
        item.profile?.test,
    );
  assert.ok(tests?.executable, "Missing Windows native tests");
  copyFileSync(tests.executable, folder + "/native-tests.exe");
}

// A full rehearsal uses the inventoried archive. The standalone RC command
// also accepts a locally built pair before a release number has been stamped.
export async function verifyWindows(version: string, candidate?: string) {
  const zip = candidate
    ? undefined
    : unzipSync(
        readFileSync(
          "release/" +
            version +
            "/tgam-desktop-" +
            version +
            "-windows-x86_64.zip",
        ),
      );
  const get = (name: string) =>
    candidate
      ? readFileSync(resolve(candidate, name))
      : Buffer.from(zip?.["tgam/" + name] ?? []);
  const app = get("tgam.exe"),
    mcp = get("tgam-mcp.exe");
  assert.ok(
    mcp.length && app.includes(hash("sha256", mcp)),
    "Unbound Windows companion",
  );
  mkdirSync(".tgam-private", { recursive: true });
  const work = mkdtempSync(resolve(".tgam-private/windows-rc-"));
  const folder = work + "/guest",
    file = work + "/fixture.env";
  const project = "tgam-rc-" + randomBytes(8).toString("hex");
  const stop = new AbortController();
  const abort = () => {
    stop.abort();
  };
  process.on("SIGINT", abort);
  process.on("SIGTERM", abort);
  try {
    mkdirSync(folder);
    writeFileSync(folder + "/release.exe", app);
    writeFileSync(folder + "/release-mcp.exe", mcp);
    copyFileSync("tools/release/windows-guest.ts", folder + "/run.ts");
    copyFileSync("tools/fixture-browser.mjs", folder + "/fixture-browser.mjs");
    const ports = new Set<number>();
    const config = {
      COMPOSE_PROJECT_NAME: project,
      TGAM_ENV: "development",
      TGAM_FIXTURE: "multi-user",
      BIND_ADDRESS: "127.0.0.1",
      POSTGRES_USER: "tgam",
      POSTGRES_DB: "tgam",
      POSTGRES_PASSWORD: randomBytes(24).toString("hex"),
      POSTGRES_PORT: await port(ports),
      API_PORT: await port(ports),
      WEB_PORT: await port(ports),
      TGAM_ECHO_PORT: await port(ports),
      TGAM_CONSENT_PORT: await port(ports),
      TGAM_OAUTH_PASSWORD: randomBytes(24).toString("hex"),
    };
    writeFileSync(
      file,
      Object.entries(config)
        .map(([k, v]) => k + "=" + String(v) + "\n")
        .join(""),
      { mode: 0o600 },
    );
    buildTests(folder, file);
    await bundle(
      "dist/api/apps/api/src/desktop-echo.js",
      folder + "/desktop-echo.mjs",
    );
    await bundle("tools/mcp-smoke.mjs", folder + "/mcp-smoke.mjs");
    stop.signal.throwIfAborted();
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) =>
          !/^(COMPOSE_|POSTGRES_|TGAM_|BIND_ADDRESS|WEB_PORT|API_PORT)/.test(
            key,
          ),
      ),
    );
    const args = [
      "compose",
      "--project-name",
      project,
      "--file",
      "compose.yaml",
      "--env-file",
      file,
    ];
    const compose = (command: string[], capture = false) =>
      execFileSync("docker", [...args, ...command], {
        env,
        encoding: "utf8",
        stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"],
      });
    try {
      const up = spawn("docker", [...args, "up", "--wait", "--build", "-d"], {
        env,
        stdio: "inherit",
      });
      await once(up, "close");
      stop.signal.throwIfAborted();
      assert.equal(up.exitCode, 0, "Windows RC fixture startup failed");
      const password = /^alice (\S+)/m.exec(
        compose(
          ["exec", "-T", "api", "cat", "/var/lib/tgam/fixture-users"],
          true,
        ),
      )?.[1];
      assert.ok(password, "Missing disposable Windows user");
      writeFileSync(
        folder + "/fixture.json",
        JSON.stringify({
          version,
          project,
          password,
          web: config.WEB_PORT,
          echo: config.TGAM_ECHO_PORT,
          oauth: config.TGAM_OAUTH_PASSWORD,
        }),
        { mode: 0o600 },
      );
      stop.signal.throwIfAborted();
      await runVm(folder, config.WEB_PORT, stop.signal);
      stop.signal.throwIfAborted();
    } finally {
      compose(["down", "--volumes", "--rmi", "local"]);
    }
  } finally {
    process.off("SIGINT", abort);
    process.off("SIGTERM", abort);
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  if (
    process.argv.length !== 3 ||
    !process.argv[2] ||
    process.argv[2].startsWith("-")
  )
    throw Error(
      "Supply the folder containing the candidate tgam.exe and tgam-mcp.exe",
    );
  const { version } = JSON.parse(readFileSync("package.json", "utf8")) as {
    version: string;
  };
  await verifyWindows(version, process.argv[2]);
}
