# TG API Manager

Tio Gunny's API Manager (TGAM) is a private, self-hosted API workspace for the
parts of Postman and Requestly that this project actually needs.

The project is currently at foundation stage (`0.0.1`). The repository proves
the development workflow and deployment boundaries; product features will be
implemented incrementally.

## Repository layout

```text
apps/api/       Fastify backend
apps/web/       React web client
apps/desktop/   Tauri desktop shell
common/api/     API contracts shared by the clients and backend
docs/           Project documentation
tools/          Development and task-isolation tooling
```

## Local development

Requirements:

- Node.js 26
- npm
- Docker with Docker Compose
- Rust and the platform prerequisites required by Tauri

Create the worktree-local configuration and start the stack:

```bash
cp .env.example .env
npm ci
npm run dev:up
```

The default endpoints are:

- Web: <http://127.0.0.1:5173>
- API: <http://127.0.0.1:3000/health>
- PostgreSQL: `127.0.0.1:5432`

Run every non-mutating project check with:

```bash
npm run check
```

See [the development guide](docs/development.md) for isolated task worktrees,
database reset behavior, and the complete command reference.

## Status

TGAM is not yet a usable API client. The current milestone provides a bootable
PostgreSQL/API/web stack, a buildable desktop shell, documented project scope,
and repeatable development tooling.

## License

TGAM is licensed under the [MIT License](LICENSE).
