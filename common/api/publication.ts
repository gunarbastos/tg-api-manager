import type { Definition, Field } from "./rest.js";
import {
  validTree,
  type Unit,
  type Parameter,
  type Publication,
} from "./interchange.js";
export type Obj = Record<string, unknown>;
export const obj = (v: unknown): Obj =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {};
export function publicPath(base: string, prefix: string) {
  // Work from the template, never resolve a selected environment or credentials.
  let path = (base.split(/[?#]/)[0] ?? "")
    .trim()
    .replace(/^(?:https?:)?\/\/[^/]+/i, "")
    .replace(/^\{\{[^{}]+\}\}(?=\/|$)/, "")
    .replace(/\/:([\w.-]+)(?=\/|$)/g, "/{$1}")
    .replace(/\{\{([^{}\/]+)\}\}/g, "{$1}");
  if (!path && base.trim()) path = "/";
  if (prefix && path.startsWith(prefix + "/")) path = path.slice(prefix.length);
  return path.startsWith("/") ? path : "";
}
export function fragment(v: string | undefined): unknown {
  if (!v?.trim()) return undefined;
  const value: unknown = JSON.parse(v);
  if (!validTree(value))
    throw Error("Unsupported key or excessive depth in documentation.");
  return value;
}
export function hierarchy(items: Unit[], u: Unit) {
  const chain = [u],
    ws = items.find((i) => i.kind === "workspace");
  let p = u.parent;
  while (p) {
    const row = items.find((i) => i.id === p);
    if (!row) break;
    if (chain.includes(row)) throw Error("Folder cycle");
    chain.unshift(row);
    p = row.parent;
  }
  if (ws && ws !== u) chain.unshift(ws);
  return chain;
}
// Keep provenance alongside the same merge that determines the exported values.
export function publication(chain: Unit[], origins?: Map<string, string>) {
  const p: Publication = {},
    params = new Map<string, Parameter>(),
    responses: Obj = {},
    schemes: Obj = {},
    tags = new Set<string>();
  for (const i of chain) {
    const q = i.settings.book?.publish ?? {};
    Object.assign(p, q);
    if (origins)
      for (const key of Object.keys(q))
        if (!["params", "responses", "schemes", "tags"].includes(key))
          origins.set(key, i.id);
    for (const tag of q.tags?.split(",") ?? [])
      if (tag.trim()) {
        if (!tags.has(tag.trim())) origins?.set("tag:" + tag.trim(), i.id);
        tags.add(tag.trim());
      }
    for (const f of q.params ?? []) {
      const k =
        f.location +
        ":" +
        (f.location === "header" ? f.key.toLowerCase() : f.key);
      origins?.set("parameter:" + k, i.id);
      if (f.enabled) params.set(k, f);
      else params.delete(k);
    }
    for (const [k, x] of Object.entries(obj(fragment(q.responses)))) {
      origins?.set("response:" + k, i.id);
      if (x === null) Reflect.deleteProperty(responses, k);
      else responses[k] = x;
    }
    const securitySchemes = obj(fragment(q.schemes));
    if (origins)
      for (const key of Object.keys(securitySchemes))
        origins.set("scheme:" + key, i.id);
    Object.assign(schemes, securitySchemes);
  }
  return {
    p,
    params: [...params.values()],
    responses,
    schemes,
    tags: [...tags],
  };
}

export function mime(headers: Field[]) {
  return (
    headers
      .find((x) => x.enabled && x.key.toLowerCase() === "content-type")
      ?.value.split(";")[0] ?? "text/plain"
  );
}
export function example(target: Obj, type: string, name: string, body: string) {
  const content = obj(target.content),
    m = obj(content[type]),
    examples = obj(m.examples);
  if ([type, name].some((k) => Object.hasOwn(Object.prototype, k)))
    throw Error("Invalid example or media name.");
  if (Object.hasOwn(examples, name))
    throw Error("Duplicate published example: " + name);
  if (type.toLowerCase().includes("json")) {
    const value = fragment(body);
    const tokens = (s: string) =>
      s.match(/"(?:[^"\\]|\\.)*"|[^\s"]/g)?.join("");
    if (value === undefined || tokens(body) !== tokens(JSON.stringify(value)))
      throw Error(
        "JSON example cannot round-trip exactly. Review duplicate keys, number spelling and escapes in " +
          name,
      );
    examples[name] = { value };
  } else examples[name] = { value: body };
  delete m.example;
  m.examples = examples;
  content[type] = m;
  target.content = content;
}
export function upload(request: Definition) {
  const method = request.method.toLowerCase();
  const cfg = request.payload;
  const enabled = cfg?.parts.filter((r) => r.enabled) ?? [];
  const simple =
    cfg &&
    !cfg.custom &&
    cfg.content === "Automatic" &&
    ["post", "patch", "put"].includes(method) &&
    (request.mode === "Binary"
      ? cfg.source === "File"
      : enabled.length > 0 &&
        new Set(enabled.map((r) => r.key)).size === enabled.length &&
        enabled.every(
          (r) =>
            r.key &&
            !r.override &&
            !r.headers.length &&
            r.media === "Automatic" &&
            r.filename === (r.kind === "File" ? "Selected" : "Omit"),
        ));
  return { simple, enabled };
}
