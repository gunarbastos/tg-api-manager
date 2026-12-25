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
import { effective, urlText } from "../../../../common/api/prepare";
import {
  type Definition,
  type Field,
  type Settings,
} from "../../../../common/api/rest";
import type { Snapshot, Unit } from "../../../../common/api/interchange";
import { hierarchy, publish, type PublicationReporter } from "./spec";
import { json, type Obj } from "./data";

import { formats } from "../../../../common/api/preferences";
export { formats };
export type Format = (typeof formats)[number];
export interface ExportOptions {
  format: Format;
  yaml: boolean;
  strategy: string;
  registration: string;
  omit: string[];
  original: boolean;
  comments?: "Source" | "Effective";
  assetZip?: boolean;
}
export const initial: ExportOptions = {
  format: formats[0],
  yaml: false,
  strategy: "Preserve hierarchy",
  registration: "",
  omit: [],
  original: true,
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
  const data = structuredClone(s.items.filter((i) => inc.has(i.id)));
  for (const u of data) {
    const settings = u.settings,
      b = settings.book;
    if (
      opts.strategy === "Flatten" &&
      ["collection", "folder"].includes(u.kind)
    ) {
      settings.headers = [];
      settings.auth = { mode: "No Auth", key: "", value: "", query: false };
    }
    if (opts.strategy === "Flatten" && u.kind === "request") {
      const chain = hierarchy(s.items, u),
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
      settings.variables = [];
    }
    if (u.kind === "environment" && u.parent && !opts.format.startsWith("TGAM"))
      warn(
        u.name +
          " · " +
          (opts.format.endsWith("Environment")
            ? "environment scope"
            : "scoped environment") +
          " omitted. Use TGAM Native 1.3 to preserve ownership.",
        u.id,
      );
    if (u.parent && !inc.has(u.parent)) {
      u.parent = null;
      warn(u.name + " · Parent omitted.", u.id);
    }
    if (opts.omit.includes("Variables")) settings.variables = [];
    if (opts.omit.includes("Scripts")) delete settings.scripts;
    if (opts.omit.includes("OAuth") && settings.auth.mode === "OAuth 2.0") {
      settings.auth = { mode: "No Auth", key: "", value: "", query: false };
      (settings.book ??= {}).unsupportedAuth = "OAuth configuration omitted";
    }
    if (!opts.format.startsWith("TGAM")) {
      const publishing =
        opts.format.startsWith("OpenAPI") || opts.format === "Swagger UI ZIP";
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
  const raw = urlText(d),
    query = mapped(d.params, rq),
    header = mapped(
      headers.filter((h) => !h.suppress),
      rq,
    ),
    form = mapped(d.form, rq);
  const language =
    d.mode === "JSON" ? "json" : d.mode === "XML" ? "xml" : "text";
  if (rq)
    return {
      method: d.method,
      url: raw,
      queryParams: query,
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
          : d.mode === "JSON"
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
interface ScriptImpacts {
  enabled: string[];
  omitted: string[];
  original: string[];
}
function foreign(
  items: Unit[],
  opts: ExportOptions,
  issues: string[],
  impacts: ScriptImpacts,
) {
  const rq = opts.format.startsWith("Requestly");
  const vars = (s: Settings) =>
    Object.fromEntries(
      s.variables.map((v, id) => [
        v.key,
        {
          id,
          type: v.valueType ?? "string",
          syncValue: v.value,
          isEnabled: v.enabled,
          description: v.description,
        },
      ]),
    );
  if (opts.format.endsWith("Environment")) {
    const envs = items.filter((i) => i.kind === "environment");
    if (!envs.length || (!rq && envs.length !== 1))
      throw Error(
        "Select " + (rq ? "one or more environments." : "one environment."),
      );
    if (rq)
      return {
        schema_version: "1.0.0",
        environments: envs.map((e) => ({
          id: e.id,
          name: e.name,
          variables: vars(e.settings),
          isGlobal: false,
        })),
      };
    const e = envs[0];
    return (
      e && {
        id: e.id,
        name: e.name,
        values: e.settings.variables.map((f) => ({
          key: f.key,
          value: f.value,
          enabled: f.enabled,
          type: f.valueType === "secret" ? "secret" : "default",
        })),
        _postman_variable_scope: "environment",
      }
    );
  }
  function node(u: Unit): Obj {
    const s = u.settings,
      book = s.book,
      a = s.auth,
      request = u.kind === "request",
      d = u.request;
    if ((!request && s.headers.length) || s.headers.some((h) => h.suppress))
      issues.push(u.name + " · Inherited header rules omitted.");
    const authMap = {
      "No Auth": "noauth",
      Inherit: "inherit",
      Basic: "basic",
      "API key": "apikey",
      "Bearer token": "bearer",
      "OAuth 2.0": "oauth2",
    } as const;
    const type = authMap[a.mode];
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
      if (
        !opts.registration &&
        JSON.stringify(c.web) !== JSON.stringify(c.desktop)
      )
        throw Error("Choose Web or Desktop registration.");
      const reg = opts.registration === "Desktop" ? c.desktop : c.web;
      config = {
        grant_type:
          c.grant === "Client Credentials"
            ? "client_credentials"
            : c.grant === "Device Authorization"
              ? "device_code"
              : "authorization_code_with_pkce",
        clientId: reg.client,
        authUrl: c.authorization,
        accessTokenUrl: c.token,
        deviceAuthorizationUrl: c.device,
        scope: c.scope,
      };
      issues.push(
        u.name +
          " · check registration, callbacks, flow and extra OAuth settings.",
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
    const auth = rq
      ? { currentAuthType: rt, authConfigStore: { [rt]: config } }
      : type === "inherit"
        ? undefined
        : {
            type,
            [type]: Object.entries(config).map(([key, value]) => ({
              key,
              value,
              type: "string",
            })),
          };
    const events: Obj[] = [],
      scripts: Obj = {};
    for (const phase of ["pre", "post"] as const) {
      const original = book?.foreign?.[phase],
        hook = s.scripts?.[phase];
      if (!hook?.code) continue;
      const where =
        hierarchy(items, u)
          .map((part) => part.name)
          .join(" / ") +
        (phase === "pre" ? " · Pre-request" : " · Post-response");
      if (
        opts.original &&
        original?.format === (rq ? "Requestly" : "Postman")
      ) {
        if (original.converted !== hook.code) {
          impacts.original.push(where);
          issues.push(
            where + " · Using original script instead of local edits.",
          );
        }
        scripts[phase === "pre" ? "preRequest" : "postResponse"] =
          original.source;
        const parts = original.events;
        const mixed =
          parts?.some((e) => e.enabled) && parts.some((e) => !e.enabled);
        for (const part of parts ?? [{ enabled: true, code: original.source }])
          events.push({
            listen: phase === "pre" ? "prerequest" : "test",
            disabled: !hook.enabled || (mixed && !part.enabled),
            script: { type: "text/javascript", exec: part.code.split("\n") },
          });
        if (rq && !hook.enabled) {
          impacts.enabled.push(where);
          issues.push(where + " · Disabled state unavailable.");
        }
      } else {
        const reason = !opts.original
          ? "Original scripts disabled for this export"
          : original
            ? "Original script belongs to another format"
            : "No original script for this format";
        impacts.omitted.push(where + " · " + reason);
        issues.push(where + " · Script omitted.");
      }
    }
    if (d.mode === "Multipart" || d.mode === "Binary")
      issues.push(u.name + " · Local files and original source omitted.");
    const payload = req(d, s.headers, rq, book?.media);
    if (rq) {
      if (book?.examples?.length) issues.push(u.name + " · examples omitted.");
      return {
        id: u.id,
        collectionId: u.parent ?? "",
        deleted: false,
        type: request ? "api" : "collection",
        name: u.name,
        description: u.description,
        data: {
          ...(request ? { request: payload } : { variables: vars(s) }),
          auth,
          scripts,
        },
      };
    }
    const event = events.length ? events : undefined;
    if (request)
      return {
        id: u.id,
        name: u.name,
        event,
        request: { ...payload, description: u.description, auth },
        response: book?.examples?.map((e) => ({
          id: e.id,
          name: e.name,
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
    const common = { item, event, auth, variable: mapped(s.variables, false) };
    if (u.kind === "collection")
      return {
        ...common,
        info: {
          _postman_id: u.id,
          name: u.name,
          description: u.description,
          schema:
            "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        },
      };
    return { ...common, id: u.id, name: u.name, description: u.description };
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
      blockers.push(path + " · Requestly does not support QUERY.");
    if (book?.unsupportedBody || book?.unsupportedAuth)
      blockers.push(path + " · Unsupported definition.");
    const candidates = [
      { label: path, definition: item.request },
      ...(rq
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
  if (items.some((i) => i.settings.book?.docs || i.settings.book?.publish))
    issues.push(
      "Internal documentation and publication settings require Native export.",
    );
  if (library.some((i) => i.kind !== "collection" && !i.parent))
    throw Error("Include parent collections for this format.");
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
  const impacts: ScriptImpacts = { enabled: [], omitted: [], original: [] };
  let data: unknown;
  let assets: Record<string, Picture> = {};
  let diagnostics: Diagnostic[] = [];
  let included: Set<string>;
  let operations: ReturnType<typeof publish>["operations"] = [];
  if (spec) {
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
  } else if (opts.format.startsWith("TGAM Native")) {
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
    const blockers: string[] = [];
    if (opts.format !== "TGAM Native JSON")
      for (const unit of packet.items) {
        if (unit.kind === "environment" && unit.parent)
          blockers.push(
            unit.name + " · Scoped environments require TGAM Native 1.3.",
          );
      }
    if (opts.format.endsWith("1.2")) packet.version = "1.2";
    if (opts.format.endsWith("1.1") || opts.format.endsWith("1.0")) {
      for (const u of packet.items) {
        const b = u.settings.book;
        if (Object.keys(b?.assets ?? {}).length)
          blockers.push(u.name + " · Managed images require TGAM Native 1.2.");
        if (b) delete b.assets;
        for (const d of [
          u.request,
          ...(b?.examples ?? []).flatMap((e) => [
            e.input?.request,
            e.publicInput?.request,
          ]),
        ]) {
          if (d?.stripComments)
            blockers.push(
              u.name + " · JSON comment removal requires TGAM Native 1.2.",
            );
          if (d) delete d.stripComments;
        }
      }
      packet.version = "1.1";
    }
    if (opts.format.endsWith("1.0")) {
      for (const i of packet.items)
        if (
          i.request.payload ||
          i.settings.book?.originalBody ||
          i.settings.book?.examples?.some(
            (e) =>
              e.input?.request.payload ||
              e.publicInput?.request.payload ||
              e.output?.bytes !== undefined ||
              e.publicOutput?.bytes !== undefined,
          )
        )
          blockers.push(i.name + " · New payloads require TGAM Native 1.1.");
      packet.version = "1.0";
    }
    if (blockers.length) throw Error([...new Set(blockers)].join("\n"));
    data = packet;
  } else {
    data = foreign(items, opts, issues, impacts);
    included = new Set(
      items
        .filter((i) =>
          opts.format.endsWith("Environment")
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
    impacts,
    embedded: spec ? embeddedImages(data) : [],
    yaml,
    diagnostics,
    issues: [...new Set(issues)],
    issueOwners,
    extension:
      opts.format === "Swagger UI ZIP" || (spec && opts.assetZip)
        ? "zip"
        : yaml
          ? "yaml"
          : opts.format.startsWith("TGAM Native")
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
    source: result.yaml ? stringify(result.data) : json(result.data),
  };
}

export async function portable(
  source: string,
  assets: Record<string, Picture> = {},
  swagger = true,
  yaml = false,
) {
  const files: Record<string, Uint8Array> = {};
  for (const [path, img] of Object.entries(assets))
    files[path] = Uint8Array.from(atob(img.data), (c) => c.charCodeAt(0));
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
