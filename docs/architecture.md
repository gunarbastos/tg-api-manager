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
requests and environments share an identity and revision model in `rest_items`.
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
link. Session storage retains the selected environment per user and workspace
in each browser tab. Local storage keeps each user's orientation, two pane
ratios, sidebar width and footer height across workspaces on that browser.
A constrained window temporarily limits the rendered sizes. Only explicit
changes update the stored preferences.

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
   or API key parameters last.
3. For browser requests, use Node's HTTP or HTTPS transport. Check every resolved address
   against installation policy and connect to a checked IP while retaining
   the original Host and TLS hostname. Verify certificates by default. Allow up to five
   same-origin redirects with renewed checks. Apply one deadline across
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
link-local and other prohibited addresses are blocked. Each of up to five
same-origin redirects is checked again. One target deadline covers DNS,
connection, redirects and receiving up to 2 MiB. Cancellation ends the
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

OAuth 2.0 in 2.4 will need separate target grants and callback handling.
Keep them independent of installation authentication. Authorization,
refresh policy, scopes and token ownership remain design decisions.

## Deferred decisions

The following are intentionally deferred until their features are designed:

- User administration, invitations, additional roles and OpenID Connect.
- Script isolation.
- Import identity and merge semantics.
- Production deployment and secret delivery.
