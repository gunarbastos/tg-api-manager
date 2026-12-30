import { utf8 } from "./script-utf8.js";
import { emptyPayload, part } from "./payload.js";
import type { Program } from "./scripts.js";
import type { Definition } from "./rest.js";

export type InlineAttachment =
  { name: string; hex: string } | { source: string };

export function localTools(
  p: Program,
  definition: () => Definition,
  edit: () => void,
  id: () => string,
  exchange: (op: string, payload: unknown) => unknown,
) {
  const changes = new Map<string, InlineAttachment>();
  const routing = { ...p.item.settings.routing };
  function requireLocal() {
    if (p.location === "server")
      throw Error("This command requires Desktop or the Local Connector.");
  }
  function generate(slot: string, name: string, value: string | Uint8Array) {
    if (typeof name !== "string" || !name || /[\r\n\0/\\]/.test(name))
      throw Error("Invalid outgoing filename");
    const bytes = typeof value === "string" ? utf8.encode(value) : value;
    if (!(bytes instanceof Uint8Array))
      throw Error("Expected text or Uint8Array");
    changes.set(slot, {
      name,
      hex: Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""),
    });
  }
  function file(slot: string) {
    const data = changes.get(slot);
    const inline = data && "hex" in data ? data : null;
    const original = data && "source" in data ? data.source : slot;
    const meta = inline
      ? {
          available: true,
          size: inline.hex.length / 2,
          name: inline.name,
          readable: true,
        }
      : (p.files?.[original] ?? { available: false, size: 0 });
    function read(offset = 0, length = meta.size - offset) {
      if (
        !Number.isSafeInteger(offset) ||
        !Number.isSafeInteger(length) ||
        offset < 0 ||
        length < 0 ||
        offset + length > meta.size
      )
        throw Error("Invalid file range");
      if (!inline) {
        requireLocal();
        if (!meta.readable)
          throw Error("Allow script access to this attachment first.");
      }
      const result = new Uint8Array(length);
      for (let at = 0; at < length; at += 65536) {
        const count = Math.min(65536, length - at);
        const hex = inline
          ? inline.hex.slice((offset + at) * 2, (offset + at + count) * 2)
          : exchange("attachment", {
              slot: original,
              offset: offset + at,
              length: count,
            });
        if (typeof hex !== "string" || hex.length !== count * 2)
          throw Error("File read failed");
        for (let i = 0; i < count; i++)
          result[at + i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
      }
      return result;
    }
    return {
      ...meta,
      bytes: read,
      text: (offset?: number, length?: number) =>
        utf8.decode(read(offset, length)),
    };
  }
  function configure(kind: "proxy" | "certificate", name: string | null) {
    edit();
    if (name === null) Reflect.deleteProperty(routing, kind);
    else {
      requireLocal();
      if (typeof name !== "string" || !name.trim())
        throw Error("Expected a profile name");
      routing[kind] = name;
    }
  }
  return {
    file,
    output: () => ({ attachments: Object.fromEntries(changes), routing }),
    api: {
      database: {
        query(name: string, sql: string, params: unknown[] = []) {
          requireLocal();
          if (
            typeof name !== "string" ||
            typeof sql !== "string" ||
            !Array.isArray(params)
          )
            throw Error(
              "Expected database name, SQL and positional parameters",
            );
          return exchange("database", { name, sql, params });
        },
      },
    },
    request: {
      proxy: (name: string | null) => {
        configure("proxy", name);
      },
      certificate: (name: string | null) => {
        configure("certificate", name);
      },
      get routing() {
        return { ...routing };
      },
    },
    multipart: {
      duplicate(index: number) {
        edit();
        const rows = definition().payload?.parts;
        const row = rows?.[index];
        if (!row) throw Error("Unknown part");
        const copy = JSON.parse(JSON.stringify(row)) as typeof row;
        copy.id = id();
        if (row.kind === "File")
          changes.set(copy.id, changes.get(row.id) ?? { source: row.id });
        rows.splice(index + 1, 0, copy);
        return index + 1;
      },
      addFile(key: string, name: string, value: string | Uint8Array) {
        edit();
        if (typeof key !== "string") throw Error("Expected a field name");
        const d = definition(),
          slot = id();
        generate(slot, name, value);
        d.mode = "Multipart";
        d.payload ??= emptyPayload();
        return d.payload.parts.push(part("File", key, slot)) - 1;
      },
      replace(index: number, value: string | Uint8Array, name = "upload.bin") {
        edit();
        const row = definition().payload?.parts[index];
        if (row?.kind !== "File") throw Error("Unknown file part");
        generate(row.id, name, value);
      },
    },
  };
}
