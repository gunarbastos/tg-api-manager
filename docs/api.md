# Internal API

This document describes the private API used by TGAM clients. It will evolve
with the implementation and is not published as a public service.

## `GET /health`

Reports API and PostgreSQL readiness.

Response status: `200 OK`

```json
{
  "status": "ok",
  "service": "tgam-api",
  "database": "ok",
  "version": "2.0.0",
  "timestamp": "2026-12-18T12:00:00.000Z"
}
```

The web development server proxies `/api/health` to this endpoint.

## Local accounts and workspaces

The web client uses the same origin for all calls. Vite removes the `/api`
prefix before forwarding requests. POST, PATCH and DELETE requests must carry the configured
web Origin. Use JSON for request bodies. The browser manages the session cookie. Responses
are marked `no-store`. The shared TypeScript types live in `common/api/`.

| Method | Path              | Input                                                                   | Success                                             |
| ------ | ----------------- | ----------------------------------------------------------------------- | --------------------------------------------------- |
| GET    | `/setup`          | None                                                                    | 200 with `{ required }`                             |
| POST   | `/setup`          | `setupKey`, `username`, `displayName`, `password`, `confirmPassword`    | 201 with `{ user }` and a session                   |
| POST   | `/auth/login`     | `username`, `password`                                                  | 200 with `{ user }` or 202 with `{ challenge }`     |
| GET    | `/auth/me`        | Session                                                                 | 200 with `{ user }`                                 |
| POST   | `/auth/logout`    | Empty object                                                            | 204, clears the cookie and revokes the session      |
| GET    | `/workspaces`     | Session                                                                 | 200 with `{ workspaces }` ordered by name and owner |
| POST   | `/workspaces`     | Session, `name`, optional `description`, `icon`, `color`                | 201 with `{ workspace }`                            |
| GET    | `/workspaces/:id` | Session, workspace UUID                                                 | 200 with `{ workspace }`                            |
| PATCH  | `/workspaces/:id` | Owner session and one or more of `name`, `description`, `icon`, `color` | 200 with `{ workspace }`                            |

A user has `id`, `username` and `displayName`. Usernames are case insensitive
and limited to 64 characters. Display names allow 100. Passwords must match
exactly and contain 15–128 characters. Password whitespace is significant.

A workspace has `id`, `name`, `description`, `icon`, `color`, `owner` (a user) and `role`
(`owner` or `member` for the caller). Creation always uses the authenticated
user as owner. Names are trimmed, required and limited to 100 characters.
Descriptions allow 1,000 characters and default to an empty string.

Errors carry `{ error: string }`. Invalid fields return 400, invalid credentials
or missing sessions 401, and an invalid setup key or origin 403. Missing and
inaccessible workspaces both return 404. Completed setup and duplicate names
for the same owner return 409. Login throttling returns 429.

Icons use the identifiers in `workspaceIcons` in `common/api/workspaces.ts`.
Colors use `#RRGGBB` and are returned in lowercase. The creation dialog submits
its displayed values. Clients omitting appearance at creation receive `box`
and `#84adff`. PATCH preserves omitted fields. An empty description clears
it. Empty updates, unknown fields and invalid values return 400. Only the
owner can edit. A member or nonmember attempting to edit receives 404.

## Workspace REST client

Paths below are relative to `/workspaces/:workspace/rest`. Every call checks
the session and membership. The browser also supplies `X-TGAM-User` with the
current user ID to detect account changes. See `common/api/rest.ts` for field
types. All writes accept JSON, including DELETE.

| Method | Suffix            | Input                                   | Success                                                   |
| ------ | ----------------- | --------------------------------------- | --------------------------------------------------------- |
| GET    | `?since=N`        | Optional last shared version            | 200 with `Library`, or only `{ version }` when unchanged  |
| GET    | `/items/:id`      | Scoped ID                               | 200 with the complete `Item`                              |
| POST   | `/items`          | Complete `Item`                         | 200 with saved ID, name and revision in the returned item |
| POST   | `/items/:id/move` | `{ parent, before, version }`           | 204 after reordering                                      |
| DELETE | `/items/:id`      | `{ version }`                           | 204 after atomic deletion                                 |
| POST   | `/environment`    | `{ scope, environment, inherit? }`      | 204 after saving a personal selection                     |
| POST   | `/personal`       | `{ key, value, environment, revision }` | 204 after encryption                                      |
| DELETE | `/personal/:id`   | `{ revision }`                          | 204 for the caller's override                             |
| POST   | `/execute`        | `{ item, environment, timeout }`        | 200 with `{ status, elapsed, bytes, headers, body }`      |

Use `newItem` for creation with an empty ID and revision zero. Saving an
existing ID requires its current revision. Collection names are unique per workspace. Folder names are unique per parent. Environment names are unique per parent within the shared set or each user’s personal set. Comparisons ignore case.
Request names may repeat. Names allow 150 characters and descriptions 4,000.
A null parent denotes the root. A null `before` appends. Collections and
folders can contain requests and up to 32 levels of folders. Moving retains
the ID. Duplicate by saving a fresh copy of the saved item. The workspace
variables item has the workspace ID and cannot be created or removed manually.

Set `secure: true` on a variable to protect its value. Keep its returned `secureId` on rename. Workspace polls and exchange snapshots use `value: ""` with `hasValue` indicating presence. Read the full definition with `GET /items/:id` before editing. A saved empty string explicitly clears the value. A script run loads each relevant shared scope with `POST /script-variables` and its `id` and `revision`. Desktop automation uses `POST /secure-variable` with the four actions in [MCP](mcp.md). The Desktop runtime retains a conversion receipt for undo and only returns the item ID and revision to the agent.

An environment's parent is null for workspace scope, otherwise a collection or folder ID. Use the workspace ID or a collection or folder ID for `scope`. A selection can reference one local or ancestor environment. Null explicitly disables the environment. Send `inherit: true` with null to clear a selection on a collection or folder without local environments. `GET ?settings=1` returns the current user's `choices` keyed by scope ID, including on unchanged polls. Changing them leaves the shared version unchanged.

With `settings=1`, the caller also receives their personal environment entries (keys and enabled flags only), `unassigned` metadata and a `personalStamp`. Echo the stamp with `since` for conditional polls. Use `GET /items/:id` for the owner’s full assigned definition. Personal operations require current membership and leave the shared version unchanged except when publishing.

- `POST /personal-environments` saves an environment item with `personal: true`. Use a null parent for the workspace.
- `DELETE /personal-environments/:id` accepts `{ revision }`.
- `POST /personal-environments/delete-unassigned` accepts `{ items: [{ id, revision }] }`. Permanently deletes the selection in one transaction. If any entry has changed, is assigned or belongs to another user or workspace, nothing is deleted.
- `POST /personal-environments/reassign` accepts `{ items: [{ id, revision }], scope }`. Supply a workspace, folder or collection ID. The response contains updated references. A null scope with those references undoes reassignment.
- `POST /personal-environments/publish` accepts `{ id, revision, name, parent, include, keep }`. The new shared item has a new ID. Only keys in the `include` array retain their values. Setting `keep` to false removes the source in the same transaction.
- Send `personalRevision` with an execution using a personal environment to reject changes since preparation.

The library carries ordered entries and parent settings. Fetch full request
details before editing because request entries omit their definitions and
use empty settings. Personal metadata includes IDs, keys, environment IDs
and revisions only. Null environment means all environments for an override
and no active environment for execution. Use revision zero to create a
personal override. Refresh without `since` after editing private data.

Create a [SOAP collection](soap-qa.md) with `settings.protocol = "SOAP"`. Its folders carry the same marker. Omit the marker for REST. Mixed destinations and protocol changes on existing items are rejected. The optional `settings.soapVersion` supplies the default for new requests. Configure inherited WS-Security in `settings.messageSecurity`. URL retrieval for WSDL and XSD is client-only.

For a SOAP request, set `request.mode` to `"SOAP"`, place the XML in `request.body` and include `request.soap` with `version` (`"1.1"` or `"1.2"`) and `action` (a string, possibly empty). Generated headers honor explicit HTTP headers and suppression. Optional `contract`, `attachments`, `mtom` and `addressing` fields live under `request.soap`. Each attachment has an `id`, media `type` and base64 `data`. SOAP faults arrive as HTTP responses. A complete response may carry `soapDiagnostics`. With a transfer ID, the trace includes the sent envelope with the usual masking.

Execute accepts unsaved or incomplete drafts, subject to preparation checks.
The timeout is an integer from 1 to 3600 seconds. Disconnecting cancels the
outbound operation. Results include elapsed milliseconds, body bytes, ordered
header pairs and UTF-8 text. Target HTTP errors appear in the result's
`status`. A TGAM error uses the outer HTTP status and `{ error }`.

- 400 covers invalid definitions, unresolved variables, invalid URLs and managed headers.
- 401 indicates missing or changed authentication. 403 covers origin, deletion and outbound restrictions.
- 404 covers unknown or inaccessible resources. 409 covers duplicate names and stale revisions or versions.
- 413 indicates a payload over the route limit. Item saves accept 32 MiB. Execution and personal JSON writes accept 2 MiB each.
- 502 indicates transport failure or a legacy response over 2 MiB. 504 indicates timeout.

Field arrays allow 500 rows each. Prepared requests allow a 32,768-character
URL, approximately 64 KiB of headers and 1 MiB of ordinary text body. Preparation also
bounds template expansion. The transport manages Host, Connection,
Content-Length, Accept-Encoding, Keep-Alive, Proxy-* headers, Upgrade, Expect,
TE, Trailer and Transfer-Encoding.

## Administration and authentication

Production serves these paths below the public URL plus `/api`. Setup grants the first administrator. A password login or completed provider login with a second factor returns 202 and a short-lived challenge. POST `/auth/factor` with the challenge and a fresh authenticator or backup code completes the second factor. If password replacement is mandatory, the result is HTTP 202 with a single-use `change` value instead of session credentials. POST `/auth/change` with that value and `password` within three minutes to receive a fresh session on that client, or send `cancel: true` to discard the challenge. The requirement survives expiration and cancellation. POST `/auth/recover` takes a code and new password for activation or reset. The browser fragment keeps the code out of the web request URL.

GET `/auth/providers` exposes enabled labels and branding. POST `/auth/start` takes a provider key and optional authenticated link flag and returns an authorization URL and receipt. GET `/auth/oidc/:key/callback` verifies the provider response and displays a one-time code. POST `/auth/finish` consumes the receipt and code. Linking creates an identity association without switching user.

GET `/auth/registration` returns public signup and email recovery options. POST `/auth/register` creates a local account when allowed. External registration uses HTTP 202 from `/auth/finish` with a short-lived `enroll` value. Send it back to that endpoint with the chosen account fields. POST `/auth/verify-email` consumes an email confirmation code. POST `/auth/email` with a username requests recovery, or verification with `resend: true`. Registration status is `email`, `approval` or `ready`. Registration creates no workspace membership.

POST `/account` with an empty object returns account security status. Actions include recovery, begin, enable, regenerate, disable, unlink and members for owners and managers. Only owners can edit shared Secure permissions. POST `/admin` returns the directory to administrators and handles account actions (create, edit, approve, verifyEmail, temporary, reset, logout, enable, disable, promote, demote, clearFactor and delete), workspace actions (rename, transfer and delete), policy, provider, registration, smtp and testEmail. Secret values are write-only. See `common/api/accounts.ts`.

Administrators can include `administration` (see `AdministrationChanges` in `common/api/accounts.ts`) in `POST /settings` to save policy, registration, SMTP and provider changes in the same transaction as personal server preferences. Omitted sections are unchanged. Set `smtp` to null to remove the server or send a provider entry with `key` and `remove: true` to delete it. Testing email remains a separate `/admin` action.

## Desktop protocol and shared settings

A profile stores the externally reachable web URL, including an optional
deployment prefix. Append `/api` and the paths below. Reverse proxies must
preserve the session and authorization headers, propagate disconnects and
disable caching. Exclude credentials, prepared requests and response bodies
from proxy logs.

- `GET /desktop` checks database readiness and returns
  `{ "service": "tgam-api", "protocol": 2, "version": "2.0.0" }`. A different protocol is incompatible.
- Setup and login accept optional `remember`. False or absent means a
  24-hour absolute limit and a nonpersistent client session. True means
  30 days from creation. A reauthentication login may supply `resumeUser`
  to prevent replacement of an open session by a different account.
- Desktop calls send `X-TGAM-Desktop: 1` without Cookie or Origin. Rust
  reads `X-TGAM-Session` on successful login, setup or rotation and uses
  `Authorization: Bearer <token>` for subsequent requests. Never expose
  this token in WebView messages. Browser cookie and desktop token digests
  are scoped to separate clients. Desktop mode is a protocol marker.
  Authentication still requires credentials or a valid token.
- `POST /auth/renew` with `{}` returns 204. A remembered session over
  24 hours since its last rotation receives a replacement token or cookie.
  The old digest is valid for one minute to accommodate in-flight requests.
  Logout invalidates both immediately. Expiry never slides.
- `POST /settings/skin` accepts `{ skin }` with `tgam` (default) or a bundled daisyUI theme ID. It updates only the signed-in user's app skin and returns 204.
- `GET /settings` returns `{ verify, scriptTimeout, scriptMemory, scriptConcurrency, editor, skin }`. `POST /settings` accepts
  `verify`, optional script limits and optional `editor` and returns 204. TLS defaults to true. Add `settings=1` to a
  library read to include `tls: { verify, overrides, scriptTimeout, scriptMemory, scriptConcurrency }` even at an unchanged
  workspace revision. `POST /workspaces/:workspace/rest/tls/:id` accepts
  `{ verify: boolean | null }` for a folder or collection. Null clears a
  personal override. Neither operation changes the shared definition.
- `POST /workspaces/:workspace/rest/prepare` is desktop-only. It accepts
  the same input as browser-only `/execute`. The optional `verify` boolean
  pins the effective target policy shown at Send. Otherwise the nearest
  ancestor override or personal default applies. The result includes
  `method`, `address`, ordered `headers`, `body`, `verify` and `source`.
  This sensitive response may contain resolved secrets. Consume it directly
  in Rust. A target's HTTP error is still a successful transport result.

## OAuth

Shared types live in `common/api/oauth.ts`. Migration 006 adds a stable
session ID, revisioned public configurations and encrypted per-user records.
Existing item authorization types and personal override records remain valid.
Within `/workspaces/:workspace/rest`, a full library read includes `oauth`.
OAuth item auth uses mode `OAuth 2.0`, the configuration UUID in `key`, an
empty `value` and `query: false`. Collections, folders, OAuth configurations and Secure rows can set
`familiar` (custom origins, or an empty array for Off) or `destinationList`
(a shared workspace list ID). Omit both to inherit.

- POST `/destinations` with action `list`, `save` or `reset` returns shared
  lists and the caller’s remembered count. Save takes a revisioned `list`.
  Reset clears only the caller’s choices in this workspace.
- An unfamiliar origin returns a warning before transmission. Resubmit
  `destinationChoice` with its `stamp` and boolean `remember`. Combined OAuth
  prompts also use `confirmed`. A changed origin or credential selection
  requires a fresh decision.
- Desktop checks the prepared `accessStamp` via POST `/recheck` with
  `{ stamp }` before credentialed replays. A stale or unauthorized snapshot
  stops execution. Interactive `inspectSecrets` requests a separate
  `inspection` copy for revealing echoed values. The displayed preview stays
  masked by default. MCP uses its own visibility setting.

- POST `/oauth-config` with a complete public configuration creates it
  (empty ID, revision zero) or updates the expected revision. DELETE uses
  ID and revision and refuses referenced configurations. Conflicts return 409.
- POST `/oauth` with `item`, `environment` and `op`. Browser operations are
  `status`, `settings`, `get`, `poll`, `cancel`, `refresh`, `reveal`, `remove`
  and `revoke`. Use the status stamp for mutations and reveal. Poll and
  cancel identify the attempt. Only settings takes private credentials.
  Only reveal returns access token text. Raw provider responses stay private.
- GET `/oauth/callback/:provider` at the API root receives the web code or
  denial. A bound browser attempt must still complete through authenticated
  polling. The response contains no token or code.
- Native `/oauth` sends only the template and environment to the API and
  receives a public plan. Rust handles the original operation locally.
  OAuth `/prepare` requires `X-TGAM-OAuth: 1` and returns the plan alongside
  the prepared request. Existing clients fail closed on OAuth requests.
- A Send may first return `{confirm, stamp}` without touching the target.
  After user confirmation, resubmit with `confirmed` set to this stamp.
  The execution service checks the policy again. An actual target response,
  including 401, ends the send.

## Safe scripting

`GET /settings` and `?settings=1` on the REST library include the personal
`scriptTimeout` alongside the TLS settings. `POST /settings` accepts it as an
optional integer from 1 to 3600 seconds, default 5. Set `scriptMemory` in
MiB (8–54, default 54) and `scriptConcurrency` (1–5, default 3). The library also returns `workspaceName`.

The shared types are in `common/api/rest.ts` and `common/api/scripts.ts`.
Revisioned item settings can include `scripts.pre` and `scripts.post`. Each
is a `{ code, enabled, inheritance }` object. Source is limited to 131,072
characters. Inheritance maps ancestor UUIDs to boolean overrides. Absent
phases are empty. Environments supply variables only.

Under `/workspaces/:workspace/rest`, membership and normal session and origin
checks apply. A Send uses the following operations.

1. Read the current library with settings. Resolve active scripts using saved
   ancestors and the request draft.
2. `POST /scripts` accepts `{ id, seconds, start }` for the browser. The
   program carries the draft, parent entries, selected environment, personal
   keys, named OAuth choices, session rows and initial execution settings.
   The server sets the execution location and owns the worker. Desktop and the paired Local Connector
   intercept this operation in Rust. The backend rejects desktop calls to it.
   A suspended phase returns `{ token, call }`. Resume it once using
   `{ id, seconds, resume: { token, result } }`, with either `{ value }` or
   `{ error }` as the result. The deadline remains unchanged.
3. `POST /execute` or desktop `POST /prepare` accepts an optional `script`
   overlay. It contains the worker `id`, `hooks`, `version`, `shared`, `temporary` and `literal`.
   With hooks, the request includes the effective headers and authentication.
   With session substitution alone, parent inheritance still applies.
   A changed workspace version returns 409. A confirmation repeats preparation
   with the same pre-request output. The native preparation response can
   contain private redaction values and must stay in Rust.
4. A scripted result adds `url` and `statusText`. A target transport failure
   may instead return `{ transport, elapsed }` for post-response handling.
   The host keeps the original response on that Send before masking the UI
   copy. `POST /scripts` with `{ id, seconds, end: { error } }` requests the
   post-response phase. Use null for error on HTTP responses. The host supplies
   the original response. A client-supplied response is ignored. Either phase
   returns events and a failure or staged output. Post-response adds a
   `verdict` with `status` (success or failure) and `reason`. Only an explicit
   `retry: true` keeps the worker for one further transfer and post-response
   phase. Reuse the worker ID with updated staged substitutions.
   `{ id }` alone releases an abandoned worker. Phase messages allow 16 MiB.
5. `POST /variables` accepts up to 2,000 `{ id, key, before, after }` changes
   within 2 MiB. Each value is a complete field or null for absence. A
   workspace transaction checks the current fields and validates all affected
   owners. Identical writes are idempotent. A conflict rejects the batch
   with 409. Success returns 204 and advances the library version.
   Interactive Sends with personal changes use `{ shared, personal, environment }`.
   Each personal row has a key, environment UUID or null, revision and value
   (null deletes the row). The server supplies the user and workspace, checks
   revisions and encrypts values in the same transaction as shared edits.
   Session-only changes stay outside this API.

The workspace also exposes `POST /snippets` for personal and shared source,
`POST /packages` for dependency management and pinned bundle retrieval,
and `GET /connections` and `POST /connections` for shared local profiles.
The server stores definitions. It never executes user database queries.
See [the host boundary](scripting-capabilities.md#client-execution-for-web-and-desktop).

## Workspace interchange

Routes are relative to `/workspaces/:workspace/rest`. Standard membership,
session, origin and desktop checks apply. See the [shared contracts](../common/api/interchange.ts).

| Method | Route               | Input and result                                                                                                                                    |
| ------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/exchange`         | Snapshot of version, saved shared items, and public OAuth definitions.                                                                              |
| POST   | `/exchange-values`  | Supply version, selected item IDs (`ids`), `secure` and `overrides` booleans. Returns authorized variable rows and the caller’s selected overrides. |
| POST   | `/exchange`         | ImportPlan with version, label, changes and remove. Returns the advanced workspace version.                                                         |
| GET    | `/imports`          | Last 100 import records including version and undo state.                                                                                           |
| POST   | `/imports/:id/undo` | Empty object. Returns undone on success. Requires the importer or owner and the unchanged post-import version.                                      |
| POST   | `/transfer`         | Prepared method, absolute address, header pairs and text body. Returns a target Result. Desktop intercepts locally.                                 |

A Unit includes position and uses the local item ID inside a plan. New items
use revision zero. Shared records expose `externalId` on exchange. New definitions
can supply a nonblank ID with the prefix `tgam-`, `postman-`, `requestly-`,
`swagger-` or `openapi-`. It defaults to `tgam-<local UUID>` and stays fixed
on updates. The client resolves identities and reviews edits before
submitting anything. The server validates final parentage, references,
revisions, deletion rights and item constraints inside the workspace lock.
Version conflicts return HTTP 409. Rebuild the preview from a fresh snapshot.
An exchange plan has a 256 MiB request ceiling. The
per-definition editor and execution limits apply independently.

The exchange snapshot carries `owner` and `secureExport` flags and empty Secure placeholders. Interactive exports can request shared Secure values with the role export grant and private environment values as their owner. Automation cannot use `/exchange-values`.

The import plan carries explicit `variableEdits`. Each edit has an item `id`, `key` and `secure` flag. Omit `value` to keep the existing value or send an empty string to clear it. The optional `privateEnvironments` and revisioned `overrides` arrays apply to the importer. Undo snapshots are encrypted. Undo with personal changes requires the original importer and unchanged revisions.

Definitions optionally carry path values with unset and literal flags.
Shared settings can carry a book containing internal Markdown, schemas,
examples, publication controls and source retained during conversion. The
tree exposes example summaries. Normal item saves retain revision checks.

## Payload protocol

Under the workspace REST prefix, use the shared definitions in
`common/api/payload.ts`. Multipart and Binary require a payload. Slot IDs
are unique within a multipart definition. The Binary file slot is
`binary`. Each Send uses a fresh UUID and a transient `transfer` with
`id`, `files` keyed by slot and an optional approved `origin`. Desktop and the
Local Connector retain selected files locally and receive a segment plan from
`/prepare`. Server execution accepts inline and generated data only.

| Method | Path                      | Purpose                                                             |
| ------ | ------------------------- | ------------------------------------------------------------------- |
| GET    | `/payload/:id`            | Current phase, bytes and total when known.                          |
| GET    | `/payload/:id?download=1` | Original complete response as an attachment.                        |
| DELETE | `/payload/:id`            | Release uploads with `{"uploads":true}` or the whole job with `{}`. |

When native execution returns `{destination}`, review the origin and repeat preparation with approval. Enforce OAuth confirmation
separately. A transfer result can include `raw` (base64 preview), `trace`,
`truncated`, `incomplete` and a `download` handle. A truncated preview can
still have a complete download. A size-limited incomplete response cannot.
Storage exhaustion can return 507. Expired or inaccessible jobs cannot be
resumed. The embedded Swagger preview accepts an optional `binary` base64
body on `/transfer` with a 1 MiB decoded cap and no redirects.

## Desktop automation

[Local MCP](mcp.md) uses the authenticated Desktop routes. A desktop
request can carry `X-TGAM-Automation: mcp` to attribute shared mutations.
The marker is client-reported and confers no rights. The backend supplies
the actor from the session. Migration 010 records the workspace version,
actor, operation and time, without request contents.

- `GET /workspaces/:workspace/rest/changes` lists the latest 100 reported
  shared mutations, newest first. Membership is required.
- `POST /workspaces/:workspace/rest/validate` checks an item using draft
  validation without storing, preparing or sending it.
- Desktop preparation accepts `expectedVersion` to reject changed context
  with 409 and `withoutPersonal` to omit personal overrides during automation.
  Private preparation output remains inside Desktop.
- Batch preview is local. Applying uses the existing exchange transaction
  and version guard. Draft generations, proposal IDs, file handles and MCP
  permissions stay local. No new remote file path or credential API exists.

## Advanced editing contracts

- `Definition.stripComments?: boolean` is meaningful for JSON mode. Absence preserves the literal body. Store the exact `body`, including disabled alternatives. On Send, scan before pre-request scripts and variable resolution, replace each nonblank run inside a comment with whitespace, retain line breaks and remove the flag from the execution copy. The shared preparation path also handles direct templates. Do not apply stripping a second time to script-generated source. Unclosed block comments require an explicit literal choice in the client. QUERY follows the same path.
- `settings.book.docs` and `settings.book.publish.description` remain separate Markdown strings. `settings.book.assets` is an optional map keyed by `assets/<uuid>.<extension>`. Each value contains `type` and canonical base64 `data`. JPG, PNG, GIF and WebP must have matching media type, extension and signature. Item limits are 64 assets, 3 MiB apiece and 12 MiB total. Use item detail or the exchange snapshot to read assets. Library summaries omit them. Save a complete item with its revision. A stale save returns 409.
- `editor` on the personal settings endpoints is an object with optional `account`, `web` and `desktop` overrides. The serialized object is limited to 12,000 characters. An omitted field preserves the current preference. The account default applies before device overrides. Command names map to arrays of shortcut strings. These settings never enter the shared library or Native export.
- Native packets use `version: "1.3"` by default. Stable IDs and merge decisions remain independent of Markdown and asset contents. Other consumers should retain unknown optional fields, use the detail endpoint before saving and avoid rendering or normalizing source to produce an update.
