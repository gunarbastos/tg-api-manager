import { parse, type AnyNode } from "acorn";
import type { Book } from "../../../../common/api/interchange";
import type { Phase, Settings } from "../../../../common/api/rest";
import { members } from "../edit/members";

function children(node: AnyNode) {
  return Object.values(node)
    .flat()
    .filter(
      (v: unknown): v is AnyNode =>
        !!v && typeof v === "object" && "type" in v && "start" in v,
    )
    .sort((a, b) => a.start - b.start);
}
function path(n: AnyNode): string {
  if (n.type === "Identifier") return n.name;
  if (
    n.type === "MemberExpression" &&
    !n.computed &&
    n.property.type === "Identifier"
  ) {
    const base = path(n.object);
    if (base) return base + "." + n.property.name;
  }
  return "";
}
function tree(code: string) {
  return parse(code, {
    ecmaVersion: "latest",
    allowReturnOutsideFunction: true,
  });
}

const matchers = new Set([
  "toBe",
  "toEqual",
  "toDeepEqual",
  "notToDeepEqual",
  "toBeOneOf",
  "toHaveProperty",
  "toBeGreaterThan",
  "toBeLessThan",
  "toContain",
  "toBeDefined",
  "toBeTruthy",
]);
function diagnostics() {
  const found = new Map<string, { expression: string; message: string }>();
  return {
    add(expression: string, message: string) {
      found.set(expression + " · " + message, { expression, message });
    },
    values() {
      return [...found.values()];
    },
  };
}
export function validate(code: string, phase: Phase) {
  const warnings = diagnostics();
  function visit(n: AnyNode, parent?: AnyNode) {
    const name = path(n);
    if (n.type === "MemberExpression") {
      const owner = path(n.object);
      if (
        name.startsWith("tgam.") &&
        Object.hasOwn(members, owner) &&
        !members[owner]
          ?.split(" ")
          .some((sig) => sig.split("(")[0] === name.slice(owner.length + 1))
      )
        warnings.add(
          name,
          "This member is unavailable in the TGAM script API.",
        );
      if (
        n.object.type === "CallExpression" &&
        path(n.object.callee) === "tgam.expect" &&
        !n.computed &&
        n.property.type === "Identifier" &&
        !matchers.has(n.property.name)
      )
        warnings.add(
          "tgam.expect(…)." + n.property.name,
          "TGAM does not provide this assertion.",
        );
      if (phase === "pre" && name === "tgam.response")
        warnings.add(name, "The response is only available after Send.");
      if (
        phase === "post" &&
        name.startsWith("tgam.request.") &&
        ((parent?.type === "AssignmentExpression" && parent.left === n) ||
          /\.(?:set\w*|append|delete|clear|enable|disable)$/.test(name))
      )
        warnings.add(name, "Request changes must run before Send.");
      if (
        /^(rq|pm|postman)\./.test(name) &&
        !(parent?.type === "MemberExpression" && path(parent))
      )
        warnings.add(
          name,
          "No equivalent TGAM conversion was found. The original call remains in the script.",
        );
    }
    if (
      n.type === "Identifier" &&
      !(
        parent?.type === "MemberExpression" &&
        parent.property === n &&
        !parent.computed
      )
    ) {
      if (
        /^(require|fetch|setTimeout|setInterval|process|window|document|XMLHttpRequest|crypto|Buffer)$/.test(
          name,
        ) ||
        (/^(pm|rq|postman)$/.test(name) &&
          (parent?.type !== "MemberExpression" || parent.computed))
      )
        warnings.add(
          parent?.type === "CallExpression" ? name + "(…)" : name,
          ["setTimeout", "setInterval"].includes(name)
            ? "TGAM runs scripts synchronously and has no timers. Delayed callbacks cannot run."
            : "This API is unavailable in TGAM’s isolated script runtime.",
        );
    }
    if (n.type === "AwaitExpression" || ("async" in n && n.async))
      warnings.add(
        n.type === "AwaitExpression" ? "await" : "async",
        "TGAM runs synchronous scripts only.",
      );
    for (const child of children(n)) visit(child, n);
  }
  try {
    visit(
      tree('function script(tgam,console){\n"use strict";\n' + code + "\n}"),
    );
  } catch {
    warnings.add("Syntax error", "Cannot parse script in the TGAM runtime.");
  }
  return warnings.values();
}

function member(name: string) {
  const legacy =
    /^(?:postman|pm|rq)(?:\.environment)?\.(get|set|clear)EnvironmentVariable$/.exec(
      name,
    );
  if (legacy)
    return (
      "tgam.environment." +
      (legacy[1] === "clear" ? "delete" : (legacy[1] ?? ""))
    );
  if (!/^(pm|rq)\./.test(name)) return;
  const rest = name.slice(3);
  const parts =
    /^(environment|collectionVariables|globals|variables)\.(get|has|set|unset)$/.exec(
      rest,
    );
  if (parts) {
    const [, area = "", op = ""] = parts;
    const scope =
      area === "collectionVariables"
        ? "collection"
        : area === "globals"
          ? "workspace"
          : area === "variables" && (op === "set" || op === "unset")
            ? "local"
            : area;
    return "tgam." + scope + "." + (op === "unset" ? "delete" : op);
  }
  switch (rest) {
    case "response.statusCode":
    case "response.code":
      return "tgam.response.status";
    case "request.method":
    case "response.json":
    case "request.body.raw":
    case "test":
      return "tgam." + rest;
    case "request.body":
      return "tgam.request.body.raw";
    default:
      return undefined;
  }
}
const assertions = new Map([
  ["below", "toBeLessThan"],
  ["above", "toBeGreaterThan"],
  ["include", "toContain"],
  ["contain", "toContain"],
  ["equal", "toBe"],
  ["eql", "toDeepEqual"],
  ["deep.equal", "toDeepEqual"],
  ["not.eql", "notToDeepEqual"],
  ["oneOf", "toBeOneOf"],
  ["property", "toHaveProperty"],
]);

export function translate(
  source: string,
  format: string,
  phase: Phase = "post",
) {
  const original =
    "// Original " +
    format +
    "\n" +
    source
      .split(/\r\n|[\r\n\u2028\u2029]/)
      .map((line) => "// " + line)
      .join("\n");
  const warnings = diagnostics();
  // Render nested expressions inside-out. Text between syntax nodes (including
  // string literals and comments) never participates in a name replacement.
  function render(n: AnyNode, parent?: AnyNode): string {
    const name = path(n);
    if (
      n.type === "AssignmentExpression" &&
      /^(rq|pm)\.request\.body\.raw$/.test(path(n.left))
    ) {
      if (n.operator === "=" && parent?.type === "ExpressionStatement")
        return "tgam.request.body.setRaw((" + render(n.right, n) + "))";
      warnings.add(
        path(n.left),
        "Only a standalone assignment to the request body can be converted.",
      );
    }
    if (n.type === "CallExpression") {
      const target = path(n.callee);
      const args = () => n.arguments.map((a) => render(a, n)).join(", ");
      if (/^(rq|pm)\.response\.text$/.test(target) && !n.arguments.length)
        return "tgam.response.body";
      if (
        /^(rq|pm)\.response\.to\.have\.status$/.test(target) &&
        n.arguments.length === 1
      )
        return "tgam.expect(tgam.response.status).toBe(" + args() + ")";
      if (
        target === "require" &&
        n.arguments.length === 1 &&
        n.arguments[0]?.type === "Literal" &&
        parent?.type === "VariableDeclarator" &&
        parent.id.type === "Identifier"
      ) {
        const lib = n.arguments[0].value;
        if (lib === "moment" && parent.id.name === "moment")
          return "(() => ({format: tgam.formatDate}))";
        if (lib === "uuid" && parent.id.name === "uuid")
          return "({v4: tgam.uuid})";
      }
      if (target === "uuid.v4" && !n.arguments.length) return "tgam.uuid()";
      if (
        n.callee.type === "MemberExpression" &&
        n.callee.object.type === "CallExpression" &&
        path(n.callee.object.callee) === "moment" &&
        !n.callee.object.arguments.length &&
        !n.callee.computed &&
        path(n.callee.property) === "format"
      ) {
        const pattern = n.arguments[0];
        if (
          pattern?.type === "Literal" &&
          typeof pattern.value === "string" &&
          !/[a-z]/i.test(pattern.value.replace(/YYYY|MM|DD|HH|mm|ss/g, ""))
        )
          return "tgam.formatDate(" + args() + ")";
      }
      if (
        target.startsWith("uuid.") ||
        target === "moment" ||
        target.startsWith("moment.")
      )
        warnings.add(
          target + "(…)",
          "Only moment().format with a supported pattern and uuid.v4() can be converted.",
        );
      const chain: string[] = [];
      let base: AnyNode = n.callee;
      while (
        base.type === "MemberExpression" &&
        !base.computed &&
        base.property.type === "Identifier"
      ) {
        chain.unshift(base.property.name);
        base = base.object;
      }
      if (
        base.type === "CallExpression" &&
        /^(rq|pm)\.expect$/.test(path(base.callee))
      ) {
        const method = assertions.get(
          chain
            .filter((x) => !["is", "to", "be", "have"].includes(x))
            .join("."),
        );
        const value = base.arguments[0];
        if (
          method &&
          value &&
          (n.arguments.length === 1 ||
            (n.arguments.length === 2 && method === "toContain") ||
            (!n.arguments.length && method === "notToDeepEqual"))
        )
          return (
            "tgam.expect((" +
            render(value, base) +
            "))." +
            method +
            "(" +
            args() +
            ")"
          );
      }
    }
    if (n.type === "MemberExpression") {
      if (/^(rq|pm)\.request\.body\./.test(name) && !/\.body\.raw$/.test(name))
        warnings.add(
          name,
          "The converter supports text reads and standalone assignments to body.raw.",
        );
      const replacement = member(name);
      if (replacement) return replacement;
    }
    let pos = n.start,
      result = "";
    for (const child of children(n)) {
      if (child.start < pos) continue;
      result += source.slice(pos, child.start) + render(child, n);
      pos = child.end;
    }
    return result + source.slice(pos, n.end);
  }
  try {
    const code = original + "\n\n// TGAM conversion\n" + render(tree(source));
    for (const issue of validate(code, phase))
      warnings.add(issue.expression, issue.message);
    return { code, warnings: warnings.values() };
  } catch {
    return {
      code: original,
      warnings: [
        {
          expression: "Syntax error",
          message: "Could not parse source. Convert manually.",
        },
      ],
    };
  }
}
export function addScript(
  s: Settings,
  phase: Phase,
  format: string,
  parts: { code: string; enabled: boolean }[],
) {
  if (!parts.length) return [];
  const enabled = parts.some((x) => x.enabled);
  const input = parts
    .filter((x) => x.enabled === enabled)
    .map((x) => x.code)
    .join("\n");
  const source = parts.map((x) => x.code).join("\n");
  const { code, warnings } = translate(input, format, phase);
  const b: Book = (s.book ??= {});
  (b.foreign ??= {})[phase] = {
    source,
    format,
    converted: code,
    ...(parts.length > 1 ? { events: parts } : {}),
  };
  (s.scripts ??= {})[phase] = { code, enabled, inheritance: {} };
  return warnings;
}
