import Fastify from "fastify";
import pg from "pg";

import type { HealthResponse } from "../../../common/api/index.js";

import { runMigrations } from "./database/migrate.js";

const { Pool } = pg;
const port = Number.parseInt(process.env.TGAM_API_PORT ?? "3000", 10);
const host = process.env.TGAM_API_HOST ?? "0.0.0.0";
const databaseUrl =
  process.env.DATABASE_URL ?? "postgresql://tgam:tgam@127.0.0.1:5432/tgam";

const pool = new Pool({ connectionString: databaseUrl });
const app = Fastify({ logger: true });

app.get("/health", async (): Promise<HealthResponse> => {
  await pool.query("SELECT 1");

  return {
    status: "ok",
    service: "tgam-api",
    database: "ok",
    version: "0.0.1",
    timestamp: new Date().toISOString(),
  };
});

app.addHook("onClose", async () => {
  await pool.end();
});

async function start(): Promise<void> {
  await runMigrations(pool);
  await app.listen({ host, port });
}

start().catch((error: unknown) => {
  app.log.error(error);
  process.exitCode = 1;
});
