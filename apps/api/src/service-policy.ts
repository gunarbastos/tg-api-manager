import {
  serviceDefaults,
  type ServicePolicy,
} from "../../../common/api/accounts.js";
import type { Pool, PoolClient } from "pg";
import { appendFile, mkdir, readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { Problem } from "./library.js";
export async function policy(db: Pool | PoolClient) {
  const { rows } = await db.query<{ policy: Partial<ServicePolicy> }>(
    "SELECT policy FROM service_policy",
  );
  return { ...serviceDefaults, ...rows[0]?.policy };
}
export async function configureService(db: PoolClient, v: unknown) {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw new Problem("Invalid service policy.");
  const settings = v as ServicePolicy;
  if (
    !Object.entries(serviceDefaults).every(([k, d]) => {
      const field = settings[k as keyof ServicePolicy];
      return typeof d === "number"
        ? typeof field === "number" &&
            Number.isInteger(field) &&
            field > 0 &&
            field <= 87600
        : typeof field === typeof d;
    }) ||
    !["off", "errors", "metadata", "diagnostics"].includes(settings.logging) ||
    settings.total < settings.rotate ||
    Object.keys(settings).length !== Object.keys(serviceDefaults).length
  )
    throw new Problem("Check session durations and logging limits.");
  await db.query("UPDATE service_policy SET policy=$1", [settings]);
  return {};
}
const dir =
  process.env.TGAM_LOG_DIRECTORY ??
  join(process.env.TGAM_PRIVATE_DIR ?? "/var/lib/tgam", "logs");
const mib = 1024 * 1024;
let pending = Promise.resolve();
export function logLine(p: ServicePolicy, record: object) {
  const line = JSON.stringify(record) + "\n";
  pending = pending
    .then(async () => {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const names = (await readdir(dir))
        .filter((n) => /^tgam-\d+\.jsonl$/.test(n))
        .sort()
        .reverse();
      let bytes = Buffer.byteLength(line);
      const now = Date.now();
      let target = join(dir, "tgam-" + String(now) + ".jsonl");
      for (const n of names) {
        const file = join(dir, n);
        const info = await stat(file);
        if (
          now - info.mtimeMs > p.days * 86400000 ||
          bytes + info.size > p.total * mib
        ) {
          await unlink(file);
          continue;
        }
        bytes += info.size;
        if (n === names[0] && bytes <= p.rotate * mib) target = file;
      }
      await appendFile(target, line, { mode: 0o600 });
    })
    .catch(() => {
      process.stderr.write("Cannot write TGAM service log.\n");
    });
  return pending;
}
