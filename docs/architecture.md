# Architecture

## Deployables

TGAM has three deployable applications:

- `api`: a Fastify service that owns authentication, shared state, PostgreSQL
  access, migrations, and collaboration events.
- `web`: a React client built with Vite and styled with Less.
- `desktop`: a Tauri shell that packages the web client and will connect to a
  selected TGAM server.

Definitions shared across deployables live under `common/`. The first shared
area is `common/api/`, which contains private TypeScript contracts for HTTP and
WebSocket messages.

## Persistence

PostgreSQL is the canonical datastore. The API uses the `pg` driver and explicit
SQL rather than an ORM. Ordered SQL migrations ship with the API and are applied
before the server begins accepting requests. A migration failure prevents
startup.

## Communication

- HTTP with JSON handles commands and reads.
- WebSockets will carry collaboration and execution events when implemented.
- Human-readable API documentation lives in `docs/api.md`.
- No public API documentation endpoint is part of the foundation.

## Development isolation

Every task uses a separate worktree, branch, Compose project, network,
PostgreSQL volume, ports, credentials, and development dataset. Compose service
names and container ports remain stable inside a task; only host ports vary.

This is development-state isolation, not a hostile-code security sandbox.

## Accounts and workspace access

The API generates a one-time setup key on an empty installation. Setup locks
the users table and checks again inside the transaction that creates the first
account and session. The committed user closes setup even if key cleanup fails.
Passwords use Node's asynchronous Argon2id with individual random salts and
stored parameters. Login limits apply per username and per API process.

PostgreSQL stores only a digest of each random session token. Sessions expire
after 24 hours. The host-only cookie uses HttpOnly, SameSite=Strict and Secure
on HTTPS. HTTP is allowed for loopback development. POST checks the exact
`TGAM_WEB_ORIGIN`, which defaults in Compose to the loopback web URL.
Development cookie names include the web port to prevent collisions.
Ports on one host still share a cookie namespace. Use distinct hosts for
mutually untrusted services.

The owner reference on each workspace must match a membership by commit
time. A unique index enforces case-insensitive names per owner. Reads always
require membership, including direct links. Server administration grants no
implicit membership. The web route `/workspaces/:id` selects the workspace
per tab. Other clients can use the same API without adopting that route.

The workspace stores its icon and color independently of its name. Migration
003 preserves the previous generated colors. Owner-only updates are scoped
by both workspace and owner IDs in SQL. Members see edits on their next load.

## Deferred decisions

The following are intentionally deferred until their features are designed:

- User administration, invitations, additional roles and OpenID Connect.
- Local versus central request execution.
- Script isolation.
- Import identity and merge semantics.
- Collaborative conflict handling.
- Production deployment and secret delivery.
