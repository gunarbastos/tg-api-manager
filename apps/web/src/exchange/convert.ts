import { parse, type AnyNode } from "acorn";
import type { Book } from "../../../../common/api/interchange";
import type { Phase, Settings } from "../../../../common/api/rest";
import { members } from "../edit/members";

export function children(node: AnyNode) {
  return Object.values(node)
    .flat()
    .filter(
      (v: unknown): v is AnyNode =>
        !!v && typeof v === "object" && "type" in v && "start" in v,
    )
    .sort((a, b) => a.start - b.start);
}
export function path(n: AnyNode): string {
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
// Acorn strips grouping parentheses. A comma expression is still one argument.
export function argument(n: AnyNode, text: string) {
  return n.type === "SequenceExpression" ? "(" + text + ")" : text;
}
// A generated IIFE after a newline could call the previous expression.
// Only protect whole expression statements, never arguments or return values.
export function renderedChild(parent: AnyNode, child: AnyNode, text: string) {
  if (
    parent.type === "ExpressionStatement" &&
    parent.start === child.start &&
    text.startsWith("(")
  )
    return "void " + text;
  return text;
}
export function tree(code: string) {
  return parse(code, {
    ecmaVersion: "latest",
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
  });
}

const matchers = new Set([
  "toBe",
  "toEqual",
  "toDeepEqual",
  "toMatchObject",
  "toHaveMembers",
  "notToDeepEqual",
  "toBeOneOf",
  "toHaveProperty",
  "toBeGreaterThan",
  "toBeLessThan",
  "toContain",
  "toBeDefined",
  "toBeTruthy",
]);
// A local binding can shadow a vendor API even before its declaration.
// Be conservative for that source instead of rewriting a user's object.
export function localApi(node: AnyNode, names: string[]): string | undefined {
  function binding(x: AnyNode): string | undefined {
    if (x.type === "Identifier")
      return names.includes(x.name) ? x.name : undefined;
    if (x.type === "AssignmentPattern") return binding(x.left);
    if (x.type === "Property") return binding(x.value);
    for (const c of children(x)) {
      const found = binding(c);
      if (found) return found;
    }
    return undefined;
  }
  if (
    node.type === "VariableDeclarator" ||
    node.type === "ClassDeclaration" ||
    node.type === "ClassExpression" ||
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression"
  ) {
    const name = node.id && binding(node.id);
    if (name) return name;
  }
  if (node.type === "CatchClause" && node.param) {
    const found = binding(node.param);
    if (found) return found;
  }
  if (
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression"
  ) {
    for (const arg of node.params) {
      const found = binding(arg);
      if (found) return found;
    }
  }
  for (const c of children(node)) {
    const found = localApi(c, names);
    if (found) return found;
  }
  return undefined;
}
export const shadowMessage =
  "A local binding shadows a script API. Convert this source manually.";
export function diagnostics() {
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
    if (n.type === "ImportExpression")
      warnings.add(
        "import(…)",
        "This API is unavailable in TGAM’s isolated script runtime.",
      );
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
          /\.(?:set\w*|append|delete(?:At)?|clear|enable(?:At)?|disable(?:At)?|insert|renameAt|move|skip)$/.test(
            name,
          ))
      )
        warnings.add(name, "Request changes must run before Send.");
      if (
        /^(rq|pm|postman)\./.test(name) &&
        !(parent?.type === "MemberExpression" && path(parent))
      )
        warnings.add(
          name,
          /^(pm|rq)\.vault\./.test(name)
            ? "Vault operations require manual conversion. Use a mapped reference in the request or setSecure on a writable scope."
            : "No equivalent TGAM conversion was found. The original call remains in the script.",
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
        /^(require|fetch|process|window|document|XMLHttpRequest|crypto|Buffer)$/.test(
          name,
        ) ||
        (/^(pm|rq|postman)$/.test(name) &&
          (parent?.type !== "MemberExpression" || parent.computed))
      )
        warnings.add(
          parent?.type === "CallExpression" ? name + "(…)" : name,
          "This API is unavailable in TGAM’s isolated script runtime.",
        );
    }
    for (const child of children(n)) visit(child, n);
  }
  try {
    visit(
      tree(
        'async function script(tgam,console){\n"use strict";\n' + code + "\n}",
      ),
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
            ? name.startsWith("rq.")
              ? "session"
              : "local"
            : area;
    return "tgam." + scope + "." + (op === "unset" ? "delete" : op);
  }
  const api: Record<string, string> = {
    "info.requestId": "execution.requestId",
    "info.requestName": "execution.request",
    "info.iteration": "execution.iteration",
    "request.id": "execution.requestId",
    "request.name": "execution.request",
    "response.status": "response.statusText",
    "response.statusText": "response.statusText",
    "response.responseSize": "response.bytes",
    "response.responseTime": "response.elapsed",
    "response.body": "response.body",
    "response.jsonp": "response.jsonp",
    "request.url.protocol": "request.protocol",
    "request.url.port": "request.port",
    "request.url.path": "request.segments",
    "request.url.hash": "request.fragment",
    "variables.replaceIn": "resolve",
  };
  if (Object.hasOwn(api, rest)) return "tgam." + (api[rest] ?? "");
  if (
    /^(environment|collectionVariables|globals|variables)\.(clear|toObject)$/.test(
      rest,
    )
  ) {
    const [scope = "", op = ""] = rest.split(".");
    return (
      "tgam." +
      (scope === "collectionVariables"
        ? "collection"
        : scope === "globals"
          ? "workspace"
          : scope === "variables"
            ? name.startsWith("rq.")
              ? "session"
              : "local"
            : scope) +
      "." +
      op
    );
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
  ["deep.members", "toHaveMembers"],
  ["members", "toHaveMembers"],
  ["deep.include", "toMatchObject"],
  ["oneOf", "toBeOneOf"],
  ["property", "toHaveProperty"],
]);

function property(node: AnyNode, key: string) {
  if (node.type === "ObjectExpression")
    for (const prop of node.properties)
      if (
        prop.type === "Property" &&
        !prop.computed &&
        prop.kind === "init" &&
        (prop.key.type === "Identifier"
          ? prop.key.name
          : prop.key.type === "Literal"
            ? prop.key.value
            : "") === key
      )
        return prop.value;
  return undefined;
}
export function comment(code: string) {
  return code
    .split(/\r\n|[\r\n\u2028\u2029]/)
    .map((line) => "// " + line)
    .join("\n");
}

// The editor has one source per phase. Keep each event's declarations and
// early return local, and wait for an asynchronous event before the next.
export function isolated(code: string) {
  return /\bawait\b/.test(code)
    ? "await Promise.resolve((async () => {\n" + code + "\n})());"
    : "(() => {\n" + code + "\n})();";
}

export function translate(
  source: string,
  format: string,
  phase: Phase = "post",
) {
  const original = "// Original " + format + "\n" + comment(source);
  const warnings = diagnostics();
  // Render nested expressions inside-out. Text between syntax nodes (including
  // string literals and comments) never participates in a name replacement.
  function render(n: AnyNode, parent?: AnyNode): string {
    const name = path(n);
    if (
      n.type === "AssignmentExpression" &&
      /^(rq|pm)\.request\.body(?:\.raw)?$/.test(path(n.left))
    ) {
      if (
        n.operator === "=" &&
        n.right.type === "Literal" &&
        n.right.value === null &&
        path(n.left).endsWith(".body")
      )
        return "tgam.request.body.clear()";
      if (n.operator === "=" && parent?.type === "ExpressionStatement")
        return "tgam.request.body.setRaw((" + render(n.right, n) + "))";
      warnings.add(
        path(n.left),
        "Only a standalone assignment to the request body can be converted.",
      );
    }
    if (
      n.type === "AssignmentExpression" &&
      /^(pm|rq)\.request\.url$/.test(path(n.left)) &&
      n.operator === "="
    )
      return "tgam.request.url = (" + render(n.right, n) + ")";
    if (n.type === "CallExpression") {
      const target = path(n.callee);
      const args = () =>
        n.arguments.map((a) => argument(a, render(a, n))).join(", ");
      const vendor = /^(rq|pm)\.(.+)$/.exec(target);
      if (vendor) {
        const op = vendor[2],
          rq = vendor[1] === "rq",
          first = n.arguments[0];
        const arg = (i: number) =>
          n.arguments[i]
            ? argument(n.arguments[i], render(n.arguments[i], n))
            : "undefined";
        if (
          op === "variables.replaceIn" &&
          first?.type === "Literal" &&
          first.value === "{{$guid}}" &&
          n.arguments.length === 1
        )
          return "tgam.uuid()";
        if (op === "test.skip" && first)
          return "tgam.test.skip(" + arg(0) + ")";
        if (op === "execution.skipRequest" && !n.arguments.length)
          return "tgam.request.skip()";
        if (op === "request.url.toString" && !first) return "tgam.request.url";
        if (op === "request.body.toString" && !first)
          return "tgam.request.body.raw";
        if (op === "response.reason" && !first)
          return "tgam.response.statusText";
        if (op === "request.body.update" && first && n.arguments.length === 1) {
          if (first.type === "ObjectExpression") {
            const raw = property(first, "raw"),
              mode = property(first, "mode");
            if (
              raw &&
              mode?.type === "Literal" &&
              mode.value === "raw" &&
              first.properties.length === 2
            )
              return (
                "tgam.request.body.setRaw(" +
                argument(raw, render(raw, first)) +
                ")"
              );
          } else if (
            (first.type === "Literal" && typeof first.value === "string") ||
            first.type === "TemplateLiteral" ||
            (first.type === "CallExpression" &&
              path(first.callee) === "JSON.stringify")
          )
            return "tgam.request.body.setRaw(" + args() + ")";
        }
        if (
          rq &&
          (op === "collectionVariables.get" ||
            op === "collectionVariables.has") &&
          first &&
          n.arguments.length === 1
        ) {
          const lookup =
            "[...tgam.folders].reverse().concat(tgam.collection).find(s => s?.has(k))";
          return (
            "((k) => " +
            (op.endsWith(".has")
              ? "Boolean(" + lookup + ")"
              : lookup + "?.get(k)") +
            ")(" +
            arg(0) +
            ")"
          );
        }
        if (rq && op === "variables.set" && n.arguments.length === 2)
          return (
            "((k, v) => v == null ? tgam.session.delete(k) : tgam.session.set(k, v))(" +
            args() +
            ")"
          );
        const list =
          /^(request\.headers|response\.headers|request\.url\.query|request\.body\.urlencoded)\.(\w+)$/.exec(
            op ?? "",
          );
        if (list) {
          const owner = list[1] ?? "",
            key = list[2],
            header = owner.endsWith("headers");
          const rows =
            "tgam." +
            owner
              .replace("url.query", "params")
              .replace("body.urlencoded", "body.form");
          if (key === "get" && first && n.arguments.length === 1)
            return rq && !header
              ? rows + ".getAll(" + args() + ").at(-1)"
              : rows + ".get(" + args() + ")";
          if (
            (key === "has" && n.arguments.length === 1) ||
            (key === "clear" && !first)
          )
            return rows + "." + key + "(" + args() + ")";
          if (
            key === "remove" &&
            first?.type === "Literal" &&
            typeof first.value === "string"
          )
            return rows + ".delete(" + args() + ")";
          if (key === "all" && !first)
            return rows + ".entries().map(r => ({...r, disabled: !r.enabled}))";
          if (
            (key === "add" || key === "upsert") &&
            first?.type === "ObjectExpression" &&
            n.arguments.length === 1
          ) {
            const k = property(first, "key"),
              v = property(first, "value");
            if (k && v && first.properties.length === 2) {
              const match = header
                ? "r.key.toLowerCase() === key.toLowerCase()"
                : "r.key === key";
              const action =
                key === "add"
                  ? `${rows}.append(key, value);`
                  : `const row = ${rows}.entries().find(r => ${match}); if (row) { ${rows}.setAt(row.index, value); return false; } ${rows}.append(key, value); return true;`;
              return `(({key, value}) => { ${action} })(${arg(0)})`;
            }
          }
        }
        if (
          op === "request.url.addQueryParams" &&
          first?.type === "ObjectExpression" &&
          property(first, "key") &&
          property(first, "value") &&
          first.properties.length === 2
        )
          return (
            "(({key,value}) => tgam.request.params.append(key,value))(" +
            arg(0) +
            ")"
          );
        if (
          op === "request.url.removeQueryParams" &&
          first?.type === "Literal" &&
          typeof first.value === "string"
        )
          return "tgam.request.params.delete(" + args() + ")";
        if (
          rq &&
          /^collectionVariables\./.test(op ?? "") &&
          n.arguments.length > (op?.endsWith(".set") ? 2 : 1)
        )
          warnings.add(
            target,
            "Review the requested collection or folder scope.",
          );
      }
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
        (path(n.callee.object.callee) === "moment" ||
          (n.callee.object.callee.type === "CallExpression" &&
            path(n.callee.object.callee.callee) === "require" &&
            n.callee.object.callee.arguments.length === 1 &&
            n.callee.object.callee.arguments[0]?.type === "Literal" &&
            n.callee.object.callee.arguments[0].value === "moment")) &&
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
        const matcher = chain
          .filter((x) => !["is", "to", "be", "have"].includes(x))
          .join(".");
        const method = assertions.get(matcher);
        const value = base.arguments[0];
        if (
          value &&
          matcher === "not.equal" &&
          n.arguments.length === 1 &&
          n.arguments[0]?.type === "Identifier" &&
          n.arguments[0].name === "undefined"
        )
          return "tgam.expect((" + render(value, base) + ")).toBeDefined()";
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
      if (
        n.object.type === "MemberExpression" &&
        !n.computed &&
        path(n.property) === "ok" &&
        path(n.object.property) === "be" &&
        n.object.object.type === "MemberExpression" &&
        path(n.object.object.property) === "to" &&
        n.object.object.object.type === "CallExpression"
      ) {
        const call = n.object.object.object;
        if (
          /^(rq|pm)\.expect$/.test(path(call.callee)) &&
          call.arguments.length === 1 &&
          call.arguments[0]
        )
          return (
            "tgam.expect((" +
            render(call.arguments[0], call) +
            ")).toBeTruthy()"
          );
      }
      if (/^(pm|rq)\.response\.to\.be\.ok$/.test(name))
        return "tgam.expect(tgam.response.ok).toBe(true)";
      if (/^(rq|pm)\.request\.body\./.test(name) && !/\.body\.raw$/.test(name))
        warnings.add(
          name,
          "The converter supports text reads and standalone assignments to body.raw.",
        );
      if (
        /^(rq|pm)\.request\.body\./.test(path(parent ?? n)) &&
        name.endsWith(".body")
      )
        return source.slice(n.start, n.end);
      const replacement = member(name);
      if (replacement) return replacement;
    }
    let pos = n.start,
      result = "";
    for (const child of children(n)) {
      if (child.start < pos) continue;
      result +=
        source.slice(pos, child.start) +
        renderedChild(n, child, render(child, n));
      pos = child.end;
    }
    return result + source.slice(pos, n.end);
  }
  try {
    const ast = tree(source);
    const shadow = localApi(ast, ["rq", "pm", "postman", "tgam"]);
    if (shadow) warnings.add(shadow, shadowMessage);
    const code =
      original + "\n\n// TGAM conversion\n" + (shadow ? source : render(ast));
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
    .map((x) =>
      x.enabled !== enabled
        ? comment(x.code)
        : parts.length > 1
          ? isolated(x.code)
          : x.code,
    )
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
