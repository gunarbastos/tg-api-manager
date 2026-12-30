import type { PoolClient } from "pg";
import {
  field,
  type SecureChange,
  type SecureResult,
} from "../../../common/api/rest.js";
import { detail, save, Problem, conflict, isText } from "./library.js";
import { openPersonal, sealPersonal } from "./personal.js";

// Only a successful MCP conversion issues a receipt. A rename, replacement,
// move or any intervening save invalidates it through the item revision.
export async function secureChange(
  { db, w, user }: { db: PoolClient; w: string; user: string },
  master: Buffer,
  change: SecureChange | null,
): Promise<SecureResult> {
  if (!change || !isText(change.key, 256))
    throw new Problem("Invalid variable.");
  const { action, key, value } = change;
  const item = await detail(db, w, change.id, master);
  if (item.revision !== change.revision) conflict();
  const rows = item.settings.variables;
  const row = rows.find((v) => v.key === key);
  function binding(revision: number, identity?: string) {
    return Buffer.from(
      JSON.stringify([
        "mcp-conversion",
        w,
        user,
        item.id,
        revision,
        key,
        identity,
      ]),
    );
  }
  switch (action) {
    case "create_secure_variable":
      if (row) throw new Problem("Variable already exists.");
      rows.push({ ...field(key, value), secure: true });
      break;
    case "secure_variable":
      if (!row || row.secure) throw new Problem("Choose a regular variable.");
      row.secure = true;
      break;
    case "set_secure_variable":
      if (!row?.secure || !isText(value, 65536))
        throw new Problem("Choose a secure variable and a value.");
      row.value = value;
      break;
    case "undo_secure_variable":
      try {
        if (
          !row?.secure ||
          !change.receipt ||
          openPersonal(
            master,
            binding(item.revision, row.secureId),
            Buffer.from(change.receipt, "base64"),
          ) !== "undo"
        )
          throw Error();
      } catch {
        throw new Problem("No current MCP conversion to undo.", 409);
      }
      delete row.secure;
      break;
    default:
      throw new Problem("Invalid secure variable action.");
  }
  const { id, revision } = await save(db, w, user, item, master);
  return action === "secure_variable"
    ? {
        id,
        revision,
        receipt: sealPersonal(
          master,
          binding(revision, row?.secureId),
          "undo",
        ).toString("base64"),
      }
    : { id, revision };
}
