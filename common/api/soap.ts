import { DOMParser, XMLSerializer, type Element } from "@xmldom/xmldom";
import type { Entry, Item, SoapSettings } from "./rest.js";

export function inheritProtocol(item: Item, ancestors: Entry[]) {
  if (ancestors[0]?.settings.protocol === "SOAP") {
    if (item.kind === "request") {
      const version =
        ancestors.findLast((a) => a.settings.soapVersion)?.settings
          .soapVersion ?? "1.2";
      Object.assign(item.request, {
        method: "POST",
        mode: "SOAP",
        soap: { version, action: "" },
        body: envelope(version),
      });
    } else if (item.kind === "folder") item.settings.protocol = "SOAP";
  }
}

export const envelopes = {
  "1.1": "http://schemas.xmlsoap.org/soap/envelope/",
  "1.2": "http://www.w3.org/2003/05/soap-envelope",
};

export function envelope(
  version: SoapSettings["version"],
  body = "",
  headers = "",
  declarations = "",
) {
  return [
    `<env:Envelope xmlns:env="${envelopes[version]}"${declarations}>`,
    headers
      ? "  <env:Header>\n" + headers + "\n  </env:Header>"
      : "  <env:Header/>",
    "  <env:Body>",
    body || "    ",
    "  </env:Body>",
    "</env:Envelope>",
  ].join("\n");
}

// Inspection never uses the scripting resolver or dereferences a URI. A
// rejected document remains available as text in the request/response editor.
export function parseXml(source: string) {
  if (
    typeof source !== "string" ||
    source.length > 2097152 ||
    (source.match(/</g)?.length ?? 0) > 40000
  )
    throw Error("XML exceeds the inspection limit.");
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source))
    throw Error("DTD and entity declarations are unsupported.");
  if (source.includes("\0")) throw Error("Malformed XML.");
  const root = new DOMParser({
    onError() {
      throw Error("Malformed XML.");
    },
  }).parseFromString(source, "application/xml").documentElement;
  if (!root) throw Error("Malformed XML.");
  return root;
}

export function children(
  node: Element | undefined,
  ns: string | null,
  name: string,
) {
  return Array.from(node?.children ?? []).filter(
    (e) => e.namespaceURI === ns && e.localName === name,
  );
}
export function child(
  node: Element | undefined,
  ns: string | null,
  name: string,
) {
  return children(node, ns, name)[0];
}

export function readEnvelope(source: string) {
  const root = parseXml(source);
  const ns = root.namespaceURI;
  const version =
    ns === envelopes["1.1"] ? "1.1" : ns === envelopes["1.2"] ? "1.2" : null;
  const body = child(root, ns, "Body");
  if (
    !version ||
    root.localName !== "Envelope" ||
    !body ||
    children(root, ns, "Body").length !== 1
  )
    throw Error("Expected a SOAP envelope with one Body.");
  return { version, body } as const;
}

export function inspectSoap(source: string) {
  const { version, body } = readEnvelope(source);
  const ns = body.namespaceURI;
  const fault = child(body, ns, "Fault");
  if (!fault) return { version, fault: null };
  const legacy = version === "1.1";
  const part = (name: string) =>
    (legacy ? child(fault, null, name) : undefined) ?? child(fault, ns, name);
  const text = (e?: Element) => e?.textContent?.trim() ?? "";
  const code = part("Code");
  const subcodes: string[] = [];
  for (
    let sub = child(code, ns, "Subcode");
    sub;
    sub = child(sub, ns, "Subcode")
  )
    subcodes.push(text(child(sub, ns, "Value")));
  const detail = part(legacy ? "detail" : "Detail");
  return {
    version,
    fault: {
      code: text(legacy ? part("faultcode") : child(code, ns, "Value")),
      subcodes,
      reason: legacy
        ? text(part("faultstring"))
        : children(part("Reason"), ns, "Text").map(text).join("\n"),
      role: text(part(legacy ? "faultactor" : "Role")),
      node: text(part("Node")),
      detail: detail ? new XMLSerializer().serializeToString(detail) : "",
    },
  };
}

// Track source spans alongside the parsed tree. Serializing a DOM can change
// prefixes, line endings and signature inputs even on an untouched envelope.
export function soapSource(source: string) {
  const { body } = readEnvelope(source);
  const root = body.parentNode as Element;
  const nodes = [root, ...Array.from(root.getElementsByTagName("*"))];
  type Span = {
    start: number;
    content: number;
    end: number;
    after: number;
    empty: boolean;
  };
  const stack: Span[] = [];
  const spans = new Map<Element, Span>();
  let next = 0;
  for (const token of source.matchAll(
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(?:"[^"]*"|'[^']*'|[^<>"'])*>/g,
  )) {
    const text = token[0];
    if (text.startsWith("<!") || text.startsWith("<?")) continue;
    const start = token.index,
      after = start + text.length;
    if (text.startsWith("</")) {
      const span = stack.pop();
      if (!span) throw Error("Malformed XML.");
      span.end = start;
      span.after = after;
    } else {
      const node = nodes[next++];
      if (!node || node.tagName !== text.slice(1).split(/[\s/>]/, 1)[0])
        throw Error("Malformed XML.");
      const span = {
        start,
        content: after,
        end: after,
        after,
        empty: text.endsWith("/>"),
      };
      spans.set(node, span);
      if (!span.empty) stack.push(span);
    }
  }
  if (stack.length || next !== nodes.length) throw Error("Malformed XML.");
  function range(node: Element) {
    const span = spans.get(node);
    if (!span) throw Error("Malformed XML.");
    const { start, content, end, after, empty } = span;
    const inner = source.slice(content, end);
    const outer = source.slice(start, after);
    const before = source.slice(0, start),
      rest = source.slice(after);
    const prefix = empty
      ? source.slice(0, content - 2) + ">"
      : source.slice(0, content);
    const suffix = empty ? "</" + node.tagName + ">" + rest : source.slice(end);
    return {
      inner,
      swapBefore(previous: Element) {
        const other = spans.get(previous);
        if (
          !other ||
          other.after > start ||
          previous.parentNode !== node.parentNode
        )
          throw Error("Invalid element order.");
        return (
          source.slice(0, other.start) +
          outer +
          source.slice(other.after, start) +
          source.slice(other.start, other.after) +
          rest
        );
      },
      outer,
      prefix,
      suffix,
      replace: (xml: string) => before + xml + rest,
      fill: (xml: string) => (xml === inner ? source : prefix + xml + suffix),
      attribute: (key: string, value: string | null) => {
        const opening = source.slice(start, content);
        const insert =
          value === null ? "" : " " + key + '="' + escapeXml(value) + '"';
        let tag = opening,
          found = false;
        for (const match of opening.matchAll(
          /\s+([^\s=]+)\s*=\s*(?:"[^"]*"|'[^']*')/g,
        ))
          if (match[1] === key) {
            tag =
              opening.slice(0, match.index) +
              insert +
              opening.slice(match.index + match[0].length);
            found = true;
            break;
          }
        if (!found) tag = opening.replace(/\/?>$/, (last) => insert + last);
        return before + tag + source.slice(content);
      },
    };
  }
  return { body, range };
}
export function escapeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
export function soapFaultReason(source: string) {
  try {
    const fault = inspectSoap(source).fault;
    if (fault)
      return ("SOAP Fault " + fault.code + " " + fault.reason)
        .trim()
        .slice(0, 4000);
  } catch {
    /* A malformed response is distinct from a SOAP Fault. */
  }
  return "";
}
