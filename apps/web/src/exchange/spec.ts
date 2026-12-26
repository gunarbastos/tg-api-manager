import { attachOAuth, openApiOAuth } from "./oauth";
import { schemaFor } from "./payload";
import { validTree } from "../../../../common/api/interchange";
import { mime, example, upload } from "../../../../common/api/publication";
import {
  fragment,
  hierarchy,
  publication,
} from "../../../../common/api/publication";
import { specPayload } from "./payload";

import { field, methods } from "../../../../common/api/rest";
import { editUrl } from "../../../../common/api/prepare";
import type {
  Example,
  Publication,
  Unit,
} from "../../../../common/api/interchange";
import {
  append,
  unit,
  str,
  text,
  val,
  list,
  obj,
  json,
  type Obj,
  type Batch,
  type Options,
} from "./data";

export function infer(v: unknown): Obj {
  if (v === null) return { type: "null" };
  if (Array.isArray(v))
    return { type: "array", items: v.length ? infer(v[0]) : {} };
  if (typeof v === "object")
    return {
      type: "object",
      properties: Object.fromEntries(
        Object.entries(obj(v)).map(([k, x]) => [k, infer(x)]),
      ),
    };
  return { type: Number.isInteger(v) ? "integer" : typeof v };
}
export function openapi(
  doc: Obj,
  b: Batch,
  o: Options,
  uid: (identity?: string) => string,
) {
  const v2 = doc.swagger === "2.0";
  if (!v2 && !/^3\.[012]\.\d+$/.test(str(doc.openapi)))
    throw Error("Unsupported OpenAPI version.");
  const info = obj(doc.info),
    components = obj(doc.components),
    title = str(info.title, "API"),
    c = append(
      b,
      unit("collection", title, null, o.apiKey ? "api:" + o.apiKey : uid()),
    );
  const servers =
    v2 && doc.host
      ? [
          {
            url:
              str(list(doc.schemes)[0], "https") +
              "://" +
              str(doc.host) +
              str(doc.basePath),
          },
        ]
      : list(doc.servers);
  const server = str(obj(servers[0]).url);
  if (server && !o.serverEnvironments)
    c.settings.variables.push(field("baseUrl", server.replace(/\/$/, "")));
  const tags = list(doc.tags).map(obj);
  const schemes = obj(components.securitySchemes ?? doc.securityDefinitions);
  c.settings.book = {
    publish: {
      included: false,
      title,
      version: str(info.version, "1.0"),
      description: text(info.description),
      servers: json(servers),
      schemes: json(schemes),
      security: json(doc.security ?? []),
      tagDefinitions: json(tags),
    },
    schemas: Object.entries(obj(components.schemas)).map(([name, x]) => ({
      id: uid(),
      name,
      source: json(x),
    })),
  };
  const folders = new Map<string, Unit>();
  function folder(name: string, parent: string) {
    const key = parent + "/" + name;
    let f = folders.get(key);
    if (!f) {
      f = append(
        b,
        unit("folder", name, parent, o.apiKey ? key : uid("folder:" + key)),
      );
      folders.set(key, f);
    }
    return f.id;
  }
  for (const [path, entry] of Object.entries(obj(doc.paths))) {
    const pathItem = obj(entry),
      ops = {
        ...pathItem,
        ...obj(pathItem.additionalOperations),
        ...obj(pathItem["x-oai-additionalOperations"]),
      };
    for (const [key, raw] of Object.entries(ops)) {
      const op = obj(raw),
        method = methods.find((m) => m === key.toUpperCase());
      if (!method) {
        if (op.responses)
          b.issues.push(
            "Skipped " + key + " " + path + " · unsupported method.",
          );
        continue;
      }
      let parent = c.id;
      const names = list(op.tags).map((x) => str(x)),
        chain: string[] = [];
      if (o.group === "Tags") {
        let tag = names[0];
        while (tag) {
          if (chain.includes(tag) || chain.length >= 32)
            throw Error("Invalid tag hierarchy: " + tag);
          chain.unshift(tag);
          tag = str(tags.find((t) => t.name === tag)?.parent);
        }
      } else if (o.group === "Paths")
        chain.push(...path.split("/").filter(Boolean).slice(0, -1));
      for (const name of chain) parent = folder(name, parent);
      const id = str(op.operationId);
      const r = append(
        b,
        unit(
          "request",
          str(op.summary) || id || path,
          parent,
          o.apiKey && id
            ? c.id + "#" + id
            : uid(JSON.stringify([method, path])),
        ),
      );
      const pub: Publication = {
        included: false,
        operationId: id,
        path,
        summary: str(op.summary),
        description: text(op.description),
        tags: names.join(", "),
        deprecated: op.deprecated === true,
        params: [],
      };
      if (op.security) pub.security = json(op.security);
      if (op.servers || pathItem.servers)
        pub.servers = json(op.servers ?? pathItem.servers);
      const book = (r.settings.book = {
        publish: pub,
        examples: [] as Example[],
      });
      const d = (r.request = editUrl(r.request, "{{baseUrl}}" + path));
      d.method = method;
      const params = new Map(
        [...list(pathItem.parameters), ...list(op.parameters)]
          .map(obj)
          .map((p) => [str(p.in) + "." + str(p.name), p]),
      );
      let body = obj(op.requestBody);
      for (const p of params.values()) {
        const k = str(p.name);
        if (p.in === "body") {
          body = {
            required: p.required === true,
            content: {
              [str(list(op.consumes ?? doc.consumes)[0], "application/json")]: {
                schema: p.schema,
              },
            },
          };
          continue;
        }
        const place = p.in;
        if (!(
          place === "query" ||
          place === "header" ||
          place === "path" ||
          place === "cookie"
        )) {
          b.issues.push(path + " · review parameter " + k);
          continue;
        }
        const schema = obj(p.schema ?? { type: p.type }),
          example = p.example ?? schema.example ?? schema.default ?? p.default;
        const row = {
          ...field(k, val(example)),
          description: text(p.description),
          enabled: p.required === true || example !== undefined,
        };
        pub.params?.push({
          ...row,
          location: place,
          enabled: true,
          required: p.required === true,
          type: str(schema.type, "string"),
          schema: json(schema),
        });
        if (place === "path") {
          const f = d.paths?.find((x) => x.key === k);
          if (f) Object.assign(f, row, { unset: example === undefined });
        } else if (place === "query") d.params.push(row);
        else if (place === "header") r.settings.headers.push(row);
      }
      const content = Object.entries(obj(body.content));
      if (content.length) {
        const [type, media] = content[0] ?? ["", {}];
        const m = obj(media);
        d.mode = type.includes("json")
          ? "JSON"
          : type.includes("xml")
            ? "XML"
            : "Text";
        d.body = val(
          m.example ??
            obj(Object.values(obj(m.examples))[0]).value ??
            obj(m.schema).example,
        );
        const parsed = specPayload(type, m, d);
        if (parsed) {
          Object.assign(d, parsed);
          b.issues.push(path + " · review generated payload and select files.");
        } else if (type.startsWith("multipart/")) {
          Object.assign(book, { unsupportedBody: json(body) });
          d.body = json(body);
          b.issues.push(path + " · multipart schema preserved for review.");
        }
        if (o.media && (d.mode as string) !== "Multipart")
          r.settings.headers.push(field("Content-Type", type));
        if (content.length > 1)
          b.issues.push(
            path +
              " · using " +
              type +
              " for execution. Other media retained in documentation.",
          );
        for (const [t, x] of content) {
          const mediaEntry = obj(x);
          if (mediaEntry.example !== undefined)
            mediaEntry.examples = { default: { value: mediaEntry.example } };
          for (const [name, v] of Object.entries(obj(obj(x).examples))) {
            book.examples.push({
              id: uid(),
              name,
              description: text(obj(v).description),
              publication: "None",
              input: {
                request: { ...d, body: val(obj(v).value) },
                headers: [field("Content-Type", t)],
              },
            });
          }
          delete mediaEntry.example;
          delete mediaEntry.examples;
        }
        pub.body = json(body);
      }
      const responses = obj(op.responses);
      for (const [status, value] of Object.entries(responses)) {
        const resp = obj(value);
        if (v2 && resp.schema) {
          resp.content = {
            [str(list(op.produces ?? doc.produces)[0], "application/json")]: {
              schema: resp.schema,
            },
          };
          delete resp.schema;
        }
        for (const [t, x] of Object.entries(obj(resp.content))) {
          const m = obj(x);
          for (const [name, v] of Object.entries(
            obj(
              m.examples ??
                (m.example !== undefined
                  ? { [status]: { value: m.example } }
                  : {}),
            ),
          )) {
            if (/^\d{3}$/.test(status))
              book.examples.push({
                id: uid(),
                name,
                description: "",
                publication: "None",
                output: {
                  status: Number(status),
                  reason: text(resp.description),
                  headers: [field("Content-Type", t)],
                  body: val(obj(v).value),
                },
              });
          }
          delete m.example;
          delete m.examples;
        }
      }
      pub.responses = json(responses);
      const requirements = list(op.security ?? doc.security);
      const keys = Object.keys(obj(requirements[0])),
        scheme = obj(schemes[keys[0] ?? ""]);
      const a = r.settings.auth;
      const schemeName = keys[0] ?? "";
      const oauth =
        keys.length === 1 && requirements.length === 1
          ? openApiOAuth(
              scheme,
              obj(requirements[0])[schemeName],
              schemeName,
              v2 ? "2.0" : str(doc.openapi),
            )
          : undefined;
      if (requirements.length) {
        if (oauth) {
          const identity = json(["oauth", schemeName, oauth.scope]);
          oauth.id = o.apiKey ? c.id + "#" + identity : uid(identity);
          const first = !b.items.some((x) => x.id === oauth.id);
          attachOAuth(r, b, oauth);
          if (first)
            b.issues.push(
              oauth.name +
                " · Configure client registrations and review the flow and required scopes before sending.",
            );
        } else if (
          keys.length === 1 &&
          requirements.length === 1 &&
          (scheme.scheme === "bearer" ||
            scheme.type === "basic" ||
            scheme.scheme === "basic" ||
            (scheme.type === "apiKey" && scheme.in !== "cookie"))
        ) {
          if (scheme.type === "apiKey") {
            a.mode = "API key";
            a.query = scheme.in === "query";
            a.key = str(scheme.name);
            a.value = "{{apiKey}}";
          } else if (scheme.scheme === "bearer") {
            a.mode = "Bearer token";
            a.value = "{{accessToken}}";
          } else {
            a.mode = "Basic";
            a.key = "{{username}}";
            a.value = "{{password}}";
          }
        } else {
          a.mode = "No Auth";
          r.settings.book.unsupportedAuth = json({ requirements, scheme });
          b.issues.push(path + " · Unsupported authentication omitted.");
        }
      } else a.mode = "No Auth";
    }
  }
  if (o.serverEnvironments) {
    const names = new Set<string>();
    for (const [index, s] of servers.map(obj).entries()) {
      const url = str(s.url).replace(/\/$/, "");
      if (!url) continue;
      const label =
        str(s.description).trim().split("\n")[0]?.slice(0, 135) ||
        "Server " + String(names.size + 1);
      let name = label,
        n = 1;
      while (names.has(name.toLowerCase())) name = label + " " + String(++n);
      names.add(name.toLowerCase());
      const env = append(
        b,
        unit("environment", name, c.id, uid("server:" + String(index))),
      );
      env.settings.variables = [field("baseUrl", url)];
      if (url.includes("{"))
        b.issues.push(
          name + " · resolve server variables in baseUrl before sending.",
        );
    }
  }
}

export {
  fragment,
  hierarchy,
  publication,
} from "../../../../common/api/publication";
// Keep editor navigation metadata out of the public OpenAPI document.
export class OperationError extends Error {
  readonly id: string;
  readonly section: "General" | "Parameters";
  constructor(
    message: string,
    id: string,
    section: "General" | "Parameters" = "General",
  ) {
    super(message);
    this.id = id;
    this.section = section;
  }
}
export type PublicationReporter = (
  error: unknown,
  id: string,
  section: string,
) => void;
export function publish(
  items: Unit[],
  version: string,
  warn: (message: string, id: string) => void,
  report?: PublicationReporter,
) {
  const collections = items.filter((i) => i.kind === "collection");
  const c = collections[0];
  if (c?.settings.protocol === "SOAP")
    throw Error("Swagger UI requires a REST collection.");
  if (!c || collections.length !== 1)
    throw Error("Select exactly one published collection.");
  const root = publication(hierarchy(items, c)),
    cp = root.p;
  const paths: Obj = {},
    schemas: Obj = {},
    schemes: Obj = {};
  const operations: { id: string; method: string; path: string }[] = [];
  const included = new Set([c.id]);
  let interactive = false;
  // Export still fails fast. Inspection can collect independent operation errors.
  const owners = new WeakMap<object, string>();
  let section = "Publication";
  const add = (i: Unit) => {
    section = "Publication";
    const chain = hierarchy(items, i);
    if (
      !chain.includes(c) ||
      chain.some(
        (x) => x.kind !== "workspace" && !x.settings.book?.publish?.included,
      )
    )
      return;
    const {
      p,
      params,
      responses,
      schemes: securitySchemes,
      tags,
    } = publication(chain);
    if (
      !p.path?.startsWith("/") ||
      p.path.includes("?") ||
      p.path.includes("{{")
    )
      throw new OperationError("Set a public path on " + i.name, i.id);
    const path = (p.prefix ?? "") + p.path;
    const method = i.request.method.toLowerCase(),
      group = obj(paths[path]);
    if (method === "query" && version.startsWith("3.1"))
      throw Error(
        "QUERY requires OpenAPI 3.2.0. Change format or exclude " + i.name,
      );
    if (Object.hasOwn(group, method))
      throw new OperationError(
        "Duplicate operation: " +
          method.toUpperCase() +
          " " +
          path +
          " on " +
          i.name,
        i.id,
      );
    if (!path.startsWith("/") || path.includes("?") || path.includes("#"))
      throw new OperationError("Invalid published path " + path, i.id);
    for (const item of chain)
      if (item.kind !== "workspace") included.add(item.id);
    if (p.tryIt) interactive = true;
    section = "Security";
    const op: Obj = {
      summary: p.summary || undefined,
      description: i.settings.book?.publish?.description || undefined,
      operationId: p.operationId || undefined,
      deprecated: p.deprecated || undefined,
      tags,
      security: fragment(p.security),
      responses,
    };
    section = "Servers";
    if (p.servers !== cp.servers) op.servers = fragment(p.servers);
    op["x-tgam-try-it"] = !!p.tryIt;
    section = "Request body";
    const body = obj(fragment(p.body));
    if (i.request.mode === "Binary" || i.request.mode === "Multipart") {
      if (!body.content) Object.assign(body, schemaFor(i.request, version));
      const { simple, enabled } = upload(i.request);
      if (!simple || p.body) {
        op["x-tgam-try-it"] = false;
      } else {
        op["x-tgam-files"] =
          i.request.mode === "Binary"
            ? [""]
            : enabled.filter((r) => r.kind === "File").map((r) => r.key);
        op["x-tgam-payload"] = i.request.mode;
        if (p.tryIt)
          warn(
            i.name +
              " · Try it out needs fresh file selections. The embedded preview accepts up to 1 MiB.",
            i.id,
          );
      }
    }
    section = "Parameters";
    const parameters: Obj[] = params
      .filter(
        (f) =>
          !["accept", "authorization", "content-type"].includes(
            f.key.toLowerCase(),
          ) || f.location !== "header",
      )
      .map((f) => ({
        name: f.key,
        in: f.location,
        required: f.required || f.location === "path",
        description: f.description,
        schema: fragment(f.schema) ?? { type: f.type },
        ...(f.type === "array" && f.location === "query"
          ? { style: "form", explode: true }
          : {}),
      }));
    for (const m of path.matchAll(/\{([^{}]+)\}/g))
      if (!params.some((f) => f.location === "path" && f.key === m[1]))
        if (!parameters.some((f) => f.name === m[1] && f.in === "path"))
          parameters.push({
            name: m[1],
            in: "path",
            required: true,
            schema: { type: "string" },
          });
    op.parameters = parameters;
    section = "Examples";
    for (const e of i.settings.book?.examples ?? []) {
      const input = e.publicInput ?? e.input,
        output = e.publicOutput ?? e.output;
      if (input && ["Full", "Request Only"].includes(e.publication)) {
        if (!input.request.payload)
          example(body, mime(input.headers), e.name, input.request.body);
      }
      if (output && ["Full", "Response Only"].includes(e.publication)) {
        const r = obj(
          responses[output.status] ?? {
            description: output.reason || "Example response",
          },
        );
        if (output.bytes !== undefined) {
          r["x-tgam-sample"] = { bytes: output.bytes, hex: output.hex ?? "" };
        } else example(r, mime(output.headers), e.name, output.body);
        responses[output.status] = r;
      }
    }
    if (Object.keys(body).length) op.requestBody = body;
    if (!Object.keys(responses).length)
      responses.default = { description: "Response" };
    section = "Schemas";
    for (const a of chain)
      for (const model of a.settings.book?.schemas ?? []) {
        if (Object.hasOwn(Object.prototype, model.name))
          throw Error("Invalid model name.");
        schemas[model.name] = fragment(model.source);
      }
    if (
      version.startsWith("3.1") &&
      Object.values(securitySchemes).some(
        (s) => obj(obj(s).flows).deviceAuthorization,
      )
    )
      throw new OperationError(
        "Device authorization requires OpenAPI 3.2.0.",
        i.id,
      );
    Object.assign(schemes, securitySchemes);
    operations.push({ id: i.id, method, path });
    owners.set(op, i.id);
    group[method] = op;
    paths[path] = group;
  };
  let failed = false;
  for (const item of items) {
    if (item.kind !== "request") continue;
    try {
      add(item);
    } catch (error) {
      if (!report) throw error;
      failed = true;
      report(error, item.id, section);
    }
  }
  if (!failed && !Object.keys(paths).length)
    throw Error(
      "Enable publication on the collection, folders and requests first.",
    );
  const doc: Obj = {
    openapi: version,
    info: {
      title: cp.title || c.name,
      version: cp.version || "1.0",
      description: cp.description ?? "",
    },
    servers: fragment(cp.servers),
    paths,
    tags: fragment(cp.tagDefinitions),
    components: { schemas: {}, securitySchemes: schemes },
  };
  const publicSchemas = obj(obj(doc.components).schemas);
  function refs(v: unknown, owner: string) {
    if (!v || typeof v !== "object") return;
    owner = owners.get(v) ?? owner;
    const ref = str(obj(v).$ref);
    if (ref) {
      if (!ref.startsWith("#/components/schemas/")) {
        const error = Error(
          "Resolve external reference before publication: " + ref,
        );
        if (!report) throw error;
        report(error, owner, "Schemas");
        return;
      }
      const key = ref.slice(21);
      if (!Object.hasOwn(publicSchemas, key)) {
        // A missing local model affects that model only. Keep its reference and
        // surface the problem through the shared diagnostics.
        if (!Object.hasOwn(schemas, key)) return;
        publicSchemas[key] = schemas[key];
        refs(schemas[key], owner);
      }
    }
    for (const value of Object.values(v)) refs(value, owner);
  }
  refs(doc, c.id);
  if (!validTree(doc))
    throw Error("Publication is too large or contains unsafe keys.");

  return { doc, interactive, included, operations, owners };
}
