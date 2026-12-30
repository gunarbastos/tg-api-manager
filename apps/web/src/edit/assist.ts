import { labelText, tr, scriptLocale, locale, type Message } from "../i18n";
import { members } from "./members";
export { members };
import {
  snippetCompletion,
  type CompletionContext,
  type Completion,
} from "@codemirror/autocomplete";
import { lineage, type Phase } from "../../../../common/api/rest";
import type { Client, Tab } from "../client";

export function variables(c: Client, t: Tab, language = locale()) {
  const result: {
    key: string;
    scope: string;
    label: string;
    id: string;
    value: string;
    disabled: boolean;
    secureId?: string;
  }[] = [];
  const tree = c.library.entries;
  const environment = c.environmentFor(t.item);
  for (const [key, v] of c.sessions.get(environment) ?? [])
    result.push({
      key,
      scope: "session",
      label: tr("Session", language),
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
      label: tr("Personal override", language),
      id: "",
      value: tr("Private", language),
      disabled: false,
    });
  const parent = t.item.parent;
  const owners =
    parent && tree.some((x) => x.id === parent)
      ? lineage(tree, parent).reverse()
      : [];
  for (const e of [
    tree.find((x) => x.id === environment),
    ...(t.item.kind === "request" ||
    t.item.kind === "folder" ||
    t.item.kind === "collection"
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
          label:
            (f.secure ? tr("Secure", language) + " · " : "") +
            labelText(e.kind, language) +
            " · " +
            e.name,
          ...(f.secure ? { secureId: f.secureId ?? "private" } : {}),
          id: e.id,
          value: e.personal
            ? tr("Private", language)
            : f.secure
              ? tr("Secure", language)
              : f.value.slice(0, 256),
          disabled: !f.enabled,
        });
  }
  const libraries = [
    t.item,
    ...owners,
    tree.find((e) => e.kind === "workspace"),
  ].flatMap((owner) =>
    (owner?.settings.libraries ?? []).map((lib) => ({
      name: lib.name,
      id: owner?.id ?? "",
      kind: owner?.kind,
      owner: owner?.name ?? "",
    })),
  );
  const effective = new Set<string>();
  for (const row of result.slice()) {
    if (
      row.disabled ||
      row.scope === "session" ||
      row.scope === "personal" ||
      effective.has(row.key)
    )
      continue;
    effective.add(row.key);
    if (row.secureId) result.push({ ...row, key: "vault:" + row.key });
  }
  return Object.assign(result, { libraries });
}
export type Variables = ReturnType<typeof variables>;
export function matchesReference(vars: Variables, name: string | undefined) {
  const id = /^vault#([0-9a-f-]{36}):/i.exec(name ?? "")?.[1];
  return vars.filter((v) =>
    id
      ? v.secureId === id && v.key.startsWith("vault:")
      : !name?.startsWith("vault?:") && v.key === name,
  );
}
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
  const language = scriptLocale();
  const kind =
    path.startsWith("tgam.response") || /request\.(pass|fail|retry)/.test(path)
      ? "Post-response"
      : path.startsWith("tgam.request")
        ? "Changes only in pre-request"
        : "Both phases";
  const desc: Record<string, Message> = {
    setJson: "Serialize a JSON value",
    setRaw: "Preserve source, use resolve: false for literal braces",
    json: "Parse JSON or throw",
    get: "Read an enabled value",
    set: "Set or replace a value",
    retry: "Request one retry",
    hex: "Hexadecimal preview",
    test: "Run a named test",
  };
  const text = desc[key ?? ""];
  return (
    obj +
    "." +
    sig +
    " · " +
    tr(kind, language) +
    (text ? " " + tr(text, language) : "")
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
  const importing = /\btgam\.library\(\s*(["'])([^"']*)$/.exec(left);
  if (importing) {
    const seen = new Set<string>();
    const options: Completion[] = [];
    for (const { name, owner } of vars.libraries) {
      if (seen.has(name)) continue;
      seen.add(name);
      const apply = JSON.stringify(name).slice(1, -1);
      options.push({
        label: name,
        detail: owner,
        type: "module",
        apply: importing[1] === "'" ? apply.replaceAll("'", "\\'") : apply,
      });
    }
    return { from: context.pos - (importing[2]?.length ?? 0), options };
  }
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
            (!scope ||
              (!v.key.startsWith("vault:") &&
                (scope[1] === "variables" || scope[1] === v.scope))) &&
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
            label: labelText(label, scriptLocale()),
            type: "snippet",
            detail: tr(
              phase === "pre" ? "Pre-request" : "Post-response",
              scriptLocale(),
            ),
            info: s,
          }),
        ),
    ],
  };
}
