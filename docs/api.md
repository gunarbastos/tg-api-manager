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
