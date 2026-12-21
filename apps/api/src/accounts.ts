import { randomBytes } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { User } from "../../../common/api/workspaces.js";
import type {
  Account,
  Security,
  Directory,
  Provider,
  ProviderConfig,
} from "../../../common/api/accounts.js";
import { transaction } from "./database/transaction.js";
import { Problem, uuid } from "./library.js";
import { hashPassword, verifyPassword } from "./password.js";
import { desktop, digest, loginLimiter, type sessions } from "./session.js";
import {
  deny,
  issueCode,
  required,
  revoke,
  seal,
  token,
  unseal,
} from "./account-codes.js";
import { oidcRoutes, saveProvider } from "./providers.js";
type Body = Record<string, unknown>;
type Login = User & {
  generation: number;
  factor: Buffer | null;
  last_step: string;
  administrator: boolean;
  password_hash: string;
};
export async function active(db: PoolClient, id: string) {
  const {
    rows: [row],
  } = await db.query<Login>(
    'SELECT id,username,display_name AS "displayName",generation,factor,last_step,password_hash,administrator FROM users WHERE enabled AND activated AND id=$1 FOR UPDATE',
    [id],
  );
  return row ?? deny();
}
function totp(username: string, secret: string) {
  return new TOTP({
    issuer: "TGAM",
    label: username,
    secret: Secret.fromBase32(secret),
    digits: 6,
    period: 30,
    algorithm: "SHA1",
  });
}
function verify(user: Login, secret: string, value: unknown) {
  const timestamp = Date.now();
  const delta = totp(user.username, secret).validate({
    token: required(value).replaceAll(" ", ""),
    timestamp,
    window: 1,
  });
  if (delta === null) deny();
  return Math.floor(timestamp / 30000) + delta;
}
async function factor(
  db: PoolClient,
  user: Login,
  master: Buffer,
  code: unknown,
) {
  if (!user.factor) deny();
  const value = required(code).trim().replaceAll(" ", "");
  if (/^\d{6}$/.test(value)) {
    const step = verify(
      user,
      unseal(master, "factor:" + user.id, user.factor),
      value,
    );
    if (step <= Number(user.last_step))
      throw new Problem("Wait for a fresh authenticator code.", 403);
    await db.query("UPDATE users SET last_step=$2 WHERE id=$1", [
      user.id,
      step,
    ]);
  } else if (
    !(
      await db.query(
        "DELETE FROM account_codes WHERE user_id=$1 AND digest=$2 AND purpose='factor'",
        [user.id, digest(value)],
      )
    ).rowCount
  )
    deny();
}
async function backupCodes(db: PoolClient, id: string) {
  const codes = Array.from(
    { length: 10 },
    () => randomBytes(12).toString("hex").match(/.{6}/g)?.join("-") ?? deny(),
  );
  await db.query(
    "DELETE FROM account_codes WHERE user_id=$1 AND purpose='factor'",
    [id],
  );
  for (const code of codes)
    await db.query(
      "INSERT INTO account_codes(digest,user_id,purpose) VALUES($1,$2,'factor')",
      [digest(code), id],
    );
  return { codes };
}
export function accountRoutes(
  app: FastifyInstance,
  pool: Pool,
  origin: URL,
  master: Buffer,
  session: ReturnType<typeof sessions>,
) {
  const base = origin.href.replace(/\/$/, ""),
    limiter = loginLimiter();
  const pending = new Map<
    string,
    {
      id: string;
      generation: number;
      native: boolean;
      remember: boolean;
      expires: number;
    }
  >();
  async function limited<T>(key: string, work: () => Promise<T>) {
    if (!limiter.enter(key))
      throw new Problem("Too many attempts. Try again in a minute.", 429);
    let ok = false;
    try {
      const result = await work();
      ok = true;
      return result;
    } finally {
      limiter.leave(key, ok);
    }
  }
  async function signIn(
    db: PoolClient,
    user: Login,
    request: FastifyRequest,
    reply: FastifyReply,
    remember: boolean,
    verified = false,
  ) {
    if (user.factor && !verified) {
      for (const [key, item] of pending)
        if (item.expires < Date.now()) pending.delete(key);
      if (pending.size >= 256)
        throw new Problem("Too many pending sign-ins.", 429);
      const challenge = token();
      pending.set(challenge, {
        id: user.id,
        generation: user.generation,
        native: desktop(request),
        remember,
        expires: Date.now() + 180000,
      });
      reply.code(202);
      return { challenge };
    }
    const cookie = await session.create(db, user.id, request, remember);
    reply.header(cookie.name, cookie.value);
    return {
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
      },
    };
  }
  app.post<{ Body: Body }>("/auth/factor", async (req, reply) => {
    const key = required(req.body.challenge);
    const p = pending.get(key);
    if (!p || p.expires < Date.now() || desktop(req) !== p.native) deny();
    return limited("factor:" + p.id, () =>
      transaction(pool, async (db) => {
        const user = await active(db, p.id);
        if (p.generation !== user.generation || !pending.has(key)) deny();
        await factor(db, user, master, req.body.code);
        pending.delete(key);
        return signIn(db, user, req, reply, p.remember, true);
      }),
    );
  });
  app.post<{ Body: Body }>("/auth/recover", async (req) => {
    const code = required(req.body.code).trim(),
      password = required(req.body.password, 128);
    if (Array.from(password).length < 15)
      throw new Problem("Use 15 to 128 characters.");
    return limited("recover", () =>
      transaction(pool, async (db) => {
        const {
          rows: [match],
        } = await db.query<{ user_id: string }>(
          "SELECT user_id FROM account_codes WHERE digest=$1 AND purpose<>'factor'",
          [digest(code)],
        );
        if (!match) deny();
        const { rowCount } = await db.query(
          "SELECT id FROM users WHERE id=$1 AND enabled FOR UPDATE",
          [match.user_id],
        );
        if (
          !rowCount ||
          !(
            await db.query(
              "DELETE FROM account_codes WHERE digest=$1 AND user_id=$2 AND (expires_at IS NULL OR expires_at>now())",
              [digest(code), match.user_id],
            )
          ).rowCount
        )
          deny();
        await db.query(
          "UPDATE users SET password_hash=$2,activated=true WHERE id=$1",
          [match.user_id, await hashPassword(password)],
        );
        await db.query(
          "DELETE FROM account_codes WHERE user_id=$1 AND purpose<>'factor'",
          [match.user_id],
        );
        await revoke(db, match.user_id);
        return { ok: true };
      }),
    );
  });
  const providers = async (db: PoolClient | Pool) =>
    (
      await db.query<Provider>(
        "SELECT key,label,background,foreground,icon FROM providers WHERE enabled ORDER BY key",
      )
    ).rows;
  app.get("/auth/providers", () => providers(pool));
  oidcRoutes(app, pool, base, master, session, signIn);
  const setup = new Map<string, { secret: string; expires: number }>();
  app.post<{ Body: Body }>("/account", async (req) => {
    const who = (await session.current(req)) ?? deny(),
      b = req.body;
    const work = () =>
      transaction(pool, async (db) => {
        const user = await active(db, who.id);
        if (!b.action) {
          const { rows } = await db.query<{ provider: string }>(
            "SELECT provider FROM identities WHERE user_id=$1",
            [who.id],
          );
          const codes = await db.query(
            "SELECT digest FROM account_codes WHERE user_id=$1 AND purpose='factor'",
            [who.id],
          );
          return {
            administrator: user.administrator,
            factor: !!user.factor,
            remaining: codes.rows.length,
            linked: rows.map((r) => r.provider),
            providers: await providers(db),
          } satisfies Security;
        }
        if (b.action === "members") {
          const w = required(b.workspace);
          if (
            !uuid.test(w) ||
            !(
              await db.query(
                "SELECT id FROM workspaces WHERE id=$1 AND owner_id=$2 FOR UPDATE",
                [w, who.id],
              )
            ).rowCount
          )
            deny();
          if (b.add) {
            const {
              rows: [member],
            } = await db.query<User>(
              "SELECT id FROM users WHERE lower(username)=lower($1) AND enabled AND activated",
              [required(b.add).trim()],
            );
            if (!member)
              throw new Problem("No active account with that username.");
            await db.query(
              "INSERT INTO workspace_members VALUES($1,$2) ON CONFLICT DO NOTHING",
              [w, member.id],
            );
          }
          if (b.remove && b.remove !== who.id)
            await db.query(
              "DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2 AND user_id<>$3",
              [w, required(b.remove), who.id],
            );
          return {
            members: (
              await db.query<User>(
                'SELECT id,username,display_name AS "displayName" FROM users JOIN workspace_members ON users.id=user_id WHERE workspace_id=$1 ORDER BY username',
                [w],
              )
            ).rows,
          };
        }
        if (
          !(await verifyPassword(required(b.password, 256), user.password_hash))
        )
          deny();
        if (user.factor) await factor(db, user, master, b.code);
        switch (b.action) {
          case "recovery":
            return issueCode(db, user.id, "recover", base);
          case "begin": {
            if (user.factor) deny();
            const secret = new Secret({ size: 20 }).base32;
            setup.set(user.id, { secret, expires: Date.now() + 600000 });
            return { secret, uri: totp(user.username, secret).toString() };
          }
          case "enable": {
            const p = setup.get(user.id);
            if (user.factor || !p || p.expires < Date.now()) deny();
            const step = verify(user, p.secret, b.code);
            await db.query(
              "UPDATE users SET factor=$2,last_step=$3,generation=generation+1 WHERE id=$1",
              [user.id, seal(master, "factor:" + user.id, p.secret), step],
            );
            setup.delete(user.id);
            await db.query("DELETE FROM sessions WHERE user_id=$1 AND id<>$2", [
              user.id,
              await session.binding(req, db),
            ]);
            return backupCodes(db, user.id);
          }
          case "regenerate":
            if (!user.factor) deny();
            return backupCodes(db, user.id);
          case "disable":
            await clearFactor(db, user.id);
            return { ok: true };
          case "unlink":
            await db.query(
              "DELETE FROM identities WHERE user_id=$1 AND provider=$2",
              [user.id, required(b.key)],
            );
            return { ok: true };
          default:
            deny();
        }
      });
    return !b.action || b.action === "members"
      ? work()
      : limited("security:" + who.id, work);
  });
  app.post<{ Body: Body }>("/admin", { bodyLimit: 90000 }, async (req) => {
    const who = (await session.current(req)) ?? deny(),
      b = req.body;
    return transaction(pool, async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(hashtext('tgam_admin'))");
      if (!(await active(db, who.id)).administrator) deny();
      if (!b.action) {
        const users = (
          await db.query<Account>(
            'SELECT id,username,display_name AS "displayName",enabled,activated,administrator,factor IS NOT NULL AS factor FROM users ORDER BY username',
          )
        ).rows;
        const configs = (
          await db.query<ProviderConfig>(
            "SELECT key,label,issuer,client,enabled,icon,background,foreground FROM providers ORDER BY key",
          )
        ).rows;
        return {
          users,
          providers: configs.map((p) => ({
            ...p,
            callback: base + "/api/auth/oidc/" + p.key + "/callback",
          })),
          base,
        } satisfies Directory;
      }
      if (b.action === "provider") return saveProvider(db, b, master);
      if (b.action === "create") {
        const {
          rows: [u],
        } = await db.query<User>(
          "INSERT INTO users(username,display_name,password_hash,activated) VALUES($1,$2,'!',false) RETURNING id",
          [
            required(b.username, 64).trim(),
            required(b.displayName, 100).trim(),
          ],
        );
        return issueCode(db, u?.id ?? deny(), "activate", base);
      }
      const id = required(b.id);
      if (!uuid.test(id) || id === who.id)
        throw new Problem("Use another administrator to change your account.");
      const {
        rows: [target],
      } = await db.query<Account>(
        "SELECT enabled,activated,administrator FROM users WHERE id=$1 FOR UPDATE",
        [id],
      );
      if (!target) deny();
      switch (b.action) {
        case "reset":
          if (!target.enabled) deny();
          return issueCode(
            db,
            id,
            target.activated ? "reset" : "activate",
            base,
          );
        case "disable":
        case "enable":
          await db.query("UPDATE users SET enabled=$2 WHERE id=$1", [
            id,
            b.action === "enable",
          ]);
          break;
        case "promote":
        case "demote":
          if (!target.activated || !target.enabled) deny();
          await db.query("UPDATE users SET administrator=$2 WHERE id=$1", [
            id,
            b.action === "promote",
          ]);
          break;
        case "clearFactor":
          await clearFactor(db, id);
          break;
        default:
          deny();
      }
      await revoke(db, id);
      await db.query(
        "DELETE FROM account_codes WHERE user_id=$1 AND purpose IN ('activate','reset')",
        [id],
      );
      return { ok: true };
    });
  });
  return signIn;
}
export async function clearFactor(db: PoolClient, id: string) {
  await db.query(
    "UPDATE users SET factor=NULL,last_step=-1,generation=generation+1 WHERE id=$1",
    [id],
  );
  await db.query(
    "DELETE FROM account_codes WHERE user_id=$1 AND purpose='factor'",
    [id],
  );
}
