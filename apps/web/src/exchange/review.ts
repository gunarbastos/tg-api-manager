import { field } from "../../../../common/api/rest";
import type { Unit } from "../../../../common/api/interchange";
import { obj, str } from "./data";

export type Action = "Keep" | "Extract to variable" | "Clear";
export interface Finding {
  id: string;
  path: string[];
  label: string;
  key: string;
  value: string;
  start: number;
  scope: string;
  manual: boolean;
}
export type Decisions = Map<string, { action: Action; value: string }>;
const sensitive =
  /(?:password|passwd|secret|api[-_ ]?key|authorization|cookie|bearer|token|private[-_ ]?key|credential)/i;
const embedded =
  /(?:bearer|basic)\s+[\w+./=-]{6,}|(?:password|passwd|secret|api[-_ ]?key|authorization|cookie|token)["']?\s*[:=]\s*["']?[\w+./=-]{3,}|eyJ[\w-]+\.[\w-]+\.[\w-]+|-----BEGIN .*PRIVATE KEY|https?:\/\/[^/\s]+:[^/\s]+@/i;
const reference = /^(?:(?:Basic|Bearer|Token)\s+)?\{\{[^{}]+\}\}$/i;

export function scan(items: Unit[]) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const found: Finding[] = [];
  for (const [index, item] of items.entries()) {
    const chain = [item];
    for (let at = item; at.parent;) {
      const parent = byId.get(at.parent);
      if (!parent || chain.includes(parent)) break;
      chain.push(parent);
      at = parent;
    }
    const scope =
      chain.find((i) => i.kind === "collection" || i.kind === "folder")?.id ??
      "";
    const name = chain
      .reverse()
      .map((x) => x.name)
      .join(" / ");
    function visit(data: unknown, path: string[]) {
      if (!data || typeof data !== "object") return;
      const o = obj(data);
      for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
        if (["variables", "assets", "foreign", "raw", "externalId"].includes(k))
          continue;
        const next = [...path, k];
        if (typeof v !== "string") {
          visit(v, next);
          continue;
        }
        if (!v.trim() || reference.test(v.trim())) continue;
        const add = (
          key: string,
          value: string,
          start: number,
          manual = false,
        ) => {
          if (!value.trim() || reference.test(value.trim())) return;
          // Nested templates would remain unresolved after a single substitution.
          const canExtract = !value.includes("{{") && value.length <= 65536;
          const location = next
            .filter((x) => !["settings", "book", "value"].includes(x))
            .map((x) => (x === "params" ? "qryParams" : x))
            .join(" / ");
          found.push({
            id: JSON.stringify([item.id, next, start]),
            path: [String(index), ...next],
            label: name + " · " + location + " · " + key,
            key,
            value,
            start,
            manual,
            scope:
              !canExtract ||
              manual ||
              next.some((x) =>
                ["output", "publicOutput", "publish"].includes(x),
              )
                ? ""
                : scope,
          });
        };
        if (
          path.includes("messageSecurity") &&
          ["password", "token", "sign", "encrypt", "decrypt"].includes(k)
        )
          add(k, v, 0);
        else if (
          k === "body" &&
          /<(?:[\w.-]+:)?(?:Password|BinarySecurityToken|Assertion)\b/i.test(v)
        )
          add("Check body manually", v, 0, true);
        else if (
          k === "value" &&
          (sensitive.test(str(o.key)) ||
            ["Basic", "Bearer token", "API key"].includes(str(o.mode)) ||
            embedded.test(v))
        ) {
          const prefix = /^(?:Basic|Bearer|Token)\s+/i.exec(v)?.[0] ?? "";
          add(
            str(o.key) && !o.mode ? str(o.key) : str(o.mode, "Credential"),
            v.slice(prefix.length),
            prefix.length,
          );
        } else if (k === "body" && /^[\s]*[[{]/.test(v)) {
          // Token offsets preserve whitespace, duplicate properties and numeric spelling.
          try {
            JSON.parse(v);
          } catch {
            if (embedded.test(v)) add("Check body manually", v, 0, true);
            continue;
          }
          for (const pair of v.matchAll(
            /("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*")/g,
          )) {
            const key = JSON.parse(pair[1] ?? '""') as string;
            const token = pair[2] ?? '""';
            const text = token.slice(1, -1);
            if (sensitive.test(key) || embedded.test(text)) {
              const prefix =
                /^(?:Basic|Bearer|Token)\s+/i.exec(text)?.[0] ?? "";
              add(
                key,
                text.slice(prefix.length),
                pair.index + pair[0].length - token.length + 1 + prefix.length,
              );
            }
          }
        } else if (
          (["code", "body", "base", "originalBody", "source"].includes(k) ||
            path.includes("wsdl")) &&
          embedded.test(v)
        )
          add("Check manually", v, 0, true);
      }
    }
    visit(item, []);
  }
  return found;
}
export function decision(f: Finding, choices: Decisions) {
  const d = choices.get(f.id);
  return d?.value === f.value ? d.action : undefined;
}
export function applyReview(
  items: Unit[],
  findings: Finding[],
  choices: Decisions,
  existing: Unit[] = [],
) {
  if (
    !choices.size ||
    !findings.some((f) => {
      const action = decision(f, choices);
      return action && action !== "Keep";
    })
  )
    return items;
  const copy = structuredClone(items);
  const scopes = new Map(copy.map((u) => [u.id, u]));
  const used = new Set(
    [...existing, ...copy].flatMap((u) =>
      u.settings.variables.map((v) => v.key),
    ),
  );
  for (const m of JSON.stringify(copy).matchAll(/\{\{([^{}]+)\}\}/g))
    used.add(m[1]?.trim() ?? "");
  const extracted = new Map<string, string>();
  // Apply edits from the end of each source string to keep earlier offsets valid.
  for (const f of findings.slice().reverse()) {
    const action = decision(f, choices);
    if (f.manual || !action || action === "Keep") continue;
    let at: unknown = copy;
    for (const k of f.path.slice(0, -1))
      at = (at as Record<string, unknown>)[k];
    const row = obj(at),
      key = f.path.at(-1) ?? "",
      before = str(row[key]);
    if (!before.startsWith(f.value, f.start)) continue;
    let replacement = "";
    if (action === "Extract to variable") {
      const scope = scopes.get(f.scope);
      if (!scope) continue;
      const id = JSON.stringify([scope.id, f.value]);
      let variable = extracted.get(id);
      if (!variable) {
        const base =
          "imported_" +
          (f.key.replace(/\W+/g, "_").slice(0, 48) || "credential");
        variable = base;
        for (let n = 2; used.has(variable); n++)
          variable = base + "_" + String(n);
        used.add(variable);
        scope.settings.variables.push(field(variable, f.value));
        extracted.set(id, variable);
      }
      replacement = "{{" + variable + "}}";
    }
    row[key] =
      before.slice(0, f.start) +
      replacement +
      before.slice(f.start + f.value.length);
    if (key === "value") delete row.raw;
  }
  return copy;
}
