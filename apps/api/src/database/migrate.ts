import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import type { Pool } from "pg";

interface AppliedMigration {
  name: string;
  checksum: string;
}

const migrationDirectory = fileURLToPath(
  new URL("../../migrations/", import.meta.url),
);

export async function runMigrations(pool: Pool): Promise<void> {
  const client = await pool.connect();

  try {
    await client.query(
      "SELECT pg_advisory_lock(hashtext('tgam_schema_migrations'))",
    );
    await client.query(`
      CREATE TABLE IF NOT EXISTS tgam_schema_migrations (
        name text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const result = await client.query<AppliedMigration>(
      "SELECT name, checksum FROM tgam_schema_migrations",
    );
    const applied = new Map(
      result.rows.map((migration) => [migration.name, migration.checksum]),
    );
    const files = (await readdir(migrationDirectory))
      .filter((file) => file.endsWith(".sql"))
      .sort((left, right) => left.localeCompare(right));

    for (const [index, name] of [...applied.keys()].sort().entries()) {
      if (files[index] !== name)
        throw new Error(
          "Unsupported database migration history at " +
            name +
            ". Restore matching application and database versions.",
        );
    }
    for (const file of files) {
      const sql = await readFile(
        new URL(`../../migrations/${file}`, import.meta.url),
        "utf8",
      );
      const checksum = createHash("sha256").update(sql).digest("hex");
      const existingChecksum = applied.get(file);

      if (existingChecksum === checksum) {
        continue;
      }

      if (existingChecksum !== undefined) {
        throw new Error(`Applied migration ${file} has been modified`);
      }

      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO tgam_schema_migrations (name, checksum) VALUES ($1, $2)",
          [file, checksum],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    await client.query(
      "SELECT pg_advisory_unlock(hashtext('tgam_schema_migrations'))",
    );
    client.release();
  }
}
