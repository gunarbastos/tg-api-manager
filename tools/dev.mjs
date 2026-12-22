import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { fileURLToPath } from "node:url";

import { readEnvironment } from "./lib/config.mjs";
import { run } from "./lib/process.mjs";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const environmentFile = fileURLToPath(new URL("../.env", import.meta.url));
const command = process.argv[2];

async function ensureEnvironment() {
  try {
    await access(environmentFile, constants.R_OK);
  } catch {
    throw new Error(
      "Missing .env. Copy .env.example to .env or provision a task worktree.",
    );
  }

  return readEnvironment(environmentFile);
}

function compose(...arguments_) {
  return run("docker", ["compose", "--env-file", ".env", ...arguments_], {
    cwd: repositoryRoot,
  });
}

async function main() {
  const environment = await ensureEnvironment();

  switch (command) {
    case "up":
      await compose("up", "--build", "--detach", "--wait");
      break;
    case "down":
      await compose("down", "--remove-orphans");
      break;
    case "reset":
      if (environment.TGAM_ENV !== "development") {
        throw new Error("dev:reset is restricted to TGAM_ENV=development");
      }
      await compose("down", "--volumes", "--remove-orphans");
      await compose("up", "--build", "--detach", "--wait");
      break;
    case "status":
      await compose("ps");
      break;
    case "ports":
      process.stdout.write(
        [
          `Web: http://${environment.BIND_ADDRESS ?? "127.0.0.1"}:${environment.WEB_PORT}${environment.TGAM_WEB_PREFIX ?? "/"}`,
          `API: http://${environment.BIND_ADDRESS ?? "127.0.0.1"}:${environment.API_PORT}/health`,
          `PostgreSQL: ${environment.BIND_ADDRESS ?? "127.0.0.1"}:${environment.POSTGRES_PORT}`,
          `Desktop dev: http://127.0.0.1:${environment.DESKTOP_PORT ?? "5174"}`,
          `Fixture echo: http://127.0.0.1:${environment.TGAM_ECHO_PORT ?? "9081"}`,
          `OAuth consent: http://localhost:${environment.TGAM_CONSENT_PORT ?? "9082"}`,
          "",
        ].join("\n"),
      );
      break;
    default:
      throw new Error("Usage: node tools/dev.mjs <up|down|reset|status|ports>");
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
