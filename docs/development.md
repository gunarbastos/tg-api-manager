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

## First run and development fixtures

Run `npm run dev:ports` and open the exact web URL shown. Set
`TGAM_FIXTURE` in the worktree's ignored `.env` before first startup.
The API provisions only a database without users. Restarting preserves data.

- `empty` (default) opens browser setup. Retrieve the one-time key with
  `docker compose exec api cat /var/lib/tgam/setup-key`. Create an account
  with a username, display name and password. Successful setup signs you in.
- `multi-user` requires `TGAM_ENV=development`. Retrieve the generated
  usernames and passwords with
  `docker compose exec api cat /var/lib/tgam/fixture-users`.
  Alice and Bob each own a workspace with a private collection. Alice also
  owns Empty Workspace and Shared Workspace. Bob is a member of Shared
  Workspace. Charlie starts without memberships. Follow the
  [REST browser checklist](rest-qa.md) to exercise the examples.

Keep these values private. Compose stores them in the project's API volume.
Running the API directly uses `.tgam-private/` unless `TGAM_PRIVATE_DIR` is set.

**Destructive reset.** To switch fixtures on an existing development stack,
edit `TGAM_FIXTURE` and run `npm run dev:reset` only when the current dataset
can be discarded. It removes this project's database and API private volumes,
applies migrations and generates fresh credentials. It refuses to run outside
development mode.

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

After rebuilding the stack with `npm run dev:up`, run `npm run test:stack`.
The API integration tests exercise both fixtures in temporary PostgreSQL
schemas and directories. They leave the running dataset intact.

For browser QA, sign in to the three accounts in separate browser profiles.
Check the workspace lists above. Open Alice's private link as Bob and the
shared link as Charlie. Both should show “Workspace unavailable”. Create a
workspace as Charlie and retry with a different capitalization. The second
attempt should fail without moving the fields. Another owner can use the same
name. Open different workspaces in two tabs, refresh, then sign out. The tabs
keep separate selections and share the sign-out. Sign in again to verify that
the created workspace persists.

To check workspace editing, open Shared Workspace as Alice and select **Edit
workspace**. Click the icon beside the name. Try an icon, a swatch, and a
custom hex color. Cancel should discard the draft. Save an edit and refresh
Bob's view. He should see the saved details without an edit button. Rename
the workspace and verify that its URL and appearance stay unchanged. A
duplicate name or invalid color should show an error without moving controls.

## Outbound HTTP

The web client executes from the API process. In Compose, `localhost` refers
to the API container. Use a service name on the same network or
`host.docker.internal` for the Docker host. The host service must listen on
an interface reachable from the container. Its firewall must permit that
connection. Configure private destinations in the task's ignored `.env`
and run `npm run dev:up` again. For example, to permit a specific host
service and an internal API while disabling public traffic, use

```dotenv
TGAM_ALLOW_PUBLIC=false
TGAM_PRIVATE_TARGETS=host.docker.internal:8080,internal-api:443
```

Public destinations are enabled by default. Private grants use exact
hostname and effective port pairs, including the default 80 or 443. Check
both address families when configuring DNS. Every address must be allowed.
Link-local addresses, known metadata endpoints and certain special ranges
are blocked even with a grant. Cross-origin redirects are blocked. A reverse
proxy in front of TGAM should propagate disconnects and allow the intended
execution timeout.

All members can send requests from this network. Restrict egress at the
network layer too. Avoid granting access to administrative endpoints.
Use trusted workspaces, inspect shared destinations and inherited settings
before sending, and prefer HTTPS. An editor can change where shared
definitions send credentials. A target can include sent secrets in its
response. Use fictional values for the development echo service.

Only the development multi-user fixture starts and permits the echo service
on `127.0.0.1:9081` inside the API container. It accepts every supported method.
The paths `/redirect`, `/blocked`, `/slow` and `/error` exercise a same-origin
redirect, a forbidden redirect, a five-second delay and HTTP 422. Other paths
echo method, URL, headers and body as JSON. No extra host port is published.

## Personal key and backups

Protect the API private volume separately from PostgreSQL. Back up
`/var/lib/tgam/personal.key` securely and restore the matching key with the
database. The API refuses to create a replacement if encrypted rows exist.
A lost key makes existing overrides unreadable. Shared fields, including
literal authorization values, remain accessible to workspace members.
Use placeholders such as `{{token}}` and set the actual value in **Personal
overrides**. Only the intended recipient and the sending user's browser
should see an echoed credential.
