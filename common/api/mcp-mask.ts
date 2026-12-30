import { signed } from "./rest.js";
import { masked, type Args } from "./mcp.js";
const sensitive =
  /(?:password|passwd|secret|api[-_ ]?key|authorization|cookie|bearer|token|private[-_ ]?key|credential)/i;
export function clean(s: string) {
  return s
    .replace(
      /\b(?:bearer|basic)\s+[\w+./=-]+|\beyJ[\w-]+\.[\w-]+\.[\w-]*|-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi,
      masked,
    )
    .replace(
      /((?:password|passwd|secret|api[-_ ]?key|authorization|cookie|token)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s&,;]+)/gi,
      "$1" + masked,
    )
    .replace(/(https?:\/\/)[^/:@\s]+:[^/@\s]+@/gi, "$1" + masked + "@");
}
// Project sensitive fields before serialization, pagination or encoding.
export function safe(x: unknown, depth = 0): unknown {
  if (depth > 80) return masked;
  if (typeof x === "string") return clean(x);
  if (Array.isArray(x)) {
    const arr = x as unknown[];
    if (
      arr.length === 2 &&
      typeof arr[0] === "string" &&
      sensitive.test(arr[0]) &&
      typeof arr[1] === "string"
    )
      return [clean(arr[0]), masked];
    return arr.map((v, i) => {
      const key = arr[i - 1];
      if (i % 2 === 1 && typeof key === "string" && sensitive.test(key))
        return masked;
      return safe(v, depth + 1);
    });
  }
  if (!x || typeof x !== "object") return x;
  const row = x as Args;
  const secret =
    (typeof row.key === "string" && sensitive.test(row.key)) ||
    (typeof row.mode === "string" &&
      (signed(row.mode) ||
        ["Basic", "Bearer token", "API key"].includes(row.mode)));
  return Object.fromEntries(
    Object.entries(row).map(([k, v]) => {
      if (
        (row.secure || row.secureId) &&
        ["value", "raw", "sealed", "syncValue", "initialValue"].includes(k)
      )
        return [k, masked];
      const hide =
        (row.mode === "Enabled" &&
          ["sign", "encrypt", "decrypt", "verify"].includes(k)) ||
        (k === "data" &&
          typeof row.id === "string" &&
          typeof row.type === "string" &&
          pathIsAttachment(row)) ||
        (secret && ["value", "raw", "syncValue", "initialValue"].includes(k)) ||
        (sensitive.test(k) &&
          !/(?:url|endpoint|type|mode|headers|params)$/i.test(k));
      if (k === "mode" && v === "Bearer token") return [k, v];
      if (hide && v && !(typeof v === "string" && /^\{\{[^{}]+\}\}$/.test(v)))
        return [k, masked];
      if (typeof v === "string" && ["body", "preview"].includes(k))
        return [k, cleanBody(v, depth)];
      return [k, safe(v, depth + 1)];
    }),
  );
}
function pathIsAttachment(row: Args) {
  return Object.keys(row).every((k) => ["data", "id", "type"].includes(k));
}
export function cleanBody(s: string, depth = 0): string {
  if (/^\s*</.test(s))
    s = s.replace(
      /(<(?:[\w.-]+:)?(?:Password|BinarySecurityToken|Assertion|EncryptedKey)\b[^>]*>)[\s\S]*?(?=<\/(?:[\w.-]+:)?(?:Password|BinarySecurityToken|Assertion|EncryptedKey)\s*>|$)/gi,
      "$1" + masked,
    );
  if (/^\s*[\[{]/.test(s)) {
    try {
      const parsed: unknown = JSON.parse(s);
      // Keep whitespace, duplicate keys and numeric spelling for ordinary bodies.
      if (!sensitive.test(s) && !s.includes("\\u")) return clean(s);
      return JSON.stringify(safe(parsed, depth + 1));
    } catch {
      /* malformed inputs are data */
    }
  }
  return clean(s);
}
