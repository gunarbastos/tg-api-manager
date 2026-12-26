# Requestly and Postman script conversion

TGAM translates JavaScript during file analysis. The importer does not execute
the source. Filter by **Script warnings** to find affected items. Each item
shows the phase, expression and explanation for each warning. Warnings do
not prevent import. The original is stored
alongside the converted hook. TGAM runs enabled hooks on Send.

For behavior across clients, see the [HTTP scripting capability review](scripting-capabilities.md).
It covers phase, lifetime, duplicate handling and other differences that can
change the result of a translated script.

## Translation matrix

The rows below describe the syntax the converter recognizes. The two vendor
columns show input patterns. They do not imply that every vendor release
provides each spelling. In the table, `x` denotes an expression.

| Requestly input                                                      | Postman input                                                 | TGAM result                                 | Coverage and limits                                                                               |
| -------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `rq.test(name, fn)`                                                  | `pm.test(name, fn)`                                           | `tgam.test(name, fn)`                       | Synchronous callback                                                                              |
| `rq.response.to.have.status(n)`                                      | `pm.response.to.have.status(n)`                               | `tgam.expect(tgam.response.status).toBe(n)` | Numeric HTTP status                                                                               |
| `rq.response.code`, `statusCode`                                     | `pm.response.code`, `statusCode`                              | `tgam.response.status`                      | Post-response only                                                                                |
| `rq.response.text()`                                                 | `pm.response.text()`                                          | `tgam.response.body`                        | Available response preview                                                                        |
| `rq.response.json()`                                                 | `pm.response.json()`                                          | `tgam.response.json()`                      | Requires complete JSON                                                                            |
| `rq.request.method`                                                  | `pm.request.method`                                           | `tgam.request.method`                       | Method string                                                                                     |
| `rq.request.body.raw`, `rq.request.body`                             | `pm.request.body.raw`, `pm.request.body`                      | `tgam.request.body.raw`                     | Text reads, including `JSON.parse`. No vendor body object                                         |
| `rq.request.body.raw = x`                                            | `pm.request.body.raw = x`                                     | `tgam.request.body.setRaw(x)`               | Standalone assignment before Send                                                                 |
| `rq.environment`                                                     | `pm.environment`                                              | `tgam.environment`                          | Selected environment required                                                                     |
| `rq.collectionVariables`                                             | `pm.collectionVariables`                                      | `tgam.collection`                           | Enclosing collection required                                                                     |
| `rq.globals`                                                         | `pm.globals`                                                  | `tgam.workspace`                            | Shared workspace                                                                                  |
| `rq.variables`                                                       | `pm.variables`                                                | `tgam.variables` reads, `tgam.local` writes | Local writes last for this Send                                                                   |
| `rq.setEnvironmentVariable`, `rq.environment.setEnvironmentVariable` | `postman.setEnvironmentVariable`, `pm.setEnvironmentVariable` | `tgam.environment.set`                      | Legacy calls. The converter also recognizes get and clear                                         |
| `moment().format(pattern)`                                           | `moment().format(pattern)`                                    | `tgam.formatDate(pattern)`                  | Current date at the client's offset. Literal pattern with YYYY, MM, DD, HH, mm, ss and separators |
| `uuid.v4()`                                                          | `uuid.v4()`                                                   | `tgam.uuid()`                               | Up to 32 client-generated UUIDs per Send, shared by both phases and retries                       |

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

## Activation, export and remaining gaps

- The import dialog honors disabled hooks. Missing activation flags default to
  enabled. Postman events for the same phase share one TGAM hook. When their
  states differ, only active code runs. Original event boundaries and states
  are retained for export. Requestly 1.0 export uses script strings, which
  cannot express disabled state.
- Native export retains TGAM code. Export back to the original vendor uses
  stored vendor source by default. TGAM reports local edits, missing source
  and unsupported target formats. It cannot translate arbitrary TGAM code
  back to another runtime.
- The converter parses the result in a strict function and checks recognizable
  API names and phase restrictions. A successful check cannot verify dynamic
  method names, shadowed variables, inferred types, data availability, or
  complete behavior in the source client.
- Network calls, arbitrary modules, workflow jumps,
  additional Moment operations and other assertion chains require manual
  work. Warnings do not block import. Unsupported code can fail on Send.
- Threat classification is deferred until after 1.0. Syntax checks cannot
  establish where a script will send data. The isolated runtime still has
  its normal restrictions. A pre-request hook can change the destination.

## Extending the matrix

Run `npm run scripts:build`, `npm run build:api` and
`node --test tools/interchange.test.mjs tools/scripts.test.mjs`. The
interchange suite converts paired synthetic scripts and runs them through
the real guest. It checks the resulting body, staged variable scopes,
assertions and warnings. Add a positive case and a negative case when
extending `apps/web/src/exchange/convert.ts`. Keep the editor member list,
guest matchers and scripting references aligned.
