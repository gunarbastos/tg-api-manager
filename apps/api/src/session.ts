import { policy as servicePolicy } from "./service-policy.js";
import { createHash, randomBytes } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { User } from "../../../common/api/index.js";

export function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export function desktop(request: FastifyRequest) {
  // Browsers never get a token via cookie authentication or cross-origin JS.
  return (
    request.headers["x-tgam-desktop"] === "1" &&
    request.headers.origin === undefined &&
    request.headers.cookie === undefined
  );
}

export function sessions(pool: Pool, origin: URL) {
  const secure = origin.protocol === "https:";
  if (!secure && origin.protocol !== "http:") throw Error("Use HTTP or HTTPS.");
  const prefix = origin.pathname.replace(/\/$/, "");
  const name =
    (secure ? "__Host-" : "") +
    "tgam_session_" +
    (origin.port || "default") +
    (prefix ? "_" + digest(prefix).toString("hex").slice(0, 16) : "");
  const flags =
    "; Path=/; SameSite=Strict; HttpOnly" + (secure ? "; Secure" : "");

  function token(request: FastifyRequest) {
    if (desktop(request)) {
      const raw = request.headers.authorization?.match(
        /^Bearer ([A-Za-z0-9_-]{43})$/,
      )?.[1];
      return raw ? digest(raw) : null;
    }
    const entry = request.headers.cookie
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(name + "="));
    const raw = entry?.slice(name.length + 1);
    return raw && /^[A-Za-z0-9_-]{43}$/.test(raw) ? digest(raw) : null;
  }

  function issue(native: boolean, value: string, seconds?: number) {
    if (native) return { name: "X-TGAM-Session", value };
    const age = seconds === undefined ? "" : "; Max-Age=" + String(seconds);
    return { name: "Set-Cookie", value: name + "=" + value + age + flags };
  }
  const matches = `desktop=$2 AND (token_digest=$1 OR (previous_digest=$1 AND rotated_at>now()-interval '1 minute'))`;
  return {
    async create(
      db: PoolClient,
      userId: string,
      request: FastifyRequest,
      remember = false,
    ) {
      const native = desktop(request);
      const value = randomBytes(32).toString("base64url");
      const policy = await servicePolicy(db);
      remember = remember && policy.remember;
      const age = (remember ? policy.rememberHours : policy.hours) * 3600;
      await db.query(
        "DELETE FROM sessions WHERE expires_at<=now() OR (" + matches + ")",
        [token(request), native],
      );
      await db.query(
        "INSERT INTO sessions(token_digest,user_id,expires_at,desktop,remembered) VALUES ($1,$2,now()+$3*interval '1 second',$4,$5)",
        [digest(value), userId, age, native, remember],
      );
      return issue(native, value, remember ? age : undefined);
    },
    async binding(request: FastifyRequest, db: Pool | PoolClient = pool) {
      const { rows } = await db.query<{ id: string }>(
        `SELECT id FROM sessions WHERE expires_at>now() AND ${matches}`,
        [token(request), desktop(request)],
      );
      return rows[0]?.id;
    },
    async current(request: FastifyRequest, db: Pool | PoolClient = pool) {
      const key = token(request);
      if (!key) return undefined;
      const paired =
        (request.method === "GET" &&
          ["/auth/me", "/workspaces"].includes(
            request.routeOptions.url ?? "",
          )) ||
        (request.method === "POST" &&
          [
            "/workspaces/:workspace/rest/prepare",
            "/workspaces/:workspace/rest/oauth",
          ].includes(request.routeOptions.url ?? ""));
      const { rows } = await db.query<User>(
        `
        SELECT u.id,u.username,u.display_name AS "displayName"
        FROM sessions JOIN users u ON u.id=user_id
        WHERE u.enabled AND u.activated AND NOT u.temporary AND NOT u.awaiting_email AND NOT u.awaiting_approval AND expires_at>now() AND ${matches} AND (paired_session IS NULL OR $3)`,
        [key, desktop(request), paired],
      );
      const expected = request.headers["x-tgam-user"];
      return expected && expected !== rows[0]?.id ? undefined : rows[0];
    },
    // Rotate only on a dedicated call. Concurrent polls may finish on the old digest.
    async renew(request: FastifyRequest) {
      const value = randomBytes(32).toString("base64url");
      const native = desktop(request);
      const { rows } = await pool.query<{ seconds: number }>(
        `UPDATE sessions SET previous_digest=token_digest, token_digest=$3, rotated_at=now()
        WHERE token_digest=$1 AND desktop=$2 AND remembered AND expires_at>now() AND rotated_at<=now()-interval '24 hours'
        RETURNING floor(extract(epoch FROM expires_at-now()))::int AS seconds`,
        [token(request), native, digest(value)],
      );
      if (rows[0]) return issue(native, value, rows[0].seconds);
      return undefined;
    },
    async destroy(request: FastifyRequest) {
      await pool.query("DELETE FROM sessions WHERE " + matches, [
        token(request),
        desktop(request),
      ]);
      return issue(desktop(request), "", 0);
    },
  };
}

// Bound both the number of tracked names and concurrent memory-hard operations.
// All web requests arrive through the same proxy, so don't key by proxy IP.
export function loginLimiter() {
  const attempts = new Map<string, number>();
  let reset = Date.now() + 60_000;
  let total = 0;
  let active = 0;
  return {
    enter(name: string) {
      if (Date.now() >= reset) {
        attempts.clear();
        total = 0;
        reset = Date.now() + 60_000;
      }
      const count = attempts.get(name) ?? 0;
      if (count >= 8 || total >= 60 || active >= 4) return false;
      attempts.set(name, count + 1);
      total++;
      active++;
      return true;
    },
    leave(name: string, success: boolean) {
      active--;
      if (success) attempts.delete(name);
    },
  };
}
