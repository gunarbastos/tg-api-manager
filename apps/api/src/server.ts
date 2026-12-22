import { provider } from "./oauth-fixture.js";
import { echoService } from "./fixture.js";
import pg from "pg";
import { buildApp } from "./app.js";
import { runMigrations } from "./database/migrate.js";
import { provision } from "./provision.js";

const port = Number.parseInt(process.env.TGAM_API_PORT ?? "3000", 10);
const host = process.env.TGAM_API_HOST ?? "0.0.0.0";
const databaseUrl =
  process.env.DATABASE_URL ?? "postgresql://tgam:tgam@127.0.0.1:5432/tgam";
const pool = new pg.Pool({ connectionString: databaseUrl });

async function start(): Promise<void> {
  await runMigrations(pool);
  const setup = await provision(
    pool,
    process.env.TGAM_PRIVATE_DIR ?? ".tgam-private",
    process.env.TGAM_FIXTURE ?? "empty",
    process.env.TGAM_ENV === "development",
  );
  const app = buildApp(
    pool,
    new URL(process.env.TGAM_WEB_ORIGIN ?? "http://127.0.0.1:5173"),
    setup,
    true,
  );
  app.addHook("onClose", async () => {
    await pool.end();
  });
  if (
    process.env.TGAM_ENV === "development" &&
    process.env.TGAM_FIXTURE === "multi-user"
  ) {
    const oauth = provider(
      "server",
      (process.env.TGAM_WEB_ORIGIN ?? "http://127.0.0.1:5173").replace(
        /\/$/,
        "",
      ),
      Number(process.env.TGAM_ECHO_PORT ?? 9081),
    );
    const consent = echoService("server", oauth, true).listen(9082, "0.0.0.0");
    app.addHook("onClose", (_app, done) => {
      consent.close();
      done();
    });
    const echo = echoService("server", oauth).listen(
      Number(process.env.TGAM_ECHO_PORT ?? 9081),
      "127.0.0.1",
    );
    app.addHook("onClose", () => {
      echo.close();
    });
  }
  await app.listen({ host, port });
}

start().catch(async (error: unknown) => {
  console.error(error instanceof Error ? error.message : "API startup failed");
  await pool.end();
  process.exitCode = 1;
});
