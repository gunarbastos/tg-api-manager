import { XMLSerializer, type Element } from "@xmldom/xmldom";
import { child, children, envelope, parseXml, escapeXml } from "./soap.js";
import type { WsdlPublication } from "./interchange.js";
import type { SoapSettings } from "./rest.js";

const wsdl2 = "http://www.w3.org/ns/wsdl";
const soap2 = wsdl2 + "/soap";
export type Generation = {
  mode: "Required" | "All" | "Examples" | "Placeholders" | "Empty";
  defaults: boolean;
};
const standard: Generation = { mode: "Required", defaults: true };
const wsdl = "http://schemas.xmlsoap.org/wsdl/";
const xsd = "http://www.w3.org/2001/XMLSchema";
const bindings = {
  "1.1": wsdl + "soap/",
  "1.2": wsdl + "soap12/",
};
const transport = "http://schemas.xmlsoap.org/soap/http";
const attr = (e: Element | undefined, key: string) =>
  e?.getAttribute(key) ?? "";
const name = (e: Element) => attr(e, "name");
const target = (e: Element) => attr(e, "targetNamespace");
const key = (kind: string, ns: string, local: string) =>
  [kind, ns, local].join("\0");

function qname(node: Element, field: string) {
  const value = attr(node, field).trim();
  const parts = value.split(":");
  const local = parts.pop();
  const ns = node.lookupNamespaceURI(parts[0] ?? null);
  if (ns && ns.length > 4096)
    throw Error("WSDL and schemas exceed the import limit.");
  if (!local || parts.length > 1 || (parts.length && !ns))
    throw Error("Invalid qualified name · " + value);
  return { ns: ns ?? "", local };
}

type Index = Map<string, Element>;
function lookup(index: Index, kind: string, node: Element, field: string) {
  const { ns, local } = qname(node, field);
  const result = index.get(key(kind, ns, local));
  if (!result) throw Error("Missing " + kind + " · {" + ns + "}" + local);
  return result;
}

export interface Operation {
  name: string;
  generate: (options?: Generation) => ReturnType<typeof finish>;
}
export interface Port {
  name: string;
  address: string;
  operations: Operation[];
  problem: string;
}
export interface Service {
  name: string;
  ports: Port[];
}

// Build a closed index of the explicitly selected WSDL and XSD documents.
// QName resolution never follows schemaLocation, import, policy or xml:base URLs.
export function readWsdl(sources: string[]) {
  if (
    sources.length > 32 ||
    sources.reduce((n, s) => n + s.length, 0) > 2097152
  )
    throw Error("WSDL and schemas exceed the import limit.");
  const index: Index = new Map();
  let operationCount = 0;
  const services: Service[] = [];
  const definitions: Element[] = [];
  const warnings = new Set<string>();
  const schemas: Element[] = [];
  function register(container: Element, kinds: string[]) {
    if (target(container).length > 4096)
      throw Error("WSDL and schemas exceed the import limit.");
    for (const kind of kinds) {
      for (const entry of children(container, container.namespaceURI, kind)) {
        const id = key(kind, target(container), name(entry));
        if (index.has(id)) throw Error("Duplicate definition · " + name(entry));
        index.set(id, entry);
      }
    }
  }
  for (const source of sources) {
    const root = parseXml(source);
    if (root.namespaceURI === wsdl2 && root.localName === "description") {
      definitions.push(root);
      register(root, ["interface", "binding"]);
      for (const types of children(root, wsdl2, "types"))
        schemas.push(...children(types, xsd, "schema"));
    } else if (root.namespaceURI === wsdl && root.localName === "definitions") {
      definitions.push(root);
      register(root, ["message", "portType", "binding"]);
      for (const types of children(root, wsdl, "types"))
        schemas.push(...children(types, xsd, "schema"));
    } else if (root.namespaceURI === xsd && root.localName === "schema")
      schemas.push(root);
    else throw Error("Expected WSDL 1.1, WSDL 2.0 or XML Schema.");
    for (const e of root.getElementsByTagName("*")) {
      if (
        /\/policy\/?$|\/ws-policy\/?$/i.test(e.namespaceURI ?? "") ||
        e.localName === "PolicyReference" ||
        Array.from(e.attributes).some((a) => a.localName === "PolicyURIs")
      )
        warnings.add("WS-Policy detected. Configure security manually.");
      if (
        (e.namespaceURI === wsdl && e.localName === "import") ||
        (e.namespaceURI === xsd &&
          ["include", "import", "redefine"].includes(e.localName ?? ""))
      )
        warnings.add(
          "Only selected files are used. External references are never fetched.",
        );
    }
  }
  for (const schema of schemas)
    register(schema, ["element", "complexType", "simpleType"]);
  for (const root of definitions) {
    if (root.namespaceURI === wsdl2) {
      for (const service of children(root, wsdl2, "service")) {
        const ports = children(service, wsdl2, "endpoint").map((port) => {
          const choice = readEndpoint(index, port, service);
          operationCount += choice.operations.length;
          if (operationCount > 10000)
            throw Error("WSDL and schemas exceed the import limit.");
          return choice;
        });
        services.push({ name: name(service) + " · " + target(root), ports });
      }
      continue;
    }
    for (const service of children(root, wsdl, "service")) {
      const ports = children(service, wsdl, "port").map((port) => {
        const choice = readPort(index, port);
        // Many ports may all reference the same large binding.
        operationCount += choice.operations.length;
        if (operationCount > 10000)
          throw Error("WSDL and schemas exceed the import limit.");
        return choice;
      });
      services.push({ name: name(service) + " · " + target(root), ports });
    }
  }
  if (!services.length) throw Error("No WSDL 1.1 service found.");
  return { services, warnings: [...warnings] };
}

function readPort(index: Index, port: Element): Port {
  const result: Port = {
    name: name(port),
    address: "",
    operations: [],
    problem: "",
  };
  try {
    const binding = lookup(index, "binding", port, "binding");
    const version = child(binding, bindings["1.2"], "binding") ? "1.2" : "1.1";
    const ns = bindings[version];
    const config = child(binding, ns, "binding");
    if (!config || attr(config, "transport") !== transport)
      throw Error("Only SOAP HTTP bindings are supported.");
    const address = attr(child(port, ns, "address"), "location");
    if (
      address.length > 32768 ||
      !/^https?:\/\//i.test(address) ||
      address.includes("{{")
    )
      throw Error("Expected an HTTP or HTTPS endpoint.");
    result.address = address;
    const portType = lookup(index, "portType", binding, "type");
    for (const op of children(binding, wsdl, "operation")) {
      result.operations.push({
        name: name(op),
        generate(options = standard) {
          const action = child(op, ns, "operation");
          const style =
            attr(action, "style") || attr(config, "style") || "document";
          const input = child(op, wsdl, "input");
          const body = child(input, ns, "body");
          const headers = children(input, ns, "header");
          if (
            !["document", "rpc"].includes(style) ||
            !body ||
            [body, ...headers].some(
              (e) => !["literal", "encoded"].includes(attr(e, "use")),
            )
          )
            throw Error("Unsupported SOAP binding style or encoding.");
          const matches = children(portType, wsdl, "operation").filter(
            (e) => name(e) === name(op),
          );
          const request = child(matches[0], wsdl, "input");
          if (!request || matches.length !== 1)
            throw Error("Missing or ambiguous operation input.");
          const soap = {
            version,
            action: attr(action, "soapAction"),
          } satisfies SoapSettings;
          const message = lookup(index, "message", request, "message");
          const render = xmlTemplate(index, options);
          const header = headers
            .map((h) =>
              render.parts(
                lookup(index, "message", h, "message"),
                attr(h, "part"),
              ),
            )
            .join("\n");
          let content = render.parts(message, body.getAttribute("parts"));
          const encoded = attr(body, "use") === "encoded";
          if (style === "rpc") {
            const local = validName(name(op));
            const uri =
              attr(body, "namespace") || target(binding.parentNode as Element);
            const encoding = encoded
              ? ' env:encodingStyle="' +
                escapeXml(
                  attr(body, "encodingStyle") ||
                    (version === "1.1"
                      ? "http://schemas.xmlsoap.org/soap/encoding/"
                      : "http://www.w3.org/2003/05/soap-encoding"),
                ) +
                '"'
              : "";
            content =
              "<rpc:" +
              local +
              ' xmlns:rpc="' +
              escapeXml(uri) +
              '"' +
              encoding +
              ">" +
              content +
              "</rpc:" +
              local +
              ">";
          }
          const xml = envelope(
            version,
            options.mode === "Empty" ? "" : content,
            header,
            render.declarations(),
          );
          if (xml.length > 1048576 || soap.action.length > 32768)
            throw Error("Recursive or oversized schema.");
          if (xml.includes("{{") || soap.action.includes("{{"))
            throw Error("WSDL contains a TGAM variable expression.");
          const output = child(matches[0], wsdl, "output");
          if (output)
            try {
              for (const part of children(
                lookup(index, "message", output, "message"),
                wsdl,
                "part",
              ))
                if (part.hasAttribute("element"))
                  render.include(lookup(index, "element", part, "element"));
            } catch {
              render.warnings.add("Missing response schema.");
            }
          return finish(
            port,
            binding,
            op,
            style + "/" + attr(body, "use"),
            result.address,
            xml,
            soap,
            render,
            index,
            matches[0] ?? op,
          );
        },
      });
    }
    if (!result.operations.length) throw Error("No binding operations found.");
  } catch (error) {
    result.problem =
      error instanceof Error ? error.message : "Unsupported binding.";
  }
  return result;
}

function validName(value: string) {
  if (value.length > 512 || !/^[_\p{L}][\p{L}\p{N}_.-]*$/u.test(value))
    throw Error("Invalid schema element name.");
  return value;
}
function readEndpoint(index: Index, port: Element, service: Element): Port {
  const address = attr(port, "address");
  const result: Port = {
    name: name(port),
    address,
    operations: [],
    problem: "",
  };
  try {
    const binding = lookup(index, "binding", port, "binding");
    const protocol = binding.getAttributeNS(soap2, "protocol");
    if (
      attr(binding, "type") !== soap2 ||
      (protocol &&
        ![transport, "http://www.w3.org/2003/05/soap/bindings/HTTP/"].includes(
          protocol,
        ))
    )
      throw Error("Only SOAP HTTP bindings are supported.");
    if (
      !/^https?:\/\//i.test(address) ||
      address.includes("{{") ||
      address.length > 32768
    )
      throw Error("Expected an HTTP or HTTPS endpoint.");
    const iface = lookup(
      index,
      "interface",
      binding.hasAttribute("interface") ? binding : service,
      "interface",
    );
    const bound = children(binding, wsdl2, "operation");
    for (const operation of children(iface, wsdl2, "operation")) {
      const op = bound.find((e) => qname(e, "ref").local === name(operation));
      result.operations.push({
        name: name(operation),
        generate(options = standard) {
          const render = xmlTemplate(index, options);
          const input = child(operation, wsdl2, "input");
          if (!input) throw Error("Missing or ambiguous operation input.");
          const content =
            attr(input, "element") === "#none"
              ? ""
              : render.element(lookup(index, "element", input, "element"), 2);
          const output = child(operation, wsdl2, "output");
          if (output && !attr(output, "element").startsWith("#"))
            try {
              render.include(lookup(index, "element", output, "element"));
            } catch {
              render.warnings.add("Missing response schema.");
            }
          const version =
            binding.getAttributeNS(soap2, "version") === "1.1" ? "1.1" : "1.2";
          const action = op?.getAttributeNS(soap2, "action") ?? "";
          const xml = envelope(
            version,
            options.mode === "Empty" ? "" : content,
            "",
            render.declarations(),
          );
          return finish(
            port,
            binding,
            operation,
            "document/literal",
            address,
            xml,
            { version, action },
            render,
            index,
            operation,
          );
        },
      });
    }
    if (!result.operations.length) throw Error("No binding operations found.");
  } catch (e) {
    result.problem = e instanceof Error ? e.message : "Unsupported binding.";
  }
  return result;
}

function finish(
  port: Element,
  binding: Element,
  operation: Element,
  style: string,
  address: string,
  body: string,
  soap: SoapSettings,
  render: ReturnType<typeof xmlTemplate>,
  index: Index,
  abstract: Element,
) {
  if (body.length > 1048576 || soap.action.length > 32768)
    throw Error("Recursive or oversized schema.");
  if (body.includes("{{") || soap.action.includes("{{"))
    throw Error("WSDL contains a TGAM variable expression.");
  const service = port.parentNode as Element;
  const policies = new Set<string>();
  for (const node of [service, port, binding, operation])
    for (const e of Array.from(node.getElementsByTagName("*"))) {
      if (/securitypolicy|ws-policy|\/policy\/?$/i.test(e.namespaceURI ?? ""))
        policies.add(e.localName ?? "");
    }
  // Resolve references while the source index is available. Only the public
  // message elements and their reachable declarations are needed afterwards.
  const ns = target(service.parentNode as Element);
  function messageRef(node: Element | undefined) {
    if (!node) return "";
    try {
      const part =
        node.namespaceURI === wsdl2
          ? node
          : children(
              lookup(index, "message", node, "message"),
              wsdl,
              "part",
            ).find((p) => p.hasAttribute("element"));
      if (!part || attr(part, "element").startsWith("#")) return "";
      const element = lookup(index, "element", part, "element");
      render.include(element);
      const q = qname(part, "element");
      return "{" + q.ns + "}" + q.local;
    } catch {
      return "";
    }
  }
  const faults = children(abstract, wsdl, "fault")
    .map((f) => [name(f), messageRef(f)])
    .filter(([, ref]) => ref)
    .map((pair) => pair.join(" "))
    .join("\n");
  const input = messageRef(child(abstract, abstract.namespaceURI, "input"));
  const output = messageRef(child(abstract, abstract.namespaceURI, "output"));
  const contract = {
    service: name(service),
    port: name(port),
    operation: name(operation),
    binding: name(binding),
    style,
    documentation: [service, operation]
      .map((n) =>
        child(n, n.namespaceURI, "documentation")?.textContent?.trim(),
      )
      .filter(Boolean)
      .join("\n")
      .slice(0, 32768),
    schemas: render.schemas(),
    policies: [...policies].slice(0, 128),
    baseline: { body, address, version: soap.version, action: soap.action },
  };
  if (JSON.stringify(contract).length > 2097152)
    throw Error("WSDL and schemas exceed the import limit.");
  const extension = "urn:tgam:wsdl-web";
  const meta = child(operation, extension, "publication");
  const examples = meta
    ? children(meta, extension, "example").map((e) => {
        const response = child(e, extension, "response");
        return {
          name: attr(e, "name"),
          description: child(e, extension, "description")?.textContent ?? "",
          input: child(e, extension, "request")?.textContent,
          output: response?.textContent,
          status: Number(response?.getAttribute("status")),
        };
      })
    : [];
  const documentation = (node: Element) =>
    child(node, node.namespaceURI, "documentation")?.textContent?.trim() ?? "";
  const publication = {
    service: contract.service,
    namespace: ns,
    port: contract.port,
    binding: contract.binding,
    endpoint: address,
    version: soap.version,
    operation: contract.operation,
    action: soap.action,
    description: documentation(abstract) || documentation(operation),
    ...(meta?.hasAttribute("tryIt")
      ? { tryIt: attr(meta, "tryIt") === "true" }
      : {}),
    authentication:
      (meta && child(meta, extension, "authentication")?.textContent) ||
      contract.policies.join(", "),
    input,
    output,
    faults,
    schemas: contract.schemas.join("\n"),
  };
  return {
    body,
    wsdl: publication satisfies WsdlPublication,
    serviceDescription: documentation(service),
    portDescription: documentation(port),
    examples,
    soap: { ...soap, contract },
    warnings: [...render.warnings],
  };
}

// Retain the declarations reachable from this operation. Remove location
// directives, annotations and unused services before anything is persisted.
function xmlTemplate(index: Index, options: Generation) {
  const namespaces = new Map<string, string>();
  const warnings = new Set<string>();
  const needed = new Map<Element, Set<Element>>();
  let budget = 512;
  function include(node: Element) {
    let declaration = node;
    while (
      declaration.parentNode?.nodeType === 1 &&
      (declaration.parentNode as Element).localName !== "schema"
    )
      declaration = declaration.parentNode as Element;
    const schema = declaration.parentNode as Element;
    if (schema.namespaceURI !== xsd || schema.localName !== "schema") return;
    const items = needed.get(schema) ?? new Set<Element>();
    if (items.has(declaration)) return;
    items.add(declaration);
    needed.set(schema, items);
    if (items.size > 512) throw Error("Recursive or oversized schema.");
    for (const part of [
      declaration,
      ...Array.from(declaration.getElementsByTagName("*")),
    ]) {
      for (const field of ["type", "base", "ref"]) {
        if (!part.hasAttribute(field)) continue;
        const { ns, local } = qname(part, field);
        for (const kind of field === "ref"
          ? ["element"]
          : ["complexType", "simpleType"]) {
          const dependency = index.get(key(kind, ns, local));
          if (dependency) include(dependency);
        }
      }
    }
  }
  function schemas() {
    return Array.from(needed, ([schema, items]) => {
      const copy = schema.cloneNode(false) as Element;
      for (let n = schema.parentNode; n?.nodeType === 1; n = n.parentNode)
        for (const a of Array.from((n as Element).attributes))
          if (a.name.startsWith("xmlns") && !copy.hasAttribute(a.name))
            copy.setAttributeNS(
              "http://www.w3.org/2000/xmlns/",
              a.name,
              a.value,
            );
      for (const item of items) copy.appendChild(item.cloneNode(true));
      for (const a of Array.from(
        copy.getElementsByTagNameNS(xsd, "annotation"),
      ))
        a.parentNode?.removeChild(a);
      return new XMLSerializer().serializeToString(copy);
    });
  }
  function tagName(ns: string, local: string) {
    if (!ns) return validName(local);
    if (!namespaces.has(ns))
      namespaces.set(ns, "m" + String(namespaces.size + 1));
    return String(namespaces.get(ns)) + ":" + validName(local);
  }
  function value(node: Element) {
    const type = attr(node, "type").split(":").pop();
    const first = node.getElementsByTagNameNS(xsd, "enumeration")[0];
    const example = first
      ? attr(first, "value")
      : type === "boolean"
        ? "true"
        : type === "date"
          ? "2026-01-01"
          : /int|decimal|double|long|float/i.test(type ?? "")
            ? "1"
            : "example";
    const initial =
      options.mode === "Placeholders"
        ? "[" + name(node) + "]"
        : options.mode === "Examples"
          ? example
          : "";
    return escapeXml(
      options.defaults
        ? (node.getAttribute("fixed") ??
            node.getAttribute("default") ??
            initial)
        : initial,
    );
  }
  const active = new Set<Element>();
  function element(node: Element, depth: number): string {
    if (--budget < 0 || depth > 24)
      throw Error("Recursive or oversized schema.");
    if (node.hasAttribute("ref")) node = lookup(index, "element", node, "ref");
    include(node);
    let schema = node;
    while (schema.parentNode?.nodeType === 1 && schema.localName !== "schema")
      schema = schema.parentNode as Element;
    const qualified =
      schema === node.parentNode ||
      (attr(node, "form") || attr(schema, "elementFormDefault")) ===
        "qualified";
    const tag = tagName(qualified ? target(schema) : "", name(node));
    let type = child(node, xsd, "complexType");
    if (node.hasAttribute("type")) {
      const t = qname(node, "type");
      if (t.ns !== xsd && !index.has(key("simpleType", t.ns, t.local)))
        type = lookup(index, "complexType", node, "type");
    }
    if (active.has(node)) throw Error("Recursive or oversized schema.");
    active.add(node);
    const indent = "  ".repeat(depth);
    const fields: string[] = [];
    function group(parent: Element, level: number) {
      if (level > 24 || --budget < 0)
        throw Error("Recursive or oversized schema.");
      for (const item of Array.from(parent.children)) {
        if (
          item.namespaceURI !== xsd ||
          item.localName === "annotation" ||
          attr(item, "maxOccurs") === "0"
        )
          continue;
        const optional = attr(item, "minOccurs") === "0";
        if (optional && options.mode === "Required") continue;
        const count = Math.max(1, Number(attr(item, "minOccurs") || 1));
        if (!Number.isSafeInteger(count) || count > 512)
          throw Error("Recursive or oversized schema.");
        for (let i = 0; i < count; i++) {
          if (item.localName === "element") {
            const ref = item.hasAttribute("ref")
              ? lookup(index, "element", item, "ref")
              : item;
            if (optional && active.has(ref)) continue;
            fields.push(element(item, depth + 1));
          } else if (
            ["sequence", "all", "choice"].includes(item.localName ?? "")
          )
            group(item, level + 1);
        }
        if (parent.localName === "choice") {
          warnings.add("Only the first schema choice is shown.");
          break;
        }
      }
    }
    if (type) group(type, 0);
    const attrs = children(type, xsd, "attribute")
      .filter(
        (a) =>
          attr(a, "use") !== "prohibited" &&
          (options.mode !== "Required" || attr(a, "use") === "required"),
      )
      .map((a) => " " + validName(name(a)) + '="' + value(a) + '"')
      .join("");
    const inner = fields.length
      ? "\n" + fields.join("\n") + "\n" + indent
      : type
        ? ""
        : value(node);
    active.delete(node);
    return indent + "<" + tag + attrs + ">" + inner + "</" + tag + ">";
  }
  return {
    warnings,
    element,
    include,
    schemas,
    parts(message: Element, selected: string | null) {
      const all = children(message, wsdl, "part");
      const parts =
        selected === null
          ? all
          : selected
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .map((id) => {
                const part = all.find((p) => name(p) === id);
                if (!part) throw Error("Missing message part · " + id);
                return part;
              });
      return parts
        .map((p) => {
          if (p.hasAttribute("element"))
            return element(lookup(index, "element", p, "element"), 2);
          if (p.hasAttribute("type")) {
            const tag = validName(name(p)),
              t = qname(p, "type");
            return (
              "<" +
              tag +
              ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="' +
              tagName(t.ns, t.local) +
              '">' +
              value(p) +
              "</" +
              tag +
              ">"
            );
          }
          throw Error("Expected an element-based message part.");
        })
        .join("\n");
    },
    declarations() {
      return Array.from(
        namespaces,
        ([ns, prefix]) => " xmlns:" + prefix + '="' + escapeXml(ns) + '"',
      ).join("");
    },
  };
}
