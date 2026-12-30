# TG API Manager

TGAM is a self-hosted API development and debugging tool for an individual or a small trusted team. Connect a browser and the desktop client to the same installation. The browser sends API requests from the server. Desktop sends them from your computer, using its network and credentials.

## Install

1. Get the Linux x86-64 server archive and the matching checksums from the operator or release owner. Verify the archive, extract it to a private directory and enter `tgam-server`.
2. Run `./tgam init`, then `./tgam start`. Use loopback HTTP locally, direct HTTPS or an existing HTTPS reverse proxy. The archive includes both Docker images. See [installation and administration](docs/installation.md).
3. Run `./tgam setup-key`. Open the configured URL and create the first administrator. Create local accounts, pass activation links privately and add active users to workspaces. Configure a trusted OpenID Connect provider or an authenticator app if desired.
4. For desktop, extract the matching [Linux, Windows or macOS archive](docs/desktop.md). Start `tgam`, `tgam.exe` or `TG API Manager.app` and enter the installation URL, including its path. Keep the matching `tgam-mcp` alongside it. The Mac app already contains the companion.

For updates or a move to another machine see [maintenance and recovery](docs/maintenance.md).

## System requirements

- Server on Linux x86-64 with Docker Engine and Compose. Estimated starting minimum for one person is two cores, 2 GiB RAM and 20 GiB free. For five people start with two to four cores, 4 GiB and 40 GiB. Budget separately for backups, concurrent uploads, large downloads and database growth.
- Web needs a current browser. Desktop targets Linux x86-64 with WebKitGTK 4.1 and Secret Service, Windows 10+ x64 with WebView2 and Credential Manager, and macOS 13+ on Apple Silicon and Intel. The universal Mac app is ad hoc signed. Native Mac QA remains pending. Start with 4 GiB RAM and allow additional disk space for local history. The generic build targets Debian 12. The separate Nobara 44 build uses the build host's CPU features.

## Use TGAM

Create a workspace and collection, open **New**, choose the method and enter a URL. **Send** runs the current draft. **Save** records a named revision. You can send incomplete or deliberately invalid input, compare conflicts and keep private overrides separate from shared definitions.

- Work with REST, [SOAP 1.1 and 1.2](docs/soap-qa.md), HTTP `QUERY` with bodies, inherited headers and authorization, environments, OAuth 2.0, multipart and binary data, original response downloads and local file bindings.
- Edit Markdown and source, inspect bytes, add scripts and tests, and configure shortcuts. Compare [scripting capabilities across TGAM, Requestly and Postman](docs/scripting-capabilities.md). Read the scripting references in [English](docs/scripting-en-US.md), [Português do Brasil](docs/scripting-pt-BR.md) or [日本語](docs/scripting-ja-JP.md). All three are included offline under `docs/index.html`. Choose the interface language in the top right. Under **Settings → General → Language**, you can select a separate language for the scripting reference and inline help.
- [Import, merge and export](docs/interchange.md) collections, including Native JSON 1.3, and review audience-specific Swagger UI publications.
- Optionally enable [local Desktop MCP](docs/mcp.md) for Codex, Claude Code or Antigravity.

## Build from source

On Linux with Node.js 26, npm, Rust, Docker Compose and [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), run `npm ci`, then `npm run build`. For a standalone native client run `npm run desktop:build -- --no-bundle`. See [building the complete distribution](CONTRIBUTING.md#local-releases) for all targets and prerequisites.
