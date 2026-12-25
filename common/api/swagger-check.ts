import { equal, type Unit } from "./interchange.js";
import {
  fragment,
  upload,
  mime,
  example,
  obj,
  publication,
  publicPath,
  type Obj,
} from "./publication.js";
import { dialect31, dialect32 } from "./validators.js";
import { guidance } from "./diagnostic-text.js";

type Code = keyof typeof guidance;
export type Severity = "error" | "warning" | "suggestion";
export interface Diagnostic {
  key: string;
  code: string;
  severity: Severity;
  id: string;
  affected: string[];
  section: string;
  field: string;
  message: string;
  action: string;
  consistency: boolean;
}
const record = (x: unknown): x is Obj =>
  !!x && typeof x === "object" && !Array.isArray(x);
const text = (x: unknown): x is string => typeof x === "string" && !!x.trim();
const status = /^(?:[1-5](?:\d\d|XX)|default)$/;
function validScheme(x: Obj) {
  switch (x.type) {
    case "apiKey":
      return (
        text(x.name) && ["header", "query", "cookie"].some((k) => x.in === k)
      );
    case "http":
      return text(x.scheme) && !/[\s:/]/.test(x.scheme);
    case "mutualTLS":
      return true;
    case "openIdConnect":
      return text(x.openIdConnectUrl);
    case "oauth2": {
      const flows = Object.entries(obj(x.flows)).filter(
        ([name]) => !name.startsWith("x-"),
      );
      return (
        !!flows.length &&
        flows.every(([name, value]) => {
          const f = obj(value);
          return (
            record(f.scopes) &&
            Object.values(f.scopes).every((s) => typeof s === "string") &&
            [
              "implicit",
              "password",
              "clientCredentials",
              "authorizationCode",
              "deviceAuthorization",
            ].includes(name) &&
            (name === "implicit" || text(f.tokenUrl)) &&
            (!["implicit", "authorizationCode"].includes(name) ||
              text(f.authorizationUrl)) &&
            (name !== "deviceAuthorization" || text(f.deviceAuthorizationUrl))
          );
        })
      );
    }
    default:
      return false;
  }
}
// Stable across unrelated edits, locale changes and ordering of the affected requests.
// The key identifies a finding, never a permission or a credential.
function identity(parts: string[]) {
  let a = 2166136261,
    b = 5381;
  for (const c of JSON.stringify(parts)) {
    const n = c.charCodeAt(0);
    a = Math.imul(a ^ n, 16777619);
    b = Math.imul(b, 33) ^ n;
  }
  return (
    (a >>> 0).toString(16).padStart(8, "0") +
    (b >>> 0).toString(16).padStart(8, "0")
  );
}
export function diagnose(items: Unit[], root: string, version = "3.2.0") {
  const found = new Map<string, Diagnostic>(),
    byId = new Map(items.map((i) => [i.id, i]));
  const paths = new Map<string, string>(),
    components = new Map<string, { id: string; value: unknown }>();
  const validate = version.startsWith("3.1") ? dialect31 : dialect32;
  const operationIds = new Set<string>();
  const ws = items.find((i) => i.kind === "workspace");
  let count = 0;
  function emit(
    code: Code,
    severity: Severity,
    id: string,
    section: string,
    field: string,
    target: string,
    detail = "",
  ) {
    const key = identity([root, id, code, field, detail]);
    const prior = found.get(key);
    if (prior) {
      if (!prior.affected.includes(target)) prior.affected.push(target);
      return;
    }
    const message = guidance[code];
    found.set(key, {
      key,
      code,
      severity,
      id,
      affected: [target],
      section,
      field,
      message,
      action: message.slice(message.indexOf(". ") + 2),
      consistency: code.endsWith("_mismatch"),
    });
  }
  for (const unit of items) {
    if (unit.kind !== "request" || !unit.settings.book?.publish?.included)
      continue;
    const chain: Unit[] = [unit],
      seen = new Set([unit.id]);
    let parent = unit.parent;
    while (parent && !seen.has(parent)) {
      const u = byId.get(parent);
      if (!u) break;
      chain.unshift(u);
      seen.add(parent);
      parent = u.parent;
    }
    if (chain[0]?.id !== root) continue;
    const id = unit.id,
      request = unit.request;
    const blocked = chain.find((i) => !i.settings.book?.publish?.included);
    if (blocked) {
      emit(
        "excluded_ancestor",
        "warning",
        blocked.id,
        "General",
        "included",
        id,
      );
      continue;
    }
    count++;

    if (ws) chain.unshift(ws);
    const origins = new Map<string, string>();
    function warn(
      code: Code,
      section: string,
      field: string,
      owner = id,
      detail = "",
    ) {
      emit(code, "warning", owner, section, field, id, detail);
    }
    function read(
      raw: string | undefined,
      owner: string,
      section: string,
      field: string,
    ) {
      try {
        return fragment(raw);
      } catch {
        emit("invalid_json", "error", owner, section, field, id);
        return undefined;
      }
    }
    const models = new Map<string, { owner: string; value: unknown }>();
    const cleaned = chain.map((u) => {
      const q = { ...u.settings.book?.publish };
      for (const [prop, section] of [
        ["schemes", "Security schemes"],
        ["responses", "Responses"],
      ] as const) {
        if (!q[prop]) continue;
        const v = read(q[prop], u.id, section, prop);
        if (!record(v)) {
          if (v !== undefined)
            warn(
              prop === "schemes" ? "invalid_scheme" : "invalid_response",
              section,
              prop,
              u.id,
            );
          Reflect.deleteProperty(q, prop);
        }
      }
      for (const m of u.settings.book?.schemas ?? []) {
        const value = read(m.source, u.id, "Schemas", m.name);
        models.set(m.name, { owner: u.id, value });
      }
      return { ...u, settings: { ...u.settings, book: { publish: q } } };
    });
    const { p, schemes, params, responses } = publication(cleaned, origins);
    const owner = (field: string) => origins.get(field) ?? id;
    if (p.operationId) {
      if (operationIds.has(p.operationId))
        warn("duplicate_operation_id", "General", "operationId");
      operationIds.add(p.operationId);
    }
    if (
      p.tryIt &&
      (request.mode === "Multipart" || request.mode === "Binary") &&
      (p.body || !upload(request).simple)
    )
      warn("try_disabled", "Request body", "body");
    if (count === 1) {
      const tags = read(
        byId.get(root)?.settings.book?.publish?.tagDefinitions,
        root,
        "General",
        "tagDefinitions",
      );
      if (
        tags !== undefined &&
        (!Array.isArray(tags) ||
          tags.some((t) => !text(obj(t).name)) ||
          new Set(tags.map((t) => obj(t).name)).size !== tags.length)
      )
        warn("invalid_tags", "General", "tagDefinitions", root);
    }
    const path = (p.prefix ?? "") + (p.path ?? "");
    if (
      !p.path?.startsWith("/") ||
      !path.startsWith("/") ||
      /[?#\s]|[{}]/.test(path.replace(/\{[^{}\/\s]+\}/g, ""))
    )
      emit("invalid_path", "error", owner("path"), "General", "path", id);
    else {
      const route = request.method + " " + path.replace(/\{[^{}\/]+\}/g, "{}");
      const other = paths.get(route);
      if (other) {
        emit(
          "duplicate_operation",
          "error",
          other,
          "General",
          "path",
          other,
          route,
        );
        emit(
          "duplicate_operation",
          "error",
          other,
          "General",
          "path",
          id,
          route,
        );
      } else paths.set(route, id);
    }
    if (request.method === "QUERY" && validate === dialect31)
      emit("unsupported_method", "error", id, "General", "method", id);
    for (const m of path.matchAll(/\{([^{}\/]+)\}/g))
      if (!params.some((f) => f.location === "path" && f.key === m[1]))
        warn("missing_path_parameter", "Parameters", "path." + String(m[1]));
    function component(
      name: string,
      value: unknown,
      source: string,
      section: string,
    ) {
      const k = section + ":" + name,
        old = components.get(k);
      if (old && !equal(old.value, value))
        warn("component_conflict", section, name, source, old.id);
      components.set(k, { id: source, value });
    }
    function checkSchema(
      v: unknown,
      source: string,
      section: string,
      field: string,
    ) {
      const schema = obj(v);
      for (const [low, high] of [
        ["minimum", "maximum"],
        ["minLength", "maxLength"],
        ["minItems", "maxItems"],
        ["minProperties", "maxProperties"],
        ["minContains", "maxContains"],
        ["exclusiveMinimum", "exclusiveMaximum"],
      ] as const) {
        const a = schema[low],
          b = schema[high];
        if (
          typeof a === "number" &&
          typeof b === "number" &&
          (a > b || (a === b && low === "exclusiveMinimum"))
        )
          warn("schema_bounds", section, field + "/" + low, source);
      }
      if (!validate(v)) {
        const error = validate.errors?.[0];
        warn(
          "invalid_schema",
          section,
          field + (error?.instancePath ?? ""),
          source,
          error?.keyword,
        );
      }
    }
    for (const [name, { owner: source, value }] of models) {
      component(name, value, source, "Schemas");
      if (value !== undefined) checkSchema(value, source, "Schemas", name);
    }
    const visited = new Set<string>();
    function refs(
      value: unknown,
      source: string,
      section: string,
      field: string,
    ) {
      if (!value || typeof value !== "object") return;
      for (const [k, v] of Object.entries(value)) {
        if (k === "$ref") {
          if (!text(v)) warn("missing_schema", section, field, source);
          else if (!v.startsWith("#/components/schemas/"))
            emit("external_reference", "error", source, section, field, id);
          else {
            const name = v.slice(21),
              model = models.get(name);
            if (model?.value === undefined)
              warn("missing_schema", section, field, source, name);
            else if (!visited.has(name)) {
              visited.add(name);
              refs(model.value, model.owner, "Schemas", name);
            }
          }
        } else if (
          !["example", "examples", "const", "default", "enum"].includes(k)
        )
          refs(v, source, section, field + "/" + k);
      }
    }
    for (const f of params) {
      const k =
          f.location +
          ":" +
          (f.location === "header" ? f.key.toLowerCase() : f.key),
        source = owner("parameter:" + k);
      const v = read(f.schema, source, "Parameters", k) ?? { type: f.type };
      checkSchema(v, source, "Parameters", k);
      refs(v, source, "Parameters", k);
      if (
        !f.key.trim() ||
        !["path", "query", "cookie", "header"].includes(f.location) ||
        (f.location === "path" && !path.includes("{" + f.key + "}")) ||
        (f.location === "header" &&
          /^(accept|content-type|authorization)$/i.test(f.key)) ||
        (obj(v).type === "object" &&
          ["query", "cookie"].includes(f.location)) ||
        ["array", "object"].includes(String(obj(obj(v).items).type))
      )
        warn("invalid_parameter", "Parameters", k, source);
    }
    for (const [name, v] of Object.entries(schemes)) {
      const source = owner("scheme:" + name);
      if (!validScheme(obj(v)))
        warn("invalid_scheme", "Security schemes", name, source);
      if (validate === dialect31 && obj(obj(v).flows).deviceAuthorization)
        warn("version_feature", "Security schemes", name, source);
      component(name, v, source, "Security schemes");
    }
    const security = read(
      p.security,
      owner("security"),
      "Security",
      "security",
    );
    if (security !== undefined) {
      const source = owner("security");
      if (!Array.isArray(security) || security.some((s) => !record(s)))
        warn("invalid_security", "Security", "security", source);
      if (Array.isArray(security))
        for (const s of security)
          for (const [name, scopes] of Object.entries(obj(s))) {
            if (!Object.hasOwn(schemes, name))
              warn("missing_scheme", "Security", name, source);
            if (!Array.isArray(scopes) || !scopes.every(text))
              warn("invalid_security", "Security", name, source);
          }
    }
    const servers = read(p.servers, owner("servers"), "Servers", "servers");
    if (
      servers !== undefined &&
      (!Array.isArray(servers) ||
        servers.some((row) => {
          const server = obj(row);
          return (
            !text(server.url) ||
            /\s/.test(server.url) ||
            [...server.url.matchAll(/\{([^{}]+)\}/g)].some((m) => {
              const variable = obj(obj(server.variables)[m[1] ?? ""]);
              return (
                typeof variable.default !== "string" ||
                (Array.isArray(variable.enum) &&
                  !variable.enum.includes(variable.default))
              );
            })
          );
        }))
    )
      warn("invalid_server", "Servers", "servers", owner("servers"));
    function content(
      v: unknown,
      source: string,
      section: string,
      field: string,
    ) {
      for (const [type, m] of Object.entries(obj(v))) {
        const key = field + "/" + type;
        if (
          !/^[^\s/]+\/[^\s/;]+(?:\s*;.+)?$/.test(type) ||
          !record(m) ||
          ("example" in m && "examples" in m)
        )
          warn("invalid_media", section, key, source);
        if (obj(m).schema !== undefined)
          checkSchema(obj(m).schema, source, section, key + "/schema");
        if (
          validate === dialect31 &&
          ["prefixEncoding", "itemEncoding", "itemSchema"].some(
            (k) => k in obj(m),
          )
        )
          warn("version_feature", section, key, source);
      }
    }
    const body = read(p.body, owner("body"), "Request body", "body");
    if (body !== undefined) {
      const b = obj(body),
        source = owner("body");
      if (
        !b.$ref &&
        (!Object.keys(obj(b.content)).length ||
          (b.required !== undefined && typeof b.required !== "boolean"))
      )
        warn("invalid_body", "Request body", "body", source);
      content(b.content, source, "Request body", "body");
      refs(body, source, "Request body", "body");
    }
    for (const [key, v] of Object.entries(responses)) {
      const source = owner("response:" + key),
        r = obj(v);
      if (key.startsWith("x-")) continue;
      if (!status.test(key)) warn("invalid_status", "Responses", key, source);
      if (
        !r.$ref &&
        (!text(r.description) ||
          (r.content !== undefined && !record(r.content)))
      )
        warn("invalid_response", "Responses", key, source);
      content(r.content, source, "Responses", key);
      refs(r, source, "Responses", key);
    }
    function suggest(code: Code, section: string, field: string, detail = "") {
      emit(code, "suggestion", id, section, field, id, detail);
    }
    const examples = unit.settings.book.examples ?? [];
    if (
      !Object.keys(responses).length &&
      !examples.some(
        (e) =>
          (e.publicOutput ?? e.output) &&
          ["Full", "Response Only"].includes(e.publication),
      )
    )
      suggest("fallback_response", "Responses", "responses");
    if (!p.summary && !p.description)
      suggest("missing_description", "General", "summary");
    if (!examples.length) suggest("missing_example", "Examples", "examples");
    const expected = publicPath(request.base, p.prefix ?? "");
    if (p.path && expected && expected !== p.path)
      suggest(
        "path_mismatch",
        "General",
        "path",
        JSON.stringify([expected, p.path]),
      );
    const query = params
      .filter((f) => f.location === "query")
      .map((f) => f.key)
      .sort();
    const actual = [
      ...new Set(
        request.params.filter((f) => f.enabled && f.key).map((f) => f.key),
      ),
    ].sort();
    if (!equal(query, actual))
      suggest(
        "query_mismatch",
        "Parameters",
        "query",
        JSON.stringify([query, actual]),
      );
    if (!body && request.mode === "JSON" && request.body.trim())
      suggest("body_mismatch", "Request body", "body");
    if (
      unit.settings.auth.mode !== "No Auth" &&
      unit.settings.auth.mode !== "Inherit" &&
      (!Array.isArray(security) || !security.length)
    )
      suggest("auth_mismatch", "Security", "security");
    const exampleBodies = obj(body);
    for (const e of examples) {
      const input = e.publicInput ?? e.input,
        output = e.publicOutput ?? e.output;
      try {
        if (input && ["Full", "Request Only"].includes(e.publication)) {
          if (input.request.payload) warn("payload_omitted", "Examples", e.id);
          else
            example(
              exampleBodies,
              mime(input.headers),
              e.name,
              input.request.body,
            );
        }
        if (
          output &&
          output.bytes === undefined &&
          ["Full", "Response Only"].includes(e.publication)
        ) {
          const response = obj(responses[output.status]);
          example(response, mime(output.headers), e.name, output.body);
          responses[output.status] = response;
        }
      } catch {
        emit("invalid_example", "error", id, "Examples", e.id, id);
      }
      const status = (e.publicOutput ?? e.output)?.status;
      if (
        status &&
        !responses[status] &&
        !responses[String(Math.floor(status / 100)) + "XX"] &&
        !responses.default &&
        Object.keys(responses).length
      )
        suggest("example_mismatch", "Responses", String(status));
    }
  }
  if (!count)
    emit("no_operations", "error", root, "Operations", "included", root);
  const rank = { error: 0, warning: 1, suggestion: 2 };
  return [...found.values()].sort(
    (a, b) => rank[a.severity] - rank[b.severity],
  );
}
