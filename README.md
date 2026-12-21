# TG API Manager

Tio Gunny's API Manager (TGAM) is a private, self-hosted API workspace for the
parts of Postman and Requestly that this project actually needs.

The browser and Tauri desktop clients support local accounts, shared workspaces, collections and a
REST editor with first-class `QUERY` support. Send a draft through the TGAM API
using inherited headers, authorization and environment variables. See the
[browser walkthrough](docs/rest-qa.md) and [outbound configuration](docs/development.md#outbound-http).
The desktop client connects to a named TGAM installation and sends the
prepared request directly from the user's machine. See the
[desktop walkthrough](docs/desktop-qa.md). Both clients support OAuth 2.0
for target APIs. Try the [local OAuth Playground](docs/oauth-qa.md) without
registering an external client.

Connect Codex, Claude Code or Antigravity through [local Desktop MCP](docs/mcp.md).
Inspect drafts, run temporary requests and review changes with the [MCP Lab](docs/mcp-qa.md).
Keep the matching `tgam-mcp` companion next to the desktop executable.

Try the [Advanced Editing Lab](docs/editing-qa.md) for visual Markdown, source editing, JSON comments, script assistance, keyboard preferences and byte inspection.

Write JavaScript before and after a Send with inherited scripts, scoped
variables and named tests. Try the [Scripting Lab](docs/scripting-qa.md).
The full reference is available in [English](docs/scripting-en-US.md)
and [Português do Brasil](docs/scripting-pt-BR.md).

Exchange collections, merge changes and publish selected examples with
[Interchange and Swagger UI](docs/interchange.md). Try the
[Interchange Lab](docs/interchange-qa.md) on both clients.

Send ordered multipart fields and files or raw binary data, including on
QUERY. Shared requests keep file slots. Each user chooses their own files.
Try the [Payload Lab](docs/payload-qa.md) for a zero-byte attachment,
binary HTTP errors, replay and cancellation.

## Repository layout

```text
apps/api/       Fastify backend
apps/web/       React web client
apps/desktop/   Tauri, native HTTP transport and encrypted local storage
common/api/     Shared contracts, request preparation and guest library
common/engine/  Isolated scripting host for the server and desktop
docs/           Project documentation
tools/          Development and task-isolation tooling
```

## Local development

Requirements:

- Node.js 26
- npm
- Docker with Docker Compose
- Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)
- OpenSSL CLI for self-signed loopback tests on Linux
- For host builds and checks, an x86-64 Linux build host with Bash, curl,
  sha256sum and tar for the [pinned scripting build](docs/development.md#scripting-build)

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
