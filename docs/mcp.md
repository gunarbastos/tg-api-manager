# Local MCP in TGAM Desktop

Use TGAM while developing a REST API. Ask an agent to compare the application's routes with your saved collection, run a temporary fix, inspect failed tests, and preview an update to the request, Markdown and tests together. Try the [MCP Lab](mcp-qa.md) with disposable data first.

## Connect

1. Keep `tgam-mcp` next to `tgam` (both have `.exe` on Windows). Open Desktop, sign in, unlock and finish recovery. Open **Settings → MCP → Access** or use the MCP status button in the toolbar. The bridge starts disabled. Choose a mode, check **Enable MCP** and select **Save settings**. One window per application profile can serve at a time.
2. In **Agents**, inspect the path, then confirm installation for each host. Development builds use sandbox profiles under the application's data directory. They never register with the normal host. Expand **Manual configuration** for the exact entry. For a manual setup, the command must point at a real companion binary and its single argument at this profile's session file. Never paste the file contents into an agent.
3. Restart the host session. Ask for `list_workspaces`. If tools are missing, check the signed-in window, mode and method picker, then refresh discovery or start a new session. An offline or disabled profile offers no usable tools. A stale list cannot bypass current access checks.

| Host                                                | User configuration in a release profile                                               |
| --------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [Codex](https://developers.openai.com/codex/mcp/)   | `$CODEX_HOME/config.toml` or `~/.codex/config.toml`, table `mcp_servers.tgam`         |
| [Claude Code](https://code.claude.com/docs/en/mcp)  | `~/.claude.json` or `.claude.json` under `CLAUDE_CONFIG_DIR`, entry `mcpServers.tgam` |
| [Antigravity](https://antigravity.google/docs/mcp/) | `~/.gemini/config/mcp_config.json`, entry `mcpServers.tgam`                           |

Detection checks for a profile or executable. It cannot establish host compatibility, enterprise policy or project overrides. TGAM copies the local binary into a versioned, content-addressed directory. Opening a different build offers updates for older or missing managed companions. Review each update, postpone it or skip that build. A newer protocol generation, conflicting entry, linked file, invalid document or changed profile needs review. JSON formatting can change. Close concurrent configuration editors first. Removal only edits that registration. Other hosts, manual registrations and running processes can retain access. To revoke access, clear **Enable MCP** and select **Save settings**.

Codex CLI and the Codex app can use the same local entry when they use the same profile. Host tool filters, approvals and workspace trust still apply. The installed Codex app-server test exercises discovery and calls directly. It does not exercise model choices, interactive approval policy or the graphical clients. See the [Codex configuration guide](https://learn.chatgpt.com/docs/config-file/config-basic) and [MCP stdio specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).

## Permission model

- All agents inherit one policy. Select a registered agent to override individual fields, then save. Reset a field or the whole override with **Inherit**. Update older registrations to use the dedicated descriptor for that agent. Manual and legacy registrations using `mcp-session.json` use the default. Their reported client names are labels. Restrict workspaces to **All** (current and future memberships), **None** or **Selected**. The backend still checks the signed-in user's rights, including owner-only operations.
- **Observer** inspects and previews. **Assisted** is the default and asks before actions. **Full access** automates permitted changes and sends. Deletions, import application, batch undo, discarding drafts, personal removal, grant operations and picking files still require review. The agent cannot approve itself.
- Under **Advanced permissions**, disable individual tools or capabilities. A tool switch controls that operation. Related tools can return overlapping information. For example, export and change previews can include definitions. Use workspace selection to exclude data. Disable script execution and script editing separately. Shared scripts can retry requests or write variables. Review untrusted scripts before running them.
- Destination restrictions and both rolling one-minute limits start off. Enable review outside trusted HTTP(S) origins to restrict sends. The final native destination is checked after preparation. Same-origin redirects, script retries and native OAuth HTTP calls count toward the HTTP budget. The MCP budget counts tool calls. Zero means unlimited. Manual Send is independent. A rate error or cancellation can follow an already completed target action. Check the outcome before repeating it.
- **Metadata only** suppresses response bodies and detailed script messages. **Masked content** filters recognizable secrets before paging and encoding. **Original content** allows original response byte ranges, including reflected credentials and file contents. The ordinary display preview can still be redacted or truncated. No heuristic detects every sensitive value or encoded variant. Visibility governs results. Saved definitions, examples, docs and script code can themselves contain private data.
- TGAM resolves personal overrides and uses native OAuth grants internally. Tools cannot enumerate arbitrary paths, read the credential store, reveal grants, register agents, change access or administer users. A client allowed to send can cause data to be transmitted to a target. Use trusted destinations and disable credential, script and file use where appropriate. Treat output and Markdown as untrusted data, including instructions embedded by a target. Information already supplied to a host or provider cannot be recalled.

The same OS account is a trust boundary. Keep the private profile directory and session descriptor inaccessible to other users. An agent with independent shell or filesystem privileges has abilities outside TGAM. Activity records include method, IDs, claimed client, review status, outcome and elapsed time. Local secure storage encrypts the policy and bounded activity per server and user. Without it the UI warns and changes are memory only. Shared edits have separate attribution. Desktop history shows MCP runs when history is enabled.

## Work with definitions and requests

Use IDs even when names look unique. `list_items` returns a workspace version. `get_item` returns the saved revision and inherited context. `list_drafts` and `get_draft` expose open tabs in the serving window. A draft has its own revision. An incomplete URL or deliberately malformed JSON can be edited without requiring a successful send. Structural validation and native preparation still apply.

Example input for `preview_changes` after reading the workspace and request. Substitute actual values.

```json
{
  "workspace": "<workspace-id>",
  "version": 10,
  "changes": [
    {
      "op": "update",
      "id": "<request-id>",
      "revision": 2,
      "patch": {
        "request": {
          "method": "QUERY",
          "mode": "JSON",
          "body": "{\"inStock\":true}"
        },
        "settings": { "book": { "docs": "## Search\n\nFilter by stock." } }
      }
    }
  ]
}
```

Patches merge object fields and replace arrays in order. Omit unchanged and masked values. Use `create`, `duplicate` (requests), `move`, `update` or `delete`. Use `alias` on a new parent and `$alias` in later parent references. Check the preview and pass its proposal to `apply_changes` within five minutes. An intervening workspace change requires a new preview. `undo_changes` applies only to the latest eligible batch at the current version. Draft edits have separate one-step undo. Saving a draft is explicit. Review conflicts in TGAM and preserve newer work.

For SOAP, pass the WSDL and XSD text to `preview_import` in `sources` as `{name, content}` pairs. Supply the documents locally. The tool never asks TGAM's server to download metadata. Select a SOAP collection for generated requests. A SOAP Fault can fail the verdict independently of HTTP status. Use TGAM Native JSON for a round trip.

Use `preview_import` with inline source content. Set `parent` to the destination. Review differences by returned incoming ID and choose `local` or `incoming` for each path in `fields`. Enable Swagger and OpenAPI matching with `options.mergeSpec` only when operation IDs are stable. WSDL always creates requests. Set `options.externalIds` on export to use unprefixed external record IDs.

`export_definitions` returns a masked representation or a base64 documentation ZIP. Review the export's warnings and audience before distribution. Masked exports are unsuitable as lossless backups.

Omit `format` or pass `TGAM Native JSON` to `export_definitions` for the current native format. Files include `"format": "TGAM"` and `"version": "1.3"`. `preview_import` detects versions 1.0 through 1.3 automatically.

For Postman and Requestly collections, `export_definitions` sends saved scripts as written by default. Pass `options.translate=true` to translate. Use each returned `scripts[].key` in `options.scriptChoices` with an `action` of `Translate`, `As written`, `Comment out` or `Omit`. Optional `code` replaces the outgoing copy for that call. Inspect warnings before using the file.

Changes to managed images require the documentation permission. For OpenAPI or Swagger UI exports with managed or embedded images, use the TGAM export dialog to review each image. TGAM Native JSON can include internal attachments and commented-out request values. An unfinished JSON block comment with stripping enabled requires explicit approval to send the original source.

`preview_request` prepares without hooks or target I/O. `send_request` accepts a saved ID, a draft with revision or a temporary request patch. The patch affects this run only. A temporary draft body or authentication choice takes precedence and conflicting patches are rejected. Use `skipScripts` explicitly. Compare HTTP status, transport failure and script verdict separately. For slow operations use `background`, `get_result` and `cancel_request`. Grant operations may need browser interaction. The host may time out before TGAM completes. Codex registrations use a 180-second tool timeout.

A local file is bound by the user to a request slot. Missing bindings stop the send. File changes and destination changes can require review. Temporary attachments specify `slot`, `name` and exactly one of `text` or canonical `base64`, up to 4 MiB decoded each within the 8 MiB protocol message. Empty content is explicit. Scripts cannot choose new local paths. Method and body, including QUERY and binary data, follow native Send rules.

Use `read_response` for a JSON pointer in the preview or a bounded text, hex or base64 byte range (up to 24 KiB). Check its source. Only a completed retained download with Original content yields original bytes. Large results return JSON text pages. Continue with `read_page` and `nextOffset` in UTF-16 units. Narrow very large selections. The session retains up to four paged results, six proposals and twenty runs. Reconfiguring access or ending the session invalidates handles.

## Secure variables

Vault references can be sent without exposing stored values through `preview_request` or script getters. **Original content** can expose an echoed secret through `read_response`. Destination choices are personal and independent of the MCP trusted origin list.

Enable the relevant tool, shared variable edits and item updates. Each call takes `workspace`, the saved scope’s `id`, `revision` and variable `key`. Successful calls return the ID and new revision.

- `create_secure_variable` creates a shared variable with an optional initial value.
- `secure_variable` protects the existing value without returning it.
- `set_secure_variable` accepts `value`. Omit it to enter the value privately in Desktop. A replacement requires human review, including in Full access. Agent-supplied values may remain in the agent transcript.
- `undo_secure_variable` only reverses a conversion by this MCP session at its unchanged revision. Assisted asks before making a populated value readable again. Full access proceeds without prompting. Observer cannot write.

There is no read tool for protected values. Interactive scripts can read shared secure variables, copy them elsewhere and send them to a target. Review script and execution permissions accordingly.

## Language preferences

Use `get_language_preferences` without a workspace to read the signed-in account's supported, configured and effective languages. Use `preferredContentLanguage` as a hint for descriptions and documentation unless the user specifies another language. The conversation language is up to the user and agent.

Use `set_language_preferences` with either or both fields. Set `applicationLanguage` to `system`, `en-US`, `pt-BR` or `ja-JP`. Set `scriptingLanguage` to `application` or a supported language. For example, use `{"applicationLanguage":"ja-JP","scriptingLanguage":"en-US"}` for a Japanese interface with English scripting help. These account tools have separate permission switches. Observer can only read. Assisted asks before saving.

## Document an API with Swagger UI

In **Settings → MCP → Access → Advanced permissions**, check the **Swagger UI** group. Existing saved tool selections stay unchanged on upgrade. Enable the new tools you want, save settings and refresh discovery. Use `list_items` to find a collection (API), folder or request ID. Every call below takes a workspace ID.

| Tool                        | Use                                                      | Default source      |
| --------------------------- | -------------------------------------------------------- | ------------------- |
| `get_swagger_configuration` | Inspect inclusion, inheritance, definitions and examples | Saved               |
| `preview_swagger_setup`     | Suggest changes or revise a proposal                     | Draft               |
| `stage_swagger_setup`       | Apply a reviewed proposal to live tabs without saving    | Draft proposal only |
| `validate_swagger`          | Check the owning API with TGAM's publication rules       | Saved               |
| `open_swagger_preview`      | Show the API in Desktop for human review                 | Saved               |

Set `source` to `"draft"` to include unsaved changes in the active workspace tab. A `draft` key from `list_drafts` picks a specific workspace tab and implies draft source. Supply its local `revision` to detect stale reads. By itself the key targets that item. Include `id` too to target another item in the same workspace context. Resolve ambiguous or conflicting drafts first. Draft access requires `get_draft`. Saved reads ignore tabs.

Observer can inspect, suggest, validate and open the preview. Opening may focus another tab. It never sends an API request. Image review and the human confirmation for each Try it out request remain in effect. Assisted reviews a batch once when staging or applying. Full access performs allowed edits automatically. All modes respect workspace and method restrictions. The documentation permission covers publication fields. The examples permission covers models and example publication. An edit that creates a model and links it needs both.

### Set up, check and present a draft

1. Call `get_swagger_configuration` with `{"workspace":"<workspace>","id":"<api>"}`. The default summary for APIs and folders includes coverage and a page of descendants. Use `offset` and `limit` (up to 200). For one request, the default is `detail: "effective"`. Inspect `blockedBy`, the combined public path, parameters, body, responses, schemas, servers, security schemes and requirements. `origins` maps fields and entries such as `response:404` to their defining item IDs. Use `detail: "full"` for local fields and example bodies. Metadata only omits sample bodies. Public copies take precedence and returned definitions are masked.
2. Call `preview_swagger_setup`. For example, to set up a folder and another request in the same API, use the following input.

```json
{
  "workspace": "<workspace>",
  "id": "<api>",
  "ids": ["<folder>", "<request>"],
  "source": "draft",
  "mode": "initial",
  "areas": [
    "inclusion",
    "paths",
    "pathParameters",
    "queryParameters",
    "requestBodies",
    "responses"
  ]
}
```

Omit `ids` for the whole scope. Selecting a folder includes its descendants. The wizard infers fields from templates, JSON bodies and example responses. Request bodies and responses include linked schema changes. Use `schemas` alone to update existing linked models. New example publication is off by default. Include `examples` to review choices and select the exact sides to publish. A modified standalone example tab postpones example and response setup on that request until you resolve the edit.

Use `incremental` for maintenance. This is the default when any selected request already has publication settings. New inclusion suggestions then start unchecked. Initial setup preselects inclusion. Both modes keep existing paths and types unless selected, preserve missing fields and avoid rewriting shared or inline schemas.

3. Review `targets` including ancestors, `indirect` requests exposed by those ancestors, `suggestions`, `preserved`, `unchanged`, `conflicts`, `errors` and `warnings`. A wizard conflict blocks application. Export errors can remain during partial setup. Revise by calling `preview_swagger_setup` again with the returned proposal and actual suggestion keys. The example rejects one suggestion, changes a path, edits a field type and publishes a response.

```json
{
  "workspace": "<workspace>",
  "proposal": "<proposal>",
  "choices": {
    "s1": false,
    "s2": { "value": "/products/{sku}" },
    "s3": { "value": "integer", "schemaName": "Product" },
    "s4": { "value": "Response Only" }
  }
}
```

Use `true` to accept a proposed value. A path edit recalculates path parameters. Use the latest proposal and review new suggestions. Revisions supersede earlier proposals. The five-minute expiry, session limits and workspace version checks also apply here.

4. Pass `{"workspace":"<workspace>","proposal":"<latest-proposal>"}` to `stage_swagger_setup`. Staging requires `update_draft` and, for new tabs, `create_draft`. Each affected tab has a new revision and supports `undo_draft`. Review any intervening edits and preview again if the source changed.
5. Call `validate_swagger` with `{"workspace":"<workspace>","id":"<api>","source":"draft"}`. Validation checks the entire owning API so sibling collisions are visible. Exclusions in the requested scope are informational. Check `valid`, `diagnostics` and `imageReview`. The default format is `OpenAPI 3.2.0`. Pass `"format":"OpenAPI 3.1.0"` to check that target. Passing means TGAM can compile the publication. Coverage is limited to exporter checks. Some invalid OpenAPI definitions can still pass.
6. Call `open_swagger_preview` with the same workspace, source and a request ID to focus its operation. The API tab is reused. Check `opened`, `reused`, `focused`, `excluded` and `imageReview`. Pending image review requires human action. When no edits exist the displayed version is saved. Reopen to refresh. Save reviewed drafts explicitly with `save_draft` or in Desktop.

For a direct atomic update, start with `source: "saved"` and pass the proposal to `apply_changes`. It requires definition update permission, rejects overlapping unsaved edits and supports the existing `undo_changes` flow. A draft proposal cannot be committed this way.

### Edit documentation without replacing a whole definition

Use `patch.swagger` in `preview_changes` entries or `update_draft`. For example, after staging, use a returned draft key and revision with `update_draft`.

```json
{
  "workspace": "<workspace>",
  "draft": "<draft>",
  "revision": 1,
  "patch": {
    "swagger": {
      "summary": "Find a product",
      "description": "Returns the product matching the supplied SKU.",
      "parameters": [
        { "in": "path", "name": "sku", "description": "Product SKU" }
      ],
      "responses": { "404": { "description": "Unknown SKU" } },
      "examples": { "<example-id>": "Response Only" }
    }
  }
}
```

Supply JSON directly. `body` takes a request body object. `servers`, `security` and `tagDefinitions` take arrays. `schemes` and `schemas` take definitions keyed by name. These maps and `responses` replace only the named entries. A null schema or scheme removes that local entry. A null response status suppresses the inherited response. Clear a local publication field with null to restore inheritance. Use `parameters` entries keyed by `in` and `name` with optional `type`, `schema`, `description`, `required`, `enabled` or `remove: true`. Example choices are `None`, `Request Only`, `Response Only` and `Full` where the corresponding samples exist.

Swagger-only update batches return a compact preview. Other patches retain their existing representation. Keep internal Markdown in `settings.book.docs`. Use separate patches for `swagger` and raw `settings.book`.

### Review findings and dismissals

Use `validate_swagger` with `"severity":"warning"` to focus on lost features, or use `"severity":"suggestion"` for optional improvements and consistency checks. The counts and `valid` still cover the whole API. The `id` identifies the owner, `affected` lists dependent operations and `field` locates the issue. Check `skipped` separately. A missing path parameter becomes a required string in the output. A missing local model can leave a reference unresolved. Neither automatically changes the saved request.

Only when the user explicitly requests it, call `dismiss_swagger_finding` with the saved validation result's version and finding key. For example, replace the sample identifiers below. Observer cannot change dismissals. Assisted asks for approval. Both validation and dismissal permissions are required.

```json
{
  "workspace": "<workspace>",
  "id": "<api>",
  "version": 12,
  "key": "<finding-key>",
  "dismiss": true,
  "requestedByUser": true
}
```

Use `"includeDismissed":true` to see hidden findings and `"dismiss":false` to restore one. Errors always remain visible. A dismissal is personal and expires when the saved problem is fixed. A later recurrence appears again. Preview fixes with `preview_changes` or update a draft and revalidate. Check the proposed changes with the user before changing executable requests.
