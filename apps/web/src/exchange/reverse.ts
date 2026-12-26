import type { AnyNode } from "acorn";
import {
  argument,
  renderedChild,
  children,
  diagnostics,
  path,
  tree,
  localApi,
  shadowMessage,
} from "./convert";

const properties: Record<string, string> = {
  "request.method": "request.method",
  "request.body.raw": "request.body.raw",
  "request.protocol": "request.url.protocol",
  "request.port": "request.url.port",
  "request.fragment": "request.url.hash",
  "request.segments": "request.url.path",
  "response.status": "response.code",
  "response.statusText": "response.status",
  "response.elapsed": "response.responseTime",
  "response.bytes": "response.responseSize",
  "execution.request": "info.requestName",
  "execution.requestId": "info.requestId",
  "execution.iteration": "info.iteration",
};
const assertions: Record<string, string> = {
  toBe: "to.equal",
  toEqual: "to.eql",
  toDeepEqual: "to.deep.equal",
  notToDeepEqual: "to.not.eql",
  toHaveProperty: "to.have.property",
  toBeOneOf: "to.be.oneOf",
  toContain: "to.include",
  toBeGreaterThan: "to.be.above",
  toBeLessThan: "to.be.below",
  toHaveMembers: "to.have.deep.members",
  toMatchObject: "to.deep.include",
};
const scopes: Record<string, string> = {
  environment: "environment",
  collection: "collectionVariables",
  workspace: "globals",
  variables: "variables",
  local: "variables",
  session: "variables",
};
const lists: Record<string, string> = {
  "request.headers": "request.headers",
  "response.headers": "response.headers",
  "request.params": "request.url.query",
  "request.body.form": "request.body.urlencoded",
};

// Rewrite recognized syntax, never text inside a comment, property key or string.
// Leave unrecognized calls in place for editing and report only API paths.
export function reverse(source: string, rq: boolean) {
  const warnings = diagnostics();
  const api = rq ? "rq" : "pm";
  const unsupported = (expression: string) => {
    warnings.add(
      expression,
      "No automatic translation. Edit the expression or omit the script.",
    );
  };
  function render(n: AnyNode, parent?: AnyNode): string {
    const name = path(n);
    if (n.type === "CallExpression") {
      const fn = n.callee;
      const target = path(fn);
      const args = () =>
        n.arguments.map((a) => argument(a, render(a, n))).join(", ");
      const count = n.arguments.length;
      if (
        fn.type === "MemberExpression" &&
        !fn.computed &&
        fn.object.type === "CallExpression" &&
        path(fn.object.callee) === "tgam.expect"
      ) {
        const method = path(fn.property),
          values = fn.object.arguments
            .map((a) => argument(a, render(a, fn.object)))
            .join(", ");
        const check = api + ".expect(" + values + ")";
        if (
          method === "toEqual" &&
          count === 1 &&
          fn.object.arguments.length === 1
        )
          return `${api}.expect(JSON.stringify(${values})).to.equal(JSON.stringify(${args()}))`;
        if (method === "toBeTruthy" && !count) return check + ".to.be.ok";
        if (method === "toBeDefined" && !count)
          return check + ".to.not.equal(undefined)";
        if (
          Object.hasOwn(assertions, method) &&
          (count === 1 || (method === "notToDeepEqual" && !count))
        )
          return (
            check +
            "." +
            (assertions[method] ?? "") +
            "(" +
            (count ? args() : "undefined") +
            ")"
          );
        unsupported("tgam.expect(…)." + method);
      }
      if (target.startsWith("tgam.")) {
        const key = target.slice(5);
        if (
          (key === "test" && count === 2) ||
          ((key === "response.json" || key === "response.jsonp") && !count)
        )
          return api + "." + key + "(" + args() + ")";
        if (key === "test.skip" && count === 1)
          return api + ".test.skip(" + args() + ", () => {})";
        if (key === "test.pass" && count === 1)
          return api + ".test(" + args() + ", () => {})";
        if (key === "test.fail" && count >= 1 && count <= 2)
          return (
            "((name,message) => " +
            api +
            ".test(name, () => { throw new Error(message); }))(" +
            args() +
            ")"
          );
        if (key === "assert" && count > 0 && count <= 2)
          return (
            "((condition, message) => { if (!condition) throw new Error(message || 'Assertion failed'); })(" +
            args() +
            ")"
          );
        if (key === "request.skip" && !count)
          return api + ".execution.skipRequest()";
        if (key === "resolve" && count === 1)
          return api + ".variables.replaceIn(" + args() + ")";
        if (key === "uuid" && !count)
          return api + '.variables.replaceIn("{{$guid}}")';
        if (key === "formatDate" && count === 1)
          return 'require("moment")().format(' + args() + ")";
        if (key === "request.body.json" && !count)
          return "JSON.parse(" + api + ".request.body.raw)";
        if (
          /^request\.body\.set(Raw|Json|Text|Xml)$/.test(key) &&
          count === 1
        ) {
          const raw = key.endsWith("Json")
            ? "JSON.stringify(" + args() + ")"
            : args();
          if (!rq)
            warnings.add(
              target,
              "Postman may ignore changes to the request body.",
            );
          return api + ".request.body.update(" + raw + ")";
        }
        const [scope = "", op = "", extra] = key.split(".");
        if (Object.hasOwn(scopes, scope) && !extra) {
          const object = api + "." + (scopes[scope] ?? "");
          const shared = ["environment", "collection", "workspace"].includes(
            scope,
          );
          if (
            (scope === "session" && !rq) ||
            (scope === "local" && rq) ||
            (scope === "variables" && rq && ["set", "delete"].includes(op))
          )
            warnings.add(
              target,
              "Variable lifetime changes in the destination.",
            );
          if (
            (scope === "local" || scope === "session") &&
            ["get", "has"].includes(op)
          )
            warnings.add(
              target,
              "A missing key may resolve from a lower scope.",
            );
          if (
            rq &&
            scope === "collection" &&
            ["get", "getJson", "has"].includes(op)
          )
            warnings.add(
              target,
              "A nearer folder may override the collection value.",
            );
          if (
            ((op === "get" || op === "has" || op === "delete") &&
              count === 1) ||
            (op === "set" && count === 2) ||
            (shared && ["clear", "toObject"].includes(op) && !count)
          )
            return (
              object +
              "." +
              (op === "delete" ? "unset" : op) +
              "(" +
              args() +
              ")"
            );
          if (shared && op === "getJson" && count === 1)
            return "JSON.parse(" + object + ".get(" + args() + "))";
          if (shared && op === "setJson" && count === 2)
            return (
              "((key,value) => " +
              object +
              ".set(key, JSON.stringify(value)))(" +
              args() +
              ")"
            );
          if (op === "setMany" && count === 1)
            return (
              "Object.entries(" +
              args() +
              ").forEach(([k,v]) => " +
              object +
              ".set(k,v))"
            );
          if (op === "deleteMany" && count === 1)
            return "(" + args() + ").forEach(k => " + object + ".unset(k))";
        }
        const list = key.slice(0, key.lastIndexOf(".")),
          action = key.slice(key.lastIndexOf(".") + 1);
        if (Object.hasOwn(lists, list)) {
          const rows = api + "." + (lists[list] ?? "");
          const match = list.endsWith("headers")
            ? "row.key.toLowerCase() === key.toLowerCase()"
            : "row.key === key";
          if (["get", "getAll", "has"].includes(action) && count === 1) {
            const values =
              rows +
              ".all().filter(row => !row.disabled && " +
              match +
              ").map(row => row.value)";
            return (
              "((key) => " +
              values +
              (action === "has"
                ? ".length > 0"
                : action === "get"
                  ? "[0]"
                  : "") +
              ")(" +
              args() +
              ")"
            );
          }
          if (action === "entries" && !count)
            return (
              rows +
              ".all().map((row,index) => ({key:row.key,value:row.value,enabled:!row.disabled,index,description:row.description || ''}))"
            );
          if (list.startsWith("request.")) {
            if (action === "delete" && count === 1)
              return rows + ".remove(" + args() + ")";
            if (action === "clear" && !count) return rows + ".clear()";
            if (action === "setAt" && count === 2)
              return `((index,value) => { ${rows}.idx(index).value = value; })(${args()})`;
            if (action === "append" && count === 2)
              return (
                "((key,value) => { " +
                rows +
                ".add({key,value}); })(" +
                args() +
                ")"
              );
            if (action === "set" && count === 2)
              return (
                "((key,value) => { const rows = " +
                rows +
                "; const all = rows.all(); const at = all.findIndex(row => " +
                match +
                "); const keep = all.filter(row => !(" +
                match +
                ")); keep.splice(at < 0 ? keep.length : at, 0, {key,value}); rows.clear(); keep.forEach(row => rows.add(row)); })(" +
                args() +
                ")"
              );
          }
        }
      }
    }
    if (
      n.type === "MemberExpression" &&
      /^(rq|pm|postman)\./.test(name) &&
      !name.startsWith(api + ".") &&
      !(parent?.type === "MemberExpression" && path(parent))
    )
      unsupported(name);
    if (n.type === "MemberExpression" && name.startsWith("tgam.")) {
      const key = name.slice(5);
      if (key === "uuid")
        return "(() => " + api + '.variables.replaceIn("{{$guid}}"))';
      if (key === "formatDate")
        return '(pattern => require("moment")().format(pattern))';
      if (Object.hasOwn(properties, key))
        return api + "." + (properties[key] ?? "");
      if (key === "response.body") return api + ".response.text()";
      if (key === "response.ok")
        return (
          "(" +
          api +
          ".response.code >= 200 && " +
          api +
          ".response.code < 300)"
        );
      if (key === "request.url")
        return (
          api +
          ".request.url" +
          (parent?.type === "AssignmentExpression" && parent.left === n
            ? ""
            : ".toString()")
        );
      unsupported(name);
      return source.slice(n.start, n.end);
    }
    if (
      n.type === "Identifier" &&
      name === "tgam" &&
      !(
        parent?.type === "MemberExpression" &&
        parent.property === n &&
        !parent.computed
      )
    )
      unsupported("tgam");
    let pos = n.start,
      code = "";
    for (const child of children(n)) {
      if (child.start < pos) continue;
      code +=
        source.slice(pos, child.start) +
        renderedChild(n, child, render(child, n));
      pos = child.end;
    }
    return code + source.slice(pos, n.end);
  }
  try {
    const ast = tree(source);
    const shadow = localApi(ast, ["tgam", api]);
    if (shadow)
      return {
        code: source,
        warnings: [{ expression: shadow, message: shadowMessage }],
      };
    const code = render(ast);
    tree(code);
    return { code, warnings: warnings.values() };
  } catch {
    warnings.add("Syntax error", "Could not parse source. Convert manually.");
    return { code: source, warnings: warnings.values() };
  }
}
