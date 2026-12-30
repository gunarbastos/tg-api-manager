# Secure variables and the backend Vault

Agreed design for [#27](http://tgtracker.localhost/issues/27). See [the user guide](product.md#secure-variables), [operator instructions](maintenance.md#transfer-one-workspace) and [Desktop MCP](mcp.md#secure-variables).

## Product direction

Keep the existing variable and its scope. Selecting **Secure** changes how TGAM stores its value. The self-hosted backend provides the Vault. Use the existing variable editors on web and Desktop, with masking by default and a Reveal action. No separate Vault editor, local Vault, additional password or special reference syntax is needed for this workflow.

For example, Staging and Production can each define a secure `apiToken` alongside an ordinary `apiVersion`. The request continues to use `Authorization: Bearer {{apiToken}}`. Switching environments selects the appropriate variable. In a shared environment the workspace owns the shared value. The creator leaving does not interrupt access. Personal values stay private and follow the user across devices.

The goal is to reduce exposure from stored data while keeping ordinary debugging practical. The API and its operators remain trusted. A database copy alone should not expose protected values. Someone controlling the running backend and its keys could read them.

## Refinement by topic

### 1. Eligible values

Start with variables. A header or authentication field referencing a variable needs no separate Secure control. Keep existing private credential and grant storage intact.

Checked against develop at `79904f0`, including the OAuth changes in #31.

| Consumer                                     | Current behavior                                                                                                                                                                                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Headers, Basic, Bearer and API key           | Request preparation expands variables in header values, Basic username and password, Bearer token and API key name and value.                                                                                                                    |
| OAuth 2.0                                    | **Credential variables** accepts a single reference per supported field. Depending on the grant, this covers client secret, username, password, PKCE verifier and manual access token.                                                           |
| OAuth personal credentials and issued tokens | Separate existing mechanisms handle these. OAuth credential references look up the workspace, collection, folders and selected environment. They skip ordinary personal variable overrides. Explicit personal OAuth credentials take precedence. |

**Execution in #27.** Both clients must support secure variables in ordinary requests and authentication. For an OAuth credential referencing a secure variable, use the first applicable value in this order.

1. The explicit personal OAuth credential.
2. The signed-in user's personal override of the secure variable.
3. The shared secure variable value.

Preserve existing behavior for ordinary variables. Keep personal values out of shared provider settings and consent URLs.

**Existing scripts in #27.** A script that could read a variable before conversion continues to read its decrypted value through the same API. Existing isolation for personal data still applies. Scripts with read access can copy values into output or other variables. Document that risk, including for agents allowed to edit or execute scripts. MCP has no direct secure-value read operation. Additional scripting features and controls for debugging, captured output and interchange belong to #28.

### 2. Workspace access

TGAM has owner and member roles. Both edit shared variables. Owners manage membership, workspace details and certain destructive actions. Installation administration is separate. There are no individual Use, Reveal or Replace grants for variables.

**Agreed for #27.** Keep the existing roles. A shared secure variable inherits its existing visibility and editing rights. A member can reveal and update the shared default. Other people's personal overrides stay private. A possible Manager role is future work. The new workspace permission for exporting secure values is a separate [#28](http://tgtracker.localhost/issues/28) concern.

### 3. Storage

Reuse the installation's [existing encryption infrastructure](../apps/api/src/personal.ts). Keep plaintext out of ordinary saved definitions, synchronization payloads, undo records, operational logs and MCP activity. Bind encrypted data to the workspace, variable identity and, for overrides, the user. Resolve identity independently of the name so two environments can both hold `apiToken`.

Changing a regular variable to Secure should protect the saved value in the same transaction. Inventory previous copies retained by TGAM, including import and undo history. A change today cannot retroactively secure earlier external backups or files.

### 4. Destinations

**Agreed direction.** Destination warnings for secure variables are optional. Keep setup out of the routine path and let users avoid repeated prompts. Preserve existing HTTP, TLS, destination and execution choices. Desktop and Desktop MCP continue sending natively. Web continues sending through the server.

**What exists today.** In develop at `79904f0`, OAuth reads **Familiar destinations** from the nearest collection or folder with an explicit list. All OAuth requests under it share the list, even with different OAuth configurations. A folder can inherit, replace the list or explicitly clear it. Entries support variable substitution and match the resolved origin (scheme, host and effective port). An empty list disables the unfamiliar-origin warning. Other warnings have separate causes. The OAuth confirmation offers Cancel and Send. The account preference for a changed file destination applies to files only.

**Agreed for #28.** Manage named workspace lists in **Account → Settings → Destinations** using a workspace selector. Keep inheritance for the common case. Offer an optional **Destinations** selector in variable details and at the existing collection and folder settings. Do not require setup for each variable or OAuth configuration.

| Choice         | Effect                                                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Inherit        | Use the effective list of the outgoing request's collection or folder. With no configured list, skip the unfamiliar-origin check. |
| Workspace list | Select a reusable named list such as **Orders APIs**. Editing the list updates its linked uses across unrelated collections.      |
| Custom         | Enter origins directly. Existing explicit lists remain editable here.                                                             |
| Off            | Skip this destination warning even if the parent supplies a list.                                                                 |

For example, two unrelated collections and a shared environment token can all reference **Orders APIs**. A token used only within one collection can simply inherit. A developer testing a local proxy can send once or remember the origin personally without modifying shared settings.

Show one warning per send listing affected credential names and the final origin. Offer **Send once**, **Remember for me** and **Cancel**. Keep remembered choices scoped to the user, workspace, affected credentials and origin. Make them reversible in settings. Avoid substituting another credential's policy or suppressing unrelated warnings.

### 5. Desktop MCP

**Agreed for #27.** Limit access to four actions under the configured MCP permissions.

1. Create a secure variable.
2. Mark an existing variable secure without reading its value into the agent.
3. Set or replace a secure value. Accept a value the agent already knows or let the agent request entry inside TGAM. The second path keeps the value out of the model and transcript. Retain human review for replacements.
4. Undo a conversion to Secure that MCP performed. Tie undo to the specific operation, variable and unchanged revision. Reject attempts to downgrade unrelated variables or overwrite subsequent edits.

No plaintext reads, including through ordinary variable listings, draft inspection, previews, undo responses or Full access. A generic update must not bypass these rules. Never echo supplied values in errors or activity. An agent-supplied value may already be in the host transcript.

**Undo consequence.** Reverting to ordinary storage makes the restored value readable through ordinary variable access, potentially including MCP. In Assisted mode, explain this consequence and ask for confirmation before undoing a conversion on a populated variable. In Full access mode, perform an eligible undo without confirmation. Observer cannot undo. Every mode rejects a stale undo. Undo never returns the restored value. These mode rules apply to undo only. The operation cannot remove protection from a variable created secure.

### 6. Editors

Use the existing variable grids, shared and personal contexts, and Save behavior. Mark Secure independently of the variable's data type. Keep existing variables unchanged until the user marks them secure, regardless of their names. Allow empty secure variables. Mask by default, let authorized users reveal with the eye icon without reauthentication and mask again when leaving the editor. Distinguish a stored masked value from a new value or an explicit clear operation.

- **Convert to regular.** Preserve the value and show a dismissible warning that the value will be stored in plaintext.
- **Duplicate.** Copy shared values and Secure flags when duplicating a collection, folder or environment. Leave personal overrides behind.
- **Rename or move.** Preserve values, Secure flags and associated personal overrides on variable rename and moves of the containing collection, folder or environment.
- **Personal override.** Automatically secure a personal override of a secure variable. Keep ordinary variable overrides unchanged.

### 7. Backup and transfer

An installation backup must restore the values with the matching installation key. The existing [backup and restore flow](maintenance.md) packages the database and key together. Use the encrypted archive for transport. A whole-workspace migration between installations needs a protected transfer package that the destination can decrypt and store under its own key. Map personal records only to verified destination identities. Keep the source installation key out of workspace packages.

Ordinary user exports, provider import compatibility and standalone Swagger UI publication belong to #28. They are separate from privileged migration.

## Verification for implementation

- Store two identically named secure variables in different environments. Verify independent values, rename behavior, private overrides, cross-device access and membership removal.
- With disposable values, inspect ordinary saved data, revisions, logs, undo history and MCP results. Check the transition from regular to Secure and the reverse.
- Exercise all four MCP operations, both entry paths, denied reads, stale or unrelated undo, permission changes and replacement review.
- Restore an encrypted backup in isolation. Test workspace transfer to a destination with a different installation key and verify user isolation.
- Check both clients for empty values, explicit conversion, reveal and remasking, duplication, moves and personal override protection. Check Assisted confirmation, Full access without a prompt, Observer denial and rejection after an intervening edit.
- In #27 test ordinary requests, authentication, all three OAuth precedence cases and existing scripts reading a disposable value before and after conversion. Verify server execution for web and native execution for Desktop.
- In #28 test optional destination management, additional scripting features, debugging controls and export behavior. Keep unresolved vendor references visible during import review.

## Reference products

[Requestly secret variables](https://docs.requestly.com/api-client/environments-and-variables/environment-variables) illustrate shared encrypted storage with local overrides. [Postman secure variables](https://learning.postman.com/docs/use/send-requests/variables/define-variables/) keep ordinary variable references in requests. Direct [Requestly Vault](https://docs.requestly.com/api-client/vault/vault) and [Postman Local Vault](https://learning.postman.com/docs/use/postman-vault/use-vault-secrets/) references are an import compatibility consideration. Postman also supports structured secret sources in its [variable model](https://github.com/postmanlabs/postman-collection/blob/develop/lib/collection/variable.js). The exact fields retained by desktop Shared Vault exports remain unverified.
