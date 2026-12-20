import { parse } from "acorn";
import type { Book } from "../../../../common/api/interchange";
import type { Phase, Settings } from "../../../../common/api/rest";

export function translate(
  source: string,
  format: string,
  privateWrites = true,
) {
  const original =
    "// Original " +
    format +
    "\n" +
    source
      .split(/\r\n|[\r\n\u2028\u2029]/)
      .map((line) => "// " + line)
      .join("\n");
  const changes: { start: number; end: number; text: string }[] = [],
    warnings = new Set<string>();
  // Traverse syntax nodes, never evaluate a source or rewrite string literals.
  function visit(input: unknown) {
    if (!input || typeof input !== "object") return;
    const n = input as Record<string, unknown>;
    if (n.type === "MemberExpression") {
      const start = Number(n.start),
        end = Number(n.end);
      const value = source.slice(start, end);
      const m = /^(pm|rq)\.(.+)$/.exec(value);
      if (m) {
        const s = m[2] ?? "";
        let dest = (
          {
            "response.json": "response.json",
            "response.code": "response.status",
            "response.statusCode": "response.status",
            "request.method": "request.method",
            test: "test",
            expect: "expect",
          } as Record<string, string>
        )[s];
        const parts =
          /^(environment|collectionVariables|globals|variables)\.(get|has|set|unset)$/.exec(
            s,
          );
        if (parts) {
          const area = parts[1] ?? "",
            op = parts[2] ?? "";
          let scope =
            area === "collectionVariables"
              ? "collection"
              : area === "globals"
                ? "workspace"
                : area;
          if (op === "set" || op === "unset") {
            if (area === "variables") scope = "local";
            else if (privateWrites) scope = "session";
            warnings.add("Review " + area + " writes mapped to " + scope + ".");
          }
          dest = scope + "." + (op === "unset" ? "delete" : op);
        }
        if (dest && typeof dest === "string")
          changes.push({ start, end, text: "tgam." + dest });
        else warnings.add("Manual conversion: " + value.slice(0, 120));
        return;
      }
    }
    if (
      n.type === "Identifier" &&
      ["require", "pm", "rq", "fetch", "setTimeout"].includes(String(n.name))
    )
      warnings.add("Review unsupported " + String(n.name));
    if (n.type === "AwaitExpression" || n.async === true)
      warnings.add("Asynchronous scripts require manual conversion.");
    for (const v of Object.values(n)) visit(v);
  }
  try {
    visit(
      parse(source, {
        ecmaVersion: "latest",
        allowReturnOutsideFunction: true,
      }),
    );
  } catch {
    warnings.add("Could not parse source. Convert manually.");
    return { code: original, warnings: [...warnings] };
  }
  let converted = source;
  for (const c of changes.sort((a, b) => b.start - a.start))
    converted = converted.slice(0, c.start) + c.text + converted.slice(c.end);
  return {
    code:
      original +
      "\n\n// TGAM conversion · review before enabling\n" +
      converted,
    warnings: [...warnings],
  };
}
export function addScript(
  s: Settings,
  phase: Phase,
  source: string,
  format: string,
  issues: string[],
  privateWrites: boolean,
) {
  if (!source.trim()) return;
  const { code, warnings } = translate(source, format, privateWrites);
  const b: Book = (s.book ??= {});
  (b.foreign ??= {})[phase] = { source, format, converted: code };
  (s.scripts ??= {})[phase] = { code, enabled: false, inheritance: {} };
  issues.push(
    format +
      " " +
      phase +
      " script disabled. Review conversion. " +
      warnings.join(" "),
  );
}
