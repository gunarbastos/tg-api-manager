// Offline operator command. No REST route, client session, installation key
// or account credentials travel with a workspace.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { PoolClient } from "pg";
import type { Field } from "../../../common/api/rest.js";
import { uuid } from "./library.js";
import { openPersonal, sealPersonal, associated } from "./personal.js";
import { pack, unpack } from "./vault.js";

const tables = [
  "workspaces",
  "workspace_members",
  "rest_items",
  "oauth_configurations",
  "destination_lists",
  "personal_environments",
  "personal_values",
  "personal_tls",
  "oauth_private",
  "environment_choices",
  "import_links",
  "import_log",
  "mcp_changes",
  "swagger_dismissals",
] as const;
type Table = (typeof tables)[number];
type Row = Record<string, unknown>;
interface Packet {
  format: string;
  schema: string;
  workspace: string;
  data: Record<Table, Row[]>;
}
const format = "TGAM workspace 1";
const invalid = () => {
  throw Error(
    "Check the workspace archive, matching releases and verified account mappings.",
  );
};
function archive(mode: "encrypt" | "decrypt", password: Buffer, body: Buffer) {
  // Reuse the installation backup format. Hold the complete result in memory
  // until the archive worker verifies authentication and exits successfully.
  if (password.includes(10)) invalid();
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./archive.js", import.meta.url)), mode],
    {
      input: Buffer.concat([password, Buffer.from("\n"), body]),
      maxBuffer: 512 * 1024 * 1024,
    },
  );
  if (result.status !== 0)
    throw Error("Check transfer password, archive integrity and package size.");
  return result.stdout;
}
async function schema(db: PoolClient) {
  return JSON.stringify(
    (
      await db.query(
        "SELECT name,checksum FROM tgam_schema_migrations ORDER BY name",
      )
    ).rows,
  );
}
function privateBinding(table: Table, r: Row) {
  const w = String(r.workspace_id),
    user = String(r.user_id);
  switch (table) {
    case "personal_values":
      return associated(w, user, r.environment as string | null, String(r.key));
    case "personal_environments":
      return Buffer.from(
        JSON.stringify(["personal-environment", w, user, r.id]),
      );
    case "oauth_private":
      return Buffer.from(
        JSON.stringify([
          "tgam-oauth-v1",
          w,
          user,
          r.configuration,
          r.environment,
        ]),
      );
    default:
      return undefined;
  }
}
function transform(
  table: Table,
  r: Row,
  workspace: string,
  key: Buffer,
  outbound: boolean,
) {
  if ((table === "workspaces" ? r.id : r.workspace_id) !== workspace) invalid();
  const binding = privateBinding(table, r);
  if (binding) {
    r.sealed = outbound
      ? openPersonal(
          key,
          binding,
          Buffer.from(String(r.sealed).slice(2), "hex"),
        )
      : "\\x" + sealPersonal(key, binding, String(r.sealed)).toString("hex");
  }
  const items =
    table === "rest_items"
      ? [r]
      : table === "import_log"
        ? ((r.snapshot as { changes: Row[] } | null)?.changes ?? [])
        : [];
  for (const item of items) {
    const settings = item.settings as { variables: Field[] };
    settings.variables = outbound
      ? unpack(settings.variables, workspace, String(item.id), key)
      : pack(settings.variables, workspace, String(item.id), key);
  }
}
export async function exportWorkspace(
  db: PoolClient,
  master: Buffer,
  workspace: string,
  password: Buffer,
) {
  if (!uuid.test(workspace)) invalid();
  await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
  const data = {} as Packet["data"];
  for (const table of tables) {
    // Table names come only from the fixed list above. PostgreSQL emits
    // bytea in hex and registers environment_targets again on insert.
    const result = await db.query<{ r: Row }>(
      `SELECT to_jsonb(t) AS r FROM ${table} t WHERE ${table === "workspaces" ? "id" : "workspace_id"}=$1`,
      [workspace],
    );
    data[table] = result.rows.map(({ r }) => r);
    for (const row of data[table])
      transform(table, row, workspace, master, true);
  }
  if (!data.workspaces.length) invalid();
  const packet: Packet = { format, schema: await schema(db), workspace, data };
  return archive("encrypt", password, Buffer.from(JSON.stringify(packet)));
}

export async function importWorkspace(
  db: PoolClient,
  master: Buffer,
  archiveBytes: Buffer,
  password: Buffer,
  mapping: Record<string, string>,
) {
  const packet = JSON.parse(
    archive("decrypt", password, archiveBytes).toString(),
  ) as Packet;
  const { workspace, data } = packet;
  if (
    packet.format !== format ||
    packet.schema !== (await schema(db)) ||
    !uuid.test(workspace) ||
    data.workspaces.length !== 1
  )
    invalid();
  const targets = Object.values(mapping);
  if (
    !targets.every((id) => typeof id === "string" && uuid.test(id)) ||
    (
      await db.query(
        "SELECT id FROM users WHERE id=ANY($1::uuid[]) FOR SHARE",
        [targets],
      )
    ).rowCount !== targets.length
  )
    invalid();
  for (const table of tables) {
    for (const row of data[table]) {
      for (const column of ["owner_id", "user_id", "creator", "actor"]) {
        if (!Object.hasOwn(row, column)) continue;
        const id = String(row[column]);
        if (!Object.hasOwn(mapping, id)) invalid();
        row[column] = mapping[id];
      }
      transform(table, row, workspace, master, false);
    }
    if (data[table].length)
      await db.query(
        `INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(NULL::${table},$1)`,
        [JSON.stringify(data[table])],
      );
  }
  return workspace;
}
