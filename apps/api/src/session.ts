import { createHash, randomBytes } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { User } from "../../../common/api/index.js";

export function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export function sessions(pool: Pool, origin: URL) {
  const secure = origin.protocol === "https:";
  if (
    !secure &&
    !(
      origin.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)
    )
  ) {
    throw new Error("TGAM_WEB_ORIGIN must use HTTPS outside loopback");
  }
  const name =
    (secure ? "__Host-" : "") + "tgam_session_" + (origin.port || "default");
  const flags =
    "; Path=/; SameSite=Strict; HttpOnly" + (secure ? "; Secure" : "");

  function token(request: FastifyRequest) {
    const entry = request.headers.cookie
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(name + "="));
    const raw = entry?.slice(name.length + 1);
    return raw && /^[A-Za-z0-9_-]{43}$/.test(raw) ? digest(raw) : null;
  }

  return {
    async create(db: PoolClient, userId: string, request: FastifyRequest) {
      const value = randomBytes(32).toString("base64url");
      await db.query(
        "DELETE FROM sessions WHERE expires_at <= now() OR token_digest = $1",
        [token(request)],
      );
      await db.query(
        "INSERT INTO sessions (token_digest,user_id,expires_at) VALUES ($1,$2,now()+interval '24 hours')",
        [digest(value), userId],
      );
      return name + "=" + value + "; Max-Age=86400" + flags;
    },
    async current(request: FastifyRequest) {
      const key = token(request);
      if (!key) return undefined;
      const result = await pool.query<User>(
        `
        SELECT u.id, u.username, u.display_name AS "displayName"
        FROM sessions s JOIN users u ON s.user_id = u.id
        WHERE s.token_digest = $1 AND s.expires_at > now()`,
        [key],
      );
      return result.rows[0];
    },
    async destroy(request: FastifyRequest) {
      await pool.query("DELETE FROM sessions WHERE token_digest=$1", [
        token(request),
      ]);
      return name + "=; Max-Age=0" + flags;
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
