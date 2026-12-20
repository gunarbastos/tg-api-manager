# Roadmap

The roadmap records direction, not a promise that unstarted features already
have settled designs.

1. **Foundation** — repository, isolated development environments, bootable
   deployables, documentation, and automated checks.
2. **Core REST workflow**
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
3. **Safe scripting** — In QA. JavaScript on both execution hosts, inherited
   phases, temporary request changes, response inspection, tests and scoped
   variables. See the [Scripting Lab](scripting-qa.md) and
   [provisional decisions](scripting-decisions.md).
4. **Interchange** — OpenAPI, Postman, and Requestly import/export with merge
   previews and explicit conflict handling.
5. **SOAP** — envelopes, WSDL-assisted workflows, authentication, and tests.
6. **Automation** — chained and conditional plans followed by isolated stress
   execution.
7. **Documentation** — internal/external content and publication workflows.
8. **Visual modeling** — research and validate the API-diagram concept before
   committing to a storage or editing model.

Later design work includes multipart and binary uploads, advanced editing,
offline synchronization, automatic updates, advanced certificate management, a recycle bin, cross-workspace moves,
presence, character-level collaboration and automatic merging. Local agents
can be reconsidered if the deployment model changes.
