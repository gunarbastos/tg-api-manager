import { unpack } from "./vault.js";
async function protectedDefinitions(db: PoolClient, w: string, master: Buffer) {
  const { rows } = await db.query<{
    id: string;
    variables: Item["settings"]["variables"];
  }>(
    `SELECT id, settings->'variables' AS variables FROM rest_items WHERE workspace_id=$1 AND settings->'variables' @> '[{"secure":true}]' ORDER BY id`,
    [w],
  );
  return JSON.stringify(
    rows.map((r) => [
      r.id,
      unpack(r.variables, w, r.id, master).filter((v) => v.secure),
    ]),
  );
}
import {
  diagnostics,
  secureMessage,
  xmlJob,
  related,
  transmissionView,
  restoreTransmission,
} from "./soap-message.js";
import { lists, saveList, warning } from "./destinations.js";
import type { DestinationList, Field } from "../../../common/api/rest.js";
import { TargetJar } from "../../../common/api/target-cookies.js";
import type { SnippetCommand } from "../../../common/api/snippets.js";
import { snippets } from "./snippets.js";
import { aws, oauthOverride, signPrepared } from "./signing.js";
import {
  cryptoOperation,
  object,
  text as cryptoText,
} from "./script-crypto.js";
import { publicProfile } from "./local-connections.js";
import { packages } from "./packages.js";
import type { PackageRequest } from "../../../common/api/packages.js";
import { secureChange } from "./secure-change.js";
import { dismiss, dismissed, expireDismissals } from "./swagger-dismissals.js";
import {
  addPersonal,
  appendSelected,
  deleteUnassigned,
  personalDetail,
  personalStamp,
  publish,
  reassign,
  removePersonal,
  savePersonal,
} from "./personal-environments.js";
import type {
  VariableSave,
  PersonalEnvironmentSelection,
  PublishEnvironment,
  ReassignEnvironments,
} from "../../../common/api/environments.js";
import {
  available,
  type Choices,
  type EnvironmentSelection,
} from "../../../common/api/environments.js";
import { Job, transfers } from "./transfers.js";

import {
  snapshot,
  applyImport,
  undoImport,
  exportValues,
} from "./interchange.js";
import type {
  ImportPlan,
  ImportRecord,
} from "../../../common/api/interchange.js";
import type { OAuth, OAuthCommand, Plan } from "../../../common/api/oauth.js";
import { commitVariables, scriptWorkers } from "./scripts.js";
import type { Change, PhaseInput } from "../../../common/api/scripts.js";
import { validRows } from "./library.js";
import { effective } from "../../../common/api/prepare.js";
import { configure, resolveOAuth, fingerprint } from "./oauth-config.js";
import { mask, oauthService } from "./oauth.js";
import { desktop } from "./session.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";
import { transaction } from "./database/transaction.js";
import {
  access,
  entries,
  library,
  detail,
  validate,
  move,
  save,
  remove,
  unavailable,
  conflict,
  Problem,
  uuid,
} from "./library.js";
import { readValues, storeValue, commitOverrides } from "./personal.js";
import { decodePreview } from "./script-codec.js";
import { execute } from "./execute.js";
import {
  validMethod,
  lineage,
  tlsPolicy,
  type TlsSettings,
  type Item,
  type Move,
  type Execution,
  type SecureChange,
} from "../../../common/api/rest.js";
import { prepare, PreparationError } from "../../../common/api/prepare.js";

type Auth = (request: FastifyRequest) => Promise<{ id: string } | undefined>;
interface Params {
  workspace: string;
  id: string;
}
type Context = {
  db: PoolClient;
  w: string;
  user: string;
  rights: Awaited<ReturnType<typeof access>>;
};
export function restRoutes(
  app: FastifyInstance,
  pool: Pool,
  current: Auth,
  master: Buffer,
  origin: URL,
  binding: (req: FastifyRequest) => Promise<string | undefined>,
) {
  const path = "/workspaces/:workspace/rest";
  const automated = (req: FastifyRequest) =>
    req.headers["x-tgam-automation"] === "mcp";
  async function userTree(
    c: Omit<Context, "rights">,
    req: FastifyRequest,
    environment: string | null,
    parent?: string | null,
  ) {
    const tree = await entries(
      c.db,
      c.w,
      parent === undefined ? undefined : { master, parent, environment },
    );
    if (parent !== undefined) {
      const rights =
        "rights" in c
          ? (c as Context).rights
          : await access(c.db, c.w, c.user, false);
      if (!rights.secure.includes("use"))
        for (const e of tree)
          e.settings.variables = e.settings.variables.filter((v) => !v.secure);
    }
    if (!automated(req)) await appendSelected(c, master, tree, environment);
    return tree;
  }
  const large = { bodyLimit: 2097152 };
  async function scoped<T>(
    req: FastifyRequest<{ Params: Params }>,
    change: "read" | "write" | "personal",
    run: (c: Context) => Promise<T>,
  ) {
    const w = req.params.workspace.toLowerCase();
    const user = (await current(req))?.id;
    if (!user) throw new Problem("Sign in to continue.", 401);
    return transaction(pool, async (db) => {
      const rights = await access(db, w, user, change !== "read");
      if (change === "write" && rights.role === "guest")
        throw new Problem("Guest access is read-only.", 403);
      // Compare protected definitions inside the transaction so bulk edits and
      // script writes cannot sidestep the same rule used by the editor.
      const guarded = change === "write" && !rights.secure.includes("replace");
      const previous = guarded
        ? await protectedDefinitions(db, w, master)
        : undefined;
      const result = await run({ db, w, user, rights });
      if (guarded && previous !== (await protectedDefinitions(db, w, master)))
        throw new Problem(
          "Your role cannot change shared Secure variables.",
          403,
        );
      if (change === "write") await expireDismissals({ db, w, user, rights });
      if (change === "write")
        await db.query(
          "UPDATE workspaces SET rest_version=rest_version+1 WHERE id=$1",
          [w],
        );
      if (
        change === "write" &&
        desktop(req) &&
        req.headers["x-tgam-automation"] === "mcp"
      ) {
        const operation = req.url.split("/rest/")[1]?.split("/")[0] ?? "change";
        await db.query(
          "INSERT INTO mcp_changes(workspace_id,version,actor,operation) VALUES($1,$2,$3,$4)",
          [w, rights.version + 1, user, operation],
        );
      }
      return result;
    });
  }
  // Before a redirect, recheck the session,
  // membership and the snapshot that authorized the original transmission.
  async function accessStamp({ db, w, user, rights }: Context) {
    const values = await db.query(
      "SELECT id,revision FROM personal_values WHERE workspace_id=$1 AND user_id=$2 ORDER BY id",
      [w, user],
    );
    return fingerprint([
      w,
      user,
      rights.version,
      values.rows,
      await personalStamp({ db, w, user }),
    ]);
  }
  app.post<{ Params: Params; Body: { stamp: string } | null }>(
    path + "/recheck",
    async (req) =>
      scoped(req, "read", async (c) => {
        if (req.body?.stamp !== (await accessStamp(c))) conflict();
        return { valid: true };
      }),
  );
  app.post<{
    Params: Params;
    Body: { action: "list" | "save" | "reset"; list?: DestinationList } | null;
  }>(path + "/destinations", async (req) => {
    if (
      automated(req) ||
      !req.body ||
      !["list", "save", "reset"].includes(req.body.action)
    )
      unavailable();
    const { action, list } = req.body;
    return scoped(
      req,
      action === "save" ? "write" : action === "reset" ? "personal" : "read",
      async ({ db, w, user }) => {
        if (action === "save") await saveList(db, w, list);
        if (action === "reset")
          await db.query(
            "DELETE FROM remembered_destinations WHERE workspace_id=$1 AND user_id=$2",
            [w, user],
          );
        return {
          lists: await lists(db, w),
          remembered:
            (
              await db.query<{ count: number }>(
                "SELECT count(*)::int AS count FROM remembered_destinations WHERE workspace_id=$1 AND user_id=$2",
                [w, user],
              )
            ).rows[0]?.count ?? 0,
        };
      },
    );
  });
  app.post<{ Params: Params; Body: SnippetCommand | null }>(
    path + "/snippets",
    large,
    async (req, reply) => {
      const command = req.body;
      if (
        automated(req) ||
        !command ||
        (command.action !== "list" &&
          (typeof command.snippet !== "object" ||
            Object.is(command.snippet, null)))
      )
        unavailable();
      reply.header("Cache-Control", "no-store");
      return scoped(
        req,
        command.action === "list"
          ? "read"
          : command.snippet.shared
            ? "write"
            : "personal",
        (c) => snippets(c, command),
      );
    },
  );
  app.post<{ Params: Params; Body: PackageRequest | null }>(
    path + "/packages",
    large,
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      if (
        !req.body ||
        (automated(req) && !["pin", "bundle"].includes(req.body.action))
      )
        unavailable();
      return packages((mode, run) => scoped(req, mode, run), req.body, master);
    },
  );
  const connections = async (db: PoolClient, w: string) =>
    (
      await db.query<{ profile: Record<string, string> }>(
        "SELECT profile FROM local_connections WHERE workspace_id=$1 ORDER BY name",
        [w],
      )
    ).rows.map((r) => r.profile);
  app.get<{ Params: Params }>(path + "/connections", async (req) =>
    scoped(req, "read", ({ db, w }) => connections(db, w)),
  );
  app.post<{
    Params: Params;
    Body: { profile: unknown; remove?: boolean } | null;
  }>(path + "/connections", async (req) =>
    scoped(req, "write", async ({ db, w }) => {
      if (!req.body) unavailable();
      const profile = publicProfile(req.body.profile);
      if (req.body.remove)
        await db.query(
          "DELETE FROM local_connections WHERE workspace_id=$1 AND name=$2",
          [w, profile.name],
        );
      else
        await db.query(
          "INSERT INTO local_connections(workspace_id,name,profile) VALUES($1,$2,$3) ON CONFLICT(workspace_id,name) DO UPDATE SET profile=excluded.profile",
          [w, profile.name, profile],
        );
      return { ok: true };
    }),
  );
  app.post<{ Params: Params; Body: Item }>(
    path + "/validate",
    { bodyLimit: 32 * 1024 * 1024 },
    async (req) =>
      scoped(req, "read", () => {
        validate(req.body, true);
        return Promise.resolve({ valid: true });
      }),
  );
  app.get<{ Params: Params }>(path + "/changes", async (req) =>
    scoped(
      req,
      "read",
      async ({ db, w }) =>
        (
          await db.query<import("../../../common/api/mcp.js").WorkspaceAudit>(
            "SELECT c.version,coalesce(u.username,a.former_username) AS actor,c.operation,c.created FROM mcp_changes c JOIN attribution a ON c.actor=a.id LEFT JOIN users u ON c.actor=u.id WHERE c.workspace_id=$1 ORDER BY c.version DESC LIMIT 100",
            [w],
          )
        ).rows,
    ),
  );
  app.get<{ Params: Params }>(path + "/exchange", async (req) =>
    scoped(req, "read", async (c) => ({
      ...(await snapshot(c)),
      owner: c.rights.owner,
      secureExport: c.rights.secure.includes("export"),
      dismissed: await dismissed(c.db, c.w, c.user),
    })),
  );
  app.post<{ Params: Params; Body: Parameters<typeof dismiss>[1] }>(
    path + "/swagger-dismissals",
    async (req) => scoped(req, "personal", (c) => dismiss(c, req.body)),
  );
  app.get<{ Params: Params }>(path + "/imports", async (req) =>
    scoped(
      req,
      "read",
      async ({ db, w }) =>
        (
          await db.query<ImportRecord>(
            "SELECT id,label,created,version,undone FROM import_log WHERE workspace_id=$1 ORDER BY created DESC LIMIT 100",
            [w],
          )
        ).rows,
    ),
  );
  app.post<{
    Params: Params;
    Body: import("../../../common/api/interchange.js").ExchangeRequest;
  }>(path + "/exchange-values", async (req, reply) => {
    if (automated(req)) unavailable();
    reply.header("Cache-Control", "no-store");
    return scoped(req, "read", (c) => exportValues(c, master, req.body));
  });
  app.post<{ Params: Params; Body: ImportPlan | null }>(
    path + "/exchange",
    { bodyLimit: 256 * 1024 * 1024 },
    async (req) =>
      scoped(req, "write", (c) => {
        if (
          automated(req) &&
          (req.body?.variableEdits ||
            req.body?.overrides ||
            req.body?.privateEnvironments)
        )
          unavailable();
        return applyImport(c, req.body, master);
      }),
  );
  app.post<{ Params: Params }>(path + "/imports/:id/undo", async (req) =>
    scoped(req, "write", (c) => undoImport(c, req.params.id, master)),
  );
  app.post<{
    Params: Params;
    Body: import("../../../common/api/prepare.js").Prepared & {
      binary?: string;
      verify?: boolean;
    };
  }>(path + "/transfer", large, async (req) => {
    await scoped(req, "read", () => Promise.resolve());
    const b = req.body;
    if (
      Object.is(b, null) ||
      !validMethod(b.method) ||
      typeof b.address !== "string" ||
      typeof b.body !== "string" ||
      !Array.isArray(b.headers) ||
      b.headers.some(
        (h) =>
          !Array.isArray(h) ||
          !Object.is(h.length, 2) ||
          h.some((v) => typeof v !== "string"),
      )
    )
      throw new Problem("Invalid transfer.");
    const controller = new AbortController();
    req.raw.on("aborted", () => {
      controller.abort();
    });
    if (
      b.payload !== undefined ||
      b.negotiate !== undefined ||
      b.signing !== undefined
    )
      throw new Problem("Invalid preview payload.");
    if (b.binary !== undefined) {
      if (typeof b.binary !== "string" || b.body || b.binary.length > 1398104)
        throw new Problem("Invalid preview file.");
      const buf = Buffer.from(b.binary, "base64");
      if (buf.length > 1048576 || buf.toString("base64") !== b.binary)
        throw new Problem("Invalid preview file.");
      b.payload = {
        warnings: [],
        boundary: "",
        segments: [{ hex: buf.toString("hex") }],
      };
    }
    const job = new Job();
    try {
      const result = await execute(
        b,
        typeof b.transport?.timeout === "number" &&
          Number.isInteger(b.transport.timeout) &&
          b.transport.timeout >= 1 &&
          b.transport.timeout <= 3600
          ? b.transport.timeout
          : 30,
        controller.signal,
        undefined,
        b.verify !== false,
        b.transport?.follow === true,
        job,
        { id: "preview", files: {} },
      );
      if (result.truncated)
        throw new Problem("Response too large for preview.", 502);
      delete result.trace;
      delete result.transfers;
      return result;
    } finally {
      job.close();
    }
  });
  const jobs = transfers(),
    workers = scriptWorkers();
  const jobPath = path + "/payload/:id";
  async function jobFor(
    req: FastifyRequest<{ Params: Params }>,
    create = false,
  ) {
    if (desktop(req)) throw new Problem("Web transfers only.", 403);
    const w = await scoped(req, "read", (c) => Promise.resolve(c.w));
    const session = (await binding(req)) ?? "";
    workers.touch(session, w, req.params.id);
    return jobs.job(session, w, req.params.id, create);
  }
  // There is deliberately no browser-to-server file staging route. Only
  // generated content supplied inline by the script travels with a Send.
  app.get<{ Params: Params; Querystring: { download?: string } }>(
    jobPath,
    async (req, reply) => {
      const job = await jobFor(req);
      if (!req.query.download) return job.progress;
      if (!job.ready || job.progress.phase !== "Done")
        throw new Problem("Download incomplete.", 409);
      return reply
        .type("application/octet-stream")
        .header("Content-Disposition", "attachment")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Length", job.response.size)
        .send(job.download());
    },
  );
  app.delete<{ Params: Params; Body: { uploads?: boolean } | null }>(
    jobPath,
    async (req, reply) => {
      const job = await jobFor(req);
      if (req.body?.uploads) job.close(true);
      else
        jobs.remove(
          ((await binding(req)) ?? "") +
            ":" +
            req.params.workspace.toLowerCase() +
            ":" +
            req.params.id,
        );
      return reply.code(204).send();
    },
  );
  app.addHook("onClose", () => {
    jobs.stop();
    workers.clear();
  });
  // A caller supplies a personal variable name, never another account or
  // a raw key identifier. Return the result only, never key material.
  app.post<{
    Params: Params;
    Body: {
      environment: string | null;
      parent: string | null;
      payload: unknown;
    };
  }>(path + "/script-key", large, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    return scoped(req, "read", async ({ db, w, user }) => {
      const { environment, parent, payload } = req.body;
      const args = object(payload);
      if (
        (environment !== null && !uuid.test(environment)) ||
        (parent !== null && !uuid.test(parent)) ||
        automated(req)
      )
        unavailable();
      const ctx = { db, w, user };
      const tree = await userTree(ctx, req, environment, parent);
      const env = tree.find(
        (e) => e.id === environment && e.kind === "environment",
      );
      const lineageRows = lineage(tree, parent);
      if (environment && (!env || !available(env, lineageRows))) unavailable();
      const values = [
        ...(env?.personal ? env.settings.variables : []),
        ...(await readValues(db, master, w, user, environment)),
      ];
      function lookup(name: unknown) {
        if (typeof name !== "string" || !name) unavailable();
        const row = values.findLast((f) => f.enabled && f.key === name);
        if (!row) unavailable();
        return row.value;
      }
      if (args.action === "presign") {
        const method = cryptoText(args.method, "GET");
        const address = cryptoText(args.url);
        if (
          !validMethod(method) ||
          !/^https?:\/\//i.test(address) ||
          !URL.canParse(address)
        )
          throw new Problem("Invalid signing URL or method.");
        const signedRequest = {
          address,
          method,
          body: cryptoText(args.body),
          headers: Object.entries(object(args.headers ?? {})).map(
            ([key, value]): [string, string] => [key, cryptoText(value)],
          ),
        };
        const secretKey =
          typeof args.secretKey === "string"
            ? args.secretKey
            : lookup(object(args.secretKey).personal);
        aws(signedRequest, { ...args, secretKey, placement: "query" });
        return signedRequest.address;
      }
      const key = Buffer.from(lookup(args.personal)).toString("base64");
      return cryptoOperation({ ...args, key });
    });
  });
  app.post<{ Params: Params; Body: PhaseInput }>(
    path + "/scripts",
    { bodyLimit: 16 * 1024 * 1024 },
    async (req, reply) => {
      const session = await binding(req);
      if (!session || desktop(req))
        throw new Problem("Wrong script client.", 403);
      const w = await scoped(req, "read", (c) => Promise.resolve(c.w));
      const abort = new AbortController();
      reply.raw.once("close", () => {
        if (!reply.raw.writableEnded) abort.abort();
      });
      return workers.phase(session, w, req.body, abort.signal);
    },
  );
  app.post<{ Params: Params; Body: SecureChange }>(
    path + "/secure-variable",
    async (req) => {
      if (!automated(req) || !desktop(req)) unavailable();
      return scoped(req, "write", (c) => secureChange(c, master, req.body));
    },
  );
  app.post<{ Params: Params; Body: { id: string; revision: number } | null }>(
    path + "/script-variables",
    async (req, reply) => {
      if (automated(req)) unavailable();
      reply.header("Cache-Control", "no-store");
      return scoped(req, "read", async ({ db, w, rights }) => {
        if (!req.body) unavailable();
        const item = await detail(
          db,
          w,
          req.body.id,
          rights.secure.includes("reveal") ? master : undefined,
        );
        if (item.revision !== req.body.revision) conflict();
        return item.settings.variables;
      });
    },
  );
  app.post<{
    Params: Params;
    Body:
      | Change[]
      | {
          shared: Change[];
          personal: import("../../../common/api/script-personal.js").PersonalChange[];
          environment: string | null;
        };
  }>(path + "/variables", large, async (req, reply) => {
    const input = req.body;
    if (Object.is(input, null)) unavailable();
    const shared = Array.isArray(input) ? input : input.shared;
    if (!Array.isArray(shared)) throw new Problem("Invalid changes.");
    await scoped(
      req,
      Array.isArray(input) || shared.length ? "write" : "personal",
      async ({ db, w, user }) => {
        if (!Array.isArray(input)) {
          if (automated(req))
            throw new Problem("Personal changes require an interactive Send.");
          await commitOverrides(
            db,
            master,
            w,
            user,
            input.personal,
            input.environment,
          );
        }
        if (Array.isArray(input) || shared.length)
          await commitVariables(db, w, shared, master, automated(req));
      },
    );
    return reply.code(204).send();
  });
  const oauth = oauthService(app, pool, master);
  async function context(
    req: FastifyRequest<{
      Params: Params;
      Body: Execution | OAuthCommand | null;
    }>,
    plan: Plan,
    signal: AbortSignal,
  ) {
    const input = req.body;
    const session = await binding(req),
      w = req.params.workspace.toLowerCase(),
      user = (await current(req))?.id;
    if (!session || !user) throw new Problem("Sign in to continue.", 401);
    return {
      plan,
      w,
      user,
      session,
      signal,
      valid: async () =>
        !!input &&
        session === (await binding(req)) &&
        (await scoped(
          req,
          "read",
          async (c) =>
            fingerprint(
              (
                await resolveOAuth(
                  c.db,
                  c.w,
                  input.item,
                  input.environment,
                  false,
                  origin,
                  await userTree(c, req, input.environment, input.item.parent),
                  automated(req)
                    ? []
                    : await readValues(
                        c.db,
                        master,
                        c.w,
                        c.user,
                        input.environment,
                      ),
                )
              ).plan,
            ) === fingerprint(plan),
        )),
    };
  }
  for (const method of ["POST", "DELETE"] as const)
    app.route<{ Params: Params; Body: OAuth }>({
      method,
      url: path + "/oauth-config",
      ...large,
      handler: async (req) =>
        scoped(
          req,
          "write",
          async ({ db, w }) =>
            (await configure(db, w, req.body, method === "DELETE")) ?? {},
        ),
    });
  app.post<{ Params: Params; Body: OAuthCommand | null }>(
    path + "/oauth",
    large,
    async (req, reply) => {
      if (
        !req.body ||
        !Object.hasOwn(req.body, "item") ||
        Object.is(req.body.item, null)
      )
        throw new Problem("Invalid OAuth operation.");
      const abort = new AbortController();
      reply.raw.once("close", () => {
        if (!reply.raw.writableEnded) abort.abort();
      });
      const native = desktop(req);
      const payload = req.body;
      const { plan } = await scoped(req, "read", async (c) =>
        resolveOAuth(
          c.db,
          c.w,
          payload.item,
          payload.environment,
          native,
          origin,
          await userTree(c, req, payload.environment, payload.item.parent),
          automated(req) && payload.withoutPersonal !== false
            ? []
            : await readValues(c.db, master, c.w, c.user, payload.environment),
        ),
      );
      if (native) return plan;
      return oauth.action(
        await context(req, plan, abort.signal),
        req.body,
        reply,
      );
    },
  );
  async function tls(
    db: PoolClient,
    w: string,
    user: string,
  ): Promise<TlsSettings> {
    const { rows } = await db.query<TlsSettings>(
      `
      SELECT verify_tls AS verify, script_timeout AS "scriptTimeout", script_memory AS "scriptMemory", script_concurrency AS "scriptConcurrency", COALESCE((SELECT json_object_agg(item_id,verify)
        FROM personal_tls WHERE workspace_id=$1 AND user_id=$2),'{}'::json) AS overrides
      FROM users WHERE id=$2`,
      [w, user],
    );
    if (!rows[0]) unavailable();
    return rows[0];
  }
  app.get<{
    Params: Params;
    Querystring: { since?: string; settings?: string; personalStamp?: string };
  }>(path, async (req) =>
    scoped(req, "read", async ({ db, w, user, rights }) => {
      const ctx = { db, w, user };
      const own = req.query.settings === "1" && !automated(req);
      const stamp = own ? await personalStamp(ctx) : undefined;
      const data =
        String(rights.version) === req.query.since &&
        (!own || req.query.personalStamp === stamp)
          ? { version: rights.version }
          : await library(db, w, user, rights.version);
      if ("entries" in data) {
        data.access = { role: rights.role, secure: rights.secure };
        if (own) await addPersonal(ctx, master, data);
        else {
          const shared = new Set(data.entries.map((e) => e.id));
          data.personal = data.personal.filter(
            (v) => !v.environment || shared.has(v.environment),
          );
        }
      }
      return req.query.settings === "1"
        ? {
            ...data,
            ...("entries" in data
              ? {
                  connections: await connections(db, w),
                  destinations: await lists(db, w),
                }
              : {}),
            personalStamp: stamp,
            tls: await tls(db, w, user),
            choices:
              (
                await db.query<{ choices: Choices }>(
                  "SELECT COALESCE(json_object_agg(scope, CASE WHEN $3 AND EXISTS(SELECT 1 FROM personal_environments e WHERE e.id=environment_choices.environment) THEN NULL ELSE environment END ORDER BY scope),'{}'::json) AS choices FROM environment_choices WHERE workspace_id=$1 AND user_id=$2",
                  [w, user, automated(req)],
                )
              ).rows[0]?.choices ?? {},
          }
        : data;
    }),
  );
  app.post<{ Params: Params; Body: EnvironmentSelection | null }>(
    path + "/environment",
    async (req, reply) => {
      await scoped(req, "personal", async ({ db, w, user }) => {
        const input = req.body;
        if (
          !input ||
          typeof input.scope !== "string" ||
          !uuid.test(input.scope) ||
          (input.environment !== null &&
            (typeof input.environment !== "string" ||
              !uuid.test(input.environment))) ||
          (input.inherit !== undefined && typeof input.inherit !== "boolean")
        )
          throw new Problem("Invalid environment selection.");
        const { scope, environment } = input;
        const tree = await userTree({ db, w, user }, req, environment);
        if (
          scope !== w &&
          !tree.some(
            (e) => e.id === scope && ["folder", "collection"].includes(e.kind),
          )
        )
          unavailable();
        const chain = lineage(tree, scope === w ? null : scope);
        if (
          environment !== null &&
          !tree.some((e) => e.id === environment && available(e, chain))
        )
          unavailable();
        if (input.inherit) {
          if (
            scope === w ||
            environment !== null ||
            (
              await db.query(
                "SELECT 1 FROM personal_environments WHERE workspace_id=$1 AND user_id=$2 AND scope=$3",
                [w, user, scope],
              )
            ).rowCount ||
            tree.some((e) => e.kind === "environment" && e.parent === scope)
          )
            throw new Problem(
              "Choose a local or ancestor environment for this scope.",
            );
          await db.query(
            "DELETE FROM environment_choices WHERE workspace_id=$1 AND user_id=$2 AND scope=$3",
            [w, user, scope],
          );
        } else
          await db.query(
            "INSERT INTO environment_choices(workspace_id,user_id,scope,environment) VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id,user_id,scope) DO UPDATE SET environment=excluded.environment",
            [w, user, scope, environment],
          );
      });
      return reply.code(204).send();
    },
  );
  app.post<{ Params: Params; Body: { verify: boolean | null } | null }>(
    path + "/tls/:id",
    async (req, reply) => {
      await scoped(req, "personal", async ({ db, w, user }) => {
        const id = req.params.id,
          verify = req.body?.verify;
        if (
          !uuid.test(id) ||
          !(
            await db.query(
              "SELECT 1 FROM rest_items WHERE workspace_id=$1 AND id=$2 AND kind IN ('folder','collection')",
              [w, id],
            )
          ).rowCount
        )
          unavailable();
        if (verify === null)
          await db.query(
            "DELETE FROM personal_tls WHERE workspace_id=$1 AND user_id=$2 AND item_id=$3",
            [w, user, id],
          );
        else if (typeof verify === "boolean")
          await db.query(
            "INSERT INTO personal_tls VALUES ($1,$2,$3,$4) ON CONFLICT(workspace_id,user_id,item_id) DO UPDATE SET verify=excluded.verify",
            [w, user, id, verify],
          );
        else throw new Problem("Invalid TLS setting.");
      });
      return reply.code(204).send();
    },
  );
  app.get<{ Params: Params }>(path + "/items/:id", async (req) =>
    scoped(
      req,
      "read",
      async (c) =>
        (!automated(req) && (await personalDetail(c, master, req.params.id))) ||
        detail(
          c.db,
          c.w,
          req.params.id,
          automated(req) || !c.rights.secure.includes("reveal")
            ? undefined
            : master,
        ),
    ),
  );
  app.post<{
    Params: Params;
    Body: VariableSave | null;
  }>(
    path + "/environment-values",
    { bodyLimit: 32 * 1024 * 1024 },
    async (req) => {
      if (automated(req)) unavailable();
      const body = req.body;
      if (
        !body ||
        typeof body !== "object" ||
        !Array.isArray(body.overrides) ||
        !body.overrides.length
      )
        throw new Problem("Expected a definition and personal values.");
      const own = "environment" in body;
      const source = own ? body.environment : body.source;
      if (
        Object.is(source, null) ||
        typeof source !== "object" ||
        (!own &&
          body.target !== null &&
          (typeof body.target !== "string" || !uuid.test(body.target)))
      )
        throw new Problem("Choose where to save the personal values.");
      const definition = source.kind !== undefined ? source : undefined;
      const allowed = (kind: string) =>
        own
          ? kind === "environment"
          : ["workspace", "collection", "folder"].includes(kind);
      if (definition && !allowed(definition.kind)) unavailable();
      return scoped(
        req,
        definition && !definition.personal ? "write" : "personal",
        async (c) => {
          const { db, w, user } = c;
          const item = definition
            ? definition.personal
              ? await savePersonal(c, master, definition)
              : await save(
                  db,
                  w,
                  user,
                  definition,
                  master,
                  false,
                  !c.rights.secure.includes("reveal"),
                )
            : ((own ? await personalDetail(c, master, source.id) : undefined) ??
              (await detail(
                db,
                w,
                source.id,
                c.rights.secure.includes("reveal") ? master : undefined,
              )));
          if (!item || !allowed(item.kind)) unavailable();
          if (!definition && item.revision !== source.revision) conflict();
          const keys = new Set(item.settings.variables.map((v) => v.key));
          for (const change of body.overrides) {
            if (Object.is(change, null) || !keys.delete(change.key))
              throw new Problem("Choose a variable in this definition.");
            await storeValue(db, master, w, user, {
              ...change,
              environment: own ? item.id : body.target,
            });
          }
          return item;
        },
      );
    },
  );
  app.post<{ Params: Params; Body: Item }>(
    path + "/personal-environments",
    large,
    async (req) =>
      scoped(req, "personal", (c) => {
        if (automated(req)) unavailable();
        return savePersonal(c, master, req.body);
      }),
  );
  app.delete<{ Params: Params; Body: { revision: number } | null }>(
    path + "/personal-environments/:id",
    async (req, reply) => {
      await scoped(req, "personal", async (c) => {
        if (automated(req)) unavailable();
        await removePersonal(c, {
          id: req.params.id,
          revision: req.body?.revision ?? -1,
        });
      });
      return reply.code(204).send();
    },
  );
  app.post<{ Params: Params; Body: PublishEnvironment }>(
    path + "/personal-environments/publish",
    large,
    async (req) =>
      scoped(req, "write", (c) => {
        if (automated(req)) unavailable();
        return publish(c, master, req.body);
      }),
  );
  app.post<{ Params: Params; Body: PersonalEnvironmentSelection }>(
    path + "/personal-environments/delete-unassigned",
    large,
    async (req, reply) => {
      await scoped(req, "personal", (c) => {
        if (automated(req)) unavailable();
        return deleteUnassigned(c, req.body);
      });
      return reply.code(204).send();
    },
  );
  app.post<{ Params: Params; Body: ReassignEnvironments }>(
    path + "/personal-environments/reassign",
    large,
    async (req) =>
      scoped(req, "personal", (c) => {
        if (automated(req)) unavailable();
        return reassign(c, req.body);
      }),
  );
  app.post<{ Params: Params; Body: Item }>(
    path + "/items",
    { bodyLimit: 32 * 1024 * 1024 },
    async (req) =>
      scoped(req, "write", ({ db, w, user, rights }) =>
        save(
          db,
          w,
          user,
          req.body,
          master,
          automated(req),
          !rights.secure.includes("reveal"),
        ),
      ),
  );
  app.post<{ Params: Params; Body: Move | null }>(
    path + "/items/:id/move",
    async (req, reply) => {
      await scoped(req, "write", ({ db, w, rights }) =>
        move(db, w, req.params.id, req.body, rights),
      );
      return reply.code(204).send();
    },
  );
  app.delete<{ Params: Params; Body: { version: number } | null }>(
    path + "/items/:id",
    async (req, reply) => {
      await scoped(req, "write", ({ db, w, rights }) =>
        remove(db, w, req.params.id, req.body?.version ?? -1, rights),
      );
      return reply.code(204).send();
    },
  );
  app.post<{ Params: Params; Body: Parameters<typeof storeValue>[4] }>(
    path + "/personal",
    large,
    async (req, reply) => {
      await scoped(req, "personal", ({ db, w, user }) =>
        storeValue(db, master, w, user, req.body),
      );
      return reply.code(204).send();
    },
  );
  app.delete<{ Params: Params; Body: { revision: number } | null }>(
    path + "/personal/:id",
    async (req, reply) => {
      await scoped(req, "personal", async ({ db, w, user }) => {
        if (
          !req.body ||
          !uuid.test(req.params.id) ||
          !Number.isInteger(req.body.revision) ||
          req.body.revision < 1 ||
          req.body.revision > 2147483647
        )
          unavailable();
        const result = await db.query(
          "DELETE FROM personal_values WHERE workspace_id=$1 AND user_id=$2 AND id=$3 AND revision=$4",
          [w, user, req.params.id, req.body.revision],
        );
        if (!result.rowCount) conflict();
      });
      return reply.code(204).send();
    },
  );
  for (const native of [false, true])
    app.post<{ Params: Params; Body: Execution | null }>(
      path + (native ? "/prepare" : "/execute"),
      large,
      async (req, reply) => {
        if (native !== desktop(req))
          throw new Problem("Wrong execution client.", 403);
        const abort = new AbortController();
        reply.raw.once("close", () => {
          if (!reply.raw.writableEnded) abort.abort();
        });
        const view =
          automated(req) || !req.body?.inspectSecrets
            ? undefined
            : req.body.controls;
        const visible = new Set<string>();
        const sensitive = new Set<string>();
        const protectedValues = new Set<string>();
        const opaque = new Set<string>();
        let stamp = "";
        const prepared = await scoped(
          req,
          "read",
          async ({ db, w, user, rights }) => {
            if (
              !req.body ||
              !Number.isInteger(req.body.timeout) ||
              req.body.timeout < 1 ||
              req.body.timeout > 3600
            )
              throw new Problem("Set the timeout to 1–3600 seconds.");
            const { item, environment, verify, script } = req.body;
            validate(item, true);
            if (!native) {
              if (
                item.settings.routing?.proxy ||
                item.settings.routing?.certificate
              )
                throw new Problem(
                  "Proxies and client certificates require Desktop or the Local Connector.",
                );
              const files = req.body.transfer?.files;
              if (
                files &&
                Object.values(files).some(
                  (f) =>
                    Object.is(f, null) ||
                    typeof f.generated !== "string" ||
                    f.token !== undefined,
                )
              )
                throw new Problem(
                  "Local files require Desktop or the Local Connector.",
                );
            }
            if (script) {
              if (
                !uuid.test(script.id) ||
                !validRows(script.temporary) ||
                !Array.isArray(script.shared) ||
                script.shared.length > 18000 ||
                typeof script.hooks !== "boolean" ||
                (script.transmit !== undefined &&
                  typeof script.transmit !== "boolean") ||
                typeof script.literal !== "boolean"
              )
                throw new Problem("Invalid script values.");
              for (let i = 0; i < script.shared.length; i += 500)
                if (!validRows(script.shared.slice(i, i + 500)))
                  throw new Problem("Invalid shared variables.");
              if (script.version !== rights.version)
                throw new Problem(
                  "Workspace changed during preparation. Review and send again.",
                  409,
                );
            }
            const expected = (
              req.body as Execution & { expectedVersion?: number }
            ).expectedVersion;
            if (native && expected !== undefined && expected !== rights.version)
              throw new Problem(
                "Workspace changed. Review and send again.",
                409,
              );
            if (verify !== undefined && typeof verify !== "boolean")
              throw new Problem("Invalid TLS setting.");
            const tree = await userTree(
              { db, w, user },
              req,
              environment,
              item.parent,
            );
            if (
              item.kind !== "request" ||
              (item.id &&
                !tree.some((e) => e.id === item.id && e.kind === "request"))
            )
              unavailable();
            const env = tree.find(
              (e) => e.kind === "environment" && e.id === environment,
            );
            const workspace = tree.find((e) => e.kind === "workspace");
            if (
              !workspace ||
              (!env && environment !== null) ||
              (item.parent &&
                !tree.some(
                  (e) =>
                    e.id === item.parent &&
                    ["folder", "collection"].includes(e.kind),
                ))
            )
              unavailable();
            if (
              env?.personal &&
              req.body.personalRevision !== undefined &&
              req.body.personalRevision !== env.revision
            )
              conflict();
            if (env && !available(env, lineage(tree, item.parent)))
              unavailable();
            const personal =
              native &&
              req.headers["x-tgam-automation"] === "mcp" &&
              (req.body as Execution & { withoutPersonal?: boolean })
                .withoutPersonal
                ? []
                : [
                    ...(env?.personal ? env.settings.variables : []),
                    ...(await readValues(
                      db,
                      master,
                      w,
                      user,
                      environment,
                      script?.personalChanges,
                    )),
                  ];
            try {
              const parents = [workspace, ...lineage(tree, item.parent)];
              if (!rights.secure.includes("use")) {
                item.settings.variables = item.settings.variables.filter(
                  (v) => !v.secure,
                );
                if (script)
                  script.shared = script.shared.filter(
                    (v) => !v.secure && !v.secureId,
                  );
              }
              if (
                (automated(req) || !rights.secure.includes("reveal")) &&
                item.settings.variables.some((v) => v.secure)
              ) {
                if (!item.id) unavailable();
                const current = await detail(db, w, item.id, master);
                item.settings.variables = item.settings.variables.map((v) =>
                  v.secure
                    ? (current.settings.variables.find(
                        (x) =>
                          x.secure &&
                          x.secureId === v.secureId &&
                          x.key === v.key,
                      ) ?? unavailable())
                    : v,
                );
              }
              if (script?.hooks || script?.nested) {
                const definitions = new Map(
                  [...parents, item, ...(env && !env.personal ? [env] : [])]
                    .flatMap((p) => p.settings.variables)
                    .filter((v) => v.secureId)
                    .map((v) => [v.secureId, v]),
                );
                script.shared = script.shared.map((row) => {
                  if (!row.secureId) return row;
                  const current = definitions.get(row.secureId);
                  if (!current || row.key !== current.key) unavailable();
                  if (automated(req) || !rights.secure.includes("reveal"))
                    return current;
                  return { ...current, enabled: row.enabled, value: row.value };
                });
              }
              for (const entry of [...parents, item, env])
                for (const row of entry?.settings.variables ?? [])
                  if (row.secure && row.value) sensitive.add(row.value);
              for (const row of script?.shared ?? [])
                if (row.secure && row.value) sensitive.add(row.value);
              const shared =
                script?.hooks || script?.nested
                  ? script.shared
                  : [
                      ...parents.flatMap((p) => p.settings.variables),
                      ...item.settings.variables,
                      ...(env?.personal ? [] : (env?.settings.variables ?? [])),
                    ];
              const variables = new Map(
                [...shared, ...(env?.personal ? env.settings.variables : [])]
                  .filter((f) => f.enabled)
                  .map((f) => [f.key, f]),
              );
              const used = new Set<Field>();
              function track(key: string, value: string) {
                const source = variables.get(key);
                const privateValue = personal.some(
                  (f) => f.enabled && f.key === key && f.value === value,
                );
                if (source?.secure) used.add(source);
                if (value && (privateValue || source?.secure)) {
                  if (privateValue ? view?.revealPersonal : view?.revealSecure)
                    visible.add(value);
                  opaque.add(value);
                  sensitive.add(value);
                  if (source?.secure || automated(req))
                    protectedValues.add(value);
                }
              }
              const proxyKeys = (
                req.body as Execution & { proxyKeys?: unknown }
              ).proxyKeys;
              const proxyValues: Record<string, string> = Object.create(
                null,
              ) as Record<string, string>;
              if (native && Array.isArray(proxyKeys) && proxyKeys.length <= 2) {
                const values = [
                  ...(script?.hooks || script?.nested
                    ? script.shared
                    : [
                        ...parents.flatMap((p) => p.settings.variables),
                        ...item.settings.variables,
                        ...(env?.settings.variables ?? []),
                      ]),
                  ...personal,
                  ...(script?.temporary ?? []),
                ];
                for (const key of proxyKeys) {
                  if (typeof key !== "string") unavailable();
                  const found = values.findLast(
                    (v) => v.enabled && v.key === key,
                  );
                  if (!found)
                    throw new Problem("Missing proxy credential variable.");
                  track(key, found.value);
                  proxyValues[key] = found.value;
                  if (found.value) sensitive.add(found.value);
                }
              }
              const authMode = effective([...parents, item]).auth?.config.mode;
              const manualAuth =
                item.request.transport?.collision === "manual" &&
                effective([...parents, item]).headers.some(
                  (h) => h.row.key.toLowerCase() === "authorization",
                );
              const ready = {
                ...(native ? { proxyValues } : {}),
                ...(!manualAuth &&
                !item.request.transport?.literal &&
                authMode === "OAuth 2.0"
                  ? {
                      oauth: await resolveOAuth(
                        db,
                        w,
                        item,
                        environment,
                        native,
                        origin,
                        tree,
                        personal,
                      ),
                    }
                  : {}),
                ...tlsPolicy(await tls(db, w, user), parents, verify),
                ...prepare(
                  item,
                  script?.hooks || script?.nested === "inline"
                    ? []
                    : script?.nested
                      ? parents.map((p) => ({
                          ...p,
                          settings: { ...p.settings, variables: [] },
                        }))
                      : parents,
                  script?.hooks || script?.nested
                    ? script.shared
                    : env?.personal
                      ? []
                      : (env?.settings.variables ?? []),
                  personal,
                  script?.literal,
                  track,
                  (v) => {
                    if (
                      (authMode === "Basic" && view?.revealBasic) ||
                      (authMode === "Bearer token" && view?.revealBearer) ||
                      (authMode === "API key" && view?.revealApiKey)
                    )
                      visible.add(v);
                    sensitive.add(v);
                    if (v.startsWith("Basic ") && protectedValues.size)
                      protectedValues.add(v);
                  },
                  native &&
                    [item, ...parents].some(
                      (source) =>
                        source.id &&
                        personal.some(
                          (f) =>
                            f.enabled &&
                            f.key === "tgam.ntlm." + source.id &&
                            f.value === "session",
                        ),
                    ),
                  script?.temporary,
                ),
              };
              // Existing scripts may copy shared values directly into a request.
              if (script?.hooks || script?.nested) {
                const wire = JSON.stringify(ready);
                for (const row of shared)
                  if (
                    row.secure &&
                    row.value &&
                    wire.includes(JSON.stringify(row.value).slice(1, -1))
                  )
                    track(row.key, row.value);
              }
              if (ready.oauth || used.size || protectedValues.size)
                stamp = await accessStamp({ db, w, user, rights });
              if (ready.oauth || used.size) {
                const check = await warning(
                  db,
                  w,
                  user,
                  rights.version,
                  req.body,
                  ready.address,
                  parents,
                  used,
                  variables,
                  ready.oauth,
                );
                if (check && ready.oauth)
                  return { ...ready, destinationWarning: check };
                if (
                  check &&
                  !(
                    native &&
                    automated(req) &&
                    (
                      req.body as Execution & {
                        automation?: { preview?: boolean };
                      }
                    ).automation?.preview
                  )
                )
                  return check;
              }
              return ready;
            } catch (err) {
              if (err instanceof Problem) throw err;
              throw new Problem(
                err instanceof PreparationError
                  ? err.message
                  : "Could not prepare the request.",
              );
            }
          },
        );
        if ("unfamiliar" in prepared) return prepared;
        const soap =
          !prepared.transport?.literal && req.body?.item.request.mode === "SOAP"
            ? req.body.item.request.soap
            : undefined;
        const checks: string[] = [];
        const policy = soap
          ? await secureMessage(prepared, sensitive).catch((err: unknown) => {
              if (err instanceof Problem) throw err;
              throw new Problem(
                "Cannot apply SOAP headers or security to this XML.",
              );
            })
          : undefined;
        const hookView =
          soap && req.body?.script?.hooks && req.body.script.transmit === true
            ? transmissionView(prepared.body, opaque)
            : undefined;
        if (soap) {
          if (policy?.sign) checks.push("Request signed");
          if (policy?.encrypt) checks.push("Request encrypted");
          if (hookView && req.body?.script && !native) {
            const output = (await workers.phase(
              (await binding(req)) ?? "",
              req.params.workspace.toLowerCase(),
              { id: req.body.script.id, seconds: req.body.script.seconds ?? 5 },
              abort.signal,
              { transmit: hookView.body },
            )) as { body?: string; failure?: string };
            if (typeof output.body !== "string" || output.body.length > 1048576)
              throw new Problem(
                output.failure ?? "Invalid pre-transmission output.",
              );
            prepared.body = restoreTransmission(output.body, hookView.slots);
          }
          if (!policy?.encrypt)
            checks.push(
              ...(await diagnostics(prepared.body, soap)).map(
                (v) => "Request · " + v,
              ),
            );
          related(prepared, soap, prepared.soapAuto === true);
          delete prepared.soapAuto;
        }
        signPrepared(prepared, native, sensitive, req.body?.transfer);
        if (req.body) {
          const auth = req.body.item.settings.auth;
          if (
            req.body.script?.hooks &&
            auth.mode === "OAuth 2.0" &&
            auth.value
          ) {
            try {
              prepared.oauthOverride = oauthOverride(auth.value);
            } catch {
              throw new Problem("Invalid OAuth placement or prefix.");
            }
          }
          for (const [key, value] of prepared.headers) {
            if (key.toLowerCase() === "cookie") {
              for (const v of [
                value,
                ...value
                  .split(";")
                  .map((s) => s.slice(s.indexOf("=") + 1).trim()),
              ])
                if (v) {
                  sensitive.add(v);
                  if (view?.revealCookies) visible.add(v);
                }
            }
            if (
              key.toLowerCase() === "authorization" &&
              ((/^basic /i.test(value) && view?.revealBasic) ||
                (/^bearer /i.test(value) && view?.revealBearer))
            )
              visible.add(value);
          }
          for (const [key, value] of prepared.headers)
            if (
              key.toLowerCase() === "authorization" ||
              (auth.mode === "API key" &&
                key.toLowerCase() === auth.key.toLowerCase())
            )
              sensitive.add(value);
          for (const value of [...sensitive])
            if (value) {
              const encoded = encodeURIComponent(value.toWellFormed());
              if (visible.has(value)) {
                visible.add(encoded);
                visible.add(encoded.replaceAll("%20", "+"));
              }
              sensitive.add(encoded);
              sensitive.add(encoded.replaceAll("%20", "+"));
              if (protectedValues.has(value)) {
                protectedValues.add(encoded);
                protectedValues.add(encoded.replaceAll("%20", "+"));
                const escaped = JSON.stringify(value).slice(1, -1);
                protectedValues.add(escaped);
                sensitive.add(escaped);
              }
            }
        }
        if (native) {
          if (prepared.oauth && req.headers["x-tgam-oauth"] !== "1")
            throw new Problem("Upgrade the desktop client for OAuth.");
          return req.headers["x-tgam-automation"] === "mcp" ||
            req.body?.script ||
            req.body?.transfer ||
            (req.body && "nativeFiles" in req.body)
            ? {
                ...prepared,
                checkedDestinations: true,
                accessStamp: stamp,
                protectedValues: [...protectedValues],
                redact: [...sensitive],
                ...(visible.size ? { visible: [...visible] } : {}),
                ...(soap
                  ? {
                      soapDiagnostics: checks,
                      hookView,
                      soapVerify: policy?.verify,
                      soapDecrypt: policy?.decrypt,
                    }
                  : {}),
              }
            : prepared;
        }
        let values: string[] = [];
        if (prepared.oauth) {
          const auth = await oauth.send(
            await context(req, prepared.oauth.plan, abort.signal),
            prepared,
            prepared.oauth.familiar,
            prepared.verify,
            req.body?.confirmed,
            req.body?.verify === false && !req.body.script?.hooks,
            "destinationWarning" in prepared
              ? prepared.destinationWarning
              : undefined,
          );
          if ("confirm" in auth) return auth;
          values = auth.values;
          if (view?.revealOAuth) for (const v of values) visible.add(v);
        }
        const controls = automated(req) ? undefined : req.body?.controls;
        prepared.transport = {
          ...prepared.transport,
          previewKiB: Math.min(
            2048,
            Math.max(1, Math.floor(Number(req.body?.previewKiB) || 2048)),
          ),
          forwardFiles: controls?.forwardFiles === true,
          forwardCredentials: controls?.forwardCredentials === true,
          capture: controls?.capturePrepared === true,
          wire: controls?.captureWire === true,
        };
        const scriptMask =
          automated(req) || controls?.maskScripts
            ? [...values, ...protectedValues, ...sensitive]
            : controls?.protectedStreams
              ? []
              : values.slice();
        const protect =
          protectedValues.size > 0 &&
          (automated(req) || !req.body?.showSecrets);
        if (protect) values.push(...protectedValues);
        const transfer = req.body?.transfer;
        if (
          transfer &&
          (Object.is(transfer.files, null) ||
            typeof transfer.files !== "object" ||
            Array.isArray(transfer.files))
        )
          throw new Problem("Invalid transfer metadata.");
        const files = prepared.payload?.segments.some((s) => "file" in s);
        if (files) {
          if (
            prepared.payload?.segments.some(
              (s) =>
                "file" in s &&
                typeof transfer?.files[s.file]?.generated !== "string",
            )
          )
            throw new Problem(
              "Local files require Desktop or the Local Connector.",
            );
          const target = URL.parse(prepared.address)?.origin;
          if (!target || target === "null")
            throw new Problem("Invalid file destination.");
          if (!transfer || transfer.origin !== target)
            return { destination: target };
        }
        const job = transfer
          ? jobs.job(
              (await binding(req)) ?? "",
              req.params.workspace,
              transfer.id,
              true,
            )
          : undefined;
        const script = req.body?.script;
        const capture = script?.hooks
          ? workers.reserve(
              (await binding(req)) ?? "",
              req.params.workspace.toLowerCase(),
              script.id,
            )
          : undefined;
        const start = performance.now();
        try {
          if (job) {
            if (capture?.stream && scriptMask.length)
              throw new Problem(
                "Streaming is unavailable with protected credentials.",
              );
            job.stream = capture?.stream;
          }
          const original = await execute(
            prepared,
            req.body?.timeout ?? 30,
            abort.signal,
            undefined,
            prepared.verify,
            true,
            job,
            transfer,
            req.body?.cookieJar && !req.body.item.settings.disableCookies
              ? new TargetJar(req.body.cookieJar, req.body.cookieRules)
              : undefined,
            stamp
              ? async () =>
                  scoped(req, "read", async (c) => {
                    if (stamp !== (await accessStamp(c))) conflict();
                  })
              : undefined,
          );
          if (req.body?.item.settings.decompress) decodePreview(original);
          if (soap && !original.truncated && !original.incomplete) {
            try {
              if (policy?.decrypt) {
                original.body = await xmlJob(
                  "decrypt",
                  original.body,
                  policy.decrypt,
                );
                checks.push("Response decrypted");
              }
              if (policy?.verify)
                checks.push(
                  await xmlJob("verify", original.body, policy.verify),
                );
            } catch {
              checks.push("Response security check failed");
            }
            checks.push(
              ...(await diagnostics(original.body, soap)).map(
                (v) => "Response · " + v,
              ),
            );
            if (checks.length) original.soapDiagnostics = checks;
          }
          const { trace, transfers, cookieUpdates, ...originalResponse } =
            original;
          if (capture) {
            const captured = mask({ ...originalResponse }, scriptMask);
            if (captured.body !== original.body || scriptMask.length)
              delete captured.raw;
            if (transfers) captured.transfers = transfers;
            else if (trace)
              captured.redirectStatuses = trace.map((row) => row.status);
            const spool = job?.response;
            capture(
              captured,
              spool && !scriptMask.length
                ? (offset, length) => spool.range(offset, length)
                : undefined,
            );
          }
          // mask replaces headers and strings on the presentation copy.
          const secrets = [...values, ...sensitive];
          const response = mask(
            { ...originalResponse },
            !req.body?.showSecrets ? secrets : values,
          );
          if (response.body !== original.body || values.length)
            delete response.raw;
          if (protectedValues.size || values.length)
            response.protectedResponse = true;
          if (protectedValues.size && !protect) response.unmasked = true;
          if (
            req.body?.inspectSecrets &&
            (protect ||
              secrets.length ||
              controls?.capturePrepared ||
              controls?.captureWire) &&
            !automated(req)
          ) {
            if (visible.size) {
              const { headers, body } = mask(
                { ...originalResponse },
                secrets.filter((s) => !visible.has(s)),
              );
              response.presentation = { headers, body };
            }
            response.inspection = {
              body: original.body,
              headers: original.headers,
              ...(original.statusText
                ? { statusText: original.statusText }
                : {}),
              ...(trace ? { trace } : {}),
              ...(original.raw ? { raw: original.raw } : {}),
            };
          }
          if (job && transfer) {
            job.progress.phase = original.incomplete ? "Incomplete" : "Done";
            if (!original.incomplete) response.download = transfer.id;
          }
          if (trace)
            response.trace = trace.map((source) => {
              const row = { ...source };
              delete row.wire;
              const safe = mask(
                {
                  ...originalResponse,
                  headers: row.headers,
                  url: row.url,
                  body:
                    req.body?.item.request.mode === "SOAP"
                      ? prepared.body
                      : row.preview,
                },
                secrets,
              );
              return {
                ...row,
                url: safe.url ?? "",
                preview: safe.body,
                headers: safe.headers.map(([k, v]) => [
                  k,
                  /^(cookie|authorization|proxy-authorization)$/i.test(k)
                    ? "[redacted]"
                    : v,
                ]),
              };
            });
          if (cookieUpdates)
            response.cookieUpdates = cookieUpdates.filter(
              (pair) =>
                !values.some((v) => v && pair.some((part) => part.includes(v))),
            );
          if (!req.body?.script?.hooks) delete response.url;
          return response;
        } catch (e) {
          if (
            req.body?.script?.hooks &&
            e instanceof Problem &&
            e.status !== 400 &&
            e.status !== 499
          )
            return {
              transport: e.message,
              elapsed: Math.round(performance.now() - start),
            };
          throw e;
        }
      },
    );
  return (session: string) => {
    jobs.remove(session + ":");
    workers.clear(session);
    oauth.logout(session);
  };
}
