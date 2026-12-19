# Development

## Task isolation

A task consists of a `task/<description>` branch, a Git worktree, and a Compose
project with task-local configuration and data. The task tool creates and removes
those resources without sharing mutable state with another task.

```bash
npm run task:create -- example-task
npm run task:remove -- example-task --delete-branch
```

Run `npm run task:create -- --help` before using optional path or startup flags.
Removal refuses dirty worktrees. Branch deletion is explicit because a
squash-merged branch is not detectable as an ancestor of `develop`.

## Stack lifecycle

From inside a task worktree:

```bash
npm run dev:up
npm run dev:status
npm run dev:ports
npm run dev:down
```

`dev:reset` is destructive. It removes only the current task's PostgreSQL volume,
restarts the stack, applies all migrations, and loads the selected development
dataset. It refuses to run unless the instance is marked as development.

The foundation dataset is empty because no product domain model exists yet.

## Configuration

Copy `.env.example` to `.env` for the primary checkout. Provisioned task
worktrees receive a generated `.env` containing a unique Compose project name,
ports, and database password.

`.env` is never committed. PostgreSQL is bound to loopback by default so local
database tools can inspect it. Remote database debugging should use an SSH
tunnel or an explicitly trusted private network.

## Validation

```bash
npm run check
```

This command performs formatting checks, linting, TypeScript checking, tests,
builds, Compose validation, and Rust checks without modifying source files.
