# Internal API

This document describes the private API used by TGAM clients. It will evolve
with the implementation and is not published as a public service.

## `GET /health`

Reports API and PostgreSQL readiness.

Response status: `200 OK`

```json
{
  "status": "ok",
  "service": "tgam-api",
  "database": "ok",
  "version": "0.0.1",
  "timestamp": "2026-12-18T12:00:00.000Z"
}
```

The web development server proxies `/api/health` to this endpoint.

## Local accounts and workspaces

The web client uses the same origin for all calls. Vite removes the `/api`
prefix before forwarding requests. POST and PATCH requests must carry the configured
web Origin and use JSON. The browser manages the session cookie. Responses
are marked `no-store`. The shared TypeScript types live in `common/api/`.

| Method | Path              | Input                                                                   | Success                                             |
| ------ | ----------------- | ----------------------------------------------------------------------- | --------------------------------------------------- |
| GET    | `/setup`          | None                                                                    | 200 with `{ required }`                             |
| POST   | `/setup`          | `setupKey`, `username`, `displayName`, `password`, `confirmPassword`    | 201 with `{ user }` and a session                   |
| POST   | `/auth/login`     | `username`, `password`                                                  | 200 with `{ user }` and a new session               |
| GET    | `/auth/me`        | Session                                                                 | 200 with `{ user }`                                 |
| POST   | `/auth/logout`    | Empty object                                                            | 204, clears the cookie and revokes the session      |
| GET    | `/workspaces`     | Session                                                                 | 200 with `{ workspaces }` ordered by name and owner |
| POST   | `/workspaces`     | Session, `name`, optional `description`, `icon`, `color`                | 201 with `{ workspace }`                            |
| GET    | `/workspaces/:id` | Session, workspace UUID                                                 | 200 with `{ workspace }`                            |
| PATCH  | `/workspaces/:id` | Owner session and one or more of `name`, `description`, `icon`, `color` | 200 with `{ workspace }`                            |

A user has `id`, `username` and `displayName`. Usernames are case insensitive
and limited to 64 characters. Display names allow 100. Passwords must match
exactly and contain 15–128 characters. Password whitespace is significant.

A workspace has `id`, `name`, `description`, `icon`, `color`, `owner` (a user) and `role`
(`owner` or `member` for the caller). Creation always uses the authenticated
user as owner. Names are trimmed, required and limited to 100 characters.
Descriptions allow 1,000 characters and default to an empty string.

Errors carry `{ error: string }`. Invalid fields return 400, invalid credentials
or missing sessions 401, and an invalid setup key or origin 403. Missing and
inaccessible workspaces both return 404. Completed setup and duplicate names
for the same owner return 409. Login throttling returns 429.

Icons use the identifiers in `workspaceIcons` in `common/api/workspaces.ts`.
Colors use `#RRGGBB` and are returned in lowercase. The creation dialog submits
its displayed values. Clients omitting appearance at creation receive `box`
and `#84adff`. PATCH preserves omitted fields. An empty description clears
it. Empty updates, unknown fields and invalid values return 400. Only the
owner can edit. A member or nonmember attempting to edit receives 404.
