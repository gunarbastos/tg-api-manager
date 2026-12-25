# TGAM scripting reference · en-US

[Português](scripting-pt-BR.md) · [日本語](scripting-ja-JP.md) · [Try the lab](scripting-qa.md) · [Design review](scripting-decisions.md)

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

Each source is a strict synchronous JavaScript function with `tgam` and `console`. A top-level `return` ends that source. Declarations are private to it. One disposable interpreter spans both phases of one Send. Use `tgam.run` for values, functions or arbitrary objects between sources. No network API, package loader, browser, Node, Tauri, filesystem, process or OS environment access. No timers or asynchronous completion. Returned promises and queued jobs can fail the phase.

`tgam.execution` is read-only. `id` identifies the Send. `phase` is `"pre-request"` or `"post-response"`. `location` is `"server"` in the browser and `"desktop"` in Tauri. `workspace`, `collection`, `request` and `environment` give names. Their IDs are `workspaceId`, `collectionId`, `requestId` and `environmentId`. Missing selections and an unsaved request ID are null. `folders` and `folderIds` are outer-first arrays.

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

`tgam.request.body.mode` returns None, JSON, Text, XML, Form, Multipart or Binary. `raw` returns text, an encoded form or an empty string. `json()` parses a fresh value or throws. Set **Content-Type explicitly** for text and Form, including on QUERY. Every setter below returns undefined and accepts a final optional `{ resolve: false }` to send literal braces. The default substitutes `{{name}}` once.

- `setJson(value, options?)` serializes a JSON value. `setText(text, options?)` and `setXml(text, options?)` select the corresponding text mode.
- `setRaw(text, options?)` keeps JSON, XML or Text and otherwise selects Text. Use it to send malformed data deliberately.
- `setForm([[key, value], ...], options?)` replaces the URL-encoded form with ordered string pairs. `form` supports the row methods above.
- `clear()` selects None and sends no body.

### Authentication

`tgam.request.auth.mode` and `source` identify the selection and where it came from. The following pre-request methods return undefined. `none()` turns off generated auth. `reset()` restores the initial choice. `bearer(token)`, `basic(user, password)` and `apiKey(name, value, where?)` take strings including references such as `"{{password}}"`. Use `"header"` (default) or `"query"` for `where`. Generated auth replaces matching rows. Remove an explicit Authorization header separately for an anonymous test.

`oauth(name)` selects an existing named configuration. Review credentials and acquire the grant in Authorization for that client and environment. Provider settings use saved values. TGAM handles refresh and any destination confirmation after pre-request. Confirming does not rerun the script. No grant, refresh token or client secret getter is available.

## Variables

Lookup priority is **local → session → personal → selected environment → inner to outer folders → collection → workspace**. Disabled shared rows are skipped. `tgam.resolve(text)` returns one substitution pass. A missing or private value throws. The host can still substitute private references in an outgoing template.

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

| API                                                        | Post-response behavior                                                                                                                                                                           |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tgam.request.outcome`                                     | Read-only. Initially `"success"` for HTTP 200–299 or `"failure"` for other statuses and transport failures. Undefined before the transfer.                                                       |
| `tgam.request.pass(reason?)`, `tgam.request.fail(reason?)` | Set the request outcome and an optional string reason shown in Results. Return undefined. The HTTP status, `tgam.response.ok`, named tests and variable commit rules stay independent.           |
| `tgam.request.retry(reason?)`                              | Explicitly schedule one more transfer after the current post-response chain. Returns true if scheduled. A second retry returns false and logs a warning. No response triggers a retry by itself. |
| `tgam.execution.attempt`                                   | One for the first attempt, two during the retried response.                                                                                                                                      |

The last accepted directive wins. A later pass or fail cancels a scheduled retry. Use `return` to finish the current source. An uncaught exception aborts the chain. A retry reuses the pre-request template, re-resolves references against staged values, repeats normal authorization checks and runs post-response again with a fresh outcome. Pre-request runs once. The interpreter, `tgam.run` and variable changes span both attempts. Only the final changes commit. The report retains the first status, reason, timing and events. HTTP and post times are cumulative. The response pane shows the latest result. Each post-response invocation gets its own deadline. Retrying a write can repeat side effects.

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

`tgam.test(name, fn)` runs a synchronous callback and records pass or failure without stopping the next test. `tgam.assert(condition, message?)` throws on a falsy condition. `tgam.expect(value)` returns these matchers, which throw on mismatch and otherwise return undefined.

- `toDeepEqual(expected)` and `notToDeepEqual(expected)` compare JSON values independently of object key order. Array order matters.
- `toHaveProperty(key)` includes inherited properties. `toBeOneOf(array)` checks membership.
- `toBe(expected)` uses Object.is. `toEqual(expected)` compares JSON text including key order.
- `toBeGreaterThan(number)` and `toBeLessThan(number)` compare numeric values.
- `toContain(value)` checks an array member or substring. `toBeDefined()` rejects undefined. `toBeTruthy()` checks JavaScript truthiness.

`tgam.uuid()` returns a fresh UUID v4 from the client pool of 32 per Send. `tgam.formatDate("DD/MM/YYYY HH:mm:ss")` uses the client's time zone offset at Send. Supported tokens are `YYYY`, `MM`, `DD`, `HH`, `mm` and `ss` with punctuation or spaces.

`console.log(...values)`, `info`, `debug`, `warn` and `error` write to Results. Logging an error does not throw. Results show the source, phase, time and available line information. Per-source times measure guest work. Phase and total times include client overhead. An uncaught error stops subsequent sources. A pre-request exception prevents HTTP. A post-response exception keeps the response. A terminated worker can lose pending logs.

**Settings → General → Script timeout per phase** defaults to 5 seconds (1–60). Each phase has its own budget, separate from HTTP and OAuth waits. **Cancel** stops the active step. A 64 MiB Wasm memory ceiling, 54 MiB JS heap limit, stack and instruction limits can stop work earlier. Diagnostic output is bounded. Large input, expanded variables or clones can exhaust memory.

Scripts run on Send without an extra trust prompt, including changes by teammates. Review shared scripts and destinations before using real credentials. A script can redirect an authenticated request or share response data. The display and history can mask known credential reflections. Scripts receive the original target preview, including any reflected secrets. Logging or saving a returned credential can disclose it. Never paste secrets into code or logs. History and drafts can retain source and history can retain response data. Reports, session variables and live functions are never restored.

## Multipart and binary

Use `tgam.request.body.multipart.rows()` for ordered copies. A file row
has `file.available` and `file.size` in bytes. A selected empty file has
size zero and can be available. The metadata reflects the start of Send.
The picker, paths, selected filenames, tokens, file bytes and downloads
are unavailable to scripts. A custom outgoing filename is shared text.

Before sending, use `addText(key, value)`, `move(from, to)`,
`remove(index)` for text rows or `update(index, patch)` on the multipart
object. Indices start at zero. Supported changes are key, enabled, value
for text, headers as an array of field rows, filename and contentType.
Use null to omit a filename or content type. Disable a file row to skip
it. Scripts cannot select or introduce local files.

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
