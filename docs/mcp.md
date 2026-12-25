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

- All agents attached to the profile share one policy. Their reported client names are labels. Restrict workspaces to **All** (current and future memberships), **None** or **Selected**. The backend still checks the signed-in user's rights, including owner-only operations.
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

Use `preview_import` with inline source content and review conflicts before applying. `export_definitions` returns a masked representation or a base64 documentation ZIP. Review the export's warnings and audience before distribution. Masked exports are unsuitable as lossless backups.

Changes to managed images require the documentation permission. For OpenAPI or Swagger UI exports with managed or embedded images, use the TGAM export dialog to review each image. Native JSON 1.2 can include internal attachments and commented-out request values. An unfinished JSON block comment with stripping enabled requires explicit approval to send the original source.

`preview_request` prepares without hooks or target I/O. `send_request` accepts a saved ID, a draft with revision or a temporary request patch. The patch affects this run only. A temporary draft body or authentication choice takes precedence and conflicting patches are rejected. Use `skipScripts` explicitly. Compare HTTP status, transport failure and script verdict separately. For slow operations use `background`, `get_result` and `cancel_request`. Grant operations may need browser interaction. The host may time out before TGAM completes. Codex registrations use a 180-second tool timeout.

A local file is bound by the user to a request slot. Missing bindings stop the send. File changes and destination changes can require review. Temporary attachments specify `slot`, `name` and exactly one of `text` or canonical `base64`, up to 4 MiB decoded each within the 8 MiB protocol message. Empty content is explicit. Scripts cannot choose new local paths. Method and body, including QUERY and binary data, follow native Send rules.

Use `read_response` for a JSON pointer in the preview or a bounded text, hex or base64 byte range (up to 24 KiB). Check its source. Only a completed retained download with Original content yields original bytes. Large results return JSON text pages. Continue with `read_page` and `nextOffset` in UTF-16 units. Narrow very large selections. The session retains up to four paged results, six proposals and twenty runs. Reconfiguring access or ending the session invalidates handles.

## Language preferences

Use `get_language_preferences` without a workspace to read the signed-in account's supported, configured and effective languages. Use `preferredContentLanguage` as a hint for descriptions and documentation unless the user specifies another language. The conversation language is up to the user and agent.

Use `set_language_preferences` with either or both fields. Set `applicationLanguage` to `system`, `en-US`, `pt-BR` or `ja-JP`. Set `scriptingLanguage` to `application` or a supported language. For example, use `{"applicationLanguage":"ja-JP","scriptingLanguage":"en-US"}` for a Japanese interface with English scripting help. These account tools have separate permission switches. Observer can only read. Assisted asks before saving.
