# Product scope

TG API Manager is a private, self-hosted API workspace intended for personal use
and possible use by a trusted company team. It is not a public SaaS product.

## Accounts and installations

Administrators create, recover and disable accounts and configure trusted sign-in providers. Workspace owners manage membership. Users choose whether to enable an authenticator app, store recovery codes and link a provider. The [installation guide](installation.md) and [desktop guide](desktop.md) cover access, deployment and local data.

## Settings

Open **Account → Settings**. Search across categories or choose one in the sidebar. **Save settings** applies the draft. **Cancel** also restores the previous skin after a preview.

- **General** sets the skin, request and script timeouts, starting tabs, response fallback, export format and OpenAPI grouping. GET and DELETE start on Params, other methods on Body, and collections and folders on Headers. Responses use the declared format first. TGAM checks unknown content for recognizable JSON, HTML or XML before using your fallback. Desktop session and history options stay on the device.
- **Warnings** controls each confirmation separately. To restore a prompt you dismissed with **Don’t ask again**, enable its checkbox and save. Disabling the discard warning lets closing a modified tab discard the draft without asking.
- **Keybinds** and **Editor** let you use account defaults or override individual choices for web or desktop. Pick a font from the suggestions or enter a family installed on your device.
- **Security** sets target certificate verification and separate defaults for reviewing sensitive values on import and export. Remote image rules stay in this browser or desktop profile.
- **My overrides** lists personal settings by workspace. Use **Inherit** to clear a TLS exception when you save settings. Personal variables and OAuth credentials have their own editors and save actions.
- **MCP** on Desktop manages access, agent registrations and activity. The toolbar displays the current mode and opens the category directly.

## App skins

Use the palette beside your profile to preview a skin. Filter by **Light** or **Dark**, then choose **Apply** to save it for your account across web and desktop. **Cancel**, Escape or a click outside the picker restores the saved skin. New accounts start with **TGAM Dark**. All 35 daisyUI palettes are available offline in the app bundle.

Editors follow the app skin by default. To keep a separate editor palette, choose a theme in **Settings → Editor**. Choose **Follow app** to match the app again.

## Core REST

Each person or organization runs an installation. Workspace membership grants
access to its shared definitions. Both roles can edit collection contents,
manage environments, reorder items, duplicate and delete requests and remove
empty folders. The owner also manages workspace details and can delete
collections and populated folders.

Use the collection tree to open requests. **New** starts a GET draft. Name it
and choose a collection or folder to save it. Each open tab keeps an independent
draft and the latest response. Save explicitly with **Save** or Ctrl/Cmd+S.
**Send** or Ctrl/Cmd+Enter executes the current draft. The footer shows
**Server** in a browser and **Desktop** in Tauri. This determines which
machine resolves DNS, connects to localhost, uses a VPN and verifies TLS.
Both clients require an online TGAM connection to prepare a request.

The editor supports GET, QUERY, POST, PUT, PATCH, DELETE, HEAD and OPTIONS.
QUERY can carry a body. Set Content-Type explicitly in Headers, including for
JSON and forms. The URL and Params table stay synchronized. Body modes are
None, JSON, plain text, XML and URL-encoded form. Formatting JSON is optional.
Invalid JSON can be saved and sent for debugging. Syntax warnings are
deferred until syntax highlighting and diagnostics are designed.

Use the layout buttons next to the environment selector to put the response
on the right or below the request. Drag the dividers to resize Collections,
the request and response, or the Server and Timeout area. A focused divider
supports arrow keys, Home and End. Double-click or press Enter to reset it.
The browser remembers each user's layout across workspaces, with separate
proportions for each orientation. Narrow editors temporarily stack the panes.

Shared settings apply at send time. Use personal overrides for credentials
and check the destination and inherited settings before sending. The
[browser walkthrough](rest-qa.md) includes examples and expected results.

## Environments for each API

Use **New environment** on a collection or folder to define a local set of variables. **Manage environments** lets you select one for that scope or open a definition. Each collection or folder with local definitions has a collapsible **Environments** node above its requests. Workspace environments appear above the collections. The node shows the active choice even when collapsed.

Click an environment to open its editor without changing the active environment. Double-click, press Enter or choose **Use** to activate it for that scope. The checkmark shows which environment is active. The toolbar shows the environment name. Hover for the full path or open the list to see choices grouped by source.

Right-click a collection, folder, request, example or environment to open its **···** menu. Press Escape to dismiss it. Use **Move to** or drag an environment onto a folder to keep its identity and personal values. **Duplicate to** copies the definition with its current visibility and leaves personal overrides behind.

A folder with local environments starts with **No environment**. Choose one of its own environments or one from an ancestor, including the workspace. Only one environment contributes values. A nested folder without environments follows the nearest ancestor's selection. Changing the request toolbar selector updates that ancestor. To override just the nested folder, use its **Manage environments** action. Choose **Inherit** there to follow the ancestor again.

For example, set **Orders** to **Development** and **Billing** to **Staging** in the same collection. Open **Orders / Authentication / Login**, then **Billing / Invoice**. The selector follows the request. Selections sync across browsers and desktop sessions for your account. Your teammates choose independently. A deleted selection becomes **No environment**.

### Secure variables

Select the shield beside a value and **Save**. Reference the variable as usual, for example `Bearer {{apiToken}}`. The shield protects the value at rest in the backend Vault. It leaves the key, type, description and existing scope unchanged. Workspace members can reveal and replace shared values. Use **My override** for a value only you should use.

The eye reveals the value until you hide it or leave the editor. An empty value is valid. Clearing the value and saving stores an empty string. Turning off the shield keeps the value and returns shared storage to plaintext when you save. Re-enable the confirmation in **Settings → Warnings**. Personal environments and overrides always use encrypted storage.

Type `{{` in a template or script to select a variable. The scope label identifies Secure values without displaying them. `{{apiToken}}` follows normal lookup. Choose `{{vault:apiToken}}` when the definition must be Secure. A regular variable can contain a Vault reference. A missing, disabled or unmapped Vault definition stops preparation. Define request-specific variables on the request’s **Variables** tab. During Send, the selected environment takes priority over request variables, then folders from nearest to outermost, collection and workspace.

Select a literal in a template and choose **Move to Vault**. Enter a new key and pick a destination. The current item keeps both edits in its draft. Choosing another scope saves the definition there immediately. Save the edited request to keep the reference. Earlier copies in examples or scripts are independent.

**Account → Settings → Destinations** manages familiar origins. Select a workspace and save a named list, one origin per line. Members share these lists. Saving an edit updates every link immediately. In collection or folder settings choose **Destinations**. On a Secure variable use the globe beside its value.

- **Inherit** uses the nearest configured parent of the outgoing request. A variable can therefore follow different lists in different collections. With no list there is no unfamiliar-origin warning.
- Select a workspace list by name, choose **Custom** to edit origins directly or **Off** to ignore the parent list. Existing OAuth lists appear as Custom or Off. An origin includes scheme, host and effective port.
- TGAM checks the resolved request after pre-request scripts and again for a retry. **Send once** covers this attempt. **Remember for me** remembers the affected credentials and origin for your account in this workspace. **Cancel** stops this send. Use **Reset my remembered destinations** in Settings to clear your choices. TLS, expired token, file, server and MCP checks still apply. TGAM follows same-origin redirects by default. See [transport and forwarding controls](security-controls.md).

**Reflected values.** Response previews and traces mask recognizable Secure values by default. Reveal an echo for this response or change the default under **Settings → Security**. Original script output and retention of original responses in Desktop history have separate switches. Display settings do not change interactive post-response input. Full downloads and MCP’s **Original content** can include echoed credentials. OAuth tokens have separate display controls.

Saving an unmasked response in a shared example exposes it to workspace members. Check the selected protected output and [role permissions](security-controls.md#workspace-defaults) before exporting. A published example can reach anyone with the documentation. See [Variables and Vault references](interchange.md#variables-and-vault-references).

Interactive script access to shared Secure values depends on workspace permissions. By default TGAM masks matching text in script reports and checks for direct copies into ordinary shared variables. Scripts, targets and proxies can transform, split or encode values in ways matching cannot detect. Review scripts and destinations before using real credentials. Earlier logs, exported files and backups can contain copies. Use an encrypted installation backup or administrator workspace transfer for recovery.

### Personal overrides

Type a private value in **My override** on the **Variables** tab of a workspace, root API, folder or environment and choose **Save**. On an environment, the override applies to that environment. Elsewhere, **Personal overrides** shows the selected environment or **All environments** if none is active. That destination stays fixed until you save or clear your pending overrides. Overrides apply to the same key across the workspace within that scope.

A masked placeholder means you have a saved value. **Inherited** means your value for **All environments** applies until you set a more specific one. Clearing typed text cancels a pending replacement. To remove a saved override, open **Personal overrides** and choose **Delete**.

The definition and any private edits save together. Editing only a private value leaves the shared revision unchanged. Unsaved private values stay in memory and are excluded from recovery snapshots.

Use **Personal overrides** to manage other keys. Choose a known variable or select **Other name…** to supply a key used only in a template. **Save override** or **Replace value** saves your private choice independently of the shared definition. **Cancel** closes the editor without saving.

### Personal environments

In **New environment**, choose **Personal · Only me** for an account-only definition or **Shared** for the workspace. A key identifies a personal environment and a group identifies a shared one. The two can have the same name. **Duplicate as personal** starts a private copy of a shared environment. Your choices and saved definitions follow your account across devices.

Use **Publish to workspace** to create a new shared environment. Choose the name, destination and values to include. All keys are copied, with unchecked values blank. Descriptions, personal overrides and OAuth grants are excluded. **Keep personal environment** starts checked. Clearing it deletes the original and its associated overrides and grants only if publication succeeds.

Moving or renaming a folder preserves its personal environments. If the folder or collection is deleted, **Unassigned Environments** appears above the collections. Select individual entries or a whole previous location. Choose a destination and click **Reassign** to move them. They stay personal and inactive. Use **Undo** to reverse the last reassignment.

To discard entries without choosing a destination, click **Delete selected…**, review the names and previous locations, then confirm **Delete permanently**. This also deletes their values, overrides and saved grants. Unassigned entries cannot be used in requests. Losing membership hides personal definitions until membership returns.

Shared exports and imports never contain personal definitions. The script runtime treats their variables like personal overrides. Templates can use them at send time, but shared scripts cannot read the values directly or edit the personal environment. Always check the destination and shared scripts before sending sensitive data.

## Safe scripting

Choose **Scripts** in **Workspace variables**, a collection, a folder or a
request. Inspect the inherited sources before sending. Each phase runs from
the workspace down to the request. Shared code runs as part of an intentional
Send, including subsequent edits by collaborators. Use **Send without scripts**
to bypass it once. The workspace is a trust boundary. Use personal credential
references and review destinations before sending with real access.

The pre-request phase can modify the outgoing request for one Send. The
post-response phase can inspect a response or transport error, record named
tests and extract values. Scripts receive the original target response within the preview limit even
when the displayed copy masks credentials. They can classify a request as
successful or failed independently of its HTTP status and explicitly retry
the same request once with updated variables. Session values stay in the workspace tab for the
selected environment. Changes to shared variables are visible to collaborators.
Read the library in [English](scripting-en-US.md),
[Português do Brasil](scripting-pt-BR.md) or [日本語](scripting-ja-JP.md) and try the [local examples](scripting-qa.md).

## OAuth for target APIs

Open **Authorization** on a collection, folder or request and choose
**OAuth 2.0**. Create or select a named workspace configuration. Saving
the configuration updates it for everyone. Save the containing item to
share its selection. Inherited requests show the source and let you manage
your own token. Set **No Auth** to stop inheriting authorization.

Choose authorization code with PKCE for interactive sign-in, device authorization
for a code entered on another page, or client credentials for a service.
Set the client ID and authentication method for each execution location you
use. Client credentials requires Basic or form authentication. Public clients
use **none**. Use Advanced settings for a fixed desktop callback port,
an expected issuer, a separate desktop consent URL, revocation, resources,
extra parameters such as audience, and token headers. Register the exact
displayed callback with your provider. Desktop automatic ports need provider
support for variable loopback ports. If the provider returns an issuer,
configure its exact value.

Everything in the configuration, including headers and parameter values, is
shared. Use **Personal credentials** for private secrets. For a shared default, reference a secure variable under **Credential variables**. Explicit personal OAuth credentials take precedence over personal overrides of secure variables, followed by the shared default. Verify the
resolved endpoints there. Changing the effective provider settings requires
a new review. Each environment, including no selection, has separate credentials.
The same configuration can serve many requests. If they resolve different
provider settings, use separate configurations or environments to keep both
authorizations.

**Get token** starts authorization without sending your request. Complete
consent in a separate browser page. If the popup is blocked, use **Open
authorization page**. The original editor receives the result. Use **Details**
to inspect the token, **Refresh** to renew it, or **Replace token** to
authorize again. **Remove** forgets the local grant. **Revoke** contacts
the provider and removes the grant on success. Sign-out does not revoke
provider grants. See the [OAuth walkthrough](oauth-qa.md).

## Desktop workflow

Use the server menu to connect to another installation in the current or a
new window. Use the workspace picker to open a tab or choose **Open in new
tab** on a collection. Each workspace tab owns its editor tabs,
drafts, in-flight requests and results. Saved changes still propagate to peers.
Local history is encrypted and scoped to this installation and account. An
interrupted session can offer draft recovery. Preserving unsaved edits on a
normal exit is opt-in. See [desktop behavior and checks](desktop-qa.md).

## Interchange and Documentation

Use [Native JSON](interchange.md) for shared TGAM work. Review imports before
applying them. Keep internal Markdown separate from published OpenAPI and
Swagger UI documentation.

Use the green Swagger UI icon beside an API in Collections or **Preview Swagger UI**
on an API, folder or request. Each API reuses one preview tab. Opening it from
an included request expands that operation. **Draft** includes unsaved changes
from this workspace tab. **Saved** reads the shared version. Reopen the preview
to refresh it. Review images before displaying them and confirm each **Try it out**
request before sending it.

Choose **Set up** on an API or folder to prepare Swagger UI for several
requests at once. You can also start setup from a blocked preview. Select
requests, choose which parts to update, then review the proposed changes
by request. **Apply to drafts** lets you preview the result before saving.

In **Swagger UI → Operations**, selecting or clearing a folder affects its
whole branch. Including a request also includes its parents. Open a row to
edit the individual settings. **Save all** saves the current item, descendants
with publication-only edits and parents changed only to enable inclusion,
one at a time.
If a save fails, earlier saves remain in place. Other request edits stay in
their own tabs. Export and ZIP review use saved versions.

Configure servers, security schemes and requirements, parameters, schemas,
request bodies and responses in their respective categories. Use **OpenAPI JSON**
for advanced definitions. Choose which sides of each example to publish in
**Examples** and check whether they use original values or a public copy.

## Advanced Editing

Use Visual for supported Markdown, Markdown for direct source control and Preview for reading. Switching views never saves. Docs and public descriptions remain separate. Check image approvals, audience and publication choices on the saved revision. Use the paragraph button to expand short descriptions.

Source editors support highlighting, search and replace, line navigation, folding, indentation, completion and optional pairing. Plain text has no language coloring. Use the editor menu for commands, including deliberate formatting. Diagnostics are advisory. Ctrl+S saves and Ctrl+Enter sends the current draft where supported. Change editor and key preferences in Settings.

A JSON request can strip line and block comments on a temporary execution copy. This starts enabled for new JSON bodies. Existing requests without the flag retain literal behavior. Explicitly choose whether to send an unfinished block literally. Preserve intentionally malformed inputs and use the original download when a response is truncated.

Try the [Advanced Editing Lab](editing-qa.md) on both clients.

## Longer-term scope

- Workspaces grouping collections, environments, documentation, and automation.
- REST and SOAP request execution.
- Automation plans supporting chained and conditional execution and, later,
  isolated stress execution.
- A possible visual API editor, subject to later design.
- Collaborative updates through a shared backend, as close to real time as is
  practical.

## Explicit non-goals unless later accepted

- Public registration, billing, or public multi-tenancy.
- Browser traffic interception or a browser extension.
- Mock servers, monitoring, or every protocol supported by another API client.
- A plugin marketplace.
- Offline collaborative synchronization.
- High availability or horizontal scaling.
- Features inherited merely because Postman or Requestly implements them.

## Files and binary data

In **Body → Multipart**, add rows in transmission order. Names can repeat.
An enabled blank row is intentional. Disable a row to leave it out. Drag
rows or use the move controls. Duplicate a part to copy its settings and
select a new file for it. Picking several files adds separate slots.

Part details control the filename, media type, additional headers and
descriptions. Automatic sends no type for text and application/octet-stream
for files. A custom empty filename differs from omitting the parameter.
Override generated headers to test a missing disposition or repeated headers.
Use the selectedFilename placeholder inside double braces in a custom file
disposition to insert the escaped basename. Line breaks and NUL in headers
or boundaries stop preparation. Use a Binary file to supply arbitrary framing.

An explicit Content-Type in Headers wins over automatic generation. A valid
declared multipart boundary controls automatic framing. A custom boundary
controls framing even when it conflicts with that header. Choose Omit to
suppress the header entirely. Check **Sent request** for the prepared
headers, framing, sizes, warnings and redirect or retry attempts. The view
is bounded and masks credentials. The Payload Lab shows what the target read.

**Binary → File** streams one local file. **Hex** stores literal pairs of
hex digits with optional whitespace. Inline hex, text, custom filenames,
descriptions and examples become shared data on Save. Treat these as public
to workspace members. Missing enabled files block Send. Saving works with
empty slots. A zero-byte file is a valid selection.

Browser choices last for the request tab. Desktop can remember choices
locally when secure storage is available. A new machine, another user, a
copy or a conflicting revision can need a fresh selection. The file menu
has a preview, a next-Send override and Forget file. Check changed files
before accepting an update. Reselect missing or unreadable files. Review
the final destination after scripts run. Trust applies to that binding and
origin. A replacement or different origin can prompt again.

**Body** detects likely binary content. **Raw** shows UTF-8 text and **Hex**
shows the first 12 KiB. Download saves the complete original response, even
for an HTTP error. A masked display can hide data that remains in a download.
Treat downloaded files as untrusted. An incomplete response has no download.
Save any needed bytes before sending again, closing the tab or signing out.

## Local agent integration

[Desktop MCP](mcp.md) supports assisted API development against the
signed-in user's workspaces. Agents can inspect saved definitions and
unsaved drafts, try temporary variants, diagnose failing scripts and
preview coherent edits to collections, tests and Markdown. All local hosts
share one configurable policy. Desktop remains responsible for approval,
target networking, sensitive values and local attachments. The user can
disable access at any time. The integration consumes canonical Markdown
independently of the editor used to author it.
