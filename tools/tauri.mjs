import { createHash } from "node:crypto";
import { access, readFile, copyFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readEnvironment } from "./lib/config.mjs";
import { capture, run } from "./lib/process.mjs";
import {
  windowsEnv,
  windowsTarget,
  verifyWindowsImports,
} from "./release/windows-openssl.ts";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const desktopRoot = path.join(repositoryRoot, "apps", "desktop");
const environmentFile = path.join(repositoryRoot, ".env");
const command = process.argv[2];

async function main() {
  if (command !== "dev" && command !== "build") {
    throw new Error("Usage: node tools/tauri.mjs <dev|build>");
  }

  let environment = { ...process.env };
  const flags = process.argv.slice(3);
  const testEnv =
    flags.includes("--debug") &&
    flags.includes("smoke") &&
    environment.TGAM_TEST_ENV;
  const local = testEnv
    ? await readEnvironment(testEnv)
    : (await access(environmentFile).then(
          () => true,
          () => false,
        ))
      ? await readEnvironment(environmentFile)
      : {};
  const config = {};
  environment.TGAM_DESKTOP_BUILD = "1";
  if (local.TGAM_ENV === "development" || command === "dev") {
    const suffix = (local.COMPOSE_PROJECT_NAME ?? "local").replace(
      /[^a-zA-Z0-9-]/g,
      "-",
    );
    config.identifier = "com.gunarbastos.tg-api-manager.dev." + suffix;
    config.productName = "TG API Manager Dev " + suffix;
    if (process.argv.includes("smoke")) config.identifier += ".smoke";
  }
  if (command === "dev") {
    const port = local.DESKTOP_PORT ?? "5174";
    environment.TGAM_DESKTOP_DEV = "1";
    environment.TGAM_WEB_INTERNAL_PORT = port;
    config.build = { devUrl: `http://127.0.0.1:${port}` };
  }
  const target = flags.indexOf("--target");
  const windows =
    process.platform === "linux" &&
    command === "build" &&
    flags.includes("cargo-xwin") &&
    target >= 0 &&
    flags[target + 1] === windowsTarget;
  if (windows) {
    // A dedicated MSVC Rust installation need not include wasm32.
    await run("bash", ["tools/build-xsd.sh"], {
      cwd: repositoryRoot,
      env: environment,
    });
    environment = windowsEnv(repositoryRoot, environment);
    environment.TGAM_XSD_PREBUILT = "1";
  }
  await run(
    "cargo",
    [
      ...(flags.includes("cargo-xwin") ? ["xwin"] : []),
      "build",
      "--locked",
      "--manifest-path",
      path.join(desktopRoot, "src-tauri/Cargo.toml"),
      "--bin",
      "tgam-mcp",
      ...(command === "build" && !flags.includes("--debug")
        ? ["--release"]
        : []),
      ...(target < 0 ? [] : ["--target", flags[target + 1]]),
    ],
    { cwd: desktopRoot, env: environment },
  );
  if (environment.TGAM_RELEASE === "1") {
    if (
      !environment.CARGO_TARGET_DIR ||
      command !== "build" ||
      flags.includes("--debug") ||
      Object.keys(local).length
    )
      throw Error("Unsafe release environment");
    const name = target < 0 ? "tgam-mcp" : "tgam-mcp.exe";
    const file = path.join(
      environment.CARGO_TARGET_DIR,
      target < 0 ? "" : flags[target + 1],
      "release",
      name,
    );
    await copyFile(file, file + ".bound");
    environment.TGAM_MCP_SHA256 = createHash("sha256")
      .update(await readFile(file + ".bound"))
      .digest("hex");
  }
  const arguments_ = [
    command,
    "--config",
    JSON.stringify(config),
    ...process.argv.slice(3),
  ];

  await run(
    path.join(repositoryRoot, "node_modules", "@tauri-apps", "cli", "tauri.js"),
    arguments_,
    {
      cwd: desktopRoot,
      env: environment,
    },
  );
  if (windows) {
    const dir = path.resolve(
      desktopRoot,
      environment.CARGO_TARGET_DIR || "src-tauri/target",
      windowsTarget,
      flags.includes("--debug") ? "debug" : "release",
    );
    const mcp =
      environment.TGAM_RELEASE === "1" ? "tgam-mcp.exe.bound" : "tgam-mcp.exe";
    for (const name of ["tgam.exe", mcp]) {
      const file = path.join(dir, name);
      verifyWindowsImports(
        file,
        await capture("llvm-readobj", ["--coff-imports", file], {
          env: environment,
        }),
      );
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
