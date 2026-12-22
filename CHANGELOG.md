# Changelog

All notable changes to TG API Manager will be documented in this file.

The project uses semantic version numbers when versions are published.

## [Unreleased]

### Added

- Offline Linux server deployment, direct HTTPS and reverse proxy support, operator diagnostics, encrypted backups, restore, upgrades and rollback (#11).
- Administration, one-time activation and password recovery, workspace membership controls, optional OpenID Connect with Google preset and authenticator codes with single-use backups.
- Universal macOS 13+ desktop and MCP companion for Apple Silicon and Intel. Uses Keychain for local keys and remembered sessions. Ad hoc signed with native QA pending. The self-hosted build has no associated domain for Apple Passwords.
- Generic Linux, Nobara 44 and Windows 10+ x64 desktop releases with matching MCP companions, encrypted local backup and bilingual offline scripting guides. Update desktop and server together for protocol 2. Existing installations need explicit administrator selection.

- Advanced Editing for browser and desktop, with Visual, Markdown and Preview views, protected source, managed raster images, reviewed publication, portable OpenAPI assets and TGAM Native JSON 1.2 (#10).
- Source and byte editors, script and variable assistance, personal shortcuts, optional JSON comment removal on the execution copy, read-only inspection, conflict comparison and a local Advanced Editing Lab.

- Local Desktop MCP for Codex, Claude Code and Antigravity with reviewed registration and companion updates, shared access controls, rate limits and activity (#9).
- MCP tools for live drafts, versioned edits, Markdown, tests, interchange and native execution including QUERY, file bindings and bounded response inspection. Added a development-only MCP Lab.

- Ordered multipart text and file fields, per-part overrides, machine-local file selection and binary file or hex bodies on web and desktop, including QUERY (#8).
- Streamed transfers, origin review, progress, cancellation, an attempt inspector, bounded response previews and original downloads on HTTP errors. Exercise both clients in Payload Lab.
- Native JSON 1.1 with 1.0 compatibility, reviewed conversion of preserved bodies, payload-aware publication and script access to part metadata and response bytes.

- Native interchange with stable identities, merge previews, explicit conflict choices, revision checks and guarded undo on web and desktop.
- Postman, Requestly and OpenAPI adapters, local file and reference analysis, sensitive value review and assisted script conversion.
- Path parameters, editable examples, internal Markdown, reusable schemas, inherited Swagger UI controls, sandboxed preview, portable static ZIP and a local Interchange Lab.

- Complete target response access for post-response scripts, including returned credentials. Display and history retain separate protections.
- Script-defined request success or failure, explicit named test outcomes and one optional script-directed retry of the same request.

- Shared pre-request and post-response JavaScript at workspace, collection, folder and request levels. Send a draft, skip scripts once or change inherited sources independently by phase.
- Isolated QuickJS workers on the server for web and in the standalone desktop executable for native requests. One Cancel button covers the whole Send.
- Per-Send request changes, QUERY bodies, OAuth selection, editable response copies, named tests, console output and per-phase deadlines.
- Temporary and session variables, conflict-aware shared updates, a local Scripting Lab and complete scripting references in English and Brazilian Portuguese.

- OAuth 2.0 for target APIs with authorization code and S256 PKCE, device authorization, client credentials, refresh, revocation and access token inspection.
- Reusable inherited OAuth configurations, separate encrypted web and desktop authorizations, opt-in renewal and collection or folder destination warnings.
- Local OAuth Playground with consent, token rotation and protected QUERY examples. Browser and native smoke checks exercise all three grants.
- Web deployment under a configured path prefix and standalone desktop builds with the Windows release console suppressed.

- Tauri desktop server profiles, per-installation sessions, workspace tabs and native HTTP/1.1 execution with QUERY bodies.
- Optional 30-day Remember me on both clients, desktop keyring integration, encrypted recovery and configurable local history.
- Personal target TLS verification settings with collection, folder and temporary request-tab overrides.
- Desktop and browser execution markers, native transport tests and isolated browser and WebView smoke checks.

- Initial project foundation for the API, web, and desktop deployables.
- Isolated Docker Compose development environments and task worktree tooling.
- Project documentation and automated quality checks.
- One-time browser setup, local sign-in and revocable 24-hour sessions.
- Private workspace creation, membership-based lists and bookmarkable workspace links.
- Resettable development fixtures and PostgreSQL integration tests.
- Workspace icon and color picker, custom hex colors and owner-only editing of workspace details.
- Workspace collections, ordered folders and bookmarkable requests with tabbed editing, explicit saves and conflict handling.
- REST execution through the TGAM backend, including QUERY with a body, response inspection, cancellation, timeouts and administrator-controlled destinations.
- Inherited headers and authorization, environment selection, shared variables and encrypted personal overrides.
- Development echo service, sample requests, upgrade and integration tests, and a browser QA guide.
- Side-by-side and stacked request/response views, resizable panes and per-user layout preferences in the browser.
