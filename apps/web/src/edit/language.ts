import { notice } from "../i18n";
import { parse, type AnyNode } from "acorn";
import { parseDocument } from "yaml";
import { jsonComments } from "../../../../common/api/json";
import type { Phase } from "../../../../common/api/rest";
import { matchesReference, type Variables } from "./assist";
import type { Diagnostic } from "@codemirror/lint";
import { options } from "./options";
export const languages = [
  "Text",
  "JSON",
  "JavaScript",
  "XML",
  "HTML",
  "Markdown",
  "YAML",
  "HTTP",
  "Form",
  "Hex",
];
export function detect(type: string, text = "") {
  const t = type.toLowerCase();
  for (const l of ["JSON", "JavaScript", "XML", "HTML", "YAML", "Markdown"])
    if (t.includes(l.toLowerCase())) return l;
  if (t.includes("x-www-form-urlencoded")) return "Form";
  if (!t && /^\s*[[{]/.test(text)) return "JSON";
  return "Text";
}
// A declared text format takes precedence over the contents. Sniff only
// complete JSON or an unambiguous markup signature when the MIME is unknown.
export function responseLanguage(type: string, body: string, hasBytes = false) {
  const mime = type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (hasBytes && /\0|\uFFFD/.test(body)) return "Hex";
  const known = detect(mime);
  if (known !== "Text") return known;
  if (mime.startsWith("text/")) return "Text";
  if (
    hasBytes &&
    /^(?:(?:image|audio|video|font)\/|application\/(?:octet-stream|pdf|zip|gzip|wasm)$)/.test(
      mime,
    )
  )
    return "Hex";
  if (/^\s*[[{]/.test(body)) {
    try {
      JSON.parse(body);
      return "JSON";
    } catch {
      return undefined;
    }
  }
  if (/^\s*(?:<!doctype\s+html\b|<html\b)/i.test(body)) return "HTML";
  if (/^\s*<\?xml\s/i.test(body)) return "XML";
  return undefined;
}
export function checkedJson(text: string, comments = true) {
  const scan = jsonComments(text);
  if (scan.unfinished) throw Error("Unclosed block comment");
  let quoted = false,
    escaped = false,
    masked = "";
  const input = comments ? scan.active : text;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charAt(i);
    if (escaped) escaped = false;
    else if (quoted && ch === "\\") escaped = true;
    else if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === "{" && input[i + 1] === "{") {
      const ref = /^\{\{[^{}]+\}\}/.exec(input.slice(i));
      if (ref) {
        masked += "0".padEnd(ref[0].length);
        i += ref[0].length - 1;
        continue;
      }
    }
    masked += ch;
  }
  JSON.parse(masked);
  return scan;
}
export function jsonLayout(text: string, indent: string, compact = false) {
  checkedJson(text);
  let output = "",
    level = 0,
    previous = "";
  const newline = () => (compact ? "" : "\n" + indent.repeat(level));
  for (const m of text.matchAll(
    /"(?:[^"\\]|\\.)*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|\{\{[^{}]+\}\}|[{}[\],:]|[^\s{}[\],:/]+/g,
  )) {
    const x = m[0],
      close = x === "}" || x === "]",
      open = previous === "{" || previous === "[";
    if (close) level--;
    if (level > 128 || output.length > 4194304 || level < 0)
      throw Error("Formatting limit reached");
    if (previous.startsWith("//"))
      output += "\n" + (compact ? "" : indent.repeat(level));
    else if (
      (close && !open) ||
      (!close && open) ||
      previous === "," ||
      previous.startsWith("/*")
    )
      output += newline();
    else if (previous === ":" && !compact) output += " ";
    output += x;
    previous = x;
    if (x === "{" || x === "[") level++;
  }
  if (JSON.stringify(tokens(text)) !== JSON.stringify(tokens(output)))
    throw Error("Cannot safely format this selection");
  return output;
}
function tokens(s: string) {
  return s.match(
    /"(?:[^"\\]|\\.)*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|\{\{[^{}]+\}\}|\S/g,
  );
}
export function alignTable(s: string) {
  const rows = s
    .trim()
    .split(/\r?\n/)
    .map((l) =>
      l
        .trim()
        .replace(/^\||\|$/g, "")
        .split(/(?<!\\)\|/)
        .map((x) => x.trim()),
    );
  if (
    !rows[1]?.every((x) => /^:?-+:?$/.test(x)) ||
    !rows.every((r) => r.length === rows[0]?.length) ||
    rows.length > 2000 ||
    s.includes("`")
  )
    throw Error("Select a complete simple Markdown table.");
  const widths =
    rows[0]?.map((_, i) =>
      Math.max(5, ...rows.map((r) => r[i]?.length ?? 0)),
    ) ?? [];
  return (
    rows
      .map(
        (r, i) =>
          "| " +
          r
            .map((x, j) =>
              i === 1
                ? x.replace(/-+/, (m) =>
                    "-".repeat((widths[j] ?? 5) - x.length + m.length),
                  )
                : x.padEnd(widths[j] ?? 5),
            )
            .join(" | ") +
          " |",
      )
      .join("\n") + (s.endsWith("\n") ? "\n" : "")
  );
}
// Resolve only literal imports. Computed names are evaluated by the guest.
export function libraryReferences(root: AnyNode, vars: Variables) {
  const pending: AnyNode[] = [root];
  const refs = [];
  while (pending.length) {
    const node = pending.pop();
    if (!node) break;
    if (
      node.type === "CallExpression" &&
      node.callee.type === "MemberExpression" &&
      node.callee.object.type === "Identifier" &&
      node.callee.object.name === "tgam" &&
      !node.callee.computed &&
      node.callee.property.type === "Identifier" &&
      node.callee.property.name === "library"
    ) {
      const [key, scope] = node.arguments;
      if (
        key?.type === "Literal" &&
        typeof key.value === "string" &&
        (!scope ||
          (scope.type === "Literal" && typeof scope.value === "string"))
      ) {
        const name = key.value;
        const target = scope?.value;
        const library = vars.libraries.find(
          (lib) =>
            lib.name === name &&
            (target === undefined || target === lib.id || target === lib.kind),
        );
        refs.push({ name, library, start: node.start, end: node.end });
      }
    }
    for (const child of Object.values(node).flat() as unknown[]) {
      if (
        child &&
        typeof child === "object" &&
        "type" in child &&
        "start" in child
      )
        pending.push(child as AnyNode);
    }
  }
  return refs;
}
export function diagnostics(
  text: string,
  lang: string,
  phase: Phase | undefined,
  vars: Variables | null,
  strip: boolean,
) {
  const list: Diagnostic[] = [];
  const push = (
    from: number,
    message: string,
    severity: Diagnostic["severity"] = "error",
    length = 1,
  ) => {
    from = Math.max(0, Math.min(text.length, from));
    if (
      list.length < 150 &&
      (!["Error", "Warning"].includes(options.severity) ||
        severity === "error" ||
        (options.severity === "Warning" && severity === "warning"))
    )
      list.push({
        from,
        to: Math.min(text.length, from + length),
        severity,
        message: notice(message),
      });
  };
  let template = text;
  try {
    if (lang === "JSON" && text) {
      const comments = jsonComments(text);
      if (strip) template = comments.active;
      if (comments.unfinished)
        push(comments.ranges.at(-1)?.from ?? 0, "Unclosed block comment");
      checkedJson(text, strip);
      const stack: Set<string>[] = [];
      for (const m of comments.active.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
        if (m[0] === "{") stack.push(new Set());
        else if (m[0] === "}") stack.pop();
        else if (/^\s*:/.test(comments.active.slice(m.index + m[0].length))) {
          const key = JSON.parse(m[0]) as string;
          if (stack.at(-1)?.has(key))
            push(m.index, "Duplicate key " + key, "warning", m[0].length);
          stack.at(-1)?.add(key);
        }
      }
    } else if (lang === "JavaScript") {
      const root = parse(text, {
        ecmaVersion: "latest",
        allowReturnOutsideFunction: !!phase,
        allowAwaitOutsideFunction: !!phase,
      });
      if (vars && "libraries" in vars && text.includes("library")) {
        for (const ref of libraryReferences(root, vars))
          if (!ref.library)
            push(
              ref.start,
              "Unresolved script library",
              "warning",
              ref.end - ref.start,
            );
      }
      if (phase) {
        for (const m of text.matchAll(
          /\btgam\.response\.|\btgam\.request\.(?:method\s*=(?!=)|(?:headers|body|params)\.(?:set\w*|append|delete|clear)\()|\b(?:fetch|require)\s*\(|\b(?:window|document|process)\./g,
        )) {
          const x = m[0];
          if (x.startsWith("tgam.response")) {
            if (phase === "pre")
              push(
                m.index,
                "Response is unavailable before Send.",
                "warning",
                x.length,
              );
          } else if (x.startsWith("tgam.request")) {
            if (phase === "post")
              push(
                m.index,
                "Request is read-only in this phase.",
                "warning",
                x.length,
              );
          } else
            push(
              m.index,
              "Unavailable in the isolated script runtime.",
              "warning",
              x.length,
            );
        }
      }
    } else if (lang === "YAML") {
      for (const issue of parseDocument(text).errors)
        push(issue.pos[0], issue.message);
    } else if (lang === "XML" && text && !/<!DOCTYPE/i.test(text)) {
      const error = new DOMParser()
        .parseFromString(text, "application/xml")
        .querySelector("parsererror");
      if (error) push(0, error.textContent.slice(0, 240));
    } else if (lang === "Markdown") {
      let fence = -1;
      for (const m of text.matchAll(/^ *(?:`{3,}|~{3,})/gm))
        fence = fence < 0 ? m.index : -1;
      if (fence >= 0) push(fence, "Possibly unclosed code block", "warning");
    } else if (lang === "Hex") {
      const bad = text.search(/[^\s0-9a-f]/i);
      if (bad >= 0) push(bad, "Invalid hexadecimal digit");
      if (text.replace(/\s/g, "").length % 2)
        push(text.length - 1, "Incomplete byte");
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "Invalid input";
    push(
      Number(
        (e as { pos?: number }).pos ?? /position (\d+)/.exec(message)?.[1] ?? 0,
      ),
      message,
    );
  }
  if (vars)
    for (const m of template.matchAll(/\{\{([^{}]+)\}\}/g)) {
      const name = m[1]?.trim(),
        matches = matchesReference(vars, name),
        active = matches.filter((v) => !v.disabled);
      if (!active.length)
        push(
          m.index,
          matches.length
            ? "Disabled definition"
            : "Unresolved here. A script may define this at runtime.",
          "warning",
          m[0].length,
        );
      else if (active.length > 1)
        push(
          m.index,
          "Overridden definitions · " + active.map((v) => v.label).join(" → "),
          "info",
          m[0].length,
        );
    }
  return list;
}
