# Product scope

TG API Manager is a private, self-hosted API workspace intended for personal use
and possible use by a trusted company team. It is not a public SaaS product.

## Accepted capabilities

- A web interface and a Tauri desktop interface with selectable servers.
- Workspaces grouping collections, environments, documentation, and automation.
- REST and SOAP request execution.
- Pre-request and post-request scripts that can read and update environment
  variables.
- Automation plans supporting chained and conditional execution and, later,
  isolated stress execution.
- Internal and external documentation.
- A possible visual API editor, subject to later design.
- Import and export for Postman, Requestly, and OpenAPI.
- Previewed, conflict-aware merging during imports.
- Collaborative updates through a shared backend, as close to real time as is
  practical.

## Explicit non-goals unless later accepted

- Public registration, billing, or public multi-tenancy.
- Browser traffic interception or a browser extension.
- Mock servers, monitoring, or every protocol supported by another API client.
- A plugin marketplace.
- Offline collaborative synchronization.
- High availability or horizontal scaling.
- Features inherited merely because Postman or Requestly implements them.
