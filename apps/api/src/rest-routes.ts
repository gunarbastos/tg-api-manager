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
import { readValues, storeValue } from "./personal.js";
import { execute } from "./execute.js";
import {
  lineage,
  type Item,
  type Move,
  type Execution,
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
) {
  const path = "/workspaces/:workspace/rest";
  const large = { bodyLimit: 2097152 };
  async function scoped<T>(
    req: FastifyRequest<{ Params: Params }>,
    change: "read" | "write" | "personal",
    run: (c: Context) => Promise<T>,
  ) {
    const w = req.params.workspace.toLowerCase();
    const user = (await current(req))?.id;
    if (
      !user ||
      (req.headers["x-tgam-user"] && req.headers["x-tgam-user"] !== user)
    )
      throw new Problem("Sign in to continue.", 401);
    return transaction(pool, async (db) => {
      const rights = await access(db, w, user, change !== "read");
      const result = await run({ db, w, user, rights });
      if (change === "write")
        await db.query(
          "UPDATE workspaces SET rest_version=rest_version+1 WHERE id=$1",
          [w],
        );
      return result;
    });
  }
  app.get<{ Params: Params; Querystring: { since?: string } }>(
    path,
    async (req) =>
      scoped(req, "read", async ({ db, w, user, rights }) =>
        String(rights.version) === req.query.since
          ? { version: rights.version }
          : library(db, w, user, rights.version),
      ),
  );
  app.get<{ Params: Params }>(path + "/items/:id", async (req) =>
    scoped(req, "read", ({ db, w }) => detail(db, w, req.params.id)),
  );
  app.post<{ Params: Params; Body: Item }>(
    path + "/items",
    large,
    async (req) =>
      scoped(req, "write", ({ db, w, user }) => save(db, w, user, req.body)),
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
  app.post<{ Params: Params; Body: Execution | null }>(
    path + "/execute",
    large,
    async (req, reply) => {
      const abort = new AbortController();
      reply.raw.once("close", () => {
        if (!reply.raw.writableEnded) abort.abort();
      });
      const prepared = await scoped(req, "read", async ({ db, w, user }) => {
        if (
          !req.body ||
          !Number.isInteger(req.body.timeout) ||
          req.body.timeout < 1 ||
          req.body.timeout > 300
        )
          throw new Problem("Set the timeout to 1–300 seconds.");
        const { item, environment } = req.body;
        validate(item, true);
        const tree = await entries(db, w);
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
        const personal = await readValues(db, master, w, user, environment);
        try {
          return prepare(
            item,
            [workspace, ...lineage(tree, item.parent)],
            env?.settings.variables ?? [],
            personal,
          );
        } catch (err) {
          throw new Problem(
            err instanceof PreparationError
              ? err.message
              : "Could not prepare the request.",
          );
        }
      });
      return execute(prepared, req.body?.timeout ?? 30, abort.signal);
    },
  );
}
