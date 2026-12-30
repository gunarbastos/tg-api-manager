# Interchange and API documentation

Use **Import** beside Collections or Library. Selecting or dropping files or
choosing a folder starts analysis immediately. For text, expand **Paste JSON or
YAML**, paste the document and click **Analyze**. Use **Import options** to
configure analysis or enable **Review sensitive values**. Both sections start
collapsed.

Use **Export** or **Import history** beside **Import** in the sidebar.
An item's **···** menu also lets you import into it, export a branch or
preview a collection.

## Reviewing an export

1. Choose a format and set **Options**, including **Review sensitive values**
   if needed. Select items in the tree on the right. A collection or folder
   checkbox toggles its whole branch, including scoped environments. A dash
   marks a partial selection. Search narrows the view and keeps the selection.
   Export uses saved versions. Save any drafts you want to include first.
2. Choose **Review export**. **Included items** shows the outgoing hierarchy,
   including required parents and dependencies. **Warnings** lists format
   limitations and skipped items. Review any flagged **Sensitive values** and
   approve any required **Images**. **Output** shows the generated JSON or
   YAML with your decisions applied. Use **Back** to revise the selection.

Choose **Export file** to name the file in the system save dialog. Canceling
the picker returns to review. Browsers without a save picker use their
standard download behavior with a suggested filename.

### Exporting scripts

When exporting a Postman or Requestly collection, **Options → Translate scripts** starts off. TGAM remembers your choice separately for each workspace, collection and destination on your account. A dash indicates different choices across selected collections. Click to set all of them. You can dismiss the short explanation and restore it in Settings under warnings.

With translation off, each enabled script travels as written, including comments and TGAM API calls. A vendor may fail on those calls. With translation on, TGAM translates the saved script even when the request originally came from the destination. **Exclude → Scripts** removes scripts from the file.

Under **Review export → Scripts**, compare the saved script and outgoing copy. Search by item or phase, filter by activation or warnings and use **Apply to matches** for a bulk change. Choose **Translate**, **As written**, **Comment out** or **Omit** for a single source. You can edit the outgoing code. **Reset** restores the Options choice. Check **Output** for the final file, including comments on disabled Requestly scripts and inherited code copied into requests. Export edits last for this review only. Going back to selection or changing sensitive value decisions resets them. **Export file** needs no script acknowledgements.

## Reviewing an import

The searchable list opens on **Needs review** when any items require a
decision. Otherwise it shows **All items**. Select an item to see its details
and actions. If two collections share a name, change one and click **Save
name**. The preview advances to the next blocked item and returns to **All
items** when the last issue is resolved. The footer counts affected items
once, including those with unsaved drafts.

TGAM combines the URL and separate **qryParams**. When a parameter repeats
the URL's encoded value, TGAM preserves its spelling in the URL. When values
disagree, choose **Use URL** or **Use qryParams** on the affected request.

The warning icon marks items with script conversion issues. Filter by
**Script warnings** to inspect the phase, expression and explanation on each
item. Script warnings do not block import. **References** lists remote files
for individual approval. **Import log** keeps the full conversion log.

Use **Change source** to return to the source controls. **Apply** inside
**Import options** refreshes the last analyzed files or pasted text and keeps
compatible decisions. Before analysis it saves options for the next input.
**Back to review** returns without analyzing new input.

**Apply import** becomes available when there is work to apply and the count
reaches zero. New items apply directly. Updates to existing items and deletions
ask for confirmation. **Cancel** leaves the workspace untouched.

## Format choices

| Files                   | Read                    | Write                       | What to expect                                                                                                                                                                       |
| ----------------------- | ----------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| TGAM Native JSON        | 1.0 through 1.3         | 1.3                         | Shared definitions, order, scripts, references, documentation and example choices. Enabled and disabled scripts retain their states.                                                 |
| Postman Collection JSON | 2.0, 2.1                | 2.1                         | One collection per output file. Check OAuth, script APIs, inherited headers, URL spelling and path variables. QUERY survives the file. Check execution in the receiving application. |
| Requestly JSON          | 1.0.0 and 1.1.0         | 1.0.0 and 1.1.0             | Collections, environments and globals. QUERY travels with a compatibility warning. 1.1 includes HTTP examples.                                                                       |
| Environment JSON        | Postman and Requestly   | Postman and Requestly       | Select one environment for Postman. Check types and missing values. Personal overrides are optional.                                                                                 |
| OpenAPI JSON or YAML    | 3.0, 3.1, 3.2           | 3.1.0, **3.2.0** by default | Describes published operations. Use 3.2 for QUERY.                                                                                                                                   |
| Swagger JSON or YAML    | 2.0                     | —                           | Best effort conversion of paths, body parameters, responses and definitions. Review security schemes and media.                                                                      |
| WSDL                    | 1.1, SOAP subset of 2.0 | 1.1 document/literal        | SOAP collection, port folders, operations and inline message schemas. See [WSDL Web](soap-qa.md#publish-wsdl-web).                                                                   |
| WSDL Web                | —                       | Static ZIP                  | Extract the files and open index.html. Import service.wsdl to reuse the published contract.                                                                                          |
| Swagger UI              | —                       | Static ZIP                  | Reviewed OpenAPI 3.2, embedded data, renderer, notices and instructions. Extract all files and open index.html.                                                                      |

The [OpenAPI specification](https://spec.openapis.org/oas/v3.2.0.html)
defines an API description, including the query operation. A collection can
have several executable examples for one method and path. Publishing both
as separate operations would collide. Publish one operation and attach
examples. Documentation omits execution details such as disabled headers,
script retries, variable precedence and exact duplicate query row ordering.
The [Postman 2.1 schema](https://schema.postman.com/collection/json/v2.1.0/draft-07/collection.json)
describes collection files. [Requestly documents](https://docs.requestly.com/api-client/import-export)
JSON collection and environment import and export, plus import of Postman
and API descriptions. Requestly 1.1.0 bulk and environment imports use `meta.version` and
`parentId`. HTTP examples are attached to their request with publication off. Review reported losses, name conflicts and query differences.
Long descriptions move to internal Markdown. File selections remain unbound.
Review any [script conversion warnings](script-conversion.md). Shared
environment writes target the selected environment.
Choose **Requestly Collection 1.1.0** for typed HTTP bodies and examples. **Requestly Environment** retains the 1.0.0 layout. **Requestly 1.1.0 Environment** uses the newer envelope. Select the workspace row to export workspace variables separately as **Postman Globals** or **Requestly Globals**.

Choose **TGAM Native JSON** to resume work in TGAM. Every new file includes
`"format": "TGAM"` and `"version": "1.3"` at the top level. Import detects
versions 1.0 through 1.3 automatically. Re-exporting an older document writes
the current version. Saved defaults for older native versions switch to
**TGAM Native JSON** without changing other preferences.
IDs, revisions, generated defaults and formatting can differ after import.

## Environment ownership

Native 1.3 preserves collection and folder environments, including nested environments in a branch export. Repeat imports merge changes to the parent separately from variable edits. Review conflicting moves under **parent**. Personal selections and credentials stay private. Earlier Native versions support workspace environments only.

Requestly and Postman environments default to the imported collection. If all requests are under one top-level folder, that folder owns the environments. For separate environment files, select a destination. When several collections are possible, review the parent on each environment before applying. External exports warn when scope is lost.

To create a `baseUrl` environment per top-level OpenAPI server, enable **Create environments from OpenAPI servers** in **Import options** and click **Apply**. Review URL templates and select an environment before sending. With this option off, the first server remains a collection variable.

## Before applying an import

- Select only files you trust as input. Analysis runs in a disposable local
  worker. Limits are 1,000 UTF-8 files, 32 MiB per file, 128 MiB total,
  10,000 definitions, bounded YAML aliases and a 30 second worker deadline.
  Expanded data, request bodies, individual fields, reference graphs and
  folder depth have additional limits. A valid file can exceed these limits.
- A relative reference uses only selected files. Supply the containing
  directory when file layout matters. JSON Pointer references and recursive
  models are supported. A missing file produces a diagnostic. Review each
  requested HTTP(S) URL separately. Fetch once uses the server, Desktop or the
  paired Local Connector as indicated, without installation credentials or redirects.
  An approved URL can disclose its query string to the target. No automatic
  loading of files, remote examples or scripts takes place.
- By default OpenAPI uses the first server for the collection variable and the first
  request media type for execution. Check server variables, absent or relative
  URLs, alternative security requirements, media, parameter serialization and
  inherited settings. The adapter handles common REST shapes. It is not a
  full validator, code generator or lossless schema editor. Check warnings
  for unsupported operations. Callbacks, webhooks, advanced parameter
  encodings and vendor extensions require manual review.
- Single braces denote path parameters. Empty and unset differ. Encoding is
  on by default. Double braces are ordinary TGAM variables. Check unresolved
  names in the preview and provide personal overrides after import where
  appropriate. The normal variable lookup order still applies. For conflicting
  values, choose the URL or qryParams.
  Turn off Content-Type inference to test a missing header.
- Review file slots, form fields and conversion warnings before applying.
  Inspect the resulting body and authorization settings. Unsupported
  authorization can become **No Auth** and an unsupported body can become
  ordinary text. No source grants access to a local file.
- Scripts keep their activation state in the import dialog. A missing flag
  means enabled. Analysis never executes scripts. On Send, inherited scripts
  can run, redirect a request and change shared variables. The converter
  checks syntax and known TGAM members. See the [translation matrix](script-conversion.md)
  for supported patterns and gaps. Vendor exports use the current saved script. Turn on **Translate scripts** under **Export → Options** for conversion.
- **Review sensitive values** controls the separate scan for inline credentials. Keep, extract or clear individual occurrences or groups. Turning off review discards those choices. The **Variables** review remains available without this scan.
- Imported vendor OAuth credentials and supported cached tokens can become personal bindings. Including personal overrides in a later export can expose those values. TGAM-managed grants, installation credentials, sessions, TLS preferences, drafts and history stay outside the file. Check literals and captured examples separately.

## Repeat imports and collaboration

Choose a workspace, collection or folder. TGAM follows the collection and
folder names from that destination. Under a collection or folder, the incoming
collection becomes a folder. Within the resulting parent, a request matches
by external ID. Changing its name or URL does not break a match. Moving it
to a different path does. Matching never searches other folders for candidates.
If several requests match, skip the item or import a separate copy.

| Format              | Request ID                               | Merge                                                                                       |
| ------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------- |
| TGAM Native         | File item `id`                           | Enabled                                                                                     |
| Postman             | Item `id`, falling back to `_postman_id` | Enabled                                                                                     |
| Requestly           | Record `id`                              | Enabled                                                                                     |
| Swagger and OpenAPI | Operation `operationId`                  | Off by default. A generator may change or reuse an ID. Enable it in review for this import. |
| WSDL                | None                                     | Create new requests only                                                                    |

New records receive local UUIDs. TGAM stores one external ID with a format
prefix, for example `postman-abc-123` or `tgam-<file-id>` for a Native file
from another server. Local creations, copies and missing, null or blank IDs
use `tgam-<local-uuid>`. Reimporting an ID-less vendor request creates a new
candidate even if its name and contents are identical.

Review the current local and incoming values. Choose by field and variable
key. Each script, body and ordered list is one choice. You can also keep the
local item, replace it, import a copy or skip the input. Review descendants
separately. Items absent from the file stay untouched. A deleted request
can be imported again. TGAM keeps no previous version for comparison.

Exports use this instance’s IDs by default. **Use external IDs when exporting**
writes the portion after the first prefix separator and updates references
in the file. If IDs collide, use local IDs or narrow the selection. This
option applies to record IDs only. A configured public OpenAPI `operationId`
stays as configured.

On upgrade, TGAM removes import associations and comparison data. It recovers
external IDs from recognizable links where possible. Some old links used
generated IDs indistinguishable from vendor IDs. Review the first repeat
import. Previously visible originals remain available as read-only references.
They have no effect on execution or exported content. New imports save only
the resulting TGAM fields and the external ID.

Cancel leaves the workspace unchanged before apply. Applying a reviewed
plan uses one transaction. If a collaborator saves first, the preview
refreshes and clears affected choices. Recheck the result. Resolve affected
drafts first. Import history offers undo of the last import while the
workspace revision still matches. A later save, import or private setting
that would be lost can prevent undo. Undo cannot reverse a network request.

## Examples and publication

Create a request example or capture a response. Review it before saving.
Click an example under a request to edit it in an **Example** tab. Right-click
the example or use **···** to open its parent request. If the example includes
a request, **Open as draft** creates a separate runnable **Draft** tab. Saving
the draft creates a new request. Saving the example updates its parent request
revision. You can also edit examples from the parent’s **Examples** tab. Saving another
tab can cause the normal edit conflict. A captured request is the editor
definition, not a recording of injected credentials or the final wire bytes.

Use Docs for internal Markdown. Use Swagger UI on the collection, folders
and request to configure public text and inherited defaults. **Include** and
**Exclude** stay above the categories. Select **Include** at every level to
publish a request. Set public paths, servers, parameters, media and responses.
Only referenced models are emitted. Review server URLs, tag definitions,
security schemes and hand-authored JSON fragments as public content.

Use **Set up** on an API or folder to suggest public paths and parameters
from request templates. Review shows the destination of each change. Query
and path keys go to **Parameters**. JSON bodies and saved example responses
can create named definitions in **Schemas**. **Request body** and **Responses**
link to those definitions by media type and, for responses, status code.
A public response copy takes precedence over the original sample.

Run setup again to add fields or update just one area. Existing paths and
types require explicit selection to change. Missing fields are kept. Review
shared and inline schemas in their editors. Publishing new example values
requires opting in separately under **Examples**.

In **Examples**, choose a saved example from the list. Edit its method and
URL, Params, Body or Headers. The **Response** tab contains the status, reason,
body and headers. Use **Description** for the example’s Markdown. The **···**
menu contains actions for the selected example.

Choose **None**, **Full**, **Request Only** or **Response Only** in the
example’s **Swagger UI** selector or under **Swagger UI → Examples** on the
request. To change the published content separately, choose **Public copy**
on a request or response tab and customize that part. **Original** returns
to the example used by **Open as draft**. Published examples
supply media body values. They do not reproduce a complete HTTP exchange.

Preview uses a sandbox with direct networking disabled. Enable Try it out
only for intended operations. Review the proposed destination before
sending. The [Swagger UI settings](https://swagger.io/docs/open-source-tools/swagger-ui/usage/configuration/)
disable online validation and persistent authorization. In the ZIP the
recipient's browser contacts the configured target directly. Browser
restrictions, CORS and target authorization still apply. A static site
may work where a file origin is rejected. Publication controls curate the
document. API access control belongs on the target.

## Payload portability

Use TGAM Native JSON for repeated names, explicit framing, disabled parts,
inline hex, per-part headers and examples. Slot IDs survive
a native round trip.
Imports still use destination-scoped matching, version checks and conflict review.
Do not infer attachment identity from a matching name, ID or file path.
A saved revision changed by another client requires fresh file selection.

TGAM tests cover importing its own Postman 2.1 and Requestly output
for simple repeated text and file fields. These are adapter tests. Actual
vendor execution has not been verified. Postman can also represent a file
body with an unbound source. Requestly export keeps QUERY with a warning and refuses raw binary.
Advanced headers and custom filenames can require Native. Vendor source
paths in supported file references are reduced to basenames or cleared.
Legacy raw text can still contain paths or private data. Review it before sharing.

OpenAPI describes shapes. TGAM emits an ordered array with prefixEncoding
for repeated multipart keys in 3.2. In 3.1 repeated properties become
arrays, losing interleaving. Review 3.1 encodings, especially for mixed
types under one name. File sources are placeholders. A captured binary
or truncated response starts with its size and no body. Enter reviewed
hex explicitly to share a sample (up to 8192 characters). Published binary
metadata uses the x-tgam-sample extension.

For simple POST, PUT and PATCH file operations, Try it out requires fresh
selections. The embedded bridge allows 1 MiB including multipart framing.
It uses the selected client's transport after confirmation. The static ZIP
uses the recipient's browser. Complex encodings, duplicate keys, explicit
body fragments and binary QUERY remain documentation-only in this view.
Use the TGAM editor to send those requests. Never use Try it out to
validate exact multipart framing.

## Advanced editing and publication

TGAM Native JSON carries the original Markdown, assets and per-request JSON comment preference, including examples. For external formats review **Source** or **Effective**. Effective removes enabled JSON comments from the outgoing copy before conversion. A literal body can contain disabled values or secrets. OpenAPI JSON examples must parse and retain their token spelling. Duplicate keys or a lossy number conversion require a reviewed alternative. No export changes a saved request.

Keep the internal and public fields independent. Use **More → Copy from** for an explicit, reviewed replacement. Images attached to an item are available to workspace members. Internal denotes audience, not an access control boundary. A full Native backup can contain unused or internal attachments. Public output follows the selected publication fields. Review each referenced managed image before preview or export. Data images embedded in public Markdown also require review. SVG is unsupported. Remote images are never fetched for an export.

Standalone OpenAPI retains relative image links. Select **ZIP with managed images** to package the JSON or YAML and referenced files. The Swagger UI ZIP additionally includes the renderer, licenses and an offline copy for rendering. Third-party renderers may filter images or have different relative URL rules. Extract the ZIP before use. Try it out still requires a reachable target and its original authorization and browser permissions.

## Review Swagger UI documentation

For an included request, select the warning or error count beside **Preview Swagger UI** from any request pane. In the Swagger UI preview, the count beside **Configure** covers the whole API. Both open **Documentation review** over the current view. Press Escape or click outside to close it. If only suggestions or dismissed issues remain, use **Suggestions** or **Documentation review**. The setup wizard and export review show findings inline.

After a short pause the editor checks the draft and inherited definitions. A shared problem shows its source and affected requests. Errors prevent publication until resolved. Warnings describe potential feature loss. Suggestions and consistency checks stay collapsed. You can save incomplete drafts.

Choose **Dismiss** on a warning or suggestion to hide it for your account across web and desktop. **Show dismissed issues** lets you restore it. A finding that only exists in an unsaved draft stays local until you save. Fixing a problem in saved data clears the dismissal for everyone who dismissed it. Discarding a draft leaves the saved dismissal alone.

When reviewing a Swagger UI ZIP or OpenAPI export, click the yellow triangle beside a request in **Included items** to see its warnings. **Filter by request** lets you switch requests. Choose **All requests** to see shared issues, skipped items and export-wide notices together. A shared warning counts once in the total and appears on each affected request. Filtering leaves the export selection unchanged.

In export review, resolve conflicting operations by correcting the public path or explicitly omitting a request. Changes stay in the export unless you choose **Apply to drafts** or **Save to documentation**. Check the affected requests before changing shared settings. Deleting an obsolete request opens the normal deletion workflow. It removes the TGAM definition only. The consistency review can copy a path or add missing query parameter names in either direction after review. Check the destination before sending. No comparison contacts the API or changes its implementation.

Checks include path collisions, missing parameters, security schemes and requirements, media types, response keys, references, selected version differences and OpenAPI 3.1 and 3.2 schema dialects. TGAM generates missing path parameters as required strings and can retain unresolved local references with warnings. External references stay blocked. A successful export does not certify conformance, verify a live server, validate every example against its model or guarantee identical behavior in other renderers.

## Variables and Vault references

Open **Variables** during import, even with a collection alone. TGAM retains collection, folder and request declarations. Review remaining names by use, including direct script writes with a literal key. Dynamic keys and unsupported vendor Vault calls need manual review.

- **Create or update Model** defaults on. This environment belongs to the imported collection root. It starts with empty values for missing references and imported environment keys. A Secure declaration in any source environment suggests Secure in Model. Duplicate Model for each user or target and select the environment to use. Repeat imports preserve existing Model values and add new names. Duplicates evolve independently.
- Choose the collection, folder, request or environment where a name belongs. When merging, review environments attached to the target collection. **Different storage** flags an existing classification that differs from the suggestion.
- Ordinary `{{key}}` uses normal lookup. `{{vault:key}}` requires a Secure variable. Both forms initially share one key. Rename the Vault key to separate them, select a particular Secure definition to pin its identity, or choose **Leave unresolved**. An unresolved `{{vault?:key}}` stops Send. A pinned definition must be available when sending. Files cannot grant access to private definitions.
- Imported secret declarations and supported Postman local and shared Vault sources default to Secure. Reveal an incoming value, edit it, clear it or switch the declaration to regular storage. Empty Secure values are valid. When Secure definitions collide, compare both values. **Keep existing** is the default.
- Native personal overrides import into your account by default. Existing overrides win unless you select the incoming value or clear it. Disable **Import personal overrides** to skip them. Only the importer can undo a batch with personal changes.

### Export choices

Secure declarations and references travel without their values by default. **Include Secure values** is available to the workspace owner and roles with the shared Secure export grant. Private environment values remain available only to their owner. Files with values contain readable credentials. **Include my personal overrides** is independent. Native keeps those rows separate. Vendor environment exports apply them to the exported values.

Native includes Model by default. Vendor exports omit it by default. TGAM preserves ordinary references where the target format allows. Pinned references travel as portable names. Vendor Vault services and permissions do not transfer. Native destination list IDs refer to the source workspace. Select a local list when transferring across workspaces.
