import { readWsdl } from "../../../../common/api/wsdl";
import { editUrl } from "../../../../common/api/prepare";
import { unit, append } from "./data";
import { portableReferences } from "./vault";
import { validDatasets, validLibraries } from "../../../../common/api/scripts";
import { normalizeItem } from "../../../../common/api/import-data";
import { validate } from "./convert";
import { parseDocument } from "yaml";
import { validTree, type Unit } from "../../../../common/api/interchange";
import { definition, obj, str, uid, type Batch, type Options } from "./data";
import { collection, requestly11 } from "./collections";
import { openapi } from "./spec";

export interface Source {
  name: string;
  content: string;
}
export function read(
  sources: Source[],
  options: Options,
  generated = new Map<string, string>(),
) {
  const b: Batch = {
    items: [],
    source: "external",
    complete: false,
    issues: [],
    scriptIssues: [],
    mismatches: [],
    remote: [],
  };
  if (sources.length > options.fileCount)
    throw Error("Too many files for the selected import limits.");
  let size = 0;
  for (const f of sources) {
    const bytes = new TextEncoder().encode(f.content).length;
    if (
      bytes > options.fileMiB * 1048576 ||
      (size += bytes) > options.totalMiB * 1048576
    )
      throw Error("Import size limit exceeded.");
  }
  if (
    sources.some(
      (f) =>
        /\.wsdl$/i.test(f.name) ||
        /^\s*(?:<\?xml[^>]*>\s*)?<(?:[\w.-]+:)?(?:description|definitions)\b/.test(
          f.content,
        ),
    )
  ) {
    const parsed = readWsdl(sources.map((f) => f.content));
    b.issues.push(...parsed.warnings);
    let budget = 8388608;
    for (const service of parsed.services) {
      const key = "wsdl:" + service.name;
      const root = unit(
        "collection",
        service.name.split(" · ")[0] ?? service.name,
        null,
        key,
      );
      root.settings.protocol = "SOAP";
      root.settings.book = {
        wsdl: {
          service: root.name,
          namespace: service.name.split(" · ")[1] ?? "",
          included: true,
        },
      };
      append(b, root);
      for (const port of service.ports) {
        const base = key + "/" + port.name;
        if (port.problem) {
          b.issues.push(port.name + " · " + port.problem);
          continue;
        }
        const folder = unit("folder", port.name, root.id, base);
        folder.settings.protocol = "SOAP";
        folder.settings.book = {
          wsdl: { port: port.name, endpoint: port.address, included: true },
        };
        append(b, folder);
        for (const op of port.operations) {
          try {
            const draft = op.generate();
            const request = unit(
              "request",
              op.name,
              folder.id,
              base + "/" + op.name,
            );
            const {
              service: serviceName,
              port: portName,
              namespace,
              endpoint,
              binding,
              version,
              ...operation
            } = draft.wsdl;
            root.settings.book.wsdl = {
              ...root.settings.book.wsdl,
              service: serviceName,
              description: draft.serviceDescription,
              namespace,
            };
            folder.settings.book.wsdl = {
              ...folder.settings.book.wsdl,
              port: portName,
              description: draft.portDescription,
              endpoint,
              binding,
              version,
            };
            request.settings.book = { wsdl: { ...operation, included: true } };
            request.request = {
              ...editUrl(request.request, port.address),
              method: "POST",
              mode: "SOAP",
              body: draft.body,
              soap: draft.soap,
            };
            if (draft.examples.length) {
              request.settings.book.examples = [];
              for (const example of draft.examples) {
                const { name, description, input, output, status } = example;
                if (input == null && output == null) continue;
                request.settings.book.examples.push({
                  id: crypto.randomUUID(),
                  name,
                  description,
                  publication:
                    input == null
                      ? "Response Only"
                      : output == null
                        ? "Request Only"
                        : "Full",
                  ...(input != null
                    ? {
                        input: {
                          request: {
                            ...request.request,
                            soap: {
                              version: draft.soap.version,
                              action: draft.soap.action,
                            },
                            body: input,
                          },
                          headers: [],
                        },
                      }
                    : {}),
                  ...(output != null
                    ? {
                        output: {
                          status: Number.isInteger(status) ? status : 200,
                          reason: "",
                          headers: [],
                          body: output,
                        },
                      }
                    : {}),
                });
              }
            }
            budget -= JSON.stringify(request).length;
            if (budget < 0)
              throw Error("WSDL and schemas exceed the import limit.");
            b.issues.push(...draft.warnings);
            append(b, request);
          } catch (e) {
            if (budget < 0) throw e;
            b.issues.push(
              op.name +
                " · " +
                (e instanceof Error ? e.message : "Unsupported binding."),
            );
          }
        }
      }
    }
    if (b.items.length > options.definitionCount)
      throw Error("Too many definitions for the selected import limit.");
    b.noMerge = b.items.map((i) => i.id);
    return b;
  }
  const docs = new Map<string, unknown>(),
    bad: string[] = [];
  for (const f of sources) {
    if (docs.has(f.name)) throw Error("Duplicate filename: " + f.name);
    try {
      const data: unknown = /\.json$/i.test(f.name)
        ? JSON.parse(f.content.replace(/^\uFEFF/, ""))
        : readYaml(f.content);
      if (!validTree(data))
        throw Error("Excessive depth, aliases or unsafe key.");
      docs.set(f.name, data);
    } catch (e) {
      bad.push(
        f.name + " · " + (e instanceof Error ? e.message : "Cannot parse file"),
      );
    }
  }
  b.issues.push(...bad);
  const used = new Set<string>();
  const external: Unit[] = [];
  // An approved remote resource supplies references only. It is never a second import root.
  for (const [name, x] of docs) {
    if (/^https?:\/\//i.test(name)) continue;
    const start = b.items.length,
      mismatches = b.mismatches.length,
      diagnostics = b.scriptIssues.length;
    const d = obj(x);
    // Keep generated identities scoped to this analysis and its option refreshes.
    let sequence = 0;
    function id(identity?: string) {
      const key = JSON.stringify([name, identity ?? sequence++]);
      const value = generated.get(key) ?? uid();
      generated.set(key, value);
      return value;
    }
    try {
      if (d.format === "TGAM") {
        if (
          (d.version !== "1.0" &&
            d.version !== "1.1" &&
            d.version !== "1.2" &&
            d.version !== "1.3") ||
          !Array.isArray(d.items) ||
          !str(d.source)
        )
          throw Error("Unsupported TGAM document.");
        if (Array.isArray(d.overrides))
          for (const v of d.overrides) {
            const { key, value, environment } = obj(v);
            if (
              typeof key !== "string" ||
              typeof value !== "string" ||
              !(typeof environment === "string" || environment === null)
            )
              throw Error("Invalid personal override.");
            (b.overrides ??= []).push({ key, value, environment });
          }
        b.source = str(d.source);
        b.complete = d.complete === true && sources.length === 1;
        for (const v of d.items) {
          const u = v as Unit;
          if (
            !definition(v) ||
            !validLibraries(u.kind, u.settings.libraries) ||
            !validDatasets(u.kind, u.settings.datasets) ||
            (u.kind === "environment" && u.parent && d.version !== "1.3") ||
            typeof u.name !== "string" ||
            typeof u.id !== "string" ||
            ["constructor", "__proto__", "prototype"].includes(u.id)
          )
            throw Error("Invalid native definition.");
          for (const v of u.settings.variables)
            if (v.valueType === "secret") v.secure = true;
          if (normalizeItem(u, false))
            b.issues.push(u.name + " · Unsupported import metadata omitted.");
          delete u.externalId;
          if (u.id.trim()) u.externalId = "tgam-" + u.id;
          b.items.push(u);
          for (const phase of ["pre", "post"] as const) {
            const hook = u.settings.scripts?.[phase];
            if (!hook) continue;
            for (const warning of validate(hook.code, phase))
              b.scriptIssues.push({ id: u.id, phase, ...warning });
          }
        }
      } else if (d.openapi || d.swagger) {
        bundle(name, d, docs, b, used);
        openapi(d, b, options, id);
        (b.specItems ??= []).push(...b.items.slice(start).map((i) => i.id));
        b.mergeSpec = options.mergeSpec;
      } else if (d.info || d.schema_version || d.values || requestly11(d))
        collection(d, b, options, id);
      else continue;
      if (d.format !== "TGAM") {
        const added = b.items.slice(start);
        placeEnvironments(added, added);
        external.push(...added);
      }
      used.add(name);
    } catch (e) {
      b.items.length = start;
      b.mismatches.length = mismatches;
      b.scriptIssues.length = diagnostics;
      b.issues.push(
        name + " · " + (e instanceof Error ? e.message : "Invalid definition"),
      );
      b.complete = false;
    }
  }
  // Separate environment files can accompany a single collection.
  placeEnvironments(
    external,
    external.filter((i) => !i.parent),
  );
  if (
    external.some((i) => i.kind === "environment" && !i.parent) &&
    external.filter((i) => i.kind === "collection").length > 1
  )
    b.issues.push(
      "Multiple collections. Choose the destination for each unassigned environment.",
    );
  for (const file of docs.keys())
    if (!used.has(file))
      b.issues.push("Skipped unrecognized document: " + file);
  if (b.items.length > options.definitionCount)
    throw Error("Too many definitions for the selected import limit.");
  if (b.issues.length) b.complete = false;
  const names = new Map(b.items.map((i) => [i.id, i.name]));
  for (const issue of b.scriptIssues)
    b.issues.push(
      [
        names.get(issue.id),
        issue.phase === "pre" ? "Pre-request script" : "Post-response script",
        issue.expression,
        issue.message,
      ].join(" · "),
    );
  if (!validTree(b) || JSON.stringify(b).length > 134217728)
    throw Error("Expanded document exceeds import limits.");
  for (const u of b.items) {
    if (
      !definition(u) ||
      u.settings.variables.some(
        (x) => Object.is(x, null) || typeof x.key !== "string",
      )
    )
      throw Error("Invalid definition in " + u.name);
  }
  b.items = b.items.map((u) => {
    const clean = portableReferences(u, true);
    normalizeItem(clean, false);
    return clean;
  });
  return b;
}
function placeEnvironments(items: Unit[], candidates: Unit[]) {
  const collections = items.filter((i) => i.kind === "collection");
  const root = collections[0];
  if (!root || collections.length !== 1) return;
  const children = items.filter(
    (i) =>
      i.parent === root.id && (i.kind === "folder" || i.kind === "request"),
  );
  const only = children[0];
  const scope =
    children.length === 1 && only?.kind === "folder" ? only.id : root.id;
  for (const i of candidates)
    if (i.kind === "environment" && (!i.parent || i.parent === root.id))
      i.parent = scope;
}
function readYaml(s: string): unknown {
  const doc = parseDocument(s, {
    version: "1.2",
    strict: true,
    uniqueKeys: true,
    prettyErrors: true,
    customTags: [],
  });
  const problem = doc.errors[0] ?? doc.warnings[0];
  if (problem) throw problem;
  return doc.toJS({ maxAliasCount: 50 }) as unknown;
}
function bundle(
  name: string,
  root: Record<string, unknown>,
  docs: Map<string, unknown>,
  b: Batch,
  used: Set<string>,
) {
  const base = "https://local.invalid/";
  const seen = new Map<string, string>();
  const components = obj(root.components),
    models = obj(components.schemas);
  let nodes = 0;
  function visit(v: unknown, from: string, depth: number): unknown {
    if (depth > 90 || ++nodes > 250000)
      throw Error("Reference graph too large.");
    if (Array.isArray(v)) return v.map((x) => visit(x, from, depth + 1));
    if (!v || typeof v !== "object") return v;
    const a = obj(v),
      ref = str(a.$ref);
    if (ref) {
      if (from === name && ref.startsWith("#/components/schemas/")) {
        if (!Object.hasOwn(models, ref.slice(21)))
          b.issues.push("Missing model " + ref);
        return a;
      }
      const at = new URL(ref, new URL(from, base)),
        ptr = decodeURIComponent(at.hash.slice(1));
      at.hash = "";
      const file = at.href.startsWith(base)
        ? decodeURIComponent(at.href.slice(base.length))
        : at.href;
      if (!docs.has(file)) {
        if (
          !at.href.startsWith(base) &&
          /^https?:$/.test(at.protocol) &&
          !at.username &&
          !at.password &&
          !b.remote.includes(at.href)
        )
          b.remote.push(at.href);
        b.issues.push("Unresolved reference: " + ref);
        return a;
      }
      used.add(file);
      let target = docs.get(file);
      if (ptr)
        for (const raw of ptr.slice(1).split("/")) {
          const key = raw.replaceAll("~1", "/").replaceAll("~0", "~");
          if (
            !target ||
            typeof target !== "object" ||
            !Object.hasOwn(target, key)
          ) {
            target = undefined;
            break;
          }
          target = (target as Record<string, unknown>)[key];
        }
      if (!target) {
        b.issues.push("Missing reference: " + ref);
        return a;
      }
      const key = file + "#" + ptr;
      const known = seen.get(key);
      if (known) return { ...a, $ref: known };
      const model = obj(target);
      if (
        model.properties ||
        model.type ||
        model.allOf ||
        model.oneOf ||
        ptr.startsWith("/definitions/") ||
        ptr.startsWith("/components/schemas/")
      ) {
        let id = (
          ptr.split("/").pop() ||
          file.split("/").pop() ||
          "Model"
        ).replace(/[^\w.-]/g, "_");
        while (Object.hasOwn(models, id) || Object.hasOwn(Object.prototype, id))
          id += "_";
        const path = "#/components/schemas/" + id;
        seen.set(key, path);
        models[id] = {};
        models[id] = visit(target, file, depth + 1);
        return { ...a, $ref: path };
      }
      const copy = { ...a };
      delete copy.$ref;
      return { ...obj(visit(target, file, depth + 1)), ...copy };
    }
    return Object.fromEntries(
      Object.entries(a).map(([k, x]) => [k, visit(x, from, depth + 1)]),
    );
  }
  root.paths = visit(root.paths, name, 0);
  for (const k of Object.keys(models)) models[k] = visit(models[k], name, 0);
  root.components = { ...components, schemas: models };
}
