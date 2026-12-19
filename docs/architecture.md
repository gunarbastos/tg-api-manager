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

## Deferred decisions

The following are intentionally deferred until their features are designed:

- Detailed account, permission, and OpenID Connect behavior.
- Local versus central request execution.
- Script isolation.
- Import identity and merge semantics.
- Collaborative conflict handling.
- Production deployment and secret delivery.
