import { drivers } from "../../../common/api/connections.js";
import { randomBytes, createHash } from "node:crypto";
import { desktop, type sessions } from "./session.js";
import { Problem } from "./library.js";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";

export function pairConnector(
  app: FastifyInstance,
  pool: Pool,
  session: ReturnType<typeof sessions>,
) {
  const pending = new Map<string, { expires: number; digest: Buffer }>();
  app.post("/connector/begin", (req) => {
    if (!desktop(req)) throw new Problem("Local Connector required.", 403);
    const now = Date.now();
    for (const [code, p] of pending) if (p.expires <= now) pending.delete(code);
    if (pending.size >= 500)
      throw new Problem("Too many pending pairings.", 429);
    const code = randomBytes(32).toString("hex"),
      token = randomBytes(32).toString("base64url");
    pending.set(code, {
      expires: now + 60000,
      digest: createHash("sha256").update(token).digest(),
    });
    return Promise.resolve({ code, token });
  });
  app.post<{ Body: { code?: string } | null }>(
    "/connector/approve",
    async (req, reply) => {
      const code = req.body?.code ?? "",
        record = pending.get(code);
      const user = await session.current(req),
        binding = await session.binding(req);
      if (
        desktop(req) ||
        !record ||
        record.expires <= Date.now() ||
        !user ||
        !binding ||
        !pending.delete(code)
      )
        throw new Problem("Pairing expired.", 403);
      const result = await pool.query(
        "INSERT INTO sessions(token_digest,user_id,desktop,paired_session,expires_at) SELECT $1,user_id,true,id,LEAST(expires_at,now()+interval '8 hours') FROM sessions WHERE id=$2 AND user_id=$3 AND expires_at>now() AND NOT desktop",
        [record.digest, binding, user.id],
      );
      if (result.rowCount !== 1) throw new Problem("Session expired.", 401);
      return reply.code(204).send();
    },
  );
}

export function publicProfile(input: unknown) {
  if (!input || typeof input !== "object")
    throw new Problem("Expected a profile.");
  const v = input as Record<string, unknown>;
  if (
    typeof v.name !== "string" ||
    !v.name.trim() ||
    v.name !== v.name.trim() ||
    v.name.length > 128 ||
    typeof v.driver !== "string" ||
    !(drivers as readonly string[]).includes(v.driver)
  )
    throw new Problem("Invalid connection profile.");
  return Object.fromEntries(
    ["name", "driver", "host", "port", "database", "bypass", "access"].map(
      (k) => {
        const value =
          k === "database" && v.driver === "SQLite" ? "" : (v[k] ?? "");
        if (
          typeof value !== "string" ||
          value.length > 1024 ||
          /[\r\n\0]/.test(value)
        )
          throw new Problem("Invalid connection setting.");
        return [k, value];
      },
    ),
  );
}
