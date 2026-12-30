import { XMLSerializer, type Element } from "@xmldom/xmldom";
import type { Unit, WsdlPublication } from "./interchange.js";
import { escapeXml as esc, parseXml, readEnvelope } from "./soap.js";
import { urlText } from "./prepare.js";
import type { Diagnostic } from "./swagger-check.js";
import { identity } from "./finding-key.js";

const xsd = "http://www.w3.org/2001/XMLSchema";
const wsdl = "http://schemas.xmlsoap.org/wsdl/";
const valid = /^[_\p{L}][_\p{L}\p{N}.\-]*$/u;
export const xmlName = (s: string) =>
  s.replace(/[^_\p{L}\p{N}.\-]+/gu, "_").replace(/^(?=[\d.-])/, "_") ||
  "Service";

function payload(source: string) {
  try {
    return readEnvelope(source).body.children.item(0);
  } catch {
    return null;
  }
}
function ref(el: Element) {
  return "{" + (el.namespaceURI ?? "") + "}" + (el.localName ?? "");
}

// Infer structure only. Request values, headers and credentials stay private.
function infer(el: Element) {
  const ns = el.namespaceURI ?? "";
  function field(e: Element, depth: number, repeat = false): string {
    if (depth > 40) throw Error("XML exceeds the inspection limit.");
    const content = Array.from(e.children);
    const attrs = Array.from(e.attributes).filter((a) => !a.namespaceURI);
    let body =
      '<xs:element name="' +
      esc(e.localName ?? "") +
      '"' +
      (repeat ? ' maxOccurs="unbounded"' : "");
    if (depth && !e.namespaceURI && ns) body += ' form="unqualified"';
    if (!content.length && !attrs.length) {
      const v = e.textContent?.trim() ?? "";
      const type = /^(true|false)$/.test(v)
        ? "boolean"
        : /^-?(0|[1-9]\d*)$/.test(v)
          ? "integer"
          : /^-?\d+\.\d+$/.test(v)
            ? "decimal"
            : "string";
      return body + ' type="xs:' + type + '"/>';
    }
    body += "><xs:complexType" + (!content.length ? ' mixed="true"' : "") + ">";
    if (content.length) {
      body += "<xs:sequence>";
      const groups = Map.groupBy(content, ref);
      for (const nodes of groups.values()) {
        const child = nodes[0];
        if (!child) continue;
        body +=
          child.namespaceURI && child.namespaceURI !== ns
            ? '<xs:any namespace="' +
              esc(child.namespaceURI) +
              '" processContents="lax"/>'
            : field(child, depth + 1, nodes.length > 1);
      }
      body += "</xs:sequence>";
    }
    for (const a of attrs)
      body += '<xs:attribute name="' + esc(a.name) + '" type="xs:string"/>';
    return body + "</xs:complexType></xs:element>";
  }
  return (
    '<xs:schema xmlns:xs="' +
    xsd +
    '" ' +
    (ns ? 'targetNamespace="' + esc(ns) + '" ' : "") +
    'elementFormDefault="qualified">' +
    field(el, 0) +
    "</xs:schema>"
  );
}

export function suggestWsdl(unit: Unit): WsdlPublication {
  const d = unit.request,
    c = d.soap?.contract,
    samples = unit.settings.book?.examples ?? [];
  const input =
    payload(d.body) ??
    samples
      .map((e) => payload((e.publicInput ?? e.input)?.request.body ?? ""))
      .find(Boolean);
  const replies = samples
    .map((e) => payload((e.publicOutput ?? e.output)?.body ?? ""))
    .filter((e): e is Element => !!e);
  const output = replies.find((e) => e.localName !== "Fault");
  const faults = replies
    .filter((e) => e.localName === "Fault")
    .map((e) =>
      Array.from(e.children)
        .find((n) => n.localName?.toLowerCase() === "detail")
        ?.children.item(0),
    )
    .filter((e): e is Element => !!e);
  const schemas = [...(c?.schemas ?? [])];
  const seen = new Set<string>();
  for (const source of schemas) {
    let schema: Element;
    try {
      schema = parseXml(source);
    } catch {
      continue;
    }
    for (const n of Array.from(schema.children))
      if (n.localName === "element")
        seen.add(
          "{" +
            (schema.getAttribute("targetNamespace") ?? "") +
            "}" +
            (n.getAttribute("name") ?? ""),
        );
  }
  for (const element of [input, output, ...faults]) {
    if (!element || seen.has(ref(element))) continue;
    seen.add(ref(element));
    try {
      schemas.push(infer(element));
    } catch {
      /* Missing declarations surface in the review. */
    }
  }
  return {
    operation: c?.operation || input?.localName || xmlName(unit.name),
    endpoint: urlText(d),
    version: d.soap?.version ?? "1.2",
    action: d.soap?.action ?? "",
    ...(c
      ? {
          service: c.service,
          port: c.port,
          binding: c.binding,
          description: c.documentation,
        }
      : {}),
    ...(input ? { input: ref(input) } : {}),
    ...(output ? { output: ref(output) } : {}),
    ...(faults.length
      ? {
          faults: [
            ...new Set(faults.map((e) => String(e.localName) + " " + ref(e))),
          ].join("\n"),
        }
      : {}),
    schemas: schemas.join("\n"),
  };
}

function doc(text?: string) {
  return text
    ? "<wsdl:documentation>" + esc(text) + "</wsdl:documentation>"
    : "";
}
const serialize = (e: Element) => new XMLSerializer().serializeToString(e);

export function publishWsdl(items: Unit[], root: string) {
  const index = new Map(items.map((u) => [u.id, u]));
  const api = index.get(root);
  if (!api || api.kind !== "collection" || api.settings.protocol !== "SOAP")
    throw Error("WSDL Web requires a SOAP collection.");
  const config = api.settings.book?.wsdl;
  const service = config?.service || xmlName(api.name);
  const namespace = config?.namespace || "urn:" + service;
  const diagnostics: Diagnostic[] = [];
  const included = new Set([root]);
  const operations: { id: string; method: string; path: string }[] = [];
  const prefixes = new Map<string, string>();
  const schemas: string[] = [];
  const defs = new Map<string, string>();
  const handled = new Set<string>();
  const reported = new Set<string>();
  const messages: string[] = [];
  const ports = new Map<
    string,
    {
      version: string;
      endpoint: string;
      binding: string;
      service: string;
      name: string;
      ops: Set<string>;
      abstract: string[];
      bound: string[];
      description: string;
    }
  >();
  const bindings = new Set<string>();
  const services = new Map<string, string[]>();
  function report(
    id: string,
    field: string,
    message: string,
    section = "General",
    severity: Diagnostic["severity"] = "error",
    detail = "",
  ) {
    const key = identity([root, id, "wsdl", field, message, detail]);
    if (reported.has(key)) return;
    reported.add(key);
    diagnostics.push({
      id,
      key,
      code: "wsdl",
      field,
      section,
      severity,
      affected: [id],
      message,
      action: "",
      consistency: false,
    });
  }
  function addSchemas(u: Unit) {
    if (handled.has(u.id)) return;
    handled.add(u.id);
    const xml = u.settings.book?.wsdl?.schemas;
    if (!xml) return;
    try {
      const group = parseXml("<schemas>" + xml + "</schemas>");
      if (group.textContent?.trim() && !group.children.length) throw Error();
      for (const schema of Array.from(group.children)) {
        if (schema.namespaceURI !== xsd || schema.localName !== "schema")
          throw Error();
        const ns = schema.getAttribute("targetNamespace") ?? "";
        for (const n of Array.from(schema.children)) {
          if (
            n.namespaceURI !== xsd ||
            ["include", "redefine", "override"].includes(n.localName ?? "") ||
            n.hasAttribute("schemaLocation")
          )
            throw Error();
          const name = n.getAttribute("name");
          if (!name) continue;
          const key = (n.localName ?? "") + "{" + ns + "}" + name;
          const value = serialize(n);
          if (defs.has(key)) {
            if (defs.get(key) !== value)
              report(u.id, name, "Conflicting XSD declarations.", "Schemas");
            schema.removeChild(n);
          } else defs.set(key, value);
        }
        if (schema.children.length) schemas.push(serialize(schema));
      }
    } catch {
      report(
        u.id,
        "XSD",
        "Use complete inline XSD schemas without external references.",
        "Schemas",
      );
    }
  }
  if (!valid.test(service) || !namespace.trim() || /\s/.test(namespace))
    report(root, "Service", "Check the service name and target namespace.");
  for (const u of items) {
    if (u.kind !== "request" || !u.settings.book?.wsdl?.included) continue;
    const chain: Unit[] = [];
    let at: Unit | undefined = u;
    while (at && !chain.includes(at) && at.settings.book?.wsdl?.included) {
      chain.unshift(at);
      if (at.id === root) break;
      at = index.get(at.parent ?? "");
    }
    if (chain[0] !== api) continue;
    const p: WsdlPublication = {};
    for (const x of chain) {
      included.add(x.id);
      addSchemas(x);
      Object.assign(p, x.settings.book?.wsdl);
    }
    const op = p.operation ?? "",
      address = p.endpoint ?? "",
      version = p.version ?? "1.2";
    const svc = p.service || service;
    const port = p.port || "Soap" + version.replace(".", "");
    const bind = p.binding || svc + "_" + port + "Binding";
    const path = svc + "/" + port + "/" + op;
    const opId = "Op" + String(operations.length + 1);
    operations.push({ id: u.id, method: "POST", path });
    if (![op, svc, port, bind].every((n) => valid.test(n)))
      report(
        u.id,
        "Operation",
        "Enter valid XML names for the service, port, binding and operation.",
      );
    const url = URL.parse(address);
    if (!url || !/^https?:$/.test(url.protocol) || address.includes("{{"))
      report(u.id, "Endpoint", "Expected an HTTP or HTTPS endpoint.");
    if (p.action?.includes("{{"))
      report(
        u.id,
        "SOAP action",
        "Enter a public SOAP action without TGAM variables.",
      );
    if (
      u.request.soap?.contract?.style &&
      u.request.soap.contract.style !== "document/literal"
    )
      report(
        u.id,
        "Binding",
        "WSDL Web publishes document/literal operations. Review the message elements.",
        "Messages",
        "warning",
      );
    if (url?.username || url?.password || url?.search)
      report(
        u.id,
        "Endpoint",
        "The published URL contains credentials or query parameters.",
        "General",
        "warning",
        address,
      );
    if (
      address !== urlText(u.request) ||
      version !== u.request.soap?.version ||
      (p.action ?? "") !== u.request.soap.action
    )
      report(
        u.id,
        "SOAP",
        "Published endpoint, version or action differs from the request.",
        "General",
        "warning",
        JSON.stringify([address, version, p.action]),
      );
    const body = payload(u.request.body);
    const input = p.input?.startsWith("{")
      ? p.input
      : "{" + namespace + "}" + (p.input ?? "");
    if (body && p.input && input !== ref(body))
      report(
        u.id,
        "Input element",
        "The published input element differs from the SOAP body.",
        "Messages",
        "warning",
        JSON.stringify([input, ref(body)]),
      );
    const portKey = svc + "/" + port;
    let entry = ports.get(portKey);
    if (!entry) {
      if (bindings.has(bind))
        report(u.id, bind, "Use a distinct binding name for each port.");
      bindings.add(bind);
      entry = {
        service: svc,
        name: port,
        endpoint: address,
        version,
        binding: bind,
        ops: new Set(),
        abstract: [],
        bound: [],
        description:
          chain.at(-2)?.kind === "folder"
            ? (chain.at(-2)?.settings.book?.wsdl?.description ?? "")
            : "",
      };
      ports.set(portKey, entry);
    }
    if (
      entry.endpoint !== address ||
      entry.version !== version ||
      entry.binding !== bind
    )
      report(
        u.id,
        port,
        "Operations on one port must share an endpoint, SOAP version and binding.",
      );
    if (entry.ops.has(op))
      report(u.id, op, "Duplicate operation on this port.");
    entry.ops.add(op);
    const soap = version === "1.2" ? "soap12" : "soap";
    let abstract = "",
      bound = "";
    function message(
      kind: "input" | "output" | "fault",
      reference: string,
      fault = "",
    ) {
      const match = /^\{([^}]*)\}(.+)$/.exec(reference);
      const ns = match?.[1] ?? namespace,
        name = match?.[2] ?? reference;
      if (!valid.test(name) || !defs.has("element{" + ns + "}" + name))
        report(u.id, kind, "Select a declared XSD element.", "Messages");
      if (ns && !prefixes.has(ns))
        prefixes.set(ns, "m" + String(prefixes.size + 1));
      const id = opId + "_" + kind + String(messages.length);
      const attr = fault ? ' name="' + esc(fault) + '"' : "";
      messages.push(
        '<wsdl:message name="' +
          id +
          '"><wsdl:part name="parameters" element="' +
          (ns ? String(prefixes.get(ns)) + ":" : "") +
          esc(name) +
          '"/></wsdl:message>',
      );
      abstract += "<wsdl:" + kind + attr + ' message="tns:' + id + '"/>';
      bound +=
        "<wsdl:" +
        kind +
        attr +
        "><" +
        soap +
        ":" +
        (fault ? "fault" + attr : "body") +
        ' use="literal"/></wsdl:' +
        kind +
        ">";
    }
    message("input", p.input ?? "");
    if (p.output) message("output", p.output);
    else
      report(
        u.id,
        "Output",
        "No output element. This operation will be one-way.",
        "Messages",
        "warning",
      );
    const names = new Set<string>();
    for (const line of p.faults?.trim().split(/\n/).filter(Boolean) ?? []) {
      const [name = "", element = "", extra] = line.trim().split(/\s+/);
      if (!p.output || !valid.test(name) || names.has(name) || extra)
        report(
          u.id,
          "Faults",
          "Use unique fault names and define an output element.",
          "Messages",
        );
      names.add(name);
      message("fault", element, name);
    }
    const examples = (u.settings.book.examples ?? [])
      .filter((e) => e.publication !== "None")
      .map((e) => {
        const input =
          e.publication === "Response Only"
            ? undefined
            : (e.publicInput ?? e.input)?.request.body;
        const response =
          e.publication === "Request Only"
            ? undefined
            : (e.publicOutput ?? e.output);
        return {
          name: e.name,
          description: e.description,
          input,
          output: response?.body,
          status: response?.status,
        };
      });
    if (examples.length)
      report(
        u.id,
        "Examples",
        "Selected XML examples are included verbatim.",
        "Examples",
        "warning",
        JSON.stringify(examples),
      );
    const details = u.settings.book.wsdl.description;
    const tag = '<wsdl:operation name="' + esc(op) + '">';
    entry.abstract.push(tag + doc(details) + abstract + "</wsdl:operation>");
    const meta =
      '<tgam:publication tryIt="' +
      String(!!p.tryIt) +
      '">' +
      (p.authentication
        ? "<tgam:authentication>" +
          esc(p.authentication) +
          "</tgam:authentication>"
        : "") +
      examples
        .map(
          (e) =>
            '<tgam:example name="' +
            esc(e.name) +
            '">' +
            (e.description
              ? "<tgam:description>" +
                esc(e.description) +
                "</tgam:description>"
              : "") +
            (e.input !== undefined
              ? "<tgam:request>" + esc(e.input) + "</tgam:request>"
              : "") +
            (e.output !== undefined
              ? '<tgam:response status="' +
                String(e.status) +
                '">' +
                esc(e.output) +
                "</tgam:response>"
              : "") +
            "</tgam:example>",
        )
        .join("") +
      "</tgam:publication>";
    entry.bound.push(
      tag +
        "<" +
        soap +
        ':operation soapAction="' +
        esc(p.action ?? "") +
        '" style="document"/>' +
        meta +
        bound +
        "</wsdl:operation>",
    );
  }
  if (!operations.length)
    report(
      root,
      "Operations",
      "Include at least one SOAP request.",
      "Operations",
    );
  const types: string[] = [],
    concrete: string[] = [];
  for (const p of ports.values()) {
    const soap = p.version === "1.2" ? "soap12" : "soap";
    const list = services.get(p.service) ?? [];
    services.set(p.service, list);
    const b = esc(p.binding);
    types.push(
      '<wsdl:portType name="' +
        b +
        'Type">' +
        p.abstract.join("\n") +
        "</wsdl:portType>",
    );
    concrete.push(
      '<wsdl:binding name="' +
        b +
        '" type="tns:' +
        b +
        'Type"><' +
        soap +
        ':binding style="document" transport="http://schemas.xmlsoap.org/soap/http"/>' +
        p.bound.join("\n") +
        "</wsdl:binding>",
    );
    list.push(
      '<wsdl:port name="' +
        esc(p.name) +
        '" binding="tns:' +
        b +
        '">' +
        doc(p.description) +
        "<" +
        soap +
        ':address location="' +
        esc(p.endpoint) +
        '"/></wsdl:port>',
    );
  }
  const data = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<wsdl:definitions xmlns:wsdl="' +
      wsdl +
      '" xmlns:soap="' +
      wsdl +
      'soap/" xmlns:soap12="' +
      wsdl +
      'soap12/" xmlns:tgam="urn:tgam:wsdl-web" targetNamespace="' +
      esc(namespace) +
      '" xmlns:tns="' +
      esc(namespace) +
      '" ' +
      [...prefixes]
        .map(([ns, k]) => "xmlns:" + k + '="' + esc(ns) + '"')
        .join(" ") +
      ">",
    "<wsdl:types>",
    ...schemas,
    "</wsdl:types>",
    ...messages,
    ...types,
    ...concrete,
    ...Array.from(
      services,
      ([name, list]) =>
        '<wsdl:service name="' +
        esc(name) +
        '">' +
        doc(config?.description) +
        list.join("\n") +
        "</wsdl:service>",
    ),
    "</wsdl:definitions>",
  ].join("\n");
  if (data.length > 2097152 || (data.match(/</g)?.length ?? 0) > 40000)
    report(
      root,
      "WSDL",
      "This document exceeds TGAM’s WSDL import limit. Automatic templates may be unavailable.",
      "Operations",
      "warning",
    );
  return { data, operations, included, diagnostics };
}
