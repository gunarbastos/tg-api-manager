# Roadmap

The roadmap records direction, not a promise that unstarted features already
have settled designs.

1. **Foundation** — Complete. repository, isolated development environments, bootable
   deployables, documentation, and automated checks.
2. **Core REST workflow** — Complete.
   - **2.1** Local accounts, workspace appearance and membership.
   - **2.2** Web collections, folders, REST definitions including `QUERY`,
     inherited headers and authentication, environments, personal overrides,
     backend execution and collaboration on saved changes.
   - **2.3** Complete. Tauri desktop for x86-64 Linux and Windows, server
     profiles, authentication, native QUERY, workspace tabs, encrypted
     recovery and history. Both clients support personal TLS policy.
   - **2.4** Complete. OAuth 2.0 for target APIs with PKCE, client credentials,
     device authorization, inherited configurations, private credentials,
     refresh, revocation and a local test provider.
3. **Safe scripting** — Complete. JavaScript on both execution hosts, inherited
   phases, temporary request changes, response inspection, tests and scoped
   variables. See the [Scripting Lab](scripting-qa.md) and
   [scripting decisions](scripting-decisions.md).
4. **Interchange and Documentation** — Complete. One functional handoff for
   both clients. This absorbs the original Milestone 7 documentation scope.
   - Import and export [TGAM Native JSON](interchange.md#format-choices), Postman collections
     2.1, Requestly collections 1.0.0 and 1.1.0, environments and globals. See [script translation](script-conversion.md).
     Generate and import OpenAPI 3.1 and 3.2 JSON/YAML (default output
     3.2.0). Also read Postman 2.0, OpenAPI 3.0 and Swagger 2.0.
   - Local file handling, reviewed external references, sensitive data review,
     explicit loss reporting and assisted script conversion. Preserve QUERY,
     unsupported source and private execution boundaries.
   - Native identity and three-way merge, conflict review, atomic apply and
     undo. Use only reliable external identities or manual associations.
   - Dedicated path parameters, editable examples, reusable schemas, separate
     internal and external Markdown, inherited publication controls, embedded
     Swagger UI review and portable static documentation ZIP with optional
     Try it out. Include a local Interchange Lab.

## Agreed priorities toward 1.0

Numbers are stable identifiers. The work order after Milestone 4 is below.
Detailed designs and approval to implement later tasks remain separate.

1. **4.1 — Multipart and binary payloads.** Complete (#8).
   [Payload Lab](payload-qa.md) covers both clients. Native JSON 1.1 introduced payload support with 1.0 compatibility for older definitions. Ordered multipart text and file
   parts, repeated fields, per-part headers, filenames and content types.
   Binary request bodies, response inspection and downloads. Address file
   selection, per-machine bindings, missing files, limits, streaming, progress
   and cancellation on web and desktop, including QUERY. Complete execution
   support for definitions preserved by Interchange.
2. **Codex integration.** Complete (#9). [Desktop MCP](mcp.md)
   connects Codex, Claude Code and Antigravity to the serving window.
   [MCP Lab](mcp-qa.md) exercises permissions, drafts, native execution
   and guarded edits. Markdown remains the documentation contract.
3. **7 — Advanced Editing.** Complete (#10). [Advanced Editing Lab](editing-qa.md) covers visual and source Markdown, image publication, highlighted request and response inspection, scripting assistance, configurable shortcuts, JSON comments, byte editing, explicit saves and conflicts. Native 1.2 adds attachments and comment preferences. The earlier documentation scope was completed in Milestone 4.
4. **Build, packaging and release engineering.** In progress (#11). Local assembly and manual owner publication. Generic Linux, CPU-specific Nobara 44, Windows 10+ x64 and universal macOS 13+ for Apple Silicon and Intel. Local accounts, explicit legacy administrator selection, activation, recovery, optional OIDC and TOTP. Versioned standalone Linux
   and Windows executables, an ad hoc signed Mac app, API and web distribution, production Compose,
   installation, configuration, upgrades, backups and HTML scripting
   references in en-US and pt-BR. Include licenses, checksums and release
   notes. Aim for zero additional cost using GitHub Actions and Releases.
   The owner chooses when to release tested develop to main and pushes
   version tags. A tag may publish automatically only when required tests
   exist and all pass. Failed tests prevent publication. With no tests,
   prepare a draft for the owner's decision. Skipped, cancelled or
   inconclusive verification never authorizes automatic publication.
   No installers, paid signing or paid runners in the initial scope.
5. **1.0 readiness review.** Engineering, security, deployment and
   functional review, including Windows functional QA. Include macOS cross-compilation and package checks. Record native Mac testing separately when hardware is available. Linux remains the
   primary QA platform before this review.

## Planned work outside the mandatory 1.0 scope

- **Post-1.0 legacy migration.** Review the manual administrator selection and host-assisted migration of installations that predate packaged backups. Improve the guided transition without assigning privileges automatically.
- **5 — SOAP.** [SOAP requests and QA](soap-qa.md) covers envelopes, WSDL-assisted workflows, authentication and tests (#29).
- **6 — Automation.** Chained and conditional plans, then isolated stress
  execution. Consider example-based regression testing and iteration data.
- **8 — Visual modeling.** Research and validate the API-diagram concept
  before committing to storage or editing models.
- **Post-1.0 OAuth 2.0 parity with Postman.** Compare supported workflows,
  grant variants, PKCE settings, token placement, prefixes, refresh and
  token management. Evaluate compatibility and security trade-offs before
  enabling legacy flows. Keep private credentials and grants isolated.

## Further design backlog

Offline synchronization, automatic updates, advanced certificate management,
a recycle bin, cross-workspace moves, presence, character-level collaboration
and automatic merging outside reviewed imports. Reconsider local agents if
the deployment model changes. Native typed shared variables, Postman 3.0 and
vendor workspace archives remain deferred.
