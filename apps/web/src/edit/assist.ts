import {
  snippetCompletion,
  type CompletionContext,
  type Completion,
} from "@codemirror/autocomplete";
import { lineage, type Phase } from "../../../../common/api/rest";
import type { Client, Tab } from "../client";
import { options } from "./options";

export function variables(c: Client, t: Tab) {
  const result: {
    key: string;
    scope: string;
    label: string;
    id: string;
    value: string;
    disabled: boolean;
  }[] = [];
  const tree = c.library.entries;
  const environment = c.environmentFor(t.item);
  for (const [key, v] of c.sessions.get(environment) ?? [])
    result.push({
      key,
      scope: "session",
      label: "Session",
      id: "",
      value: JSON.stringify(v),
      disabled: false,
    });
  for (const p of c.library.personal.filter(
    (p) => !p.environment || p.environment === environment,
  ))
    result.push({
      key: p.key,
      scope: "personal",
      label: "Personal override",
      id: "",
      value: "Private",
      disabled: false,
    });
  const parent = t.item.parent;
  const owners =
    parent && tree.some((x) => x.id === parent)
      ? lineage(tree, parent).reverse()
      : [];
  for (const e of [
    tree.find((x) => x.id === environment),
    ...(t.item.kind === "folder" || t.item.kind === "collection"
      ? [t.item]
      : []),
    ...owners,
    tree.find((x) => x.kind === "workspace"),
  ]) {
    if (e)
      for (const f of e.settings.variables)
        result.push({
          key: f.key,
          scope: e.kind,
          label: e.kind + " · " + e.name,
          id: e.id,
          value: e.personal ? "Private" : f.value.slice(0, 256),
          disabled: !f.enabled,
        });
  }
  return result;
}
export type Variables = ReturnType<typeof variables>;
const rows =
  "get(name) getAll(name) has(name) entries() set(name,value) append(name,value) delete(name) clear() enable(name) disable(name) setAt(index,value) deleteAt(index) enableAt(index) disableAt(index)";
const temp = "get(key) has(key) entries() set(key,value) delete(key)";
const shared =
  temp + " name id getJson(key) setJson(key,value) enable(key) disable(key)";
export const members: Record<string, string> = {
  tgam: "request response error execution run local session variables workspace collection folder folders environment resolve(text) expect(value) assert(condition,message?) test(name,callback)",
  "tgam.execution":
    "phase id location workspace workspaceId collection collectionId request requestId folders folderIds environment environmentId attempt",
  "tgam.request":
    "method url path base timeout verifyTLS headers params auth body outcome pass(reason?) fail(reason?) retry(reason?)",
  "tgam.request.body":
    "mode raw json() setRaw(text,options?) setText(text,options?) setXml(text,options?) setJson(value,options?) setForm(entries,options?) setHex(hex) hex file multipart form clear()",
  "tgam.request.auth":
    "mode source none() reset() bearer(token) basic(user,password) apiKey(name,value,where?) oauth(name)",
  "tgam.request.body.multipart":
    "rows() addText(key,value) move(from,to) remove(index) update(index,patch)",
  "tgam.request.body.form": rows,
  "tgam.request.headers": rows,
  "tgam.request.params": rows,
  "tgam.response":
    "status statusText ok url elapsed bytes body headers json() clone() hex(offset?,length?) truncated incomplete",
  "tgam.response.headers": "get(name) getAll(name) has(name) entries()",
  "tgam.error": "type code message elapsed",
  "tgam.test": "pass(name,message?) fail(name,message?)",
  "tgam.local": temp,
  "tgam.session": temp,
  "tgam.variables": "get(key) has(key) source(key)",
  "tgam.workspace": shared,
  "tgam.folder": shared + " parent",
  "tgam.collection": shared,
  "tgam.environment": shared,
  console:
    "debug(...args) log(...args) info(...args) warn(...args) error(...args)",
};
const snippets: Record<string, string> = {
  "Set header": 'tgam.request.headers.set("X-Trace", "example");',
  "Set query parameter": 'tgam.request.params.set("limit", 10);',
  "Environment variable": 'tgam.environment?.set("region", "west");',
  "Parse response": "const data = tgam.response?.json();",
  "Test HTTP status":
    'tgam.test("Status", () => tgam.expect(tgam.response?.status).toBe(200));',
  "Assert property":
    'tgam.assert(tgam.response?.json().ok === true, "Expected ok");',
  "Transport failure":
    "if (tgam.error) {\n  console.warn(tgam.error.type);\n  return;\n}",
  "Remember ID": 'tgam.session.set("productId", tgam.response?.json().id);',
  "Multipart rows": "console.log(tgam.request.body.multipart.rows());",
  "Check ZIP signature":
    'tgam.assert(tgam.response?.hex(0, 4) === "504b0304");',
};
export function help(path: string) {
  const key = path.split(".").at(-1);
  const obj = path.slice(0, path.lastIndexOf("."));
  if (!Object.hasOwn(members, obj)) return "";
  const sig = members[obj]?.split(" ").find((s) => s.split("(")[0] === key);
  if (!sig) return "";
  const pt = options.language === "pt-BR";
  const kind =
    path.startsWith("tgam.response") || /request\.(pass|fail|retry)/.test(path)
      ? pt
        ? "Após a resposta"
        : "Post-response"
      : path.startsWith("tgam.request")
        ? pt
          ? "Alterações apenas antes do envio"
          : "Changes only in pre-request"
        : pt
          ? "Ambas as fases"
          : "Both phases";
  const desc: Record<string, string[]> = {
    setJson: ["Serialize a JSON value", "Serializa um valor JSON"],
    setRaw: [
      "Preserve source, use resolve: false for literal braces",
      "Preserva o texto, use resolve: false para chaves literais",
    ],
    json: ["Parse JSON or throw", "Interpreta JSON ou lança um erro"],
    get: ["Read an enabled value", "Lê um valor ativo"],
    set: ["Set or replace a value", "Define ou substitui um valor"],
    retry: ["Request one retry", "Solicita uma nova tentativa"],
    hex: ["Hexadecimal preview", "Prévia hexadecimal"],
    test: ["Run a named test", "Executa um teste nomeado"],
  };
  return (
    obj + "." + sig + " · " + kind + " " + (desc[key ?? ""]?.[pt ? 1 : 0] ?? "")
  );
}
export function suggestions(
  context: CompletionContext,
  vars: Variables,
  phase?: Phase,
  lang = "Text",
) {
  const left = context.state.sliceDoc(
    Math.max(0, context.pos - 8192),
    context.pos,
  );
  const token = /\{\{([^{}]*)$/.exec(left);
  const scope = phase
    ? /tgam\.(session|local|variables|environment|folder|collection|workspace)\??\.\w+\(["']([^"']*)$/.exec(
        left,
      )
    : null;
  if (token || scope) {
    const seen = new Set<string>();
    const from = context.pos - (token?.[0] ?? scope?.[2] ?? "").length;
    return {
      from,
      to:
        context.pos +
        (token && context.state.sliceDoc(context.pos, context.pos + 2) === "}}"
          ? 2
          : 0),
      options: vars
        .filter(
          (v) =>
            !v.disabled &&
            (!scope || scope[1] === "variables" || scope[1] === v.scope) &&
            !seen.has(v.key) &&
            seen.add(v.key),
        )
        .map((v) => ({
          label: token ? "{{" + v.key + "}}" : v.key,
          detail: v.label,
          type: "variable",
        })),
    };
  }
  if (!phase && ["JSON", "YAML"].includes(lang)) {
    const word = context.matchBefore(/[\w$-]*$/);
    if (!context.explicit && !word?.text) return null;
    const from = word?.from ?? context.pos;
    const before = context.state.sliceDoc(Math.max(0, from - 100), from);
    const quoted = before.endsWith('"');
    const property =
      lang === "JSON"
        ? /[{,]\s*"?$/.test(before)
        : /(?:^|\n)\s*"?$/.test(before);
    if (!property && quoted) return null;
    const names = new Set<string>();
    if (property) {
      const doc = context.state.sliceDoc(
        0,
        Math.min(64000, context.state.doc.length),
      );
      for (const m of doc.matchAll(/(?:^|[{,\n])\s*"?([\w$-]+)"?\s*:/g))
        if (m[1] && names.size < 200) names.add(m[1]);
      if (context.explicit)
        for (const k of [
          "type",
          "properties",
          "required",
          "items",
          "description",
          "format",
          "example",
          "$ref",
          "schema",
          "content",
        ])
          names.add(k);
    } else for (const value of ["true", "false", "null"]) names.add(value);
    return {
      from,
      options: [...names].map((label) => ({
        label,
        type: property ? "property" : "keyword",
        apply:
          !property || quoted
            ? label
            : lang === "JSON"
              ? JSON.stringify(label) + ": "
              : label + ": ",
      })),
    };
  }
  if (!phase && lang === "Markdown" && context.explicit) {
    return {
      from: context.pos,
      options: [
        "**bold**",
        "_italic_",
        "[label](url)",
        "- [ ] task",
        "| Name | Value |\n| --- | --- |\n| Key | Data |",
      ].map((label) => ({ label, type: "snippet" })),
    };
  }
  if (!phase) return null;
  const found = /([\w.]+)\.(\w*)$/.exec(left.replaceAll("?.", "."));
  let owner = found?.[1] ?? "";
  if (owner && !members[owner])
    for (const m of left.matchAll(
      /\b(?:const|let|var)\s+(\w+)\s*=\s*(tgam(?:\.\w+)+)/g,
    ))
      if (owner.split(".")[0] === m[1])
        owner = owner.replace(m[1] ?? "", m[2] ?? "");
  const opts: Completion[] = (
    Object.hasOwn(members, owner) ? (members[owner] ?? "") : ""
  )
    .split(" ")
    .filter(Boolean)
    .map((sig) => {
      const label = sig.split("(")[0] ?? "";
      return {
        label,
        detail: sig,
        info: help(owner + "." + label),
        type: sig.includes("(") ? "method" : "property",
      };
    });
  if (found)
    return opts.length
      ? { from: context.pos - (found[2]?.length ?? 0), options: opts }
      : null;
  const word = context.matchBefore(/\w*$/);
  if (!context.explicit && !word?.text) return null;
  return {
    from: word?.from ?? context.pos,
    options: [
      { label: "tgam" },
      { label: "console" },
      ...Object.entries(snippets)
        .filter(([, s]) =>
          phase === "pre"
            ? !/tgam\.(response|error)/.test(s)
            : !s.includes("tgam.request."),
        )
        .map(([label, s]) =>
          snippetCompletion(s, {
            label,
            type: "snippet",
            detail: phase,
            info: s,
          }),
        ),
    ],
  };
}
