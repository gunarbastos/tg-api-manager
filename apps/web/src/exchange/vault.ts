import type { Unit } from "../../../../common/api/interchange";
import { vaultReference } from "../../../../common/api/vault-references";

// Transform strings, never serialized JSON. This also covers encoded auth
// options, templates inside scripts, examples and the vendor source copy.
export function references(
  unit: Unit,
  convert: (name: string, raw: string) => string,
) {
  function visit(value: unknown): unknown {
    if (typeof value === "string")
      return value.replace(/\{\{([^{}]+)\}\}/g, (raw: string, key: string) =>
        convert(key.trim(), raw),
      );
    if (Array.isArray(value)) return value.map(visit);
    if (value && typeof value === "object") {
      if (
        ("secure" in value && value.secure === true) ||
        ("valueType" in value && value.valueType === "secret")
      )
        return structuredClone(value);
      return Object.fromEntries(
        Object.entries(value).map(([key, child]) => [key, visit(child)]),
      );
    }
    return value;
  }
  return visit(unit) as Unit;
}

// Ordinary {{key}} lookups must remain ordinary even when a selected
// environment happens to store that key securely.
export function portableReferences(
  unit: Unit,
  incoming: boolean,
  include = false,
) {
  const copy = references(unit, (name, raw) => {
    const ref = vaultReference(name);
    if (!ref) return raw;
    return "{{" + (incoming ? "vault?:" : "vault:") + ref.key + "}}";
  });
  for (const row of copy.settings.variables) {
    if ("sealed" in row) throw Error("Invalid variable data.");
    if (incoming && row.valueType === "secret") row.secure = true;
    delete row.secureId;
    delete row.hasValue;
    if (row.secure) {
      delete row.raw;
      Reflect.deleteProperty(row, "syncValue");
      Reflect.deleteProperty(row, "initialValue");
      if (!incoming && !include) row.value = "";
    }
  }
  return copy;
}
