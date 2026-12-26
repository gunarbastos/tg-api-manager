import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { Field, Item, Entry } from "../../../common/api/rest.js";
import { Problem, uuid } from "./library.js";
import { openPersonal, sealPersonal, renameOverrides } from "./personal.js";

type Stored = Field & { sealed?: string };

function binding(w: string, id: string, variable: string) {
  return Buffer.from(
    JSON.stringify([
      "secure-variable",
      w.toLowerCase(),
      id.toLowerCase(),
      variable,
    ]),
  );
}

// Ciphertext travels with the definition through transactional moves, backup
// and import undo. Only trusted internal reads should supply the key.
export function unpack(
  rows: Stored[],
  w: string,
  id: string,
  master?: Buffer,
): Field[] {
  return rows.map(({ sealed, ...row }) => {
    if (!row.secure) return row;
    if (!row.secureId || !sealed)
      throw new Problem("Missing secure variable data.");
    if (!master) return row;
    delete row.hasValue;
    row.value = openPersonal(
      master,
      binding(w, id, row.secureId),
      Buffer.from(sealed, "base64"),
    );
    return row;
  });
}

export function pack(
  rows: Field[],
  w: string,
  id: string,
  master?: Buffer,
): Stored[] {
  return rows.map((row) => {
    if (!row.secure) return row;
    if (!master || !row.secureId || row.hasValue !== undefined)
      throw new Problem("Reload the variable before saving.");
    const sealed = sealPersonal(
      master,
      binding(w, id, row.secureId),
      row.value,
    );
    return {
      ...row,
      value: "",
      hasValue: row.value.length > 0,
      sealed: sealed.toString("base64"),
    };
  });
}

export async function prepareVariables(
  db: PoolClient,
  w: string,
  master: Buffer | undefined,
  item: Item,
  previous?: Pick<Item, "settings">,
  tree: Entry[] = [],
) {
  const prior = previous?.settings.variables ?? [];
  const seen = new Set<string>();
  let converted = false;
  for (const row of item.settings.variables) {
    if (
      "sealed" in row ||
      row.hasValue !== undefined ||
      (row.secure !== undefined && typeof row.secure !== "boolean") ||
      (row.secureId !== undefined &&
        (typeof row.secureId !== "string" || !uuid.test(row.secureId)))
    )
      throw new Problem("Reload the variable before saving.");
    const old = prior.find((v) => v.secureId && v.secureId === row.secureId);
    if (old?.secureId) {
      if (seen.has(old.secureId))
        throw new Problem("Duplicate secure variable.");
      seen.add(old.secureId);
    }
    if (old && row.key !== old.key && master) {
      // Environment overrides are scoped to the definition. Other scopes
      // share overrides by key, so keep the old key when another scope uses it.
      const environment = item.kind === "environment";
      const shared =
        !environment &&
        tree.some(
          (e) =>
            e.id !== item.id &&
            e.settings.variables.some((v) => v.key === old.key),
        );
      await renameOverrides(
        db,
        master,
        w,
        environment ? item.id : null,
        old.key,
        row.key,
        shared,
      );
    }
    if (row.secure) {
      if (!master) throw new Problem("Vault unavailable.");
      const identity = old?.secureId ?? randomUUID();

      row.secureId = identity;
      delete row.raw;
      Reflect.deleteProperty(row, "syncValue");
      Reflect.deleteProperty(row, "initialValue");
      if (!old) converted = true;
    } else {
      delete row.secureId;
      delete row.secure;
    }
  }
  if (converted && previous && !item.personal) {
    // Undo is already invalid once the workspace version advances. A merge
    // base can retain old names and raw representations of a converted value.
    await db.query(
      "UPDATE import_log SET snapshot=NULL WHERE workspace_id=$1 AND snapshot IS NOT NULL",
      [w],
    );
    await db.query(
      "UPDATE import_links SET base=NULL WHERE workspace_id=$1 AND id=$2",
      [w, item.id],
    );
  }
}
