import { policy as servicePolicy, logLine } from "./service-policy.js";
import { pairConnector } from "./local-connections.js";
import { validPreferences } from "../../../common/api/preferences.js";
import { accountRoutes, active, saveAdministration } from "./accounts.js";
import { build } from "../../../common/api/version.js";
import { desktopProtocol } from "../../../common/api/accounts.js";
import { validSkin, type SkinSelection } from "../../../common/api/skins.js";
import { restRoutes } from "./rest-routes.js";
import { Problem } from "./library.js";
import { timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import type { Pool } from "pg";
import type {
  ApiError,
  AuthResponse,
  CreateWorkspaceRequest,
  HealthResponse,
  LoginRequest,
  SetupRequest,
  SetupStatus,
  User,
  UpdateWorkspaceRequest,
  WorkspaceList,
  WorkspaceResponse,
} from "../../../common/api/index.js";
import { transaction } from "./database/transaction.js";
import { verifyPassword } from "./password.js";
import { addUser, needsSetup, type provision } from "./provision.js";
import { desktop, digest, loginLimiter, sessions } from "./session.js";
import {
  createWorkspace,
  visibleWorkspaces,
  validateFields,
  updateWorkspace,
} from "./workspaces.js";

const workspaceId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function fail(reply: FastifyReply, status: number, error: string) {
  return reply.code(status).send({ error } satisfies ApiError);
}

function validText(value: unknown, max: number) {
  return (
    typeof value === "string" &&
    !!value.trim() &&
    Array.from(value.trim()).length <= max &&
    !value.includes("\0")
  );
}

function validLogin(body: LoginRequest | undefined): body is LoginRequest {
  return (
    validText(body?.username, 64) &&
    typeof body?.password === "string" &&
    Array.from(body.password).length <= 128
  );
}

export function buildApp(
  pool: Pool,
  origin: URL,
  setup: Awaited<ReturnType<typeof provision>>,
  logger = false,
  providerFetch?: import("openid-client").CustomFetch,
) {
  const app = Fastify({
    logger,
    bodyLimit: 16384,
    logController: new Fastify.LogController({ disableRequestLogging: true }),
  });
  const session = sessions(pool, origin);
  const limiter = loginLimiter();
  app.get("/session-policy", async () => ({
    remember: (await servicePolicy(pool)).remember,
  }));
  app.addHook("onResponse", async (req, res) => {
    const p = await servicePolicy(pool);
    if (p.logging === "off" || (p.logging === "errors" && res.statusCode < 500))
      return;
    const event = {
      time: new Date().toISOString(),
      route: req.routeOptions.url,
      method: req.method,
      status: res.statusCode,
      ...(p.logging === "diagnostics"
        ? { elapsed: res.elapsedTime, id: req.id }
        : {}),
    };
    if (p.managed) await logLine(p, event);
    else if (res.statusCode >= 500) req.log.error(event, "Request failed");
    else req.log.info(event, "Request");
  });
  app.setErrorHandler(
    (err: Error & { statusCode?: number }, _request, reply) => {
      if (err instanceof Problem) return fail(reply, err.status, err.message);
      if ("code" in err && err.code === "23505")
        return fail(reply, 409, "That name is already in use here.");
      if (err.statusCode && err.statusCode < 500)
        return fail(reply, err.statusCode, "Invalid request.");
      return fail(reply, 500, "Something went wrong. Try again.");
    },
  );

  app.addHook("onRequest", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    if (
      !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
      !desktop(request) &&
      request.headers.origin !== origin.origin
    )
      return fail(reply, 403, "Invalid request origin.");
  });

  app.addHook("preValidation", async (req, reply) => {
    if (
      [
        "/account",
        "/admin",
        "/auth/recover",
        "/auth/register",
        "/auth/change",
        "/auth/verify-email",
        "/auth/email",
        "/auth/factor",
        "/auth/start",
        "/auth/finish",
      ].includes(req.routeOptions.url ?? "") &&
      (!req.body || typeof req.body !== "object" || Array.isArray(req.body))
    )
      return fail(reply, 400, "Invalid request.");
  });
  pairConnector(app, pool, session);
  app.get("/desktop", async () => {
    await pool.query("SELECT 1");
    return {
      service: "tgam-api",
      protocol: desktopProtocol,
      version: build.version,
    };
  });
  app.get("/health", async (): Promise<HealthResponse> => {
    await pool.query("SELECT 1");
    return {
      status: "ok",
      service: "tgam-api",
      database: "ok",
      version: build.version,
      timestamp: new Date().toISOString(),
    };
  });

  app.get("/setup", async (): Promise<SetupStatus> => ({
    required: await needsSetup(pool),
  }));

  app.post<{ Body: SetupRequest | null }>("/setup", async (request, reply) => {
    const body = request.body;
    if (!setup.key || !(await needsSetup(pool)))
      return fail(reply, 409, "Setup is already complete.");
    if (
      typeof body?.setupKey !== "string" ||
      !timingSafeEqual(digest(body.setupKey.trim()), digest(setup.key))
    )
      return fail(reply, 403, "Invalid setup key.");
    if (!validLogin(body) || !validText(body.displayName, 100))
      return fail(reply, 400, "Enter a username and display name.");
    if (Array.from(body.password).length < 15)
      return fail(reply, 400, "Use 15 to 128 characters for your password.");
    if (body.password !== body.confirmPassword)
      return fail(reply, 400, "Passwords do not match.");
    const result = await transaction(pool, async (db) => {
      await db.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
      if (!(await needsSetup(db))) return undefined;
      const user = await addUser(db, body);
      await db.query("UPDATE users SET administrator=true WHERE id=$1", [
        user.id,
      ]);
      return {
        user,
        cookie: await session.create(
          db,
          user.id,
          request,
          body.remember === true,
        ),
      };
    });
    if (!result) return fail(reply, 409, "Setup is already complete.");
    setup.key = undefined;
    await setup.clear().catch(() => {
      request.log.warn("Could not remove consumed setup key");
    });
    return reply
      .code(201)
      .header(result.cookie.name, result.cookie.value)
      .send({ user: result.user } satisfies AuthResponse);
  });

  const signIn = accountRoutes(
    app,
    pool,
    origin,
    setup.master,
    session,
    providerFetch,
  );
  app.post<{ Body: LoginRequest }>("/auth/login", async (request, reply) => {
    const body = request.body;
    if (!validLogin(body))
      return fail(reply, 400, "Enter a valid username and password.");
    const name = body.username.trim().toLowerCase();
    if (!limiter.enter(name))
      return fail(reply, 429, "Too many attempts. Try again in a minute.");
    let success = false;
    try {
      const {
        rows: [row],
      } = await pool.query<User & { password_hash: string }>(
        `
        SELECT id,username,display_name AS "displayName",password_hash FROM users WHERE lower(username)=lower($1) AND enabled AND activated`,
        [body.username.trim()],
      );
      const verified = await verifyPassword(body.password, row?.password_hash);
      if (!row || !verified)
        return await fail(reply, 401, "Incorrect username or password.");
      if (body.resumeUser !== undefined && body.resumeUser !== row.id)
        return await fail(
          reply,
          403,
          "Sign in with the original account to resume this session.",
        );
      const result = await transaction(pool, async (db) => {
        const current = await active(db, row.id);
        if (current.password_hash !== row.password_hash)
          throw new Problem("Sign in again.", 401);
        return signIn(db, current, request, reply, body.remember === true);
      });
      success = true;
      return result;
    } finally {
      limiter.leave(name, success);
    }
  });

  app.post("/auth/logout", async (request, reply) => {
    const binding = await session.binding(request);
    const header = await session.destroy(request);
    if (binding) endRestSession(binding);
    return reply.header(header.name, header.value).code(204).send();
  });

  app.post("/auth/renew", async (request, reply) => {
    if (!(await authenticated(request, reply))) return;
    const header = await session.renew(request);
    if (header) reply.header(header.name, header.value);
    return reply.code(204).send();
  });
  app.get("/settings", async (request, reply) => {
    const user = await authenticated(request, reply);
    if (user)
      return (
        await pool.query<
          SkinSelection & {
            verify: boolean;
            scriptTimeout: number;
            editor: unknown;
          }
        >(
          'SELECT verify_tls AS verify, script_timeout AS "scriptTimeout", script_memory AS "scriptMemory", script_concurrency AS "scriptConcurrency", editor_preferences AS editor, skin, preferences FROM users WHERE id=$1',
          [user.id],
        )
      ).rows[0];
    return undefined;
  });
  app.post<{ Body: SkinSelection | null }>(
    "/settings/skin",
    async (request, reply) => {
      const user = await authenticated(request, reply);
      if (!user) return;
      if (!validSkin(request.body?.skin))
        throw new Problem("Unknown app skin.");
      await pool.query("UPDATE users SET skin=$1 WHERE id=$2", [
        request.body.skin,
        user.id,
      ]);
      return reply.code(204).send();
    },
  );
  app.post<{
    Body: {
      verify?: unknown;
      scriptTimeout?: number;
      scriptMemory?: number;
      scriptConcurrency?: number;
      editor?: unknown;
      preferences?: unknown;
      skin?: unknown;
      administration?: unknown;
    } | null;
  }>("/settings", { bodyLimit: 1024 * 1024 }, async (request, reply) => {
    const user = await authenticated(request, reply);
    if (!user) return;
    const { preferences, skin } = request.body ?? {};
    if (preferences !== undefined && !validPreferences(preferences))
      throw new Problem("Invalid account preferences.");
    if (skin !== undefined && !validSkin(skin))
      throw new Problem("Unknown app skin.");
    if (
      !request.body ||
      (typeof request.body.verify !== "boolean" &&
        !(request.body.verify === undefined && preferences !== undefined))
    )
      throw new Problem("Invalid TLS setting.");
    const { scriptMemory, scriptConcurrency } = request.body;
    if (
      scriptMemory !== undefined &&
      (!Number.isInteger(scriptMemory) || scriptMemory < 8 || scriptMemory > 54)
    )
      throw new Problem("Script memory must be 8–54 MiB.");
    if (
      scriptConcurrency !== undefined &&
      (!Number.isInteger(scriptConcurrency) ||
        scriptConcurrency < 1 ||
        scriptConcurrency > 5)
    )
      throw new Problem("Script concurrency must be 1–5.");
    const seconds = request.body.scriptTimeout;
    const editor = request.body.editor;
    if (
      editor !== undefined &&
      (!editor ||
        typeof editor !== "object" ||
        Array.isArray(editor) ||
        JSON.stringify(editor).length > 12000)
    )
      throw new Problem("Invalid editor preferences.");
    if (
      seconds !== undefined &&
      (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600)
    )
      throw new Problem("Script timeout must be 1–3600 seconds.");
    const { administration, verify } = request.body;
    await transaction(pool, async (db) => {
      if (administration !== undefined)
        await saveAdministration(db, user.id, administration, setup.master);
      await db.query(
        `UPDATE users SET
         verify_tls=COALESCE($1,verify_tls),
         script_timeout=COALESCE($3,script_timeout),
         editor_preferences=COALESCE($4,editor_preferences),
         preferences=CASE WHEN $5::jsonb ? 'scriptTranslation' THEN
           jsonb_set(preferences || $5::jsonb, '{scriptTranslation}',
             COALESCE(preferences->'scriptTranslation','{}'::jsonb) || ($5::jsonb->'scriptTranslation'))
           ELSE preferences || $5::jsonb END,
         skin=COALESCE($6,skin),
         script_memory=COALESCE($7,script_memory),
         script_concurrency=COALESCE($8,script_concurrency)
       WHERE id=$2`,
        [
          verify ?? null,
          user.id,
          seconds ?? null,
          editor ?? null,
          preferences ?? {},
          skin ?? null,
          scriptMemory ?? null,
          scriptConcurrency ?? null,
        ],
      );
    });
    return reply.code(204).send();
  });

  async function authenticated(request: FastifyRequest, reply: FastifyReply) {
    const user = await session.current(request);
    if (!user) await fail(reply, 401, "Sign in to continue.");
    return user;
  }
  app.get("/auth/me", async (request, reply) => {
    const user = await authenticated(request, reply);
    if (!user) return;
    return { user } satisfies AuthResponse;
  });
  app.get("/workspaces", async (request, reply) => {
    const user = await authenticated(request, reply);
    if (!user) return;
    return {
      workspaces: await visibleWorkspaces(pool, user.id),
    } satisfies WorkspaceList;
  });
  app.get<{ Params: { id: string } }>(
    "/workspaces/:id",
    async (request, reply) => {
      const user = await authenticated(request, reply);
      if (!user) return;
      const { id } = request.params;
      const [workspace] = workspaceId.test(id)
        ? await visibleWorkspaces(pool, user.id, id)
        : [];
      if (!workspace) return fail(reply, 404, "Workspace unavailable.");
      return { workspace } satisfies WorkspaceResponse;
    },
  );
  app.post<{ Body: CreateWorkspaceRequest | null }>(
    "/workspaces",
    async (request, reply) => {
      const user = await authenticated(request, reply);
      if (!user) return;
      const body = request.body;
      if (!body?.name) return fail(reply, 400, "Enter a workspace name.");
      const error = validateFields(body);
      if (error) return fail(reply, 400, error);
      const workspace = await transaction(pool, async (db) => {
        const id = await createWorkspace(db, user.id, body);
        if (!id) return undefined;
        return (await visibleWorkspaces(db, user.id, id))[0];
      });
      if (!workspace)
        return fail(reply, 409, "You already own a workspace with this name.");
      return reply.code(201).send({ workspace } satisfies WorkspaceResponse);
    },
  );
  app.patch<{ Params: { id: string }; Body: UpdateWorkspaceRequest | null }>(
    "/workspaces/:id",
    async (request, reply) => {
      const user = await authenticated(request, reply);
      if (!user) return;
      const { id } = request.params;
      if (!workspaceId.test(id))
        return fail(reply, 404, "Workspace unavailable.");
      const body = request.body;
      if (
        !body ||
        !Object.keys(body).length ||
        Object.keys(body).some(
          (key) => !["name", "description", "icon", "color"].includes(key),
        )
      )
        return fail(reply, 400, "Invalid workspace fields.");
      const error = validateFields(body);
      if (error) return fail(reply, 400, error);
      try {
        const workspace = await transaction(pool, (db) =>
          updateWorkspace(db, user.id, id, body),
        );
        if (!workspace) return await fail(reply, 404, "Workspace unavailable.");
        return { workspace } satisfies WorkspaceResponse;
      } catch (err) {
        if (
          err instanceof Error &&
          "code" in err &&
          err.code === "23505" &&
          "constraint" in err &&
          err.constraint === "workspace_owner_name"
        )
          return fail(
            reply,
            409,
            "You already own a workspace with this name.",
          );
        throw err;
      }
    },
  );
  const endRestSession = restRoutes(
    app,
    pool,
    (r) => session.current(r),
    setup.master,
    origin,
    (req) => session.binding(req),
  );
  return app;
}
