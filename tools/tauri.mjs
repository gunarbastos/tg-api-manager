import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readEnvironment } from "./lib/config.mjs";
import { run } from "./lib/process.mjs";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const desktopRoot = path.join(repositoryRoot, "apps", "desktop");
const environmentFile = path.join(repositoryRoot, ".env");
const command = process.argv[2];

async function main() {
  if (command !== "dev" && command !== "build") {
    throw new Error("Usage: node tools/tauri.mjs <dev|build>");
  }

  const environment = { ...process.env };
  try {
    await access(environmentFile);
    Object.assign(environment, await readEnvironment(environmentFile));
  } catch {
    // The default Tauri development URL remains valid without a local .env.
  }

  const arguments_ = [command];
  if (command === "dev") {
    const port = environment.WEB_PORT ?? "5173";
    environment.TGAM_WEB_INTERNAL_PORT = port;
    arguments_.push(
      "--config",
      JSON.stringify({ build: { devUrl: `http://127.0.0.1:${port}` } }),
    );
  }

  await run(
    path.join(repositoryRoot, "node_modules", "@tauri-apps", "cli", "tauri.js"),
    arguments_,
    {
      cwd: desktopRoot,
      env: environment,
    },
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
