# Safe scripting · owner review

Decisions 1–50 were agreed in discussion. The owner reviewed 51–70 and accepted the recommendations except for the qualifications on 53, 54 and 57. Decisions 53, 54 and 57 below incorporate that feedback. The one-retry limit is the implementation choice for review. Functional QA, the approval commit and the merge are separate.

## 9 · Credentials and OAuth

51. [Should personal overrides work by reference only?](#private-values) **Yes.** Keep their values out of script inputs, including explicit resolution. Permit a temporary replacement without reading the old secret.
52. [Should TGAM retain control of OAuth grants?](#private-values) **Yes.** Select an existing named configuration. Keep acquisition and revocation in Authorization. Scripts may inspect non-secret status and request a refresh.
53. [Should scripts receive a protected view of the response?](#private-values) **No.** Deliver the original response to the post-response script within the 2 MiB preview limit introduced in 4.1. Preserve protection for display and history. Allow exact token extraction and reuse.

## 10 · Additional requests

54. [Should a Send execute one target operation?](#network-and-lifetime) **By default, yes.** Outcomes are success or failure. Post-response code alone can explicitly retry the same request once. The limit applies per request. [#32](scripting-capabilities.md#who-controls-execution-e7) adds explicit saved and inline calls.
55. [Should scripts be synchronous?](#network-and-lifetime) **Revised in [#32](scripting-capabilities.md#e9-decisions).** Each source waits for promises, named tests and timers. Background work cannot outlive its source.

## 11 · Assertions

56. [Should named tests and simple expectations ship now?](#testing-and-inspection) **Yes.** Record pass, failure and message per test. Continue after a failed test.
57. [Should status expectations be explicit?](#testing-and-inspection) **Yes.** A 401 can pass a test. No implicit success check or retry. Record a result directly with `tgam.test.pass` or `tgam.test.fail`, or mark the current test with the callback's `pass` or `fail` method.

## 12 · Debugging

58. [Should each Send have a bounded diagnostic report?](#testing-and-inspection) **Yes.** Identify phase, source, errors, console output and timing. Keep any response on post failure.
59. [Should failures stop later scripts in that phase?](#testing-and-inspection) **Yes** for uncaught errors. Preserve completed results where available. Failed named assertions remain independent.

## 13 · Editing

60. [Should Scripts join the existing editor tabs?](#editing-and-review) **Yes.** Separate Pre-request and Post-response, inspect inherited sources, preserve Save, Send and both layouts.
61. [Should we keep the plain editor for this release?](#editing-and-review) **Revised.** The editor includes source locations, live diagnostics, highlighting, completion and navigation to script libraries.
62. [Should output stay with its request?](#editing-and-review) **Yes.** Keep per-request reports and provide a separate personal workspace console.
63. [Should session variables be directly editable?](#editing-and-review) **Yes.** Inspect, change or clear values for the active workspace tab and environment.

## 14–15 · Lifecycle and storage

64. [Should each Send use a fixed context?](#network-and-lifetime) **Yes.** Capture the environment, ancestors, variables and script sources. No implicit reruns or switching the destination during confirmation.
65. [Should the same Cancel action stop any phase?](#network-and-lifetime) **Yes.** Abort on closing the request or losing the owning session. Keep ordinary tab switching independent.
66. [Should history and recovery exclude runtime data?](#editing-and-review) **Yes.** Retain script source with the original definition and encrypted drafts. Never recover an in-flight interpreter or replay a Send.
67. [Should a failed commit leave the target response available?](#network-and-lifetime) **Yes.** Surface conflicts separately. A local rollback cannot undo remote effects or a database commit already completed.

## 16–19 · Compatibility and acceptance

68. [Should the API be TGAM-specific?](#future-work) **Yes.** Keep JavaScript source and documented semantics. Use managed workspace packages. Source conversion, SOAP and UI runners have separate scopes.
69. [Should the existing fixtures drive QA?](#future-work) **Yes.** Supply ready-made examples, a local OAuth flow, failure cases and separate server and desktop evidence.
70. [Should functional QA be a single handoff?](#future-work) **Yes.** Include the bilingual library reference, migration and regression checks, Linux standalone build and limitations.

## Private values

A script can change a request even if it cannot read a secret. Shared definitions remain trusted. Review a destination before using real credentials. An inherited token can authenticate a QUERY without entering the script. A test can supply a deliberately invalid token instead. A key used to sign arbitrary data would require exposing it or designing a separate signing operation. Neither is implicit in credential substitution.

A filter cannot distinguish a token deliberately returned at login from an echoed secret. Even a short match could damage a number in JSON. Each host therefore keeps the original response with the worker and masks a separate display copy. The script can see all response headers and any credential the target sends back. Treat console output, response-derived values and especially writes to shared scopes as disclosures to their readers.

## Network and lifetime

A 401 with an expired token and a 401 with denied access can lead to different outcomes. The script can mark success or failure without changing HTTP status or test counts. It can explicitly request one more transfer after updating a variable. A one-retry ceiling bounds accidental repeats, including requests with side effects. The original template, pre-request state, target checks, OAuth confirmation rules and single Cancel button carry through. See the [worked example](scripting-qa.md#two-different-401-responses).

Session changes belong to the originating tab and environment. Persistent changes compare each touched variable inside one transaction. Another request can update an unrelated variable. Different writes to the same key conflict. Cancel before commit discards staged changes. If a connection is lost during commit, reload before deciding whether to retry. Never repeat the target operation automatically.

## Testing and inspection

An assertion inside a named test is an observation. An uncaught exception outside it means the script could not finish. This distinction permits collecting several failed expectations and still extracting an ID for debugging. A killed interpreter may lose output it has not returned. Timing the HTTP operation independently avoids blaming a slow script on an API.

## Editing and review

The script editor uses CodeMirror. Exercise diagnostics, completion and snippets across Chromium, WebKitGTK and WebView2. Keeping the report in its originating tab makes simultaneous failures easier to compare and avoids retaining console output in history.

## Future work

The versioned behavior described in the library reference is the compatibility commitment. Imports need a disabled-by-default preview and explicit conversion of foreign APIs. Libraries are scoped to their workspace, collection or folder. Automation needs an execution identity, budgets and renewal policy. Neither a collection runner nor external infrastructure is needed for functional QA.

## Evidence and trade-offs

[Requestly's scripting overview](https://requestly.com/features/pre-post-request-scripts/)
describes JavaScript hooks, mutable requests and carrying extracted values
between requests. [Postman's execution order](https://learning.postman.com/docs/tests-and-scripts/write-scripts/intro-to-scripts/)
documents collection, folder and request order in both phases. These are
documented reference behaviors. TGAM adds the workspace level and per-source
exceptions. The stable contracts to review most closely are ordering, lookup
priority, staged persistence and the public `tgam` API. An importer would
have to translate those semantics and disclose differences before enabling code.

A smaller expression language could handle simple substitutions cheaply.
It would require new syntax or helpers for JSON traversal, error branches
and tests. An in-process native interpreter would reduce startup cost but
make forced termination and native faults harder to contain. Running in the
WebView would tie behavior to the installed browser and expose the wrong
execution host for web users. [Node's VM documentation](https://nodejs.org/api/vm.html)
explicitly warns against using its contexts for isolation.

The chosen process and [WebAssembly boundary](https://webassembly.org/docs/security/)
cost startup time and memory for each Send. In return both clients use the
same JavaScript implementation, a small set of host imports and a worker
that the supervisor can kill. [Wasmi fuel metering](https://docs.rs/wasmi/latest/wasmi/struct.Config.html#method.consume_fuel)
adds a separate computation bound. Regression tests inspect the actual compiled
imports, exercise the guest and kill a loop on both execution hosts. Engine
and compiler updates require an explicit version review, renewed archive
hashes, rechecking that import list and repeating the isolation tests.

### Where to check the decisions

- **51–55** — [Credentials and host responsibilities](architecture.md#safe-scripting) and [OAuth QA](oauth-qa.md).
- **56–59** — [Assertions, diagnostics and deadlines](scripting-en-US.md#tests-output-and-limits).
- **60–63** — [First Send](scripting-en-US.md#first-send) and [the editor walkthrough](scripting-qa.md#edit-and-debug-without-saving).
- **64–67** — [Variables](scripting-en-US.md#variables), [API lifecycle](api.md#safe-scripting) and [recovery](desktop-qa.md).
- **68–70** — [Roadmap](roadmap.md), [QA checklist](scripting-qa.md) and [Portuguese library reference](scripting-pt-BR.md).
