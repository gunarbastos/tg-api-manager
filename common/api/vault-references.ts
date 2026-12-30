import type { Field } from "./rest.js";

// A mapped import binds a specific definition. A same-named variable in
// another environment must never silently replace it.
export function vaultReference(name: string) {
  const pinned = /^vault#([0-9a-f-]{36}):(.+)$/i.exec(name);
  if (pinned) return { id: pinned[1], key: pinned[2] ?? "", unresolved: false };
  if (name.startsWith("vault:"))
    return { key: name.slice(6).trim(), unresolved: false };
  if (name.startsWith("vault?:") || name.startsWith("vault#"))
    return { key: name.slice(7), unresolved: true };
  return undefined;
}
export function vaultKey(name: string, definitions: Map<string, Field>) {
  const ref = vaultReference(name);
  if (!ref) return name;
  if (ref.unresolved) return;
  const key = ref.id
    ? [...definitions.values()].find((f) => f.secureId === ref.id)?.key
    : ref.key;
  if (key && definitions.get(key)?.secure) return key;
  return;
}
