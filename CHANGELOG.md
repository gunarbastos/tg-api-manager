# TG API Manager changelog

## 2.0.0 · 30 December 2026

TGAM now supports SOAP alongside REST. You can also pair a browser tab with TGAM Desktop through the **Local Connector** to send requests from your machine, use local files and reach APIs on your VPN.

### Upgrading from 1.0.0

- Back up the server and Desktop separately. Update Desktop and its matching `tgam-mcp` together. The offline guide **Maintain a TGAM installation** covers upgrades and rollbacks.
- **Check the first reimport.** The upgrade removes old import links and comparison data, recovering external IDs where possible. TGAM now looks for matching external IDs only within the destination path. Compare local and incoming values field by field. Items missing from the file stay untouched.
- **TGAM Native JSON** now writes version 1.3, including environments scoped to collections and folders. Files from 1.0 through 1.3 remain readable.
- Review Postman and Requestly script conversions on import and export. Script translation is optional and off by default on export. Compare and edit the outgoing copy without changing saved scripts.

### SOAP and API documentation

- Select SOAP operations from WSDL 1.1 or 2.0. Each import creates new requests. Edit the full envelope, the body XML or a form generated from the schema. Validate against XSD, configure WS-Security and send SwA or MTOM attachments.
- Publish a WSDL 1.1 contract or export an interactive **WSDL Web** ZIP. For REST, set up **Swagger UI** across multiple requests, resolve conflicting operations and preview drafts before saving. MCP agents can propose and validate Swagger UI changes.

### Sending and inspecting requests

- Use custom HTTP methods, override generated headers and control redirects. **Send as written** on Desktop or the Local Connector sends your HTTP/1.1 message without adding authorization or following redirects.
- Inspect each redirect and retry in **Sent request**. Optionally capture HTTP bytes or keep complete request and response bodies in encrypted Desktop history.
- OAuth 2.0 adds password and implicit grants, authorization code without PKCE and manually supplied tokens. Choose the token type, prefix and placement, or configure a separate refresh endpoint.

### Environments and credentials

- Choose an environment per collection or folder. For example, keep Orders on Development and Billing on Staging. Duplicate a shared environment privately and choose which values to publish back to the workspace.
- Move a literal into the **Vault** and reference it with `{{vault:apiToken}}` to require a Secure variable. Set up destination lists to get a warning before sending credentials to an unfamiliar origin.

### Scripts and test results

- Call a saved request with `await tgam.send("Login")`, reuse script libraries and npm packages, and load JSON or CSV datasets. With your approval, scripts can query databases using local connection profiles on Desktop or the Local Connector.
- Display results as sortable tables, charts or HTML visualizations. On Windows, WebView2 exposes `__TAURI_INTERNALS__` inside sandboxed visualizations. Access to the parent document remains blocked. Whether scripts can invoke native commands is unverified.
- **Test suites are in preview.** Simulate runs and inspect reports without sending requests. The preview keeps tests and reports in memory until you leave the workspace.

### Teams and Desktop

- Workspace owners can delegate membership management to Managers and give Guests read and run access. Set separate permissions to use, reveal, replace and export shared Secure values.
- Administrators can enable self-registration, email verification, approval and GitHub sign-in. Transfer a single workspace between installations with matching schema versions and map its members to existing accounts.
- Customize the app theme and choose separate languages for the interface and scripting help. Offline guides are available in English, Brazilian Portuguese and Japanese.
- Override MCP permissions per agent. Update older registrations to use these overrides. On Windows, we fixed a premature disconnect on the first MCP tool call.

## 1.0.0 · 22 December 2026

**First stable release** · A self-hosted REST workspace for individuals and small, trusted teams.

Save a request once and choose where it runs. Open it in the browser to reach a service from your TGAM server, or open it on desktop to reach a development server on `localhost` or a private API over your VPN. Both clients connect to the same installation. The **Server** or **Desktop** indicator tells you which machine will send the request.

### Build a collection together

- Organize requests in ordered folders and share links straight to a workspace or request. Workspace owners control membership and can give each workspace its own icon and color.
- **Send** runs the draft in the current tab. **Save** records a revision. If a teammate saves first, compare the changes before deciding what to keep.
- Inherit headers and authorization, switch environments and keep personal values in encrypted overrides. Share a request with the team while each person supplies their own credentials.

### Follow a request from draft to response

- Send GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS and **QUERY with a body**. Keep URL parameters in sync with the editor and send deliberately malformed JSON to exercise error handling.
- Edit source with script and variable suggestions, customize shortcuts and arrange the response beside or below the request. Optionally strip JSON comments when sending while preserving the saved source.
- Mix text and files in ordered multipart bodies, override individual parts or send binary data from a file or the hex editor. File selections stay on the machine where you made them.
- Review the destination, follow transfer progress and cancel a send. Inspect individual attempts, preview response bytes and download the original body even when the API returns an HTTP error.
- Use OAuth 2.0 authorization code with S256 PKCE, device authorization or client credentials. Inspect, refresh and revoke tokens. Web and desktop keep separate encrypted authorizations.

### Automate checks and investigate failures

- Run JavaScript before a request and after its response. Inherit scripts from a workspace, collection or folder, override them by phase or skip them for one send.
- Change the outgoing request, inspect response bytes, report named tests and request one retry. Review console output and test results alongside the response. The interface and offline guides are available in English, Brazilian Portuguese and Japanese. You can choose a separate language for the scripting reference and inline help.
- Connect **Codex, Claude Code or Antigravity** through the desktop MCP companion. An agent can inspect an open draft, propose edits and run requests. MCP starts disabled. Choose the workspaces, tools, approval mode and response detail agents can access.

### Import collections and publish documentation

- Preview imports, review sensitive values and script conversions, resolve conflicts and undo eligible batches. TGAM Native JSON 1.2 preserves shared definitions, scripts and documentation. You can also import Native 1.0 and 1.1 files.
- Import Postman collections 2.0 and 2.1, Requestly 1.0.0 and 1.1.0, OpenAPI 3.0 through 3.2 and Swagger 2.0. Export Postman 2.1, Requestly 1.0.0 or OpenAPI 3.1 and 3.2. Choose OpenAPI 3.2 to document QUERY.
- Switch between visual editing, Markdown and preview. Add images, examples and reusable schemas, then review what readers will see before exporting a portable Swagger UI ZIP.

### Run your own installation

- Install the Linux x86-64 server offline with Docker Engine and Compose. The archive includes two images, one for the API and web client and one for PostgreSQL. Use loopback HTTP, direct HTTPS or an HTTPS reverse proxy, including deployments under a path prefix.
- Invite users with one-time activation links. Manage recovery, link an OpenID Connect provider or enable authenticator codes with single-use backups. Browser setup and sign-in support password autofill.
- Diagnose the service, create encrypted backups, restore an installation and roll back an upgrade. Desktop has a separate encrypted backup for local history, authorizations and preferences.

### Desktop downloads and compatibility

| Platform                 | Choose this build                                                         |
| ------------------------ | ------------------------------------------------------------------------- |
| Linux x86-64             | Generic build with a Debian 12 baseline, WebKitGTK 4.1 and Secret Service |
| Nobara 44 x86-64         | Native build for systems compatible with the release host's CPU features  |
| Windows 10 or later, x64 | Windows ZIP, requires WebView2 Evergreen and Credential Manager           |
| macOS 13 or later        | Universal app for Apple Silicon and Intel with Keychain storage           |

Keep the desktop client and its matching `tgam-mcp` together. On macOS the companion is inside the app. Linux and Windows executables are unsigned. The Mac app is ad hoc signed and lacks notarization. Gatekeeper may block it. Native Mac testing is pending, and the standard build does not include the domain-specific Apple Passwords picker.

**Coming from a preview build?** Back up server and desktop data separately. Update the desktop client and server together for protocol 2. If the installation has no administrator, run `./tgam recover-admin` on the server and choose the existing account. Open `docs/index.html` in any extracted distribution for setup and recovery instructions.
