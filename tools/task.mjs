import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { capture, run } from "./lib/process.mjs";
import {
  normalizeTaskName,
  renderTaskEnvironment,
  reserveAvailablePorts,
} from "./lib/task-config.mjs";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const operation = process.argv[2];
const rawTaskName = process.argv[3];
const options = new Set(process.argv.slice(4));

function usage() {
  return [
    "Usage:",
    "  node tools/task.mjs create <name> [--start] [--path=/absolute/path]",
    "  node tools/task.mjs remove <name> [--delete-branch]",
  ].join("\n");
}

function requestedPath(taskName) {
  const pathOption = [...options].find((option) =>
    option.startsWith("--path="),
  );
  if (pathOption !== undefined) {
    return path.resolve(pathOption.slice("--path=".length));
  }

  const configuredRoot = process.env.TGAM_WORKTREE_ROOT;
  const worktreeRoot =
    configuredRoot === undefined
      ? path.resolve(repositoryRoot, "..", "tgam-worktrees")
      : path.resolve(configuredRoot);
  return path.join(worktreeRoot, taskName);
}

async function findTaskWorktree(branch) {
  const output = await capture("git", ["worktree", "list", "--porcelain"], {
    cwd: repositoryRoot,
  });
  const entries = output.split(/\n\n+/);

  for (const entry of entries) {
    const lines = entry.split("\n");
    const branchLine = lines.find((line) => line.startsWith("branch "));
    const worktreeLine = lines.find((line) => line.startsWith("worktree "));
    if (
      branchLine === `branch refs/heads/${branch}` &&
      worktreeLine !== undefined
    ) {
      return worktreeLine.slice("worktree ".length);
    }
  }

  throw new Error(`No worktree found for ${branch}`);
}

async function createTask(taskName) {
  const branch = `task/${taskName}`;
  const worktree = requestedPath(taskName);
  const [webPort, apiPort, postgresPort] = await reserveAvailablePorts(3);

  await mkdir(path.dirname(worktree), { recursive: true });
  await run("git", ["show-ref", "--verify", "refs/heads/develop"], {
    cwd: repositoryRoot,
  });
  await run("git", ["worktree", "add", "-b", branch, worktree, "develop"], {
    cwd: repositoryRoot,
  });
  await writeFile(
    path.join(worktree, ".env"),
    renderTaskEnvironment(taskName, [webPort, apiPort, postgresPort]),
    { mode: 0o600 },
  );
  await writeFile(
    path.join(worktree, ".tgam-task.json"),
    `${JSON.stringify({ taskName, branch, worktree }, null, 2)}\n`,
  );
  await run("npm", ["ci"], { cwd: worktree });

  if (options.has("--start")) {
    await run("node", ["tools/dev.mjs", "up"], { cwd: worktree });
  }

  process.stdout.write(`Created ${branch} at ${worktree}\n`);
}

async function removeTask(taskName) {
  const branch = `task/${taskName}`;
  const worktree = await findTaskWorktree(branch);

  if (path.resolve(worktree) === path.resolve(repositoryRoot)) {
    throw new Error("Run task removal from a different worktree");
  }

  const status = await capture("git", ["status", "--porcelain"], {
    cwd: worktree,
  });
  if (status.length > 0) {
    throw new Error(`Refusing to remove dirty worktree ${worktree}`);
  }

  try {
    await access(path.join(worktree, ".env"));
    await run(
      "docker",
      [
        "compose",
        "--env-file",
        ".env",
        "down",
        "--volumes",
        "--remove-orphans",
      ],
      {
        cwd: worktree,
      },
    );
  } catch (error) {
    if (!(error instanceof Error && error.message.includes("ENOENT"))) {
      throw error;
    }
  }

  await run("git", ["worktree", "remove", worktree], { cwd: repositoryRoot });

  if (options.has("--delete-branch")) {
    await run("git", ["branch", "-D", branch], { cwd: repositoryRoot });
  }

  process.stdout.write(`Removed worktree for ${branch}\n`);
}

async function main() {
  if (
    options.has("--help") ||
    rawTaskName === "--help" ||
    rawTaskName === undefined
  ) {
    process.stdout.write(`${usage()}\n`);
    return;
  }

  const taskName = normalizeTaskName(rawTaskName);
  if (operation === "create") {
    await createTask(taskName);
    return;
  }

  if (operation === "remove") {
    await removeTask(taskName);
    return;
  }

  throw new Error(usage());
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
