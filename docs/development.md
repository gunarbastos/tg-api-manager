# Development

For distribution builds and verification see [Contributing](../CONTRIBUTING.md). The development stack and fixture accounts below are separate from the [offline production distribution](installation.md). Development fixtures grant administration to Alice on initial creation only.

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
on loopback inside the API container at `TGAM_ECHO_PORT` (default 9081). It accepts every supported method.
The paths `/redirect`, `/blocked`, `/slow` and `/error` exercise a same-origin
redirect, a forbidden redirect, a five-second delay and HTTP 422. Other paths
echo method, URL, headers and body as JSON. The OAuth consent and device
pages are published separately on host loopback at `TGAM_CONSENT_PORT`.
The desktop echo process provides its own independent provider.

## OAuth configuration and development tests

Use a fresh multi-user environment with a unique, disposable alphanumeric
`TGAM_OAUTH_PASSWORD` and unused `TGAM_CONSENT_PORT`. Task creation
generates both. These enable the [OAuth Playground](oauth-qa.md).
Keep them private. Existing data is never reseeded by a migration.

For a prefixed web installation set `TGAM_WEB_ORIGIN=https://host.example/tgam`
and `TGAM_WEB_PREFIX=/tgam/` before starting the stack or building the web
client. Serve assets and SPA fallback at that prefix. Strip `/tgam/api`
before forwarding to Fastify, preserve Origin, cookies and query strings
and exclude sensitive paths and query parameters from proxy logs.
The callback uses the configured public base, never forwarded host headers.
Use verified HTTPS outside loopback. Different installations should
use separate origins for browser isolation.

Run `npm run test:stack` for isolated PostgreSQL schemas and a disposable
provider. Use `npm run test:browser` for headless Chromium, including real
consent pages when the fixture password is set. For a Linux desktop test,
start the host echo as below, run `npm run desktop:smoke:build` and then
`npm run desktop:smoke`. The latter needs an available Xvfb (or set `XVFB`
to its path), dbus-run-session and gnome-keyring-daemon. It creates a
temporary home, display, bus and credential store. A fixture-only xdg-open
substitute submits consent and follows the real native loopback callback.
Set `TGAM_TEST_ENV` to a different ignored env file for a second test stack.
Use only disposable accounts. These tests change private fixture settings.

## Personal key and backups

Protect the API private volume separately from PostgreSQL. Back up
`/var/lib/tgam/personal.key` securely and restore the matching key with the
database. The API refuses to create a replacement if encrypted rows exist.
A lost key makes existing overrides and web OAuth records unreadable. Shared fields, including
literal authorization values, remain accessible to workspace members.
Use placeholders such as `{{token}}` and set the actual value in **Personal
overrides**. Only the intended recipient and the sending user’s client
should see an echoed credential.

## Tauri desktop

For browser XSD validation, install the Rust target with `rustup target add wasm32-unknown-unknown`. Compose builds it in a separate stage.

Use Node 26, the locked npm and Cargo trees, stable Rust with the 2024
edition, and the [platform prerequisites](https://v2.tauri.app/start/prerequisites/).
Linux x86-64 needs GTK, WebKitGTK 4.1, OpenSSL, D-Bus and an unlocked
Secret Service for persistence. Linux TLS tests use the OpenSSL CLI.
Windows x64 uses the MSVC target, WebView2 and Windows Credential Manager.
A C compiler is needed for bundled SQLite and for bundled libcurl when
a compatible system library is unavailable.

1. Start a multi-user task as above. Run `npm run build:api` and
   `npm run desktop:echo` on the desktop host in a dedicated terminal.
2. Run `npm run desktop:dev` or launch a packaged test build. Connect
   to the **Web** URL from `npm run dev:ports`. The desktop Vite port
   is reserved for rendering the development bundle.
3. For another test installation use another Compose project, credentials,
   volume set and port set. Start its own host echo on its own echo port.
   Keep the desktop app running and add its web URL as a second profile.
4. Run `npm run desktop:test` for Rust tests. With Chromium available
   as `chromium` or via the `CHROMIUM` environment variable, run
   `npm run test:browser`. This uses a disposable browser profile and the
   generated development credentials. The test clears cookies in this
   profile to exercise reauthentication.
5. Use `npm run desktop:build -- --no-bundle` for a standalone Linux
   binary at `apps/desktop/src-tauri/target/release/tgam`. Windows builds
   use the GUI subsystem in release. For an x64 MSVC cross-build with an
   existing licensed SDK, LLVM, LLD, the matching Rust target and cargo-xwin
   0.25.0, run the following from the worktree root.

   ```bash
   npm run desktop:build -- --no-bundle --runner cargo-xwin --target x86_64-pc-windows-msvc
   ```

   The executable is under `apps/desktop/src-tauri/target/x86_64-pc-windows-msvc/release/tgam.exe`.
   Keep the matching `tgam-mcp` or `tgam-mcp.exe` beside it. The build wrapper
   compiles both from the locked Rust tree. Both Windows executables use the
   GUI subsystem in release. The sidecar uses inherited pipes for stdio.
   Linux and Windows builds are unsigned. The [release build](../CONTRIBUTING.md)
   also creates the ad hoc signed macOS universal ZIP with both executables.
   System runtime libraries still apply. No installers, publishing or
   automatic updates are configured.

Task tooling allocates web, API, PostgreSQL, desktop Vite, echo and consent ports.
The development application identifier and OS secret namespace include
the Compose project name. Never share a project name across checkouts.
An installation's URL and display name are local metadata. Keep secrets
out of both. Test builds and fixtures should use disposable accounts.

For Windows fixture testing, the compiled files `desktop-echo.js`,
`oauth-fixture.js`, `payload-lab.js`, `inventory-lab.js` and `echo.js` under `dist/api/apps/api/src` run together using Node 26
and no installed packages. Set `TGAM_ENV=development`,
`TGAM_FIXTURE=multi-user` and `TGAM_ECHO_PORT` to the installation's echo
port in the guest. Match `TGAM_OAUTH_PASSWORD` to the test installation. Launch `node desktop-echo.js` there. The installation
must also be reachable from the guest via verified HTTPS or a private
development tunnel terminating on guest loopback. Never point the desktop
profile at the echo port.

## Automated WebView checks

Use a disposable OS profile with an unlocked credential service.
`npm run desktop:smoke:build` compiles an opt-in debug harness with an
independent identifier ending in `.smoke`. The release binary omits it.
The same fixture exercise runs in both Chromium and the packaged WebView.
The harness accepts development loopback profiles only. It reads fixture
data at runtime from `TGAM_SMOKE` and prints a pass or failure marker.
Supply a JSON object with a `primary` field containing the multi-user
installation's loopback web `url`, Alice's generated `password`, echo
`port` and `expected` set to `desktop` or `windows`. Never use real
credentials. For two windows, add `primary.second` with the other URL and
a matching `secondary` configuration. Start with a clean smoke profile.
For a separate recovery test set `primary.recovery` to `draft`, terminate
the app after the draft marker and relaunch with `restore` using the same
profile and credential service. The restored marker checks the edited URL,
remembered account and layout.

For [MCP Lab](mcp-qa.md) use the multi-user fixture and the host echo service.
After building the debug harness, run `npm run test:mcp` on Linux with Xvfb,
D-Bus and GNOME Keyring. Set `TGAM_TEST_CODEX=1` to include the installed
Codex app server in a temporary profile. No model or account is required.
Development registrations always use the isolated agent-profiles directory.

## Scripting build

Use an x86-64 Linux build host for this milestone, including Windows
cross-compilation. `npm run scripts:bundle` verifies SHA-256 pins for
QuickJS-NG 0.18.0 and WASI SDK 35.0 with `tools/build-engine.sh`. The first
build needs Bash, curl, sha256sum, gzip, tar and access to GitHub releases
and codeload. Source and SDK stay in the ignored worktree-local
`.tgam-private/engine` cache. The script compiles the core and bridge as a
Wasm reactor and Vite bundles `common/api/guest.ts` separately. The Rust
host embeds both outputs under `dist/scripts`. Rebuild after guest edits.
The standalone clients need no installed JavaScript runtime or engine files.

`npm run scripts:build` also builds the locked Wasmi 2.0.6 server worker.
Use `npm run build` for a direct API build including this worker. The
TypeScript-only `build:api` remains sufficient for the desktop echo fixture.
Run `npm run scripts:bundle` before standalone Cargo commands in a fresh
worktree. The npm desktop build and dev wrappers do this automatically.
See [engine notices](../common/engine/NOTICES.txt). The API image builds the
worker in a Rust stage and copies the executable into the Node image.

CI uses Ubuntu 24.04 x64, Node 26, stable Rust, rustfmt, Clippy and Tauri
system libraries. `npm run check` exercises the compiled worker in addition
to TypeScript, web, Compose and native checks. The separate stack job uses
`.env.example` and temporary test schemas. No GUI or real OAuth provider
is needed in CI. Run the browser and isolated WebView checks sequentially
against a fresh multi-user task with its desktop echo running. Both use the
same fixture user. The [Scripting Lab](scripting-qa.md) is seeded once with
the REST and OAuth examples. An existing user's data is never reseeded.

## Interchange tooling

The web scripts run `tools/swagger.mjs` with Node 26 and the system tar
command before Vite. A first build needs access to the npm registry for the
Swagger UI 5.36.0 archive. Its SHA-256 digest is pinned in the tool and
checked again on every reuse. The helper extracts only runtime assets and
license notices. It does not install or run the distribution's lifecycle
scripts. The archive cache and generated public assets stay outside Git.
Desktop builds embed the same preview. Native selection of a save path
uses rfd 0.18.0 with GTK on Linux.

After the API build, generate the [Interchange Lab](interchange-qa.md)
with `node --env-file=.env tools/interchange-lab.mjs`. The browser smoke
uses the same deterministic definitions. Regenerate the local files after
changing the echo port. The lab is for a development stack only.

## Payload limits and fixtures

Set positive integer MiB values in the Compose environment for web and
in the launch environment for desktop. The defaults are
`TGAM_REQUEST_MIB=2048` for an encoded multipart or binary request,
`TGAM_RESPONSE_MIB=2048` for the original response and
`TGAM_TEMP_MIB=8192` across temporary files in one process. Encrypted
record overhead counts toward the web quota. Provide private temporary
space and allow streamed uploads at any reverse proxy. The response
preview is capped at 2 MiB. The HTTP timer defaults to 30 seconds and
allows 1–3600 seconds across a redirect chain. Web staging gets a separate
timer of the same duration. Cancellation cannot recall transmitted data.

The multi-user fixture includes [Payload Lab](payload-qa.md). The API
and desktop echo serve matching data on their own loopback interfaces.
The inspector hashes the complete stream and decodes individual parts for
requests up to 8 MiB. It is a fixture for controlled inputs.

## Advanced Editing Lab

The multi-user development fixture includes [Advanced Editing Lab](editing-qa.md). Use a fresh isolated task project for automated checks. The two client smokes share the GUI driver and should run sequentially with the task's own host echo active. They exercise actual editor selection and clipboard events, visual Markdown changes, undo, redo, malformed drafts, large documents, diagnostics, authorized Swagger images and QUERY echo. The stack suite checks persistence, conflicts, image validation and account isolation. The unit suite checks source offsets, byte-preserving JSON formatting, clipboard filtering and publication archives.

The editor packages are pinned in `package.json`. Their notices are in `apps/web/public/editor-licenses.txt` and ship with the web assets. Recheck transitive notices, WebKitGTK behavior, bundle measurements and offline loading whenever editor packages change. The GUI tests supplement the Ubuntu workflow's repository and stack checks. No editor or language service requires an online account.
