# #32 · Scripting recommendations for review

[Redmine #32](http://tgtracker.localhost/issues/32) · [Full comparison and decisions](scripting-capabilities.md) · [Import and export work #33](http://tgtracker.localhost/issues/33)

**20 proposals for review · 6 testing and presentation · 14 utilities.** Each entry identifies a capability to add beyond what TGAM already covers. These recommendations follow the general decision rules and were not reviewed individually. All remain open to revision. To request a change, use the ID beside the title.

## How to read the recommendations

- **Keep existing behavior** wherever scripts can already produce the same result and conversion preserves the original behavior. The importer can translate several vendor calls to the same TGAM operation. The examples below identify the gaps that justify each addition.
- **Execution** follows the selected host for the Send. Ordinary operations work on Desktop, the web Local Connector and the web Server. External resource retrieval during schema or XML processing is local only. Server mode reports an unsupported operation when a required reference needs fetching. It never forwards work to another host.
- **Compatibility** includes returned values, failure behavior, evaluation order and visible side effects. For each direction, test these against the source client. If a destination cannot represent a behavior, explain the difference during review and preserve the original source.
- **Dependencies** remain a separate engineering decision. These recommendations approve no packages.

## Testing and presentation

### T4.2 · Complex comparisons and failure details

**Add** nested and partial object matches, ordered and unordered collection comparisons, and a failure report with the mismatched path, expected value, actual value and custom message. Retain simple predicates and existing deep JSON equality.

**Check** that a mismatch at `orders[2].price` identifies that path. An unordered comparison must still distinguish two copies of a value from one. Preserve the source comparison semantics when translating strict equality.

### T5 · JSON Schema validation

**Add** validation of script values and complete JSON responses. Support draft-04, draft-06, draft-07, 2019-09 and 2020-12. Honor an explicit dialect and preserve vendor defaults on import. Report instance paths, schema paths and failing keywords. Separate invalid data from an invalid schema, unavailable references and unsupported validation features.

Resolve embedded and workspace-provided references on all hosts. Fetch external references only when selected on Desktop or the Local Connector. Apply destination checks and configurable resource limits. A failed resolution or exhausted budget must never produce a passing test.

**Check** that a self-contained schema runs in Server mode. A required external reference without a local copy must fail there before any network call.

### T6.2 · Reusable script snippets

**Add** user-authored snippets alongside the [existing phase-aware completions](../apps/web/src/edit/assist.ts). Let users name, edit, search and insert personal or workspace snippets, with editable placeholders. Insertion copies the text into the script. Use a library when callers need to share subsequent edits.

**Check** that editing a snippet leaves previously inserted code unchanged.

### T7.1 · Plain text and structured results

**Add** named results for text and structured values alongside existing logs and assertions. Show JSON as an expandable tree with a raw view. Keep output tied to the originating request, phase and attempt. Apply the user’s existing display and masking choices.

**Check** that a string containing markup displays literally and a numeric-looking string keeps its type.

### T7.2 · Tables

**Add** tables from arrays of objects or rows with declared columns. Support column order, labels, sorting, filtering and copying selected values. Preserve the underlying data when changing the view.

**Check** that sorting a displayed table leaves the array available to later assertions in its original order.

### T7.3 · Charts

**Add** line, bar, scatter and pie charts from script data. Support labels, multiple series where applicable, units and a view of the source values. Keep rendering in the UI.

**Check** that a missing measurement stays distinct from zero and that retries remain identifiable.

## Text, time and generated data

### U2 · UTF-8 encoding and decoding

**Add** direct conversion between text and byte arrays, including incremental decoding, handling of the byte order mark and selectable replacement or failure for malformed input. Respect the script memory budget. Existing Base64 and hex operations can consume the resulting bytes.

**Check** a multibyte character split across two chunks and an invalid final byte in both error modes.

### U3.1 · Date parsing, custom instants and arithmetic

**Add** explicit input patterns, strict parsing, calendar arithmetic and differences between supplied instants. Retain JavaScript Date for supported epoch, ISO and elapsed-time operations.

**Check** that adding a calendar month at the end of January follows the source client’s month-end behavior. Invalid input must not silently become the current time.

### U3.2 · Custom date and time formats

**Add** formatting of arbitrary instants with fractional seconds, month and weekday names, clock variants, offset tokens, localized names and literal text. Preserve existing format patterns.

**Check** that an imported pattern using a literal T and milliseconds formats the supplied instant, independently of the Send time.

### U3.3 · UTC and fixed offsets

**Add** explicit UTC and fixed-offset selection for parsing and formatting, including non-hour offsets. Distinguish converting the same instant to another offset from keeping the clock fields and changing the instant.

**Check** that 23:30 UTC displays as 05:00 the next day at +05:30 on every execution host.

### U3.4 · Named time zones and daylight saving time

**Add** named IANA zones for arbitrary dates. Apply the rules for the requested date and let scripts resolve ambiguous or nonexistent local times explicitly. Report unknown zones.

**Check** both occurrences of a repeated local time and a skipped time during a daylight saving transition.

### U4.2 · Dynamic test data and repeated substitutions

**Add** generated names, addresses, email addresses, numbers, booleans, timestamps and strings. Support locale and range options where applicable, plus seeded generation for reproducible tests. Preserve source behavior for repeated placeholders. Allow a script to generate once and reuse that value.

**Check** that two independent substitutions can differ while a saved value used in a header and body matches exactly.

## Structured formats

### U6.1 · XML parsing, querying, editing and serialization

**Add** namespace-aware parsing, XPath queries, edits and serialization. Preserve significant whitespace and mixed content. Report malformed input with its location. Keep external resolution off by default. Explicit external retrieval is local only, with file access limited to user-selected files. Bound expansion and report limit failures.

**Check** that same-named elements in different namespaces remain distinguishable and Server mode never fetches an external entity.

### U6.2 · HTML parsing, querying, editing and serialization

**Add** HTML parsing with recovery for malformed markup, CSS selectors, text and attribute extraction, editing and serialization. Parsing treats scripts and linked resources as document content without executing scripts or fetching resources.

**Check** that a script can extract hidden fields from an incomplete form and change one attribute without triggering a network request.

### U6.3 · CSV parsing, editing and serialization

**Add** header and positional modes, configurable separators and quoting, escaped quotes, embedded line breaks and row-level error reporting. Preserve strings by default and offer explicit type conversion.

**Check** that an ID such as `001`, a quoted multiline field and an empty final column survive a round trip.

## Cryptographic operations

Use established implementations and the agreed variable and credential access rules. Support text with an explicit encoding, byte arrays, hex and Base64 where applicable. A host operation using a personal key must not expose that key through a script getter. Preserve explicit legacy choices for compatibility.

### U7.1 · Hashing and digests

**Add** one-shot and incremental digests, including MD5, SHA-1, SHA-2 and SHA-3 variants. Let scripts choose the input bytes and output representation.

**Check** that processing the same binary payload in one call or many chunks gives the same digest, including embedded zero bytes.

### U7.2 · Message authentication, signing and verification

**Add** standalone HMAC, RSA, RSA-PSS, ECDSA and EdDSA signing and verification. Support opaque personal key references, explicit keys and shared Secure variables according to their access rules. Preserve algorithm parameters and signature encodings on conversion.

**Check** that verification distinguishes a mismatched signature from an unreadable key or unsupported algorithm.

### U7.3 · Encryption and decryption

**Add** encryption and decryption of arbitrary script data, including AES-GCM, AES-CBC, AES-CTR and RSA-OAEP. Support explicit key formats and applicable IVs, nonces, padding, authentication tags and additional authenticated data. Use authenticated encryption for new defaults.

**Check** that a failed authentication tag produces a clear failure without returning plaintext.

## Compression and streaming

### U8.1 · Compression and decompression of script data

**Add** gzip, zlib-wrapped and raw deflate, Brotli and Zstandard for arbitrary byte arrays and chunks. Offer compression levels and configurable expanded-size limits. Keep these operations independent of HTTP content negotiation.

**Check** that malformed or truncated input reports a failure and an exceeded output budget cannot yield a successful partial result.

### U8.2 · Streaming data in scripts

**Add** incremental processing while HTTP data is being sent or received. S4.1 already covers reading a completed download in chunks. Support bounded buffering, backpressure, cancellation and an explicit completion or failure signal. Keep the existing post-response hook timing for ordinary scripts.

Streams use the selected host and the same permissions as their underlying HTTP request or selected file. A stream grants no independent network or filesystem access.

**Check** that a slow consumer can process a response larger than the script heap, and cancellation stops pending reads and releases resources without repeating the request.
