import { obj, str } from "./data";
export interface Finding {
  path: string[];
  label: string;
}
const sensitive =
  /(?:password|passwd|secret|api[-_ ]?key|authorization|cookie|bearer|token|private[-_ ]?key|credential)/i;
const embedded =
  /(?:bearer|basic)\s+[\w+./=-]{6,}|(?:password|passwd|secret|api[-_ ]?key|authorization|cookie|token)["']?\s*[:=]\s*["']?(?!\{\{)\S+|eyJ[\w-]+\.[\w-]+\.[\w-]+|-----BEGIN .*PRIVATE KEY|https?:\/\/[^/\s]+:[^/\s]+@/i;
export function scan(data: unknown) {
  const found: Finding[] = [];
  function visit(value: unknown, path: string[]) {
    const o = obj(value);
    if (!value || typeof value !== "object") return;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const next = [...path, k];
      if (typeof v !== "string") {
        visit(v, next);
        continue;
      }
      if (!v.trim() || /^\s*\{\{[^{}]+\}\}\s*$/.test(v)) continue;
      const named =
        ["value", "raw", "syncValue", "initialValue"].includes(k) &&
        (sensitive.test(str(o.key)) ||
          ["Basic", "API key", "Bearer token"].includes(str(o.mode)) ||
          sensitive.test(path.at(-1) ?? ""));
      if (
        named ||
        (sensitive.test(k) && !/(?:url|endpoint|type|mode)$/i.test(k)) ||
        embedded.test(v)
      )
        found.push({ path: next, label: next.join(" / ") });
    }
  }
  visit(data, []);
  return found;
}
export function replace<T>(data: T, path: string[], value: string): T {
  const copy = structuredClone(data);
  let at: unknown = copy;
  for (const key of path.slice(0, -1))
    at = (at as Record<string, unknown>)[key];
  const last = path.at(-1);
  if (last && at && typeof at === "object" && Object.hasOwn(at, last))
    (at as Record<string, unknown>)[last] = value;
  return copy;
}
