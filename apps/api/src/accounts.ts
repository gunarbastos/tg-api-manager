import {
  accounts,
  workspaces,
  createAccount,
  manageAccount,
  manageWorkspace,
} from "./administration.js";
import {
  settings,
  configureRegistration,
  configureSMTP,
  passwordHash,
  emailHelp,
  register,
  verifyEmail,
} from "./registration.js";
import { policy as servicePolicy, configureService } from "./service-policy.js";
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
import { access } from "./library.js";
import {
  canAssign,
  assignedRoles,
  operations,
  type WorkspaceRole,
  type AssignedRole,
} from "../../../common/api/workspaces.js";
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
  temporary: boolean;
  expired: boolean;
  awaiting_email: boolean;
  awaiting_approval: boolean;
};
export async function active(db: PoolClient, id: string) {
  const {
    rows: [row],
  } = await db.query<Login>(
    'SELECT id,username,display_name AS "displayName",generation,factor,last_step,password_hash,administrator,temporary,temporary_until<=now() AS expired,awaiting_email,awaiting_approval FROM users WHERE enabled AND activated AND id=$1 FOR UPDATE',
    [id],
  );
  if (row?.awaiting_email)
    throw new Problem("Verify your email to sign in.", 403);
  if (row?.awaiting_approval)
    throw new Problem("Waiting for administrator approval.", 403);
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
async function lockAdministrator(db: PoolClient, id: string) {
  await db.query("SELECT pg_advisory_xact_lock(hashtext('tgam_admin'))");
  if (!(await active(db, id)).administrator) deny();
}

export async function saveAdministration(
  db: PoolClient,
  id: string,
  input: unknown,
  master: Buffer,
) {
  await lockAdministrator(db, id);
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Problem("Missing or invalid field.");
  const { policy, registration, providers, smtp } = input as Body;
  if (policy !== undefined) await configureService(db, policy);
  if (providers !== undefined) {
    if (!Array.isArray(providers))
      throw new Problem("Missing or invalid field.");
    const keys = new Set<string>();
    for (const provider of providers as unknown[]) {
      if (!provider || typeof provider !== "object")
        throw new Problem("Missing or invalid field.");
      const key = required((provider as Body).key, 50);
      if (keys.has(key)) throw new Problem("Provider keys must be unique.");
      keys.add(key);
      await saveProvider(db, provider as Body, master);
    }
  }
  // Verification needs working SMTP. Disable it before removing SMTP.
  if (smtp !== undefined && smtp !== null) {
    if (typeof smtp !== "object")
      throw new Problem("Missing or invalid field.");
    await configureSMTP(
      db,
      { smtp, password: (smtp as Body).password },
      master,
    );
  }
  if (registration !== undefined) await configureRegistration(db, registration);
  if (smtp === null) await configureSMTP(db, { smtp: null }, master);
}

export function accountRoutes(
  app: FastifyInstance,
  pool: Pool,
  origin: URL,
  master: Buffer,
  session: ReturnType<typeof sessions>,
  providerFetch?: import("openid-client").CustomFetch,
) {
  const base = origin.href.replace(/\/$/, ""),
    limiter = loginLimiter();
  const pending = new Map<
    string,
    {
      id: string;
      generation: number;
      change: boolean;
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
    if (user.temporary && user.expired)
      throw new Problem(
        "Temporary password expired. Request a new password.",
        403,
      );
    const factorRequired = !!user.factor && !verified;
    if (factorRequired || user.temporary) {
      for (const [key, item] of pending)
        if (item.expires < Date.now()) pending.delete(key);
      if (pending.size >= 256)
        throw new Problem("Too many pending sign-ins.", 429);
      const challenge = token();
      pending.set(challenge, {
        id: user.id,
        generation: user.generation,
        change: !factorRequired,
        native: desktop(request),
        remember,
        expires: Date.now() + 180000,
      });
      reply.code(202);
      return factorRequired ? { challenge } : { change: challenge };
    }
    await db.query("UPDATE users SET last_login=now() WHERE id=$1", [user.id]);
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
    if (!p || p.change || p.expires < Date.now() || desktop(req) !== p.native)
      deny();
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
  app.post<{ Body: Body }>("/auth/change", async (req, reply) => {
    const key = required(req.body.change),
      p = pending.get(key);
    if (!p?.change || p.native !== desktop(req) || p.expires < Date.now())
      deny();
    if (req.body.cancel === true) {
      pending.delete(key);
      return reply.code(202).send({});
    }
    return limited("change:" + p.id, () =>
      transaction(pool, async (db) => {
        const user = await active(db, p.id);
        if (
          !user.temporary ||
          user.expired ||
          user.generation !== p.generation ||
          !pending.has(key)
        )
          deny();
        const password = required(req.body.password);
        if (await verifyPassword(password, user.password_hash))
          throw new Problem("Choose a different password.");
        const hash = await passwordHash(password);
        if (!pending.delete(key)) deny();
        await db.query(
          "UPDATE users SET password_hash=$2,temporary=false,temporary_until=NULL WHERE id=$1",
          [p.id, hash],
        );
        await db.query(
          "DELETE FROM account_codes WHERE user_id=$1 AND purpose<>'factor'",
          [p.id],
        );
        await revoke(db, p.id);
        return signIn(db, await active(db, p.id), req, reply, p.remember, true);
      }),
    );
  });
  app.get("/auth/registration", async () => {
    const { registration: r, smtp } = await settings(pool);
    return {
      signup: r.signup && (!r.domains || !!smtp),
      requireEmail: r.requireEmail || !!r.domains,
      recovery: !!smtp,
    };
  });
  app.post<{ Body: Body }>("/auth/register", (req) =>
    limited("signup", () =>
      transaction(pool, (db) => register(db, req.body, master, base)),
    ),
  );
  app.post<{ Body: Body }>("/auth/verify-email", (req) =>
    limited("verify-email", () =>
      transaction(pool, (db) => verifyEmail(db, master, base, req.body.code)),
    ),
  );
  app.post<{ Body: Body }>("/auth/email", (req) =>
    limited("email", () =>
      transaction(pool, (db) => emailHelp(db, master, base, req.body)),
    ),
  );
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
        const {
          rowCount,
          rows: [user],
        } = await db.query<{ temporary: boolean; password_hash: string }>(
          "SELECT temporary,password_hash FROM users WHERE id=$1 AND enabled FOR UPDATE",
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
        if (
          user?.temporary &&
          (await verifyPassword(password, user.password_hash))
        )
          throw new Problem("Choose a different password.");
        await db.query(
          "UPDATE users SET password_hash=$2,activated=true,temporary=false,temporary_until=NULL WHERE id=$1",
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
  oidcRoutes(app, pool, base, master, session, signIn, providerFetch);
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
          const actor = await access(db, w, who.id, true);
          if (!actor.owner && actor.role !== "manager") deny();
          const roster = async () =>
            (
              await db.query<User & { role: WorkspaceRole }>(
                `SELECT u.id,u.username,u.display_name as "displayName",CASE WHEN u.id=w.owner_id THEN 'owner' ELSE m.role END AS role FROM users u JOIN workspace_members m ON u.id=m.user_id JOIN workspaces w ON w.id=m.workspace_id WHERE w.id=$1 ORDER BY u.username`,
                [w],
              )
            ).rows;
          if (
            [b.add, b.remove, b.assign, b.permission].filter(Boolean).length > 1
          )
            deny();
          if (b.permission) {
            const role = b.role as AssignedRole;
            const action = operations.find((x) => x === b.permission);
            if (
              !actor.owner ||
              !action ||
              !assignedRoles.includes(role) ||
              typeof b.enabled !== "boolean"
            )
              return deny();
            const next = operations.filter((x) =>
              x === action ? b.enabled : actor.permissions[role].includes(x),
            );
            actor.permissions[role] = next;
            await db.query(
              "UPDATE workspaces SET secure_permissions=$1 WHERE id=$2",
              [actor.permissions, w],
            );
          } else if (b.remove || b.assign || b.add) {
            const role = (b.role ?? "member") as AssignedRole;
            if (!assignedRoles.includes(role) || !canAssign(actor.role, role))
              deny();
            if (b.add) {
              const {
                rows: [member],
              } = await db.query<User>(
                "SELECT id FROM users WHERE lower(username)=lower($1) AND enabled AND activated AND NOT awaiting_email AND NOT awaiting_approval FOR SHARE",
                [required(b.add).trim()],
              );
              if (
                !member ||
                (b.candidate !== undefined && b.candidate !== member.id)
              )
                throw new Problem("No active account with that username.");
              await db.query(
                "INSERT INTO workspace_members(workspace_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
                [w, member.id, role],
              );
            } else {
              const target = (await roster()).find(
                (m) => m.id === (b.assign ?? b.remove),
              );
              if (!target || !canAssign(actor.role, target.role)) return deny();
              if (b.remove)
                await db.query(
                  "DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2",
                  [w, target.id],
                );
              else
                await db.query(
                  "UPDATE workspace_members SET role=$3 WHERE workspace_id=$1 AND user_id=$2",
                  [w, target.id, role],
                );
            }
          }
          if (b.add || b.assign || b.remove || b.permission)
            await db.query(
              "UPDATE workspaces SET rest_version=rest_version+1 WHERE id=$1",
              [w],
            );
          return {
            members: await roster(),
            ...((await settings(db)).registration.discovery
              ? {
                  candidates: (
                    await db.query<
                      User & { email: string | null; active: boolean }
                    >(
                      `SELECT id,username,display_name AS "displayName",email,(activated AND NOT awaiting_email AND NOT awaiting_approval) AS active FROM users WHERE enabled AND NOT EXISTS (SELECT 1 FROM workspace_members WHERE user_id=users.id AND workspace_id=$1) ORDER BY username`,
                      [w],
                    )
                  ).rows,
                }
              : {}),
            role: actor.role,
            permissions: actor.permissions,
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
      await lockAdministrator(db, who.id);
      if (b.action === "policy") return configureService(db, b.policy);
      if (!b.action) {
        const users = await accounts(db);
        const { smtp, registration } = await settings(db);
        const configs = (
          await db.query<ProviderConfig>(
            "SELECT key,label,issuer,client,enabled,icon,background,foreground,github,registration FROM providers ORDER BY key",
          )
        ).rows;
        return {
          users,
          smtp,
          registration,
          workspaces: await workspaces(db),
          policy: await servicePolicy(db),
          providers: configs.map((p) => ({
            ...p,
            callback: base + "/api/auth/oidc/" + p.key + "/callback",
          })),
          base,
        } satisfies Directory;
      }
      if (b.action === "provider") return saveProvider(db, b, master);
      if (b.action === "registration")
        return configureRegistration(db, b.registration);
      if (b.action === "smtp" || b.action === "testEmail")
        return configureSMTP(db, b, master);
      if (b.action === "workspace") return manageWorkspace(db, b);
      if (b.action === "create") return createAccount(db, b, base);
      const id = required(b.id).toLowerCase();
      if (
        !uuid.test(id) ||
        (id === who.id && b.action !== "edit" && b.action !== "verifyEmail")
      )
        throw new Problem("Use another administrator to change your account.");
      if (
        typeof b.action === "string" &&
        [
          "approve",
          "verifyEmail",
          "edit",
          "temporary",
          "logout",
          "delete",
        ].includes(b.action)
      )
        return manageAccount(db, b, id, master, base);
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
