# Requestly and Postman script conversion

TGAM translates JavaScript during file analysis. The importer does not execute
the source. Filter by **Script warnings** to find affected items. Each item
shows the phase, expression and explanation for each warning. Warnings do
not prevent import. Only the resulting hook is saved. Previously visible originals remain read-only after upgrade. TGAM runs enabled hooks on Send.

For behavior across clients, see the [HTTP scripting capability review](scripting-capabilities.md).
It covers phase, lifetime, duplicate handling and other differences that can
change the result of a translated script.

## Translation matrix

The rows below describe the syntax the converter recognizes. The two vendor
columns show input patterns. They do not imply that every vendor release
provides each spelling. In the table, `x` denotes an expression.

| Requestly input                                                      | Postman input                                                 | TGAM result                                                            | Coverage and limits                                                                               |
| -------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `rq.test(name, fn)`                                                  | `pm.test(name, fn)`                                           | `tgam.test(name, fn)`                                                  | Named callback, including async functions                                                         |
| `rq.response.to.have.status(n)`                                      | `pm.response.to.have.status(n)`                               | `tgam.expect(tgam.response.status).toBe(n)`                            | Numeric HTTP status                                                                               |
| `rq.response.code`, `statusCode`                                     | `pm.response.code`, `statusCode`                              | `tgam.response.status`                                                 | Post-response only                                                                                |
| `rq.response.text()`                                                 | `pm.response.text()`                                          | `tgam.response.body`                                                   | Available response preview                                                                        |
| `rq.response.json()`                                                 | `pm.response.json()`                                          | `tgam.response.json()`                                                 | Requires complete JSON                                                                            |
| `rq.request.method`                                                  | `pm.request.method`                                           | `tgam.request.method`                                                  | Method string                                                                                     |
| `rq.request.body.raw`, `rq.request.body`                             | `pm.request.body.raw`, `pm.request.body`                      | `tgam.request.body.raw`                                                | Text reads, including `JSON.parse`. No vendor body object                                         |
| `rq.request.body.raw = x`                                            | `pm.request.body.raw = x`                                     | `tgam.request.body.setRaw(x)`                                          | Standalone assignment before Send                                                                 |
| `rq.environment`                                                     | `pm.environment`                                              | `tgam.environment`                                                     | Selected environment required                                                                     |
| `rq.collectionVariables`                                             | `pm.collectionVariables`                                      | `tgam.collection`                                                      | Enclosing collection required                                                                     |
| `rq.globals`                                                         | `pm.globals`                                                  | `tgam.workspace`                                                       | Shared workspace                                                                                  |
| `rq.variables`                                                       | `pm.variables`                                                | `tgam.variables` reads, Requestly session writes, Postman local writes | Postman writes last for this Send                                                                 |
| `rq.setEnvironmentVariable`, `rq.environment.setEnvironmentVariable` | `postman.setEnvironmentVariable`, `pm.setEnvironmentVariable` | `tgam.environment.set`                                                 | Legacy calls. The converter also recognizes get and clear                                         |
| `moment().format(pattern)`                                           | `moment().format(pattern)`                                    | `tgam.formatDate(pattern)`                                             | Current date at the client's offset. Literal pattern with YYYY, MM, DD, HH, mm, ss and separators |
| `uuid.v4()`                                                          | `uuid.v4()`                                                   | `tgam.uuid()`                                                          | Up to 32 client-generated UUIDs per Send, shared by both phases and retries                       |

Variable methods `get`, `has` and `set` retain their names. `unset` becomes
`delete`. Shared writes use TGAM's existing staged changes and conflict handling.
The converter does not redirect them to session. Standard JavaScript `Date`
remains available. The date and UUID rows include the named bindings
`const moment = require("moment")` and `const uuid = require("uuid")`.
TGAM supplies the listed operations without loading modules.

## Assertions

Both `rq.expect(x)` and `pm.expect(x)` convert to `tgam.expect(x)` for
these chains. The converter accepts the linking words `is`, `to`, `have` and
`be`. Nested calls are converted inside the expression and expected value.

| Vendor chain                          | TGAM matcher                              | Scope                                                   |
| ------------------------------------- | ----------------------------------------- | ------------------------------------------------------- |
| `.to.equal(y)`                        | `.toBe(y)`                                | Object.is comparison                                    |
| `.to.eql(y)`, `.to.deep.equal(y)`     | `.toDeepEqual(y)`                         | JSON values, independent of object key order            |
| `.to.not.eql(y)`                      | `.notToDeepEqual(y)`                      | Omitted expected value means undefined                  |
| `.is.to.include(y)`, `.to.contain(y)` | `.toContain(y)`                           | Substring or array member. Custom message has no effect |
| `.to.be.oneOf(list)`                  | `.toBeOneOf(list)`                        | Array membership                                        |
| `.to.have.property(key)`              | `.toHaveProperty(key)`                    | Includes inherited properties. No value comparison      |
| `.to.below(n)`, `.to.above(n)`        | `.toBeLessThan(n)`, `.toBeGreaterThan(n)` | Numeric comparison                                      |

## File coverage by direction

| Capability       | Postman → TGAM                                              | TGAM → Postman                                          | Requestly → TGAM                                       | TGAM → Requestly                                                       |
| ---------------- | ----------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------- |
| Collections      | 2.0 and 2.1, nested folders                                 | One 2.1 JSON collection                                 | 1.0.0 records, 1.1.0 typed HTTP records                | 1.1.0 or legacy 1.0.0, including multiple roots                        |
| URLs and methods | Raw URL, structured query and path bindings                 | Structured URL and colon path variables, QUERY retained | URL, path bindings, separate query rows, enabled flags | URL, path bindings and query rows, QUERY may fail in client            |
| Headers          | Request headers                                             | Effective headers per request, including overrides      | Collection, folder and request                         | Preserve inherited headers, distribute suppressed names                |
| Auth             | No auth, inherited, Basic, Bearer, API key, supported OAuth | Same, choose Web or Desktop OAuth registration          | Legacy auth store and typed auth                       | Legacy store or typed auth. See [OAuth limitations](oauth-qa.md)       |
| Bodies           | Raw, form, supported multipart and unbound file slots       | Raw, form, supported multipart and file placeholders    | Raw, form and supported multipart                      | Same, no binary binding. SOAP travels as XML with headers              |
| Examples         | Request and text response                                   | Request and text response                               | 1.1 HTTP request and supported text response           | 1.1 HTTP examples only. Response-only samples use the parent request   |
| Variables        | Collection, folder, request, environment and globals        | Environment or globals in a separate file               | Same, excluding machine-local values                   | Separate environment and global files. Scope ownership requires Native |
| Hooks            | Multiple events isolated per phase                          | Pre-request and test events with disabled flags         | Pre-request and post-response strings or flagged code  | One string per phase. Disabled code becomes line comments              |

Use [Export → Options](interchange.md#exporting-scripts) for reverse translation. TGAM only parses scripts during conversion. It never evaluates source, resolves a Vault value or downloads a module for translation. The saved code is authoritative. Historical source and comments never replace edits. Inline secrets in code or comments still travel as text. Review the final file before sharing. Existing Secure value and personal override options apply independently.

## Working equivalents

The following examples use `pm` for Postman and `rq` for Requestly. The importer recognizes common direct expressions. The exporter can generate inline functions to preserve ordering or avoid evaluating an argument twice. Output syntax can differ from these examples.

| Intent                          | Vendor input                                        | TGAM                                                | Translation back                                                        |
| ------------------------------- | --------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------- |
| Pass a value to another request | `rq.variables.set("id", id)`                        | `tgam.session.set("id", id)`                        | Requestly runtime. Postman locals expire after the Send                 |
| Read the winning value          | `pm.variables.get("id")`                            | `tgam.variables.get("id")`                          | Vendor variable lookup                                                  |
| Shared value                    | `rq.environment.set("id", id)`                      | `tgam.environment.set("id", id)`                    | Destination environment                                                 |
| Nested collection               | `rq.collectionVariables.get("region")`              | Search inner to outer folders, then root            | Review explicit folder reads. Requestly can prefer a nearer value       |
| Add header                      | `pm.request.headers.add({key:"X-Id",value:id})`     | `tgam.request.headers.append("X-Id", id)`           | Add one row                                                             |
| Update header                   | `rq.request.headers.upsert({key:"X-Id",value:id})`  | Find first row, use `setAt` or append               | TGAM whole-name `set` instead replaces duplicates at the first position |
| Duplicate query                 | `rq.request.url.query.get("tag")`                   | `tgam.request.params.getAll("tag").at(-1)`          | TGAM `get` selects the first enabled value                              |
| Form value                      | `rq.request.body.urlencoded.get("page")`            | Read `tgam.request.body.form`                       | Destination URL-encoded list                                            |
| Replace JSON                    | `rq.request.body.update(JSON.stringify(value))`     | `tgam.request.body.setRaw(JSON.stringify(value))`   | Body update. Postman may ignore direct replacement                      |
| Execution                       | `pm.info.requestName`, `rq.execution.skipRequest()` | `tgam.execution.request`, `tgam.request.skip()`     | Corresponding info and skip calls                                       |
| Inspect a response              | `pm.response.responseTime`, `rq.response.status`    | `tgam.response.elapsed`, `tgam.response.statusText` | Milliseconds and reason text. Numeric status uses `response.code`       |
| Skip one test                   | `pm.test.skip("later", () => {})`                   | `tgam.test.skip("later")`                           | Skip with an empty callback                                             |
| Compare arrays                  | `pm.expect(ids).to.have.deep.members(expected)`     | `tgam.expect(ids).toHaveMembers(expected)`          | Unordered deep members                                                  |

Requestly runtime variables can span projects. TGAM keeps session values in the current workspace tab and selected environment. A second Send in that context can read them. Closing the tab drops them. Explicit environment writes retain their scope. Shared TGAM variables store strings. Check typed values, disabled rows and missing keys when moving clients.

## Manual conversion

In **Scripts**, filter by **Warnings**. Check the affected source, phase and expression. For example, a TGAM database profile has no portable binding. Replace a database lookup with a value you supply in the receiving environment if the test can use a fixture. Otherwise omit the hook. A vendor Vault getter cannot be converted to a plaintext TGAM getter. Use a mapped Vault reference in a request template or an authorized `setSecure` write for a response value. Verify the destination account and scope separately.

Dynamic names, aliases, shadowed API names, packages, direct network calls, TGAM libraries, datasets, retries and transport-specific operations may need manual work. Unsupported expressions can remain in the output and fail at execution. Use **Comment out**, **Omit** or edit the copy. Review all side effects when replacing only part of an expression. A skipped test and a passed test have different meanings.

Postman events with repeated declarations or early returns receive separate functions. Mixed disabled events stay commented in the current source. When a child excludes a parent hook, TGAM distributes the affected phase to requests in execution order. Workspace scripts travel with the collection. Explicit **Flatten** also distributes inherited scripts. Retain Native JSON to preserve the editable inheritance rules.

## Verification

Run `npm run scripts:build`, `npm run build:api` and `node --test tools/interchange.test.mjs tools/scripts.test.mjs`. Set `TGAM_POSTMAN_SCHEMA` to a local copy of the [official 2.1 draft-07 schema](https://schema.postman.com/collection/json/v2.1.0/draft-07/collection.json) for the optional schema check. Tests use synthetic files, the isolated TGAM guest and small vendor API test doubles. Requestly 1.1 coverage uses representative records from the importer. The [Requestly guide](https://docs.requestly.com/api-client/import-export/import-export-api-collections) describes JSON interchange without publishing a complete versioned field schema. These tests do not certify a particular vendor installation.
