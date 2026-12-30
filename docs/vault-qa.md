# Vault QA · #28

Use a disposable workspace with an owner and a second member. Repeat the send checks on Web and Desktop. Use the multi-user fixture’s echo URL for this checkout. The accompanying sample files contain synthetic values.

## Import and export first

1. Preview **1-collection** alone. With **Review sensitive values** off, open **Variables**. Expect `team`, `folder` and `local` in their original scopes. The shared Vault entry `sharedKey` is Secure and empty. Model is selected and contains `baseUrl`, `tag`, `token` and the script write `lastStatus`. Both token references share a Secure key. Rename the Vault key and check that the ordinary use stays unchanged.
2. Start a fresh import with **1**, **2-Dev** and **3-Prod** together. Enable sensitive review to see `demo-inline-only`. Inspect the two token rows, reveal the incoming value, toggle Secure and try clearing it. Restore the original classifications. Model should have empty values, including a Secure token and an empty Secure `blank`. Put `tag` on the Echo request with a sample value. Apply.
3. Select **Prod** under **Check** and send Echo. Inspect `X-Scope` for `collection/folder/request`. Both token headers use the Prod value. With **Dev**, the explicit reference should stop Send until the token is Secure. Duplicate Model, fill in your copy and verify the original stays unchanged.
4. Export the collection to Postman. Compare item IDs, scoped declarations, the Vault source and both token spellings. Export Prod as an environment and search for `demo-Prod`. Expect an empty Secure declaration by default. Only the workspace owner can include the shared value. Repeat as a member with a private environment. Only its owner can export its value.
5. Give Model a custom value. Import **4-reimport** into the same collection. Expect `later` in Model, the custom value intact and no change to the duplicate. Reimport Prod after editing its Secure value locally. Compare existing and incoming values and try each selection. Undo the latest import before another workspace edit.
6. Import **5-requestly** separately. Check the request-level Secure variable and the Test environment. Export to Requestly and verify the template spelling and declaration types.
7. In Native, include a personal override with the separate export option. Import into another workspace. Verify the override defaults to the importing account and existing values win. Check the result from the second account. Native includes Model by default.

## Editors and execution

- Type `{{` in a URL, auth field and script. Check scope and Secure indicators. Select a literal and use **Move to Vault**. Verify the reference and saved destination. Disable its definition and check that Send stops before transmission.
- In **Account → Settings → Destinations**, create a shared list excluding the echo origin. Link the collection. Use two Secure values with **Inherit**. Expect one prompt with names only. Exercise **Cancel**, **Send once** and **Remember for me**. Verify the second member still gets the prompt. Reset personal choices. Edit the shared list to include echo and retry. Compare folder inheritance, **Custom**, **Off** and an OAuth configuration.
- Set a header in a pre-request script using `{{vault:token}}`. Confirm `tgam.resolve` keeps the reference opaque. In a selected shared environment, save a disposable response field with `tgam.environment.setSecure`. Check a repeat send and a changed destination.
- Inspect an echoed token. Check the masked preview, reveal, script console and Desktop history separately. Save a revealed example and verify default export excludes its protected response. Compare MCP Metadata only, Masked content and Original content. Only Original should allow the actual echoed bytes. The prepared request preview should stay masked.

## Limits to consider

The fixtures exercise TGAM’s converters. Vendor permissions, a live shared Vault and unsupported vendor script calls cannot be recreated from a collection file. Dynamic script keys need manual review. Masking matches recognizable values and cannot identify every transformation.

See [import and export](interchange.md#variables-and-vault-references), [Secure variables](product.md#secure-variables) and [MCP](mcp.md).
