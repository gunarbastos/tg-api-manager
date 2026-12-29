# TGAM scripting reference · en-US

[Português](scripting-pt-BR.md) · [日本語](scripting-ja-JP.md) · [Try the lab](scripting-qa.md) · [Design review](scripting-decisions.md)

For Postman or Requestly, choose **Translate scripts** in the export options to convert the saved code. You can adjust the outgoing copy in the script review. See the [translation matrix and examples](script-conversion.md).

## First Send

Open a POST request to a test endpoint you control that echoes a JSON body and returns an ID. Choose JSON body mode. Open **Scripts** and add this pre-request script.

```js
const req = tgam.request;
req.headers.set("X-Debug", "yes");
req.body.setJson({ name: "Book", trace: tgam.run.trace });
console.log(req.method, req.url);
```

Add this post-response script. Send with Ctrl/Cmd+Enter and inspect Results. Adapt the response fields to your endpoint.

```js
if (tgam.error) {
  console.warn(tgam.error.type, tgam.error.message);
  return;
}
const data = tgam.response.json();
tgam.test("Created a book", () => {
  tgam.expect(tgam.response.status).toBe(200);
  tgam.expect(JSON.parse(data.body).name).toBe("Book");
});
tgam.session.set("productId", data.id);
```

## What runs

Both phases run **workspace → collection → outer to inner folders → request**. The request uses the current draft. Save ancestor changes first. Expand a source to inspect it or choose **Open**. Uncheck an ancestor to skip its script for that phase. Descendants can restore it unless **Enabled** is off at the source. Blank scripts do nothing. The arrow next to **Send** offers **Send without scripts** once. Session substitutions still work. Opening, saving and recovering a draft never execute it.

Each source runs in strict mode with `tgam` and `console`. A top-level `return` ends its body. Declarations are private. One interpreter spans a Send. Use `tgam.run` to share values and functions across sources. TGAM drains promise jobs and waits for returned promises, async tests and timers before starting the next source. Unhandled rejections fail the phase. Scripts have no direct network, package, browser, Node, Tauri, file, process or environment access.

`tgam.execution` is read-only. `id` identifies the Send. `phase` is `"pre-request"`, `"pre-transmission"` (SOAP) or `"post-response"`. `location` is `"server"` in Server mode and `"desktop"` on Desktop or the Local Connector. `workspace`, `collection`, `request` and `environment` give names. Their IDs are `workspaceId`, `collectionId`, `requestId` and `environmentId`. Missing selections and an unsaved request ID are null. `folders` and `folderIds` are outer-first arrays.

## Request

`tgam.request` starts with inherited settings and templates. Only pre-request can change them. Changes affect this Send. TGAM resolves variables and prepares authentication afterwards. Post-response exposes the resolved template with private placeholders masked. It does not reproduce generated credentials, transport headers or redirects.

| Property    | Read and assign                                                                                                                        |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `method`    | GET, QUERY, POST, PUT, PATCH, DELETE, HEAD or OPTIONS. Input is uppercased.                                                            |
| `url`       | Full template including query and fragment. Assignment updates the ordered params. The fragment stays off the wire.                    |
| `base`      | URL before query and fragment. Assignment preserves params.                                                                            |
| `path`      | Path starting with `/`, without query or fragment. Set an explicit HTTP(S) base or `{{host}}/path` first if the boundary is ambiguous. |
| `timeout`   | Integer seconds from 1 to 3600 for HTTP.                                                                                               |
| `verifyTLS` | Boolean for this target. False produces a warning. Installation TLS stays separate.                                                    |

### Headers, params and form rows

Use `tgam.request.headers`, `tgam.request.params` or `tgam.request.body.form`. Header names ignore case. Params and form keys are case-sensitive. Duplicates preserve order. Mutations return undefined. Editing form rows selects Form mode.

| Method                                                                          | Behavior                                                                                                                                                              |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get(name)`, `getAll(name)`, `has(name)`                                        | First enabled value or undefined, array of enabled values, or presence boolean. For query only, null means bare `?flag` and `""` means `?flag=`.                      |
| `entries()`                                                                     | Copies including disabled rows with zero-based `index`, `key`, `value`, `enabled`, `description` and optional `bare`, `raw` or `suppress` metadata.                   |
| `set(name, value)`, `append(name, value)`                                       | Replace all matches at the first position or add a new enabled row at the end. Strings stay verbatim. Other JSON values become compact text. Only params accept null. |
| `delete(name)`, `clear()`                                                       | Remove all matches or all rows including disabled ones.                                                                                                               |
| `enable(name)`, `disable(name)`                                                 | Toggle all matching rows.                                                                                                                                             |
| `setAt(index, value)`, `deleteAt(index)`, `enableAt(index)`, `disableAt(index)` | Edit one row. Invalid indices throw. Re-read positions after inserts and deletes.                                                                                     |

```js
const r = tgam.request;
r.method = "QUERY";
r.params.append("tag", "São Paulo");
r.params.append("tag", "books");
r.params.set("debug", null);
r.headers.set("Content-Type", "application/json");
r.body.setJson({ limit: 2 });
```

### Body

`tgam.request.body.mode` returns None, JSON, GraphQL, Text, XML, Form, Multipart or Binary. `raw` returns text, an encoded form or an empty string. `json()` parses a fresh value or throws. Set **Content-Type explicitly** for text and Form, including on QUERY. Every setter below returns undefined and accepts a final optional `{ resolve: false }` to send literal braces. The default substitutes `{{name}}` once.

- `setJson(value, options?)` serializes a JSON value. `setText(text, options?)` and `setXml(text, options?)` select the corresponding text mode.
- `setRaw(text, options?)` keeps JSON, XML or Text and otherwise selects Text. Use it to send malformed data deliberately.
- `setForm([[key, value], ...], options?)` replaces the URL-encoded form with ordered string pairs. `form` supports the row methods above.
- `clear()` selects None and sends no body.

### Authentication

`tgam.request.auth.mode` and `source` identify the selection and where it came from. The following pre-request methods return undefined. `none()` turns off generated auth. `reset()` restores the initial choice. `bearer(token)`, `basic(user, password)` and `apiKey(name, value, where?)` take strings including references such as `"{{password}}"`. Use `"header"` (default) or `"query"` for `where`. Generated auth replaces matching rows. Remove an explicit Authorization header separately for an anonymous test.

`oauth(name)` selects an existing named configuration. Review credentials and acquire the grant in Authorization for that client and environment. Provider settings use saved values. TGAM handles refresh and any destination confirmation after pre-request. Confirming does not rerun the script. No grant, refresh token or client secret getter is available.

## Variables

Lookup priority is **local → session → personal → selected environment → request → inner to outer folders → collection → workspace**. Disabled shared rows are skipped. `tgam.resolve(text)` returns one substitution pass. A missing or private value throws. The host can still substitute private references in an outgoing template.

| Object                                                                 | Methods and lifetime                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tgam.variables`                                                       | `get(key)` returns the winning value or undefined. `has(key)` includes private references. `source(key)` gives the winning scope name or undefined. `entries()` returns effective key, source, value and shared owner details when applicable. Private values are undefined. `set(key, value)` and `delete(key)` affect only local.                                                                                                       |
| `tgam.local`, `tgam.session`                                           | `get(key)` returns a copy or undefined, `has(key)` a boolean, `entries()` an array of copied key/value pairs. `set(key, value)` stores a JSON copy. `delete(key)` returns whether it existed. Local lasts one Send. Session is held in memory for this workspace tab and environment, including a separate no-environment set. Edit it under **Scripts → Session variables** using a JSON object. Clear and Apply to empty it.            |
| `tgam.workspace`, `tgam.collection`, `tgam.folder`, `tgam.environment` | Explicit shared scopes have `name` and `id`. Missing scopes are null. `tgam.folders` lists folder scopes outermost first. `folder.parent` is the enclosing folder or null.                                                                                                                                                                                                                                                                |
| Each shared scope                                                      | `get(key)` returns an enabled string or undefined. `has(key)` checks enabled presence. `entries()` returns copies of all rows. `set(key, value)` creates or enables and replaces a string, converting non-strings to JSON. `getJson(key)` parses the string or throws. `setJson(key, value)` always serializes. `enable(key)` and `disable(key)` require an existing row. `delete(key)` removes it if present. Mutators return undefined. |

```js
console.log(tgam.collection?.get("region"), tgam.environment?.get("region"));
tgam.local.set("page", 2);
tgam.request.params.set("page", "{{page}}");
```

Use nonempty names without surrounding whitespace, up to 256 characters. Keep up to 500 rows per scope and 65,536 characters per value. JSON excludes undefined, cycles, functions and non-finite numbers. Data from a response may be sensitive. Write to a shared scope only when everyone in the workspace should see it.

Session and shared writes are staged until both phases finish. An HTTP error, handled transport failure or failed named test can still commit. Cancellation before commit, failed preparation or an uncaught script exception discards the staged changes. Concurrent writes to different keys merge. Incompatible writes to the same key reject the batch. A workspace change before preparation can require a fresh Send. If a connection breaks during commit, refresh before retrying. A request already received by the target cannot be undone.

## Response and errors

`tgam.response` is null before HTTP or on transport failure. Otherwise the read-only response includes `status` (number), `statusText`, `ok` (200–299), `url` (final URL), `elapsed` (HTTP milliseconds), `bytes` (wire body size), `body` (text) and `headers` (row methods above with writes disabled). `json()` parses the body or throws. `clone()` creates an independent editable response. Updating its headers, body or status leaves the original intact. Byte and timing fields are observations of the original transfer.

```js
if (tgam.response) {
  const draft = tgam.response.clone();
  const value = draft.json();
  value.name = "Revised";
  draft.body = JSON.stringify(value);
  tgam.session.set("nextBody", draft.body);
}
```

In the next pre-request use `tgam.request.body.setRaw(tgam.session.get("nextBody"), { resolve: false })`. HTTP 4xx and 5xx are normal responses. On transport failure inspect `tgam.error.type`, `code`, `message` and `elapsed`. Categories include timeout, tls, dns, redirect, limit, policy and connection. Codes are uppercase categories or CONNECTION_REFUSED when recognized. Otherwise `tgam.error` is null. Preparation, authorization and cancellation failures skip post-response.

## Request outcome and retry

The script sees the original target preview as UTF-8 text and all response headers, including Authorization and each Set-Cookie. Display masking is separate. The credential stores still have no script getters. For a login response with a disposable JWT, select an environment and use `tgam.environment.set("labJwt", tgam.response.json().token)` to reuse the complete value in `{{labJwt}}`. Environment writes are shared. For a private workflow in the current tab use `tgam.session.set("labJwt", token)` instead.

| API                                                        | Post-response behavior                                                                                                                                                                                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tgam.request.outcome`                                     | Read-only. Initially `"success"` for HTTP 200–299 or `"failure"` for other statuses and transport failures. Undefined before the transfer.                                                                                                  |
| `tgam.request.pass(reason?)`, `tgam.request.fail(reason?)` | Set the request outcome and an optional string reason shown in Results. Return undefined. The HTTP status, `tgam.response.ok`, named tests and variable commit rules stay independent.                                                      |
| `tgam.request.retry(reason?)`                              | Explicitly schedule one more transfer after the current post-response chain. Returns true if scheduled. The limit defaults to one retry. Further requests beyond the configured limit return false. No response triggers a retry by itself. |
| `tgam.execution.attempt`                                   | One for the first attempt, then incremented on each retry.                                                                                                                                                                                  |

The last accepted directive wins. A later pass or fail cancels a scheduled retry. Use `return` to finish the current source. An uncaught exception aborts the chain. A retry reuses the pre-request template, re-resolves references against staged values, repeats normal authorization checks and runs post-response again with a fresh outcome. Pre-request runs once. The interpreter, `tgam.run` and variable changes span all attempts. Only the final changes commit. The report retains the first status, reason, timing and events. HTTP and post times are cumulative. The response pane shows the latest result. Each post-response invocation gets its own deadline. Retrying a write can repeat side effects.

```js
if (tgam.response?.status === 401) {
  const { message, token } = tgam.response.json();
  if (message === "token expired" && token && tgam.execution.attempt === 1) {
    tgam.local.set("loginToken", token);
    return tgam.request.retry("Use the replacement token");
  }
  tgam.request.fail(message);
}
```

This example expects the request to use a bearer reference `{{loginToken}}` and the target to return a replacement token. See [the local 401 exercise](scripting-qa.md#two-different-401-responses). It does not fetch a token independently.

## Tests, output and limits

Use `tgam.test.pass(name, message?)` or `tgam.test.fail(name, message?)` to record a named result directly. Both arguments are strings. The message is optional. Inside a named callback, use its argument's `pass(message?)` and `fail(message?)` to mark **that same test**. These methods return undefined and do not interrupt the script. Use `return` to exit the callback early. A failure wins over a pass. An uncaught exception in the callback also fails the test. A failed test still allows later tests and staged variable updates.

```js
tgam.test("Expected rejection", (result) => {
  if (tgam.response?.status === 422) return result.pass("Rejected as expected");
  result.fail("Expected HTTP 422");
});
```

`tgam.test(name, fn)` runs a synchronous or asynchronous callback and records pass or failure without stopping the next test. `tgam.assert(condition, message?)` throws on a falsy condition. `tgam.expect(value)` returns these matchers, which throw on mismatch and otherwise return undefined.

- `toDeepEqual(expected)` and `notToDeepEqual(expected)` compare JSON values independently of object key order. Array order matters.
- `toHaveProperty(key)` includes inherited properties. `toBeOneOf(array)` checks membership.
- `toBe(expected)` uses Object.is. `toEqual(expected)` compares JSON text including key order.
- `toBeGreaterThan(number)` and `toBeLessThan(number)` compare numeric values.
- `toContain(value)` checks an array member or substring. `toBeDefined()` rejects undefined. `toBeTruthy()` checks JavaScript truthiness.

`tgam.formatDate("DD/MM/YYYY HH:mm:ss")` uses the client's time zone offset at Send. Supported tokens are `YYYY`, `MM`, `DD`, `HH`, `mm` and `ss` with punctuation or spaces.

`console.log(...values)`, `info`, `debug`, `warn` and `error` write to Results. Logging an error does not throw. Results show the source, phase, time and available line information. Per-source times measure guest work. Phase and total times include client overhead. An uncaught error stops subsequent sources. A pre-request exception prevents HTTP. A post-response exception keeps the response. A terminated worker can lose pending logs.

**Settings → General → Script timeout per phase** defaults to 5 seconds (1–3600). Each phase has its own budget, separate from HTTP and OAuth waits. **Cancel** stops the active step. A 64 MiB Wasm memory ceiling, 8–54 MiB JS heap limit, stack and instruction limits can stop work earlier. Diagnostic output is bounded. Large input, expanded variables or clones can exhaust memory.

Scripts run on Send without an extra trust prompt, including changes by teammates. Review shared scripts and destinations before using real credentials. A script can redirect an authenticated request or share response data. The display and history can mask known credential reflections. Scripts receive the original target preview, including any reflected secrets. Logging or saving a returned credential can disclose it. Never paste secrets into code or logs. History and drafts can retain source and history can retain response data. Reports, session variables and live functions are never restored.

## Multipart and binary

Use `tgam.request.body.multipart.rows()` for ordered copies. File rows have `file.available` and `file.size` in bytes at the start of Send. Select local files through the Desktop or Local Connector picker. Upload only is the default. Enable **Allow script access** for that selection to read `name`, `mime`, `modified` (nanoseconds since the Unix epoch), `bytes(offset?, length?)` or UTF-8 `text(offset?, length?)`. Offsets and lengths count bytes. Upload stream listeners need access to every selected attachment. Scripts cannot open paths or change the original file.

Before sending, call `addText(key, value)`, `addFile(key, name, value)`, `replace(index, value, name?)`, `move(from, to)`, `duplicate(index)`, `remove(index)` or `update(index, patch)` on the multipart object. File data can be text or `Uint8Array` on any host. Indices start at zero. Update the key, enabled state, text value, headers, filename or contentType. Use null to omit the filename or content type. Duplicating a selected file reuses the binding without reading its bytes into the script.

```js
const parts = tgam.request.body.multipart;
parts.addText("tag", "review");
parts.update(0, { value: "revised" });
```

For Binary, `tgam.request.body.file` is file metadata or null. Read inline
hex with `tgam.request.body.hex` or use `setHex("00 ff")` on the body
to replace the outgoing bytes. Whitespace is ignored and variables do
not expand. The raw text accessor does not read binary or multipart data.

After a response, `tgam.response.hex(offset = 0, length = 32)` reads
lowercase hex for a byte range in the first 2 MiB. A range past the
preview throws. `truncated` signals a partial preview. `incomplete` means
the download itself is incomplete. `json()` throws for a truncated preview.
HTTP errors still reach the post-response phase. A target can echo file
contents and credentials into this preview. Avoid logging or sharing them.
A retry reuses the selected file and stops if it cannot be replayed safely.

```js
const r = tgam.response;
if (r && r.bytes >= 4) {
  tgam.test("ZIP signature", () => tgam.expect(r.hex(0, 4)).toBe("504b0304"));
}
```

## Editor and JSON comments

In Scripts, use Ctrl+Space for local suggestions and hover over TGAM names for signatures. Help follows the scripting reference language in Settings → General → Language. The active phase, inherited sources and disabled rows affect suggestions. A diagnostic never executes code. Use the report's source link when a line is available. It refers to the source at execution time.

With **Strip JSON comments before sending** enabled, TGAM removes `//` and `/* … */` comments on the execution copy before pre-request scripts and variable substitution. `tgam.request.body.raw` sees that copy. Quoted URL text and comment markers inside strings remain intact. The editor, saved body and history retain the original template. A script can still use `setRaw` to send deliberately malformed text. TGAM does not strip comments again after a script changes the body. Disable stripping to test literal comments. These rules also apply to QUERY.

## Source, scheduling and skips

`tgam.execution.source` provides `kind`, `id`, `name` and the outer-first `path` through that source. `tgam.execution.testCount` counts tests started by this source, including direct results and skips. It resets on each invocation. `tgam.test.skip(name, reason?)` records a separate result. A rejected async test fails only that test.

Use `await tgam.sleep(ms)`, `setTimeout`, `setInterval` and `setImmediate`. Cancel with `clearTimeout`, `clearInterval` or `clearImmediate`. Timers consume the phase budget. Clear repeating timers to finish. A returned promise left pending with no scheduled work fails the phase.

`tgam.request.skip(reason?, { rollback: true })` immediately ends the pre-request chain, including callbacks. HTTP and post-response do not run. Omitting the options commits staged variable writes. With rollback enabled TGAM discards them. Results distinguish skipped requests from failures.

## Editing and inspection

- `tgam.request.description` gives the request Markdown. Read or set `protocol` (without colon), `hostname`, `port` (string) and `fragment` (without #). An empty port or fragment removes it. Set an explicit authority before accessing components hidden behind `{{host}}`.
- `segments` preserves raw spelling and empty segments. `setSegment(index, value)` encodes a single segment. For `/users/{id}`, use `pathParams.set("id", value)`, `get`, `has`, `entries` or `unset`. Both setters accept `{ encode: false }`. Bindings apply to every occurrence of that name.
- Headers, query and form rows support `insert(index, name, value)`, `move(from, to)` and `renameAt(index, name)`. Indices start at zero and include disabled rows.
- `tgam.request.cookies` offers `entries()`, `get(name, occurrence?)`, `set(name, value, occurrence?)`, `append(name, value)` and `delete(name, occurrence?)`. Occurrences start at zero across enabled headers. `tgam.response.cookies()` returns one record per Set-Cookie line with ordered `attributes` and `raw`. The cookie jar handles automatic storage and replay.
- `tgam.response.id` combines Send ID, attempt and zero-based redirect position. `responses` lists the current attempt's IDs, status codes and request references. Reports and history retain IDs across retries. `statusInfo()` separates `received` from the [standard name](https://www.iana.org/assignments/http-status-codes), `description` and `category`.
- `media()` reports declared `mime`, `charset`, `suffix`, parameters and detected `format` separately. `disposition()` returns `raw`, `type`, `params`, `filename`, `extended`, `decoded` and the download UI’s `suggested` name. `jsonp()` requires a complete preview and returns `{ callback, data }` without executing the wrapper.

## Resolving and transforming data

`tgam.variables.get`, `has` and `source` accept a second argument with ordered scope names or IDs. Pass that array directly to `entries`. `tgam.resolve(value, { scopes, preserveUnresolved: true })` substitutes string values once in a JSON copy, preserving keys and missing or private placeholders. Inspect `tgam.variables.history()` for chronological changes and `changes()` for net changes since Send, including retries.

Writable scopes support `toObject()`, `setMany(object)`, `deleteMany(names)` and `clear()`. Shared scopes also have `enableMany(names)` and `disableMany(names)`. Clearing a scope removes disabled rows too.

```js
const { query, get, merge, groupBy } = tgam.data;
const rows = query(tgam.response.json(), "$.orders[?@.total >= 10]");
const byRegion = groupBy(rows, "shipping.region");
const first = get(byRegion, ["BR", 0], {});
tgam.run.order = merge(first, { reviewed: true });
```

`query` returns a list. Supported JSONPath selectors include names, indices, wildcards, descendants, unions, slices and filters with comparisons, existence, `!`, `&&` and `||`. Unsupported syntax throws. `get` reads own properties by dotted path or key array. `merge` recursively copies objects and replaces arrays. `groupBy` accepts a path or function.

`tgam.utf8.encode(text)` produces bytes. `decode(bytes)` replaces malformed sequences and strips an initial BOM. Set `{ fatal: true, ignoreBOM: true }` to throw on errors and retain the BOM. For chunks use `const d = tgam.utf8.decoder(options)`, `d.decode(chunk, { stream: true })`, then `d.decode()` to finish.

`tgam.uuid()` generates v4 on demand. Specify 1, 4, 6 or 7, or call `tgam.uuid(5, namespace, name)` for v5 (also supports v3). Use `validate`, `version`, `parse` and `stringify` on `tgam.uuid`. `tgam.snowflake({ node: 0, epoch: 1288834974657 })` shows the defaults. Keep the result as a decimal string. Workers share a sequence within one API or desktop instance. Assign distinct node IDs (0–1023) across instances using the same epoch. Clock rollback and timestamps outside the 41-bit range raise errors.

### Script Libraries and comparisons

Open **Scripts → Script Libraries** on a workspace, collection or folder. Enter a name, optionally choose a local JS file, then add or import it. Save the owner to share the source. Requests can inspect inherited definitions and open their owner. TGAM Native JSON preserves libraries with their owners. Omitting scripts also omits libraries.

```js
// Library named orders
exports.total = (rows) => rows.reduce((sum, row) => sum + row.amount, 0);
```

```js
// Post-response
const orders = tgam.library("orders");
const rows = tgam.response.json();
tgam.expect(orders.total(rows), "Invoice").toBe(15);
```

The closest definition wins. Use `tgam.library("orders", "workspace")` or an owner ID to select another. Code loads once per Send on first use. Libraries can call other libraries and export constants, classes and async functions. Cycles fail. The shared source runs inside the same sandbox with `tgam` and `console`.

`toMatchObject(expected)` checks nested properties and accepts additional object keys. Arrays keep their order and length. `toHaveMembers(expected)` compares unordered collections including duplicate counts. Pass `{ ordered: true }` for ordered comparison. Mismatches include the path, expected and received values, and the optional message from `tgam.expect(value, message)`.

**Secure variables.** On a shared scope, `secure(key)` converts an existing variable without changing its enabled state. `setSecure(key, value)` creates or updates an enabled Secure variable. Both use normal staging, conflict and rollback rules. Workspace members with access to that shared variable can read the value. An ordinary update preserves Secure storage.

Use `tgam.request.headers.set("X-Key", "{{vault:apiKey}}")` before Send. `tgam.resolve("{{vault:apiKey}}")` keeps the template opaque. Post-response request inspection shows a mask. To save an authorized login result in the selected shared environment, call `tgam.environment.setSecure("apiKey", tgam.response.json().token)` in the post-response phase. This is synchronous. The usual conflict and rollback rules apply. Members can read the saved value. Review logging, examples and ordinary variable writes separately. Existing interactive shared reads remain available. Personal overrides have no getter. MCP scripts receive placeholders. Interactive post-response code receives the response independently of display masking. MCP scripts use protected response data. Convert vendor Vault calls manually.

**Datasets.** Under Scripts → Datasets, edit a JSON array or import JSON or CSV. The first CSV row supplies column names. Save the workspace, collection or folder. `tgam.dataset(name, scope?)` uses the same lookup order as libraries and returns a mutable array for this Send, including retries. Changes stay local to the Send. Native exports include datasets unless scripts are omitted.

`tgam.csv.parse(text, options)` and `tgam.csv.stringify(rows, options)` use comma separators and double quotes by default. Set `headers: false` for positional arrays. Use `separator` and `quote` to change the dialect. Values stay strings unless you provide a parser callback `convert(value, key, index)`. Invalid input identifies the row.

**Sample data.** Use `tgam.random` or a reproducible generator from `tgam.random.seed(value)`. Call `name(locale?)`, `address(locale?)` or `email(locale?)` with en-US, pt-BR or ja-JP. Use `number(min, max)` for inclusive integers, `timestamp(min, max)` for epoch milliseconds, `boolean(probability)` and `string(length, alphabet)` for other fixtures. These generators are for test data.

In `tgam.resolve`, each occurrence of `{{$uuid}}`, `{{$snowflake}}`, `{{$name}}`, `{{$address}}`, `{{$email}}`, `{{$number}}`, `{{$timestamp}}`, `{{$boolean}}` or `{{$string}}` generates independently. Existing variables take precedence. An explicit scope list disables generation. For identical header and body values, store the generated value once with `tgam.local.set` and reference that key in both places.

**Named results.** Use `tgam.result.text(name, text)` for literal text or `tgam.result.json(name, value)` for an expandable tree and raw JSON. Each result snapshots its input and appears under **Results** with the source, phase and attempt. Results share the diagnostic output budget and lifetime. As with logging, publishing an original response can disclose credentials.

`tgam.result.table(name, rows, columns?)` infers columns from object keys. Supply ordered keys or `{ key, label }` objects for custom headings. Positional arrays require one column per value. Sort by heading, filter rows or click a cell to copy its value. The source data stays unchanged. The viewer accepts up to 128 columns and 50,000 cells within the output budget.

```js
tgam.result.chart("Duration", {
  type: "line",
  labels: ["A", "B", "C"],
  unit: "ms",
  series: [{ name: "Search", values: [20, null, 0] }],
});
```

Use `line`, `bar`, `scatter` (numeric labels) or `pie` (one nonnegative series with up to 100 labels). Each series needs one number or `null` per label. A missing value leaves a gap. Charts accept up to 16 series and 4096 values in total.

**HTTP sizes.** Call `tgam.request.size()` or `tgam.response.size()`. Each of `headers`, `body` and `total` has `bytes` and `accuracy` (`exact`, `estimated` or `unavailable`). An unavailable count is `null`. Headers include the start line. Before Send, estimates use the visible template and can change with substitution, authentication or multipart encoding. After Send, pass a zero-based redirect index for an earlier hop in this attempt. The default is the final hop. Server header sizes are estimates because parsing discards whitespace.

Response sizes include the declared length (`declared`), the bytes received before decoding, `incomplete`, `decoded` and `ratio`. A preview limit does not shorten the count. Decoded size and ratio are unavailable for encoded responses until a successful call to `decoded()`.

**HTML.** `tgam.html.parse(source)` parses a document and `tgam.html.fragment(source)` parses a fragment. Neither fetches resources or runs embedded JavaScript. Use `find(css)` for the first match and `all(css)` for all matches. Selectors support tags, IDs, classes, attributes, descendants, direct children and comma-separated groups. Unsupported syntax raises an error. Read `tag`, edit `text` or `html`, use `get(name)`, `set(name, value)` or `delete(name)` on attributes, detach a node with `remove()` and call `serialize()` to produce markup. Parsing may repair malformed HTML.

## Additional requests and data processing

Call `await tgam.send(target, options)` in either phase. A saved name must be unique. A saved ID selects one request. Its enabled hooks run unless you supply `{ scripts: false }`. For an inline request use an HTTP URL, a definition such as `{ method: "QUERY", url, headers, body }` or an editable `tgam.request.clone()`. Inline requests skip hooks. Each call returns its own response. A transport failure rejects the promise. Check HTTP status separately.

Use `Promise.all` for concurrent calls. Settings → General controls concurrency (1–5) and the guest heap (8–54 MiB). Nesting defaults to five levels. Retry and nesting limits each accept 0–20. The enclosing phase timeout includes children. Cancel stops outstanding work. A retry or rollback cannot undo a target operation. `tgam.execution.parentId` identifies the caller. Pass `{ iteration: { index, count, row } }` with a saved call to supply `tgam.execution.iteration`. Edits affect the temporary row.

**Personal variables.** Use `tgam.personal.has(key, scope)`, `tgam.personal.set(key, value, scope)` and `tgam.personal.delete(key, scope)`. Specify `"environment"` for the selected environment or `"all"` for the fallback. Changes are staged. Use `{{token}}` for substitution. There is no plaintext getter.

**GraphQL.** In GraphQL body mode edit the operation, variables and operation name or the JSON representation. Use `tgam.request.body.graphql()` and `tgam.request.body.setGraphql(query, variables, operationName)`.

**Transfer.** Register `tgam.onChunk("download", listener)` or `tgam.onChunk("upload", listener)` before Send. The listener receives `{ direction, bytes, done, error, attempt }`. TGAM waits for its promise before advancing. Return false to interrupt the transfer. Process bytes in the listener and use the final notification to check completion. Host operations are unavailable inside a listener. Protected OAuth flows and upload-only files restrict byte access.

After Send, `tgam.response.range(offset, length, format)` reads downloaded bytes, including negative offsets from the end. Iterate `chunks(65536)` for large bodies. `read(format)` requires a complete download. Choose `"bytes"`, `"text"`, `"json"`, `"hex"` or `"base64"`. A memory error calls for a smaller range. For a data URI combine the media type with `";base64,"` and the full Base64 result.

**Compression.** Set `Accept-Encoding` as a header. The default is identity. Enable preview decoding in Headers or set `tgam.request.decompress`. An incomplete, unsupported or oversized compressed preview retains its original bytes. Use `tgam.response.encoding()` to compare declarations and signatures, `decoded(format)` for expanded data and `read(format)` for the original bytes. `tgam.compress(format, input, options)` and `tgam.decompress(format, input, options)` accept text, bytes or arrays of byte chunks. Formats are `gzip`, `deflate`, `raw`, `br` and `zstd`. Use `level` for compression and `limit` for output bytes, up to 10 MiB.

**Dates.** `tgam.date(input, { format, zone, locale, disambiguation, keepLocalTime })` returns a Moment value. Use UTC, a fixed offset or an IANA zone. Ambiguous or skipped wall times require `"earlier"` or `"later"`. Clone a value before arithmetic to keep the original.

**SOAP.** Check `tgam.error` for transport failures. For an HTTP response, `tgam.xml.soap(tgam.response.body)` returns `{ version, fault }` or throws for invalid envelopes. A fault has `code`, `subcodes`, `reason`, `role`, `node` and `detail`. Otherwise `fault` is `null`. Use `tgam.request.body.setRaw(xml)` to keep SOAP mode.

Use `tgam.xml.envelope("1.2", xml)` to wrap an element and `tgam.xml.soapBody(source[, replacement])` to read or replace the body contents. A pre-transmission script runs after WS-Security. Changes made with `tgam.request.body.setRaw(xml)` go out without another XML signature. In post-response scripts inspect `tgam.response.soapDiagnostics` and `tgam.response.attachments` when present. A SOAP Fault fails the default verdict even on HTTP 200. Use `tgam.request.pass("expected fault")` to override it.

Use `tgam.xml.validateSoap(source, schemas)` for a `{ valid, errors }` report. Omit the array of XSD strings to use the operation's schemas. `await tgam.xml.issueToken("Issue token")` sends the named WS-Trust request without its scripts. `tgam.xml.requestedToken(source)` extracts the single issued token.

**Schema and XML.** `tgam.validate(value, schema, { draft, references })` returns `{ valid, kind, errors }`. Specify `"04"`, `"06"`, `"07"`, `"2019-09"` or `"2020-12"`. Map reference URIs to schemas in the options. Use `tgam.xml.parse(source)`, `tgam.xml.query(node, xpath, namespaces)` and `tgam.xml.serialize(node)` for XML. For explicit local retrieval use `await tgam.validateAsync(value, schema, options)` or `await tgam.xml.parseAsync(source, options)` with `external: true`. Map a URI to a selected readable attachment slot in `files`. Set `maxResources` and `maxBytes` to bound resolution. External XML declarations are limited to named entities. Server never fetches external resources through these helpers.

**Execution host.** Desktop runs locally. In the browser, choose **Account → Settings → Workspace → Database Connections → Execution host → Local Connector**. Start the installed TGAM Desktop release once to register the `tgam-connect` protocol. Approve the site in the native prompt. Pairing applies to that tab and ends on disconnect or after 15 minutes of inactivity. A Send keeps its host for scripts, nested calls, retries and HTTP. Losing a connection never triggers automatic replay. In Server mode, a database call throws when reached. Local attachments, proxies and client certificates require local execution.

**Database profiles.** Under Database Connections select a workspace, give the profile a name, choose its driver, set credentials and test the connection. Profiles are private by default. Sharing publishes the connection definition. Each member saves their credentials and file selections in their local Vault. For each field the selected environment's personal override takes precedence over the all-environments override, then the definition. Clear an override to inherit again. Enable read/write for fixture changes. Use a database account with the corresponding privileges. SQL Server read-only profiles require a read-only database. Oracle requires Oracle Client libraries on the execution host.

Call `tgam.database.query(name, sql, params?)` with scalar positional values. Use `$1` for PostgreSQL, `@P1` for SQL Server, `:1` for Oracle and `?` for SQLite, MySQL/MariaDB and Firebird. The result has `rows` and `affected`. Each call opens a fresh connection. Successful writes persist even if the script later fails or skips HTTP. Use a separate cleanup query for fixtures.

```js
const result = tgam.database.query(
  "Orders",
  "SELECT id FROM orders WHERE id = $1",
  [42],
);
tgam.assert(result.rows.length === 1);
```

**Routing.** Create a proxy or certificate profile under Database Connections. Choose its name in Authorization or call `tgam.request.proxy(name)` or `tgam.request.certificate(name)` before sending. Pass `null` to clear a selection. System proxy mode reads the execution host's proxy environment variables. Enter comma-separated domains for bypass. Proxy username and password accept a complete variable reference such as `{{token}}`. Use a local PEM pair or PKCS#12 bundle. Without a selection, TGAM matches the HTTPS hostname and port. Check `tgam.response.routing?.proxy` for `used` and `bypassed`. The `certificate` entry has `subject`, `issuer`, `expires` and a SHA-256 `fingerprint`. Only `presented` signals that the TLS implementation reported sending a certificate.

### Authentication and signing

Choose a scheme under **Authorization** to see the JSON options. Use variable references for secrets. A literal key is saved with the item. The same options work in pre-request scripts. Start with `const auth = tgam.request.auth`.

- `auth.oauth("Billing", { placement: "header", prefix: "Bearer" })` changes this Send. In either phase `auth.status()` shows configuration and token status. `auth.refresh()` refreshes an eligible personal grant independently of the override.
- `auth.jwt({ key: "{{jwtKey}}", claims: { sub: "42" }, expiresIn: 300 })` signs after substitution. Set `timestamps: false` for explicit dates. `tgam.jwt({ algorithm: "HS256", key: { personal: "jwtKey" } })` returns a token. JWT supports HMAC, RSA, RSA-PSS, ECDSA, EdDSA and explicit `none`.
- `auth.aws(options)` signs the final request. Use `placement: "query"` for a URL signature. `tgam.presign({ url, accessKey, secretKey, region, service, expires: 900 })` returns the URL without sending. The endpoint or a proxy can log query credentials.
- `auth.oauth1(options)` supports header, query and form placement. For a three-legged flow, request temporary credentials in the editor, open the authorization URL, then exchange the verifier. Copy the issued token and secret to personal variables before closing the editor.
- `auth.hawk(options)` accepts `payloadHash: true`. `auth.edgegrid(options)` signs the selected headers and up to `maxBody` bytes of POST data.
- `auth.digest(options)` negotiates automatically. Set `automatic: false` and provide the challenge fields to sign manually. `auth.ntlm(options)` defaults to NTLMv2. Select `version: 1` for NTLMv1. `current: true` uses Windows SSPI on Windows Desktop or the Local Connector. `auth.negotiate(options)` uses local Kerberos with optional `spn`. To allow NTLM fallback through Windows Negotiate, set `ntlmFallback: true`. `kerberosOnly: true` takes precedence. Challenge exchanges do not consume a script retry.

### Cryptographic data

Use text or `Uint8Array`. With `const c = tgam.crypto`, use `c.hash("SHA-256", data)`, `c.digest("SHA-256").update(a).update(b).finish("base64")` or `c.hmac("SHA-256", key, data)`. Digests include MD5, SHA-1, SHA-2 and SHA-3. Output options include `hex`, `base64`, `base64url`, `bytes` and `text`.

Use `c.sign(options, data)` and `c.verify(options, data, signature)` with PEM keys for RSA, RSA-PSS, ECDSA or EdDSA. A mismatch returns false. An invalid key or unsupported algorithm throws. A key such as `{ personal: "signingKey" }` is resolved by the API without returning the stored value to the script.

`const encrypted = c.encrypt({ key }, data)` defaults to AES-GCM. Use `c.decrypt({ key, iv: encrypted.iv, tag: encrypted.tag }, encrypted.data)` to recover bytes. Authentication failure throws. Options include `aad`, `keyEncoding`, `encoding`, AES-CBC, AES-CTR and RSA-OAEP.

### Target cookies

Open **Headers → Cookie manager** to import, edit and clear cookies or disable automatic handling on this device or request. The default jar lasts for the tab session. Persistent storage keeps the jar in this browser profile across sign-outs. Each account, workspace, environment and execution host has a separate jar. Manual Cookie headers take precedence. Redirects and retries re-evaluate stored cookies.

In either phase, `const jar = tgam.cookies.jar` gives access to `jar.list(url)`, `jar.get(url, name, path)`, `jar.set(url, "id=42; Path=/; HttpOnly")`, `jar.delete(url, name, path)` and `jar.clear(url)`. The path argument is optional. Script access includes HttpOnly cookies and defaults to the original request domain. The manager also offers selected domains or unrestricted access within the current jar.

### Workspace packages

In **Account → Settings → Workspace → Packages**, choose the workspace, find a public npm package and select an exact version. Review direct and transitive dependencies, usage and sizes before activation. Lock a version to skip bulk updates. Unlocking leaves it installed. Export or import the manifest with its lockfile, or restore an earlier revision. Changes affect new Sends.

After installing `is-odd`, use `tgam.package("is-odd")(3)` in a hook or library. Direct `tgam.package(name)` calls with dynamic names load the entire manifest. Use literal calls for smaller downloads. TGAM resolves both phases and inherited hooks before starting the request. Retries retain those bundles. Desktop verifies and caches them by hash. A zero storage budget disables caching.

TGAM prepares JavaScript without running installation scripts. Each package executes without `tgam` or host APIs. Call synchronous exports with JSON arguments and return JSON data. Packages that require native modules, a DOM or Node APIs are incompatible. Each bundle can be up to 4 MiB. The total limit is 16 MiB per workspace and 10 MiB per Send.

### Snippets, console and visualizations

Open **Snippets** in the script editor. Choose a phase and save a personal or shared snippet. **Insert** copies the text into your script. Use `${1:value}` for an editable field and Tab to step through fields. Later edits leave inserted code unchanged.

**Console** collects output for your Sends across request tabs, independently of history. Filter by Send, request, environment, phase or severity. Copy and export use the filtered entries. Storage is session-only by default. Set a size and retention limit to keep the console on this device. Printed text can include credentials.

Use `tgam.result.visualize("Order", "<p>{{id}}</p>", { id: "001" })` in either phase. Open **Visualize** next to the response. Templates run on the frontend inside a sandbox. Handlebars and inline JavaScript receive only the supplied data, available as `window.data`. External resources are blocked by default. In Settings choose selected domains or unrestricted access for this device. External scripts can read the visualization data.
