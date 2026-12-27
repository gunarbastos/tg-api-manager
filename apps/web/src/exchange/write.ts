import {
  vendorScripts,
  type ScriptOptions,
  type ScriptPreview,
} from "./vendorScripts";
import { typedRequest, typedAuth } from "./requestly";
import { portableReferences } from "./vault";
import { writeOAuth, scrubLegacyOAuth } from "./oauth";
import {
  diagnose,
  type Diagnostic,
} from "../../../../common/api/swagger-check";
import { pictures, forPreview, embeddedImages } from "./assets";
import { jsonComments, activeJson } from "../../../../common/api/json";
import type { Picture } from "../../../../common/api/images";
import { external } from "./payload";
import { strToU8, zipSync } from "fflate";
import { stringify } from "yaml";
import { invoke } from "@tauri-apps/api/core";
import { desktop, platform } from "../platform";
import { pack } from "../../../../common/api/merge";
import {
  effective,
  soapHeaders,
  urlText,
} from "../../../../common/api/prepare";
import {
  field,
  type Definition,
  type Field,
  type Settings,
  signed,
} from "../../../../common/api/rest";
import type { Snapshot, Unit } from "../../../../common/api/interchange";
import { hierarchy, publish, type PublicationReporter } from "./spec";
import { json, type Obj } from "./data";

import { publishWsdl } from "../../../../common/api/wsdl-publication";
import { formats, nativeFormat } from "../../../../common/api/preferences";
export { formats, nativeFormat };
export type Format = (typeof formats)[number];
export interface ExportOptions extends ScriptOptions {
  secure?: boolean;
  overrides?: boolean;
  format: Format;
  yaml: boolean;
  strategy: string;
  registration: string;
  omit: string[];

  comments?: "Source" | "Effective";
  assetZip?: boolean;
}
export const initial: ExportOptions = {
  format: nativeFormat,
  yaml: false,
  strategy: "Preserve hierarchy",
  registration: "",
  omit: [],
  translate: false,
};
// Ancestors and referenced registrations travel with a native branch. Use
// the same dependency set in the selection tree and in the serialized file.
export function requiredItems(
  items: Unit[],
  selected: Set<string>,
  opts: ExportOptions,
) {
  const required = new Set<string>();
  const byId = new Map(items.map((item) => [item.id, item]));
  const workspace = items.find((item) => item.kind === "workspace");
  for (const id of selected) {
    let item = byId.get(id);
    if (!item) continue;
    if (workspace && item !== workspace) required.add(workspace.id);
    const chain = new Set([item.id]);
    while (item.parent) {
      const parent = byId.get(item.parent);
      if (!parent) break;
      if (chain.has(parent.id)) throw Error("Folder cycle");
      if (required.has(parent.id)) break;
      chain.add(parent.id);
      required.add(parent.id);
      item = parent;
    }
  }
  if (!opts.omit.includes("OAuth")) {
    for (const item of items) {
      if (
        (required.has(item.id) || selected.has(item.id)) &&
        item.settings.auth.mode === "OAuth 2.0"
      )
        required.add(item.settings.auth.key);
    }
  }
  return required;
}

export function selectItems(
  s: Snapshot,
  selected: Set<string>,
  opts: ExportOptions,
  warn: (message: string, id: string) => void,
) {
  const inc = new Set([...selected, ...requiredItems(s.items, selected, opts)]);
  if (opts.omit.includes("OAuth")) {
    for (const item of s.items) if (item.kind === "oauth") inc.delete(item.id);
  }
  const data = s.items
    .filter((i) => inc.has(i.id))
    .map((u) => {
      const clean = portableReferences(
        u,
        false,
        !!opts.secure && (!!s.owner || !!u.personal),
      );
      if (!opts.secure || !s.owner)
        for (const ex of clean.settings.book?.examples ?? [])
          if (ex.protectedOutput) {
            delete ex.output;
            delete ex.publicOutput;
          }
      if (
        opts.format !== nativeFormat &&
        opts.overrides &&
        u.kind === "environment"
      ) {
        for (const override of [...(s.overrides ?? [])].sort(
          (a, b) => Number(!!a.environment) - Number(!!b.environment),
        )) {
          if (override.environment && override.environment !== u.id) continue;
          const row = clean.settings.variables.find(
            (v) => v.key === override.key,
          );
          if (row) row.value = override.value;
          else if (override.environment)
            clean.settings.variables.push({
              key: override.key,
              value: override.value,
              secure: true,
              enabled: true,
              description: "",
            });
        }
      }
      return clean;
    });
  const beforeFlatten =
    opts.strategy === "Flatten" ? structuredClone(data) : data;
  for (const u of data) {
    const settings = u.settings,
      b = settings.book;
    scrubLegacyOAuth(u);
    if (
      opts.strategy === "Flatten" &&
      ["collection", "folder"].includes(u.kind)
    ) {
      settings.headers = [];
      settings.auth = { mode: "No Auth", key: "", value: "", query: false };
    }
    if (opts.strategy === "Flatten" && u.kind === "request") {
      const chain = hierarchy(beforeFlatten, u),
        e = effective(
          chain.map((x) => ({
            ...x,
            kind: x.kind === "oauth" ? ("environment" as const) : x.kind,
          })),
        );
      settings.headers = [
        ...e.headers.map((h) => h.row),
        ...settings.headers.filter((h) => !h.enabled),
      ];
      if (e.auth) settings.auth = e.auth.config;
      const policy = chain.findLast((i) => i.settings.messageSecurity)?.settings
        .messageSecurity;
      if (policy && u.request.mode === "SOAP")
        settings.messageSecurity = policy;
    }
    if (u.kind === "environment" && u.parent && opts.format !== nativeFormat)
      warn(
        u.name +
          (opts.format.endsWith("Environment")
            ? " · Environment scope omitted. Use TGAM Native JSON to preserve ownership."
            : " · A scoped environment was omitted. Use TGAM Native JSON to preserve ownership."),
        u.id,
      );
    if (u.parent && !inc.has(u.parent)) {
      u.parent = null;
      warn(u.name + " · Parent omitted.", u.id);
    }
    if (opts.omit.includes("Variables")) settings.variables = [];
    if (opts.omit.includes("Scripts")) {
      delete settings.scripts;
      delete settings.libraries;
      delete settings.datasets;
    } else if (settings.libraries?.length && opts.format !== nativeFormat) {
      warn(u.name + " · Script libraries require TGAM Native JSON.", u.id);
    }
    if (settings.datasets?.length && opts.format !== nativeFormat)
      warn(u.name + " · Datasets require TGAM Native JSON.", u.id);
    if (opts.omit.includes("OAuth") && settings.auth.mode === "OAuth 2.0") {
      settings.auth = { mode: "No Auth", key: "", value: "", query: false };
      (settings.book ??= {}).unsupportedAuth = "OAuth configuration omitted";
    }
    if (opts.format !== nativeFormat) {
      const publishing =
        opts.format.startsWith("WSDL") ||
        opts.format.startsWith("OpenAPI") ||
        opts.format === "Swagger UI ZIP";
      const requests = (b?.examples ?? []).flatMap((e) =>
        publishing &&
        e.publication !== "Full" &&
        e.publication !== "Request Only"
          ? []
          : [(publishing ? (e.publicInput ?? e.input) : e.input)?.request],
      );
      if (!publishing) requests.push(u.request);
      for (const d of requests) {
        if (!d || d.mode !== "JSON") continue;
        if (d.stripComments || jsonComments(d.body).ranges.length) {
          if (opts.comments === "Effective" && d.stripComments) {
            d.body = activeJson(d.body);
            warn(u.name + " · JSON comments removed from export.", u.id);
          } else warn(u.name + " · JSON comments retained.", u.id);
        }
      }
    }
    if (b) {
      if (opts.omit.includes("Examples")) delete b.examples;
      if (opts.omit.includes("Scripts")) delete b.foreign;
      if (opts.omit.includes("Schemas")) delete b.schemas;
      if (opts.omit.includes("Internal docs")) delete b.docs;
      if (opts.omit.includes("Publication")) {
        delete b.publish;
        delete b.wsdl;
        for (const e of b.examples ?? []) {
          e.publication = "None";
          delete e.publicInput;
          delete e.publicOutput;
        }
      }
      if (
        b.assets &&
        (opts.omit.includes("Internal docs") ||
          opts.omit.includes("Publication"))
      ) {
        const remaining = json({
          ...u,
          settings: { ...u.settings, book: { ...b, assets: undefined } },
        });
        b.assets = Object.fromEntries(
          Object.entries(b.assets).filter(([path]) => remaining.includes(path)),
        );
      }
    }
  }
  return data;
}
function mapped(fields: Field[], rq: boolean) {
  return fields.map((f, id) => ({
    key: f.key,
    value: f.bare ? null : f.value,
    description: f.description,
    ...(rq ? { id, isEnabled: f.enabled } : { disabled: !f.enabled }),
  }));
}
function req(d: Definition, headers: Field[], rq: boolean, media = "") {
  const special = external(d, rq);
  if (d.mode === "SOAP") {
    const automatic = soapHeaders(d, (key) =>
      headers.some((h) => h.enabled && h.key.toLowerCase() === key),
    );
    headers = [
      ...headers,
      ...automatic.map(([key, value]) => field(key, value)),
    ];
  }
  const raw = urlText(d),
    query = mapped(d.params, rq),
    header = mapped(
      headers.filter((h) => !h.suppress),
      rq,
    ),
    form = mapped(d.form, rq);
  const language = ["GraphQL", "JSON"].includes(d.mode)
    ? "json"
    : d.mode === "XML" || d.mode === "SOAP"
      ? "xml"
      : "text";
  if (rq)
    return {
      method: d.method,
      url: raw,
      queryParams: query,
      ...(d.paths?.length ? { pathVariables: mapped(d.paths, true) } : {}),
      headers: header,
      body:
        special ??
        (d.mode === "None" ? null : d.mode === "Form" ? form : d.body),
      contentType:
        (d.mode === "Multipart" ? "multipart/form-data" : "") ||
        headers.find((h) => h.enabled && h.key.toLowerCase() === "content-type")
          ?.value ||
        media ||
        (d.mode === "Form"
          ? "application/x-www-form-urlencoded"
          : ["GraphQL", "JSON"].includes(d.mode)
            ? "application/json"
            : d.mode === "XML"
              ? "application/xml"
              : "text/plain"),
    };
  const base = d.base.replace(/(?<!\{)\{([^{}]+)\}(?!\})/g, ":$1");
  const m = /^(?:(https?):\/\/)?([^/]*)(?:\/(.*))?$/.exec(base);
  return {
    method: d.method,
    url: {
      raw: urlText({ ...d, base }),
      protocol: m?.[1],
      host: m?.[2],
      path: m?.[3]?.split("/"),
      query,
      variable: mapped(d.paths ?? [], false),
      hash: d.fragment.slice(1) || undefined,
    },
    header,
    body:
      special ??
      (d.mode === "None"
        ? undefined
        : d.mode === "Form"
          ? { mode: "urlencoded", urlencoded: form }
          : { mode: "raw", raw: d.body, options: { raw: { language } } }),
  };
}
function foreign(
  items: Unit[],
  opts: ExportOptions,
  issues: string[],
  previews: ScriptPreview[],
  warn: (message: string, id: string) => void,
  links: Snapshot["links"],
) {
  const rq = opts.format.startsWith("Requestly");
  const modern =
    opts.format.includes("1.1.0") || opts.format === "Requestly Globals";
  const globals = opts.format.endsWith("Globals");
  const originals = new Map(links.map((l) => [l.id, l.uid]));
  function vendorId(id: string) {
    const uid = originals.get(id) ?? id;
    if (rq) return uid.startsWith("rq:") ? uid.slice(3) : id;
    if (uid.startsWith("postman:env:")) return uid.slice("postman:env:".length);
    return uid.startsWith("pm:") ? uid.slice(uid.lastIndexOf(":") + 1) : id;
  }
  const vars = (s: Settings) =>
    Object.fromEntries(
      s.variables.map((v, id) => [
        v.key,
        {
          id,
          type: v.secure ? "secret" : (v.valueType ?? "string"),
          syncValue: v.value,
          isEnabled: v.enabled,
          description: v.description,
        },
      ]),
    );
  if (opts.format.endsWith("Environment") || globals) {
    const envs = items.filter(
      (i) => i.kind === (globals ? "workspace" : "environment"),
    );
    if (globals && !envs.length)
      throw Error("Select the workspace for global variables.");
    if (!envs.length || (!rq && envs.length !== 1))
      throw Error(
        "Select " + (rq ? "one or more environments." : "one environment."),
      );
    if (rq)
      return {
        ...(modern
          ? { meta: { version: "1.1.0" } }
          : { schema_version: "1.0.0" }),
        environments: envs.map((e) => ({
          id: vendorId(e.id),
          name: e.name,
          variables: vars(e.settings),
          isGlobal: globals,
        })),
      };
    const e = envs[0];
    return (
      e && {
        id: vendorId(e.id),
        name: e.name,
        values: e.settings.variables.map((f) => ({
          key: f.key,
          value: f.value,
          enabled: f.enabled,
          ...(f.vaultSource
            ? { source: { provider: "postman", postman: f.vaultSource } }
            : {}),
          type: f.secure || f.valueType === "secret" ? "secret" : "default",
        })),
        _postman_variable_scope: globals ? "globals" : "environment",
      }
    );
  }
  const scriptsFor = vendorScripts(
    items,
    opts,
    rq,
    previews,
    warn,
    opts.strategy === "Flatten",
  );
  const chainFor = (u: Unit) =>
    hierarchy(items, u).map((x) => ({
      ...x,
      kind: x.kind === "oauth" ? ("environment" as const) : x.kind,
    }));
  // Requestly supports inheritance. Distribute just the names with a
  // suppression rule, leaving unrelated header definitions at their source.
  const suppressed = new Set(
    items.flatMap((item) =>
      item.settings.headers
        .filter((h) => h.enabled && h.suppress)
        .map((h) => h.key.toLowerCase()),
    ),
  );
  const distribute = (h: Field) =>
    !rq || opts.strategy === "Flatten" || suppressed.has(h.key.toLowerCase());
  function node(u: Unit): Obj {
    const s = u.settings,
      book = s.book,
      inherited =
        u.kind === "collection" && s.auth.mode === "Inherit"
          ? effective(chainFor(u)).auth
          : undefined,
      a = inherited?.config ?? s.auth,
      request = u.kind === "request",
      d = u.request;

    const authMap = {
      "No Auth": "noauth",
      Inherit: "inherit",
      Basic: "basic",
      "API key": "apikey",
      "Bearer token": "bearer",
      "OAuth 2.0": "oauth2",
    } as const;
    if (signed(a.mode))
      issues.push(u.name + " · " + a.mode + " requires TGAM Native JSON.");
    const type = signed(a.mode) ? "noauth" : authMap[a.mode];
    let config: Obj =
      type === "basic"
        ? { username: a.key, password: a.value }
        : type === "apikey"
          ? {
              key: a.key,
              value: a.value,
              ...(rq
                ? { addTo: a.query ? "QUERY" : "HEADER" }
                : { in: a.query ? "query" : "header" }),
            }
          : type === "bearer"
            ? { token: a.value }
            : {};
    if (type === "oauth2") {
      const c = items.find((i) => i.id === a.key)?.oauth;
      if (!c) throw Error("Select OAuth configuration for " + u.name);
      config = writeOAuth(c, opts.registration, rq, (msg) =>
        issues.push(u.name + " · " + msg),
      );
    }
    const rt = (
      {
        noauth: "NO_AUTH",
        inherit: "INHERIT",
        basic: "BASIC_AUTH",
        apikey: "API_KEY",
        bearer: "BEARER_TOKEN",
        oauth2: "OAUTH2",
      } as const
    )[type];
    const auth = modern
      ? typedAuth(type, config)
      : rq
        ? { currentAuthType: rt, authConfigStore: { [rt]: config } }
        : type === "inherit"
          ? undefined
          : {
              type,
              [type]: Object.entries(config).map(([key, value]) => ({
                key,
                value,
                type: Array.isArray(value) ? "array" : "string",
              })),
            };
    const { events, scripts } = scriptsFor(u);
    if (d.mode === "Multipart" || d.mode === "Binary")
      issues.push(u.name + " · Local files and original source omitted.");
    let headers = s.headers;
    if (request && opts.strategy !== "Flatten" && (!rq || suppressed.size)) {
      const resolved = effective(chainFor(u)).headers;
      headers = [
        ...resolved.filter(({ row }) => distribute(row)).map(({ row }) => row),
        ...s.headers.filter((h) => !h.enabled || !distribute(h)),
      ];
    }
    if (rq && !request) {
      headers = (
        u.kind === "collection"
          ? [
              ...effective(chainFor(u)).headers.map((h) => h.row),
              ...s.headers.filter((h) => !h.enabled),
            ]
          : s.headers
      ).filter((h) => !distribute(h));
    }
    if (d.mode === "SOAP") {
      issues.push(
        u.name +
          " · SOAP exported as raw XML with HTTP headers. Schema metadata, message security and SOAP attachments are omitted.",
      );
      // Carry the nearest explicit SOAP overrides through formats without inheritance.
      const chain = hierarchy(items, u).reverse();
      for (const key of ["content-type", "soapaction"]) {
        const owner = chain.find((x) =>
          x.settings.headers.some(
            (h) => h.enabled && h.key.toLowerCase() === key,
          ),
        );
        if (
          owner &&
          owner.id !== u.id &&
          rq &&
          !suppressed.has(key) &&
          opts.strategy !== "Flatten"
        )
          headers = [
            ...headers,
            ...owner.settings.headers.filter(
              (h) => h.enabled && h.key.toLowerCase() === key,
            ),
          ];
      }
    }
    const payload = req(d, headers, rq, book?.media);
    if (rq) {
      if (!modern && book?.examples?.length)
        issues.push(u.name + " · examples omitted.");
      return {
        id: vendorId(u.id),
        ...(modern
          ? { parentId: u.parent ? vendorId(u.parent) : null }
          : { collectionId: vendorId(u.parent ?? "") }),
        deleted: false,
        type: request ? "api" : "collection",
        name: u.name,
        description: u.description,
        data: {
          ...(request
            ? {
                ...(modern
                  ? { type: "http", request: typedRequest(payload, d) }
                  : { request: payload }),
                ...(s.variables.length ? { variables: vars(s) } : {}),
              }
            : {
                variables: vars(s),
                ...(headers.length ? { headers: mapped(headers, true) } : {}),
              }),
          auth,
          scripts,
        },
      };
    }
    const event = events.length ? events : undefined;
    const variable = mapped(s.variables, false).map((row, index) => {
      const v = s.variables[index];
      return {
        ...row,
        ...(v?.secure
          ? { type: "secret" }
          : v?.valueType
            ? { type: v.valueType }
            : {}),
        ...(v?.vaultSource
          ? { source: { provider: "postman", postman: v.vaultSource } }
          : {}),
      };
    });
    if (request)
      return {
        ...(variable.length ? { variable } : {}),
        id: vendorId(u.id),
        name: u.name,
        event,
        request: { ...payload, description: u.description, auth },
        response: book?.examples?.map((e) => ({
          id: e.id,
          name: e.name,
          description: e.description,
          originalRequest: e.input
            ? req(e.input.request, e.input.headers, false)
            : undefined,
          code: e.output?.status,
          status: e.output?.reason,
          header: mapped(e.output?.headers ?? [], false),
          body: e.output?.body,
        })),
      };
    const item = items
      .filter((i) => i.parent === u.id && i.kind !== "environment")
      .map(node);
    const common = {
      item,
      event,
      auth,
      variable,
    };
    if (u.kind === "collection")
      return {
        ...common,
        info: {
          _postman_id: vendorId(u.id),
          name: u.name,
          description: u.description,
          schema:
            "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        },
      };
    return {
      ...common,
      id: vendorId(u.id),
      name: u.name,
      description: u.description,
    };
  }
  const library = items.filter(
    (i) => !["environment", "workspace", "oauth"].includes(i.kind),
  );
  const blockers: string[] = [];
  for (const item of library) {
    const path = hierarchy(items, item)
      .map((row) => row.name)
      .join(" / ");
    const book = item.settings.book;
    if (rq && item.kind === "request" && item.request.method === "QUERY")
      warn(path + " · Requestly may not send QUERY requests.", item.id);
    if (book?.unsupportedBody || book?.unsupportedAuth)
      blockers.push(path + " · Unsupported definition.");
    const candidates = [
      { label: path, definition: item.request },
      ...(rq && !modern
        ? []
        : (book?.examples ?? []).map((e) => ({
            label: path + " / " + e.name,
            definition: e.input?.request,
          }))),
    ];
    for (const { label, definition } of candidates)
      if (definition?.payload) {
        try {
          external(definition, rq);
        } catch (e) {
          if (!(e instanceof Error)) throw e;
          blockers.push(
            label + " · " + e.message.replace(/\. Use .*$/, "") + ".",
          );
        }
      }
  }
  if (blockers.length)
    throw Error(
      ["Choose TGAM Native or exclude the affected items.", ...blockers].join(
        "\n",
      ),
    );
  if (
    items.some(
      (i) =>
        i.settings.book?.docs ||
        i.settings.book?.publish ||
        i.settings.book?.wsdl,
    )
  )
    issues.push(
      "Internal documentation and publication settings require Native export.",
    );
  if (library.some((i) => i.kind !== "collection" && !i.parent))
    throw Error("Include parent collections for this format.");
  if (modern) {
    const records: Obj[] = [];
    for (const u of library) {
      records.push(node(u));
      for (const ex of u.settings.book?.examples ?? []) {
        if (u.kind !== "request" || (!ex.input && !ex.output)) continue;
        const d = ex.input?.request ?? u.request;
        const payload = req(d, ex.input?.headers ?? u.settings.headers, true);
        records.push({
          id: ex.id,
          parentId: vendorId(u.id),
          type: "example",
          name: ex.name,
          description: ex.description,
          data: {
            type: "http",
            request: typedRequest(payload, d),
            ...(ex.output
              ? {
                  response: {
                    statusCode: ex.output.status,
                    statusText: ex.output.reason,
                    headers: mapped(ex.output.headers, true),
                    body: ex.output.body,
                  },
                }
              : {}),
          },
        });
      }
    }
    return { meta: { version: "1.1.0" }, records };
  }
  if (rq) return { schema_version: "1.0.0", records: library.map(node) };
  const cols = library.filter((i) => i.kind === "collection");
  if (cols.length !== 1 || !cols[0])
    throw Error("Select one collection per Postman file.");
  return node(cols[0]);
}
export function compileDocument(
  s: Snapshot,
  selected: Set<string>,
  opts: ExportOptions,
  review: (items: Unit[]) => Unit[] = (items) => items,
  report?: PublicationReporter,
) {
  if (!formats.includes(opts.format)) throw Error("Unsupported export format.");
  const issues: string[] = [];
  // Preserve the string list used by preview and MCP. A shared notice may
  // belong to several operations, even when their display names coincide.
  const issueOwners = new Map<string, Set<string>>();
  function warn(message: string, id?: string) {
    issues.push(message);
    if (!id) return;
    const ids = issueOwners.get(message) ?? new Set<string>();
    ids.add(id);
    issueOwners.set(message, ids);
  }
  const items = review(selectItems(s, selected, opts, warn));
  const spec =
    opts.format.startsWith("OpenAPI") || opts.format === "Swagger UI ZIP";
  const scriptPreviews: ScriptPreview[] = [];
  let data: unknown;
  let assets: Record<string, Picture> = {};
  let diagnostics: Diagnostic[] = [];
  let included: Set<string>;
  let operations: ReturnType<typeof publish>["operations"] = [];
  const wsdl = opts.format.startsWith("WSDL");
  if (wsdl) {
    const roots = items.filter((x) => x.kind === "collection");
    if (roots.length !== 1 || !roots[0])
      throw Error("Select exactly one published collection.");
    const result = publishWsdl(items, roots[0].id);
    const blocker = result.diagnostics.find((d) => d.severity === "error");
    if (blocker) throw Error(blocker.message);
    ({ data, operations, included, diagnostics } = result);
  } else if (spec) {
    const root = items.find((x) => x.kind === "collection");
    if (root)
      diagnostics = diagnose(
        items,
        root.id,
        opts.format.includes("3.1") ? "3.1.0" : "3.2.0",
      );
    const publication = publish(
      items,
      opts.format.includes("3.1") ? "3.1.0" : "3.2.0",
      warn,
      report,
    );
    const blocker = diagnostics.find((x) => x.severity === "error");
    if (blocker && !report) throw Error(blocker.message);
    data = publication.doc;
    assets = pictures(data, items, warn, publication.owners);
    operations = publication.operations;
    included = publication.included;
  } else if (opts.format === nativeFormat) {
    included = new Set(items.map((u) => u.id));
    const packet = pack(
      {
        ...s,
        items: s.items.map((u) => items.find((i) => i.id === u.id) ?? u),
      },
      included,
    );
    if (opts.omit.length || opts.strategy !== "Preserve hierarchy")
      packet.complete = false;
    if (opts.overrides && s.overrides?.length) {
      const portableIds = new Map(s.links.map((l) => [l.id, l.uid]));
      packet.overrides = s.overrides
        .filter((v) => v.environment === null || included.has(v.environment))
        .map((v) => ({
          ...v,
          environment: v.environment
            ? (portableIds.get(v.environment) ?? v.environment)
            : null,
        }));
    }
    data = packet;
  } else {
    data = foreign(items, opts, issues, scriptPreviews, warn, s.links);
    included = new Set(
      items
        .filter((i) =>
          opts.format.endsWith("Globals")
            ? i.kind === "workspace"
            : opts.format.endsWith("Environment")
              ? i.kind === "environment"
              : i.kind === "collection" ||
                i.kind === "folder" ||
                i.kind === "request",
        )
        .map((i) => i.id),
    );
  }
  const yaml = spec && opts.yaml && opts.format !== "Swagger UI ZIP";
  return {
    data,
    operations,
    included,
    assets,
    scriptPreviews,
    embedded: spec ? embeddedImages(data) : [],
    yaml,
    diagnostics,
    issues: [...new Set(issues)],
    issueOwners,
    extension:
      opts.format.endsWith(" ZIP") || (spec && opts.assetZip)
        ? "zip"
        : wsdl
          ? "wsdl"
          : yaml
            ? "yaml"
            : opts.format === nativeFormat
              ? "tgam.json"
              : "json",
  };
}
export function generate(
  s: Snapshot,
  selected: Set<string>,
  opts: ExportOptions,
  review?: (items: Unit[]) => Unit[],
) {
  const result = compileDocument(s, selected, opts, review);
  return {
    ...result,
    source:
      typeof result.data === "string"
        ? result.data
        : result.yaml
          ? stringify(result.data)
          : json(result.data),
  };
}

export async function portable(
  source: string,
  assets: Record<string, Picture> = {},
  swagger = true,
  yaml = false,
  wsdl = false,
) {
  const files: Record<string, Uint8Array> = {};
  for (const [path, img] of Object.entries(assets))
    files[path] = Uint8Array.from(atob(img.data), (c) => c.charCodeAt(0));
  if (wsdl) {
    const prefix =
      (typeof document !== "undefined"
        ? document.querySelector("base")?.getAttribute("href")
        : undefined) ?? import.meta.env.BASE_URL;
    await Promise.all(
      ["wsdl.js", "wsdl.css", "wsdl-LICENSE.txt"].map(async (name) => {
        const r = await fetch(prefix + "swagger/" + name);
        if (!r.ok) throw Error("Missing WSDL Web asset " + name);
        files[name] = new Uint8Array(await r.arrayBuffer());
      }),
    );
    files["service.wsdl"] = strToU8(source);
    files["document.js"] = strToU8(
      "window.wsdlDocument=" + JSON.stringify(source) + ";",
    );
    files["index.html"] = strToU8(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; connect-src https: http:; base-uri 'none'; form-action 'none'"><title>WSDL Web</title><link rel="stylesheet" href="wsdl.css"><div id="api"></div><script src="document.js"></script><script src="wsdl.js"></script>`,
    );
    return zipSync(files, { level: 6 });
  }
  if (!swagger)
    return zipSync({
      ...files,
      [yaml ? "openapi.yaml" : "openapi.json"]: strToU8(source),
    });

  await Promise.all(
    [
      "swagger-ui-bundle.js",
      "swagger-ui.css",
      "start.js",
      "LICENSE",
      "NOTICE",
      "swagger-ui-bundle.js.LICENSE.txt",
    ].map(async (name) => {
      const r = await fetch(
        ((typeof document === "undefined"
          ? undefined
          : document.querySelector("base")?.getAttribute("href")) ??
          import.meta.env.BASE_URL) +
          "swagger/" +
          name,
      );
      if (!r.ok) throw Error("Missing Swagger UI asset " + name);
      files[name] = new Uint8Array(await r.arrayBuffer());
    }),
  );
  files["openapi.json"] = strToU8(source);
  files["spec.js"] = strToU8(
    "window.publication=JSON.parse(" +
      JSON.stringify(JSON.stringify(forPreview(JSON.parse(source), assets))) +
      ");",
  );
  files["index.html"] = strToU8(
    `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; connect-src https: http:; base-uri 'none'; form-action 'none'"><title>API documentation</title><link rel="stylesheet" href="swagger-ui.css"><div id="api"></div><script src="swagger-ui-bundle.js"></script><script src="spec.js"></script><script src="start.js"></script>`,
  );
  files["README.txt"] = strToU8(
    "Extract all files and open index.html. Read offline or serve this directory on a static host. Interactive requests require network access, credentials and an API that permits your browser origin.",
  );
  return zipSync(files, { level: 6 });
}
type SaveWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName: string;
  }) => Promise<FileSystemFileHandle>;
};

export async function download(
  name: string,
  content: () => string | Promise<Uint8Array>,
) {
  const browser: SaveWindow = window;
  let file: FileSystemFileHandle | undefined;
  // Ask during the click. Fetching ZIP assets first can exhaust user activation.
  if (!desktop && browser.showSaveFilePicker) {
    try {
      file = await browser.showSaveFilePicker({ suggestedName: name });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError")
        return false;
      throw err;
    }
  }
  const data = await content();
  const bytes = typeof data === "string" ? strToU8(data) : data;
  if (file) {
    const stream = await file.createWritable();
    try {
      await stream.write(new Uint8Array(bytes));
      await stream.close();
    } catch (err) {
      await stream.abort().catch(() => undefined);
      throw err;
    }
    return true;
  }
  if (desktop) {
    let encoded = "";
    for (let n = 0; n < bytes.length; n += 24576)
      encoded += btoa(String.fromCharCode(...bytes.subarray(n, n + 24576)));
    return invoke<boolean>("local", {
      data: {
        action: "export",
        record: name,
        value: encoded,
        user: platform.user,
        server: platform.server,
      },
    });
  }
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
  }, 30000);
  return true;
}
