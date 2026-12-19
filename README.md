# TG API Manager

Tio Gunny's API Manager (TGAM) is a private, self-hosted API workspace for the
parts of Postman and Requestly that this project actually needs.

The web client supports local accounts, shared workspaces, collections and a
REST editor with first-class `QUERY` support. Send a draft through the TGAM API
using inherited headers, authorization and environment variables. See the
[browser walkthrough](docs/rest-qa.md) and [outbound configuration](docs/development.md#outbound-http).
Desktop server selection, sign-in and native execution are planned next.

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

On a fresh installation, retrieve the one-time setup key locally. Open the
web URL and create the first account. The key is consumed on success.

```bash
docker compose exec api cat /var/lib/tgam/setup-key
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

## License

TGAM is licensed under the [MIT License](LICENSE).
