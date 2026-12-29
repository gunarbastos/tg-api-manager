# Architecture

## Deployables

TGAM has three deployable applications:

- `api`: a Fastify service that owns authentication, shared state, PostgreSQL
  access, migrations, saved revisions and outbound web requests.
- `web`: a React client built with Vite and styled with Less.
- `desktop`: the same client bundled locally in Tauri. Rust owns named
  installations, desktop sessions, encrypted local records and native HTTP.

Definitions shared across deployables live under `common/`. The first shared
area is `common/api/`, which contains private TypeScript contracts and shared
request preparation.

## Persistence

PostgreSQL is the canonical datastore. The API uses the `pg` driver and explicit
SQL rather than an ORM. Ordered SQL migrations ship with the API and are applied
before the server begins accepting requests. A migration failure prevents
startup.

## Communication

- HTTP with JSON handles commands and reads.
- The browser polls a workspace version every two seconds while open.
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
after 24 hours or 30 days with Remember me. Expiry is absolute. The host-only cookie uses HttpOnly, SameSite=Strict and Secure
on HTTPS. HTTP is allowed for loopback development. Every browser mutation checks the exact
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

## Saved REST definitions and collaboration

Migration 004 creates a workspace variables record for each existing workspace.
New workspaces receive one in their creation transaction. Collections, folders,
requests and shared environments share an identity and revision model in `rest_items`.
The parent foreign key includes the workspace ID. The API checks parent kind,
cycles and subtree depth. Positions order siblings, including mixed folders
and requests. SQL stores request text directly and keeps ordered rows in JSONB
arrays. Each record identifies its creator.

Each access checks membership inside a transaction. Shared writes lock the
workspace and membership rows, check revisions or the tree version and bump
the workspace version on success. Polls use the same access checks. Tree
changes refresh clean editors. A modified editor retains its draft and exposes
reload or a separate copy on conflict. Responses and drafts stay in browser
memory. A saved request has a stable `/workspaces/:workspace/requests/:id`
link. Migration 013 allows environments to reference a collection or folder as their parent. The `environment_choices` table stores private selections per member and scope. A settings poll includes them even when the shared version is unchanged. Local storage keeps each user's orientation, two pane
ratios, sidebar width and footer height across workspaces on that browser.
A constrained window temporarily limits the rendered sizes. Only explicit
changes update the stored preferences.

Migration 014 keeps personal definitions in `personal_environments` keyed by owner and workspace with a stable scope ID. The account key infrastructure encrypts descriptions and variables with the workspace, owner and environment ID as associated data. Membership is checked on access. Removing membership retains definitions while ending membership-specific grants, overrides and selections. A separate polling stamp tracks the owner’s revisions. The `environment_targets` table gives both kinds of environment a common foreign key for selections, overrides and grants.

Before deleting folders, including through import and undo, the transaction records their original paths and clears the affected personal scopes. An unassigned scope is null in storage. The workspace itself uses its UUID. Personal definitions stay out of shared snapshots, merge histories and MCP item lists.

### Backend Vault

Shared secure variables use the installation key and AES-256-GCM with a fresh nonce. The authenticated context includes a domain tag, workspace ID, item ID and server-assigned variable UUID. The name can change without moving the secret between identities. The JSONB variable holds an empty value, a presence flag and authenticated ciphertext. Conversion clears invalidated import undo data in the save transaction. Earlier database pages, WAL, copies made by scripts, backups and external files can retain pre-conversion values.

A role with Reveal can obtain the plaintext definition. Polls, exchange snapshots, completions and direct MCP reads omit the value. Execution opens only the applicable scopes. A running API or an operator with the key and database can read the values. A role with Use can observe reflected credentials at the target. Desktop continues to execute requests natively.

## Preparing and executing requests

Each client submits the current draft. The API reads its saved parents,
environment and caller's overrides in a short transaction. It releases the
database connection before performing network I/O. The TypeScript contracts
and preparation logic in `common/api/` serve both transports.

1. Read enabled variables from the workspace, collection, outer to inner
   folders, selected environment, global personal overrides and finally that
   user's selected-environment overrides. Later values win. Substitution
   uses a single pass. Missing values stop execution.
2. Resolve enabled headers from collection through folders to request.
   Match names case-insensitively. Keep repeats at the winning level.
   A suppression hides an inherited name. The nearest explicit authorization
   wins, including No Auth. Generated credentials replace matching headers
   or API key parameters last by default. The request can select manual values or both.
3. For browser requests, use Node's HTTP or HTTPS transport. Check every resolved address
   against installation policy and connect to a checked IP while retaining
   the original Host and TLS hostname. Verify certificates by default. Default to five same-origin redirects. Check each new target. Apply one deadline across
   lookup, redirects and response reading. Client disconnection aborts I/O.

Personal overrides live in a separate table, encrypted using AES-256-GCM
with a fresh nonce and authenticated workspace, user, environment and key
identity. The master key lives in the API's private directory. The shared
version does not change for private writes. Logs omit request and response
contents. The installation and the intended target must be trusted with any
credentials used at execution time. See [operations](development.md#outbound-http).

## Desktop boundaries

One installation is active per native window. The WebView only loads local
assets or the isolated Vite origin in development. Remote navigation, popups,
frames and scripts from responses are blocked. Tauri exposes four narrow
commands for profiles, allowed API operations, native cancellation and local
state. Each command resolves the invoking window in Rust. Separate private
WebView contexts keep server windows independent. Treat the installation
and its collaborators as trusted to define the destinations you inspect
and explicitly send to. A compromised installation can change a resolved
URL or the contents of an outgoing request. Review shared variables and
avoid sending sensitive data to untrusted services.

Rust uses an opaque server session from the OS credential store or memory.
Remembered sessions rotate after 24 hours on renewal with a one-minute
overlap for outstanding requests. Rotation preserves the original expiry.
No password is persisted by TGAM. Session credentials and vault keys have
different slots. Login or account changes never reuse another account's key.
The OS user, unlocked credential store and local application code are trusted.

For a desktop Send, Rust asks TGAM for a prepared request over verified
HTTPS, with loopback HTTP allowed in development. The backend resolves
authorized personal values in memory. The encryption key stays on the
server. Rust validates the method, displayed TLS policy, sizes, managed
headers, URL and resolved addresses. A fresh libcurl handle sends HTTP/1.1
directly, without installation cookies, implicit proxies, browser CORS
preflights or a backend execution fallback. User-defined OPTIONS is a real
request. libcurl connects to a checked OS-resolved IP with the original
Host and TLS identity. Private targets and loopback are supported. Metadata,
link-local and other prohibited addresses are blocked by default. Check every hop against device policy. One target deadline covers DNS,
connection, redirects and receiving the response. Cancellation ends the
transfer but cannot undo effects at the target.

Only target results and failures return to the editor. A target can echo a
credential, so protect the response and local history. History stores the
original template and encrypted result, omitting sensitive response headers
such as Set-Cookie. It never records the prepared request. Target responses
are not posted back to TGAM. SQLite stores profile names, installation URLs,
geometry and record identifiers in cleartext. AES-256-GCM protects account
settings, layouts, tab snapshots, history and summaries. Each write uses a
fresh nonce, binding installation, user, workspace, kind and record ID as
authenticated data. For window snapshots the encrypted payload contains
the workspace IDs. Restoration filters these against current membership
before exposing drafts and compares saved revisions before editing.
Deleting history never evicts recovery state.

## OAuth 2.0 for target services

TGAM sign-in remains local. The shared item references a revisioned workspace
configuration by ID. The API resolves active public fields using a single
pass over shared workspace, collection, folder and environment variables.
Private request overrides cannot reach the authorization URL. The plan
fingerprint covers the resolved endpoints, client registration, callback,
parameters, headers, grant, scope and resources. A mismatch blocks reuse
and resets trust defaults for review. Personal settings, secrets and tokens
belong to one user, workspace, configuration, environment and execution location.

| Operation                                              | Browser                                                            | Desktop                                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Shared definition and membership                       | TGAM API                                                           | TGAM API                                                                        |
| Interactive consent                                    | Separate browser page                                              | System browser via xdg-open or ShellExecuteW                                    |
| Callback                                               | Trusted web base and provider-specific API path                    | Temporary IPv4 loopback socket, automatic or fixed port                         |
| Exchange, device polling, refresh, revocation and Send | API HTTP client                                                    | Rust and native libcurl                                                         |
| Private persistence                                    | PostgreSQL AES-256-GCM with personal.key and bound record identity | Local encrypted SQLite and OS-protected account key, memory only if unavailable |

Browser sessions on this installation share their user's web grants.
Desktop grants stay on that profile and device. Removing a profile erases its
local records. Logout locks persisted data and ends in-memory state. Saved
drafts contain references only. Deleted configurations and environments
cascade in PostgreSQL. Native records are pruned on a full library read.
Access to the workspace and preparation remain online requirements.

Authorization code defaults to random state and S256 PKCE. It uses an exact callback path
bound to the provider and optional required issuer validation. A short-lived
HttpOnly SameSite=Lax cookie binds the web callback to the initiating browser.
The regular session stays Strict. Only the authenticated initiating session can
complete the exchange. Native code binds 127.0.0.1 before opening the browser,
checks Host, path and state and consumes the reply once. No arbitrary browser
launcher is exposed over IPC. Each attempt belongs to its initiating context.
Code and implicit attempts expire after five minutes. The implicit callback
page removes the fragment from browser history and posts its contents to the
same callback path. TGAM checks the attempt and state before accepting the
token and discards any refresh token from this response. The desktop
listener also checks the origin of this POST. Device attempts obey provider expiry
up to one hour, the polling interval and slow_down. Closing a tab cancels
pending work where possible. After a crash, wait for an abandoned attempt
to expire. Restarting the API drops unfinished browser attempts.

Endpoint POSTs have a 30-second deadline and never follow redirects. HTTP
and TLS bypass require separate personal settings. Browser consent still uses
the browser's trust policy. Installation TLS rules are independent.
The target retains the existing redirect, timeout, TLS and method behavior.
A nonempty list of familiar origins warns on a scheme, host or effective port
mismatch. Only collection and folder settings supply this list. The nearest
explicit setting wins, including an empty list. HTTP always requires confirmation. An explicit verification bypass on an
HTTPS request to a listed origin adds no prompt by itself when scripts
are bypassed or absent. A script-controlled bypass still requires review.
Token expiry is checked independently. Workspace editors can change both URLs
and warnings. Inspect shared changes and trust the installation and editors.

Refresh is manual by default. Opt-in renewal runs before Send within the
smaller of 60 seconds and 10% of a known lifetime. Unknown expiry never
triggers renewal. Client credentials can be reacquired. Per-record locks
serialize renewal in the API process or native window. Store a pending
rotation marker before using a refresh token. Replace the encrypted record
on success, keeping the previous refresh token only if the provider omitted
a replacement. An ambiguous outcome or invalid grant requires a new token.
A 401 or 403 is a target response. TGAM never retries on that basis.
Run one API process per installation and one desktop process per profile.
Multiple replicas would require shared attempt state and distributed locking.

The OAuth grant store returns the selected access or ID token to React only on explicit reveal or copy. Exact
reflections of known credentials in response headers and body are masked
before script capture, display and history. Transformed or unrelated secrets can still
appear. Protect clipboard, logs, browser history, profiles and backups.
A compromised installation can read server credentials and influence
prepared requests. Local storage alone cannot make a hostile installation
safe. Scripts, future exports and documentation should carry public references
only. Automated runs need an explicit principal and renewal policy.

The defaults draw on [OAuth security BCP](https://www.rfc-editor.org/rfc/rfc9700),
[PKCE](https://www.rfc-editor.org/rfc/rfc7636), [native apps](https://www.rfc-editor.org/rfc/rfc8252),
[device authorization](https://www.rfc-editor.org/rfc/rfc8628) and
[revocation](https://www.rfc-editor.org/rfc/rfc7009). Explicit configurations can use password, implicit,
authorization code without PKCE, plain PKCE, supplied state or verifier,
and query-string tokens. The shared credential settings store variable
references. Values already in the selected environment follow its existing
visibility rules. Personal credentials take precedence and stay on the
execution host. See the [compatibility matrix](oauth-qa.md#migrating-collections-and-environments)
for format-specific details. Discovery, dynamic registration, JWT assertions,
mTLS and DPoP are outside this target OAuth implementation.

## Packaged installation

The single production Node process serves static content and routes the configured path plus /api to Fastify. It uses the configured public origin for cookies and callbacks. It ignores forwarded origin claims. PostgreSQL has a private network endpoint. The application connects as the database owner without cluster administration privileges. Persistent state consists of PostgreSQL, the private volume with the personal encryption key, operator configuration and external TLS material. A key fingerprint detects mismatched restores from this version onward.

Migration 012 leaves existing accounts active with no administrator privilege. The first account on a new database becomes administrator in the setup transaction. Recovery and activation credentials are random, stored as digests and consumed under row locks. Password replacement revokes sessions and pending challenges. TOTP uses a 30-second step, an adjacent-step allowance and monotonic replay protection. Factor secrets and provider credentials use authenticated encryption with distinct context labels. Challenge and provider state is transient in the single API process.

OIDC links use provider key and verified subject. Issuer and client ID stay fixed for a provider. Discovery, keys and token requests use HTTPS with a separately scoped private target policy. Authorization uses the external browser, state, nonce and PKCE. Only the initiating client holds the receipt required alongside the returned code. GitHub OAuth exchanges the code using PKCE and reads the stable user ID through the authenticated GitHub API. Only enabled providers with registration permission may enroll new accounts. The same session checks apply to local and external sign-in.

Migration 032 separates author IDs from account rows so history survives account deletion. Account registration tracks email verification, administrator approval and mandatory password replacement independently. A temporary password results in a short-lived challenge after any required second factor. Only the completing client receives a new session. The server checks account state when resolving sessions, including paired connector sessions. SMTP uses a separate context label for the encrypted password. Email verification codes are single-use digests with a configurable lifetime.

## Safe scripting

React edits source as part of each item. The client coordinator in
`apps/web/src/send.ts` snapshots the current request, execution options and
environment, obtains fresh ancestor definitions, then runs both phases
around the existing HTTP and OAuth paths. It uses a single AbortController
for the Send. Nested requests link their cancellation to that controller. A changed environment affects subsequent Sends. A pending
OAuth confirmation can be cancelled. Closing the request, losing access
or locking the session aborts outstanding work. Losing connectivity can
leave a remote outcome uncertain. TGAM never retries the target on its own.

The browser uses the Server path by default. Pairing the tab with the
Local Connector selects the Desktop path for HTTP and scripts. The native
process uses a one-time pairing code, validates the web origin and tab
identifier on loopback, and keeps its session token outside the browser.
A Send pins the host for the lifetime of its calls. Connection loss fails
the operation without switching hosts or replaying the request.

| Responsibility                               | Web Server                                                  | Desktop and Local Connector                                                                                            |
| -------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Editing, orchestration, session map, report  | React and TypeScript                                        | Same code in the WebView                                                                                               |
| JavaScript worker                            | Rust child of the API, bound to session, workspace and Send | Same executable with `--script-worker` in a child of Tauri, bound to window, account, installation, workspace and Send |
| Final substitution and credential references | API                                                         | API preparation, private values handled in Rust                                                                        |
| OAuth and HTTP                               | Backend grants and checked server transport                 | Separate encrypted grants and native libcurl                                                                           |
| Post-response                                | API passes the original response directly to its worker     | Rust retains the original for the local worker. No automatic response upload                                           |
| Shared variable changes                      | Transaction through the API                                 | Same transaction, only explicit shared changes                                                                         |

The common guest is bundled separately from the UI. Wasmi interprets a
fixed Wasm module containing QuickJS-NG. Only this guest compiles workspace
source. No arbitrary Wasm, bytecode or host plugin is loaded. The host
supplies a clock, empty environment and stubs which reject descriptor and
poll operations. Process exit traps. Native module loaders, OS APIs, JS networking,
Tauri commands and browser globals are absent. No host evaluation of source
or response content is needed. The worker uses cleared environment and
bounded line-oriented JSON through pipes. Treat output as data. Independently
validate request, authorization, settings and variable writes on the host.

The host handles bounded requests for codecs, response ranges, signing
and local resources. A suspended phase can invoke the Send coordinator
through a single-use continuation token bound to its worker and deadline.
Upload and download listeners receive one chunk at a time. The transfer
waits for acknowledgement. Script-authored libraries share the calling
guest. Locked npm bundles run in separate QuickJS contexts and exchange
JSON with the script. The backend prepares bundles from registry data
without running package installation scripts.

A process survives only for one Send so JavaScript state can span HTTP.
Each phase has a fresh computation budget and a wall deadline including
worker startup and message processing. The main transfer occurs between phase deadlines. Nested calls count against the enclosing deadline. Memory is capped at 64 MiB for the
module with 8–54 MiB for the JS heap. There are independent stack, transfer,
diagnostic and concurrency limits. Cancellation and deadlines kill a
nonresponsive worker. The backend expires abandoned workers after ten
minutes. Desktop prunes expired workers on subsequent activity. A terminated
worker can lose diagnostics. The OS trusts the native host. Only the embedded Wasm module runs in Wasmi.

Trust is granted through workspace collaboration. A teammate's changed
script can run on the next Send. Scripts can choose the destination, turn
off target TLS, trigger authorization and copy response data to shared
variables. Review inherited source, use disposable credentials and bypass
scripts for a one-off comparison. Personal overrides resolve during final
preparation. The guest receives personal key metadata. Each transport binds
the original target response to the waiting worker before masking a separate
copy for display and history. The post-response script receives every target
header and the original text, including any reflected credentials. Script
output and explicit writes can disclose those credentials. Masking display
data cannot detect every transformation and can alter unrelated text.

The script verdict is independent of HTTP status and test counts. A retry
is an explicit post-response directive, limited to one extra transfer by
the coordinator, worker supervisors and engine protocol. Pre-request runs
once. The same interpreter retains local values and closures. The original
template is prepared again using staged values. Target policy, TLS, OAuth
confirmation and cancellation still apply. Each post-response invocation
has its own deadline. Only the final staged changes are committed. The
report keeps the first status and timing. History uses the final display
response. No target operation is rolled back.

No database rewrite is needed for old items. Optional script fields use the
existing revisioned JSON settings. Existing encrypted history and recovery
remain readable. New desktop history records keep cancellation, execution
failure, and HTTP status separately. They include available script error
events and failure text. Live workers, full console reports and session maps
are excluded. A session key is scoped to the workspace tab and environment.
Host preparation receives only referenced temporary substitutions. The web
worker also receives the tab's selected session map for script reads.
Shared writes use a workspace lock and per-key comparison. Session updates
are serialized locally after validation and any shared commit. No distributed
transaction can undo HTTP or guarantee local acknowledgement after a lost
connection.

## Interchange boundaries

The client parses user-selected UTF-8 sources inside a disposable worker.
YAML uses the core schema with alias bounds. Only selected files and
individually approved HTTP(S) responses enter reference resolution. The
application never opens a path supplied by a document. Parsing, conversion,
merge planning and serialization use data only. Acorn inspects syntax.
Markdown is parsed into a bounded ProseMirror projection. Raw HTML stays literal.
The client creates downloads locally. Native saves require a file dialog.

Migration 008 stores path rows alongside the existing definition. Shared
documentation is part of the parent item revision. Migration 027 replaces import links with a single
`external_id` on each record in `rest_items`. An insert trigger defaults it to
`tgam-<local UUID>`. Path resolution starts at the selected destination.
Only current and incoming values participate in review. The client maps
references to local IDs before comparing fields. No missing item implies deletion.

All saved requests use the same TGAM data model and code paths. Adapters
must expose imported data in the UI or report losses before apply. Storing
anything else requires explicit owner approval. The external ID is approved
for matching and opt-in record ID export. Legacy visible originals survive
as read-only references. The upgrade removes hidden adapter data, including
from encrypted undo records after the installation key becomes available.

One database transaction locks the
workspace, validates and writes changes, records undo data and advances
the workspace version once. No script, file or target operation runs inside
that transaction. Undo uses a guarded inverse transaction. Import history
is metadata, not a general workspace backup.

Publication has its own selection and schema traversal. An opaque sandbox
renders the reviewed document. Only the bundled scripts are allowed by
the frame's hash policy. The parent checks message source and origin and
requires confirmation before forwarding a request. Browser target transfers
use the backend's outbound policy. Native transfers use a separate verified
libcurl operation. Neither automatically follows references or redirects.
The exported ZIP is independent of TGAM and includes no application session.
See [interchange behavior and limitations](interchange.md).

## Payload transport

Migration 009 adds a nullable JSONB definition. Stable part IDs address
slots independently of names and order. The common preparer emits UTF-8
fragments, literal hex, selected-name markers and file references. A
generated boundary belongs to one preparation. The transport calculates
Content-Length from the encoded fragments and verified file sizes. It
reuses that plan across redirects. A script retry resolves the template
again, so a generated boundary or substituted value may change.

Web Server mode accepts inline data and script-generated bytes. Only
Desktop or a paired Local Connector can send a user-selected file. The API
stores downloaded response bytes in private unlinked files, with individually
authenticated AES-256-GCM records, random nonces and ephemeral keys.
An offset index permits range reads without reissuing HTTP. Only the
creating session and workspace can access the transfer. Completed responses remain
available for download. The tab renews active results every five minutes.
Release, logout, process exit and an idle sweep after 65 minutes reclaim
storage. A disconnect can leave data until that sweep.

The native host removes the transfer record before asking the API to prepare a
request. The native picker creates random session tokens. The local vault
binds remembered selections to installation, account, workspace, request
or draft, slot and revision. The transport verifies method, file slots,
destination and file metadata before streaming through libcurl. Desktop
response files are local, unlinked on Linux and delete-on-close on Windows.
The database receives no attachments. Inline hex is part of the definition.
History omits transfer IDs, raw buffers and attempt traces. A target may
echo input into its text response or headers. Scripts, saved examples and
history can therefore contain sensitive response data.

Both hosts default to five same-origin redirects with fresh outbound checks.
301, 302, 307 and 308 preserve method and body. A 303 stops unless
the request is a bodyless GET or HEAD. The sender can limit hops,
stop at redirects or enable cross-origin redirects. See the
[forwarding and capture controls](security-controls.md).
Post-response code can schedule retries within the configured limit.
A missing, changed or unavailable replay source stops execution.

## Desktop MCP

An agent launches the standalone Rust companion over stdio. Its only path
argument locates a private rendezvous file containing the tool catalog,
an ephemeral loopback port and independent random client and server
proofs. The listener uses a small framed protocol on IPv4 loopback. There
is no public MCP route. The serving Desktop window owns the session,
limits, approval dialogs, runs and proposals. Each window activation gets
a new epoch. Disabling the bridge drops the listener, aborts outstanding
operations and invalidates handles. A crash may leave a stale descriptor.
A new activation replaces it under an exclusive lock.

The webview dispatches typed operations from `common/api/mcp.ts`. Saved
changes reuse the API transaction, access checks and import undo snapshots.
Open drafts are window-local. A separate execution client reuses the same
script phases, personal preparation, native transport, OAuth and history as
Desktop Send. The browser continues to use backend execution. The database
holds shared definitions and reported change attribution. Per-account
policy and activity use the existing encrypted local store.

The sidecar implements newline-delimited JSON-RPC initialization, ping,
tool discovery and calls, catalog notifications and cancellation. It
negotiates 2024-11-05, 2025-03-26, 2025-06-18 and 2025-11-25. It supports
up to twelve concurrent calls per process, sixteen private connections per
window and an 8 MiB message ceiling. Resources, prompts, remote transports
and a standalone backend agent service are outside this integration.

## Editor boundaries

CodeMirror 6 handles editable and read-only source. ProseMirror handles the visual representation. A Lezer Markdown tree maps text runs and image nodes to ranges in the original string. CRLF conversion occurs at the view boundary. Local edits replace a source range. Structural actions can rewrite an explicitly selected table. Edits that cannot safely map back to a run require source editing. Unsupported blocks are text. The server persists Markdown and separate raster data, with no HTML or editor tree as a second source of truth.

An in-memory journal per tab and field holds source deltas and selection offsets across views. The journal trims older changes after 500 entries or about four million changed UTF-16 units, keeping the latest operation. Recovery stores the draft separately. The byte grid virtualizes rows and falls back to hex source for incomplete pairs. Above 300,000 units or a line over 32,000, source assistance starts reduced. Visual editing switches to source above 300,000 units. Fence highlighting loads on demand and skips individual blocks over 32,768 units. These thresholds bound editor work independently of transfer and database limits.

Clipboard HTML is parsed with parse5 outside the live DOM. Only supported elements produce Markdown. Remote images are blocked by default. A document banner grants access to the listed URLs for that view. Users can also opt in by domain or allow all in Settings. Domain rules include subdomains and block rules take precedence. Only validated raster data from the existing preview transport reaches the editor. Links are limited to HTTP(S) without embedded credentials. The desktop opens an approved target through its system launcher. No editor evaluates a script, an HTML response or an imported expression. Completion and diagnostics are local and can be wrong about runtime values. Personal override values remain hidden.

Migration 011 adds a nullable JSON comment flag and private editor preferences. Shared assets use the existing revisioned book field. Use public Markdown fields and referenced image identities for publication. The Swagger frame and ZIP use a data-only image policy. Reviewed image bytes are supplied separately from the canonical OpenAPI file and resolved locally by the renderer. Shared API consumers can use the plain Markdown, asset map, request flags and existing revision checks without an editor dependency.

## User feedback

Leave ordinary successful actions silent. Keep progress and connection state in the interface. Validation uses a toast and a cue on the affected control. A toast does not move focus. It appears at the bottom right of the workspace or top right of an open dialog. Blocking failures and consequential choices use dialogs. Group affected items in one decision before exporting. A target HTTP error still has an inspectable response.

Migration 016 stores account defaults and warning choices in the user’s preferences column. Settings sends changed preference keys, and the API validates and merges them for the signed-in user. Missing keys use the shared defaults. All eight optional warnings start enabled, including for accounts with a previous device-only opt-out. Accepting a prompt with its opt-out checked disables only that warning. Cancelling leaves the preference unchanged. A lock dismisses outstanding feedback.

Remote content rules remain local to the signed-in account and installation. Desktop history, recovery, window and MCP settings remain local. The workspace override list uses OAuth binding flags so request summaries can omit the credentials.

If Desktop cannot open account storage, Retry is available on the initial toast, the workspace home and the History tab. The native operation rechecks the credential store and opens the current account's preferences, layout and saved snapshot. Pending draft recovery suspends checkpoint writes. Other open workspaces stay open.

### Further UI work

- Keep the current environment choice independent in each open session, with a remembered default for new sessions. Send currently asks before using a different valid selection found during preparation.
- Review capture of complete JavaScript errors, stacks and locations, history in the browser, and the privacy and storage implications of saving prepared cancelled requests and bodies. Desktop still records the request template.
- Trace ownership of transfer and preview limits separately before changing either. A future control center could host persistent recovery actions.
