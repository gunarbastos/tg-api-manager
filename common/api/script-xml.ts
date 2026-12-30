import { DOMParser, XMLSerializer, type Node as XmlNode } from "@xmldom/xmldom";
import { useNamespaces } from "xpath";
import {
  readEnvelope,
  inspectSoap,
  soapFaultReason,
  envelope,
  soapSource,
} from "./soap.js";
import { inspectParts } from "./soap-mime.js";
export const xml = {
  requestedToken(source: string) {
    const { body } = readEnvelope(source);
    const trust = [
      "http://schemas.xmlsoap.org/ws/2005/02/trust",
      "http://docs.oasis-open.org/ws-sx/ws-trust/200512",
      "http://docs.oasis-open.org/ws-sx/ws-trust/200802",
    ];
    const responses = Array.from(body.children).flatMap((n) =>
      n.localName === "RequestSecurityTokenResponseCollection" &&
      trust.includes(n.namespaceURI ?? "")
        ? Array.from(n.children)
        : [n],
    );
    const tokens = responses.flatMap((r) =>
      r.localName === "RequestSecurityTokenResponse" &&
      trust.includes(r.namespaceURI ?? "")
        ? Array.from(r.children)
            .filter(
              (n) =>
                n.localName === "RequestedSecurityToken" &&
                n.namespaceURI === r.namespaceURI,
            )
            .flatMap((n) => Array.from(n.children))
        : [],
    );
    if (tokens.length !== 1 || !tokens[0])
      throw Error("Expected a single WS-Trust token.");
    return new XMLSerializer().serializeToString(tokens[0]);
  },
  soapParts: inspectParts,
  soap: inspectSoap,
  soapFaultReason,
  envelope,
  soapBody(source: string, replacement?: string) {
    const { body, range } = soapSource(source);
    return replacement === undefined
      ? range(body).inner
      : range(body).fill(replacement);
  },
  parse(source: string) {
    if (typeof source !== "string") throw Error("Expected XML source");
    if (/<!ENTITY\s/.test(source))
      throw Error("Explicit entity resolution required");
    return new DOMParser({
      locator: true,
      onError(_level, message, context: unknown) {
        const loc = (
          context as { locator?: { lineNumber: number; columnNumber: number } }
        ).locator;
        throw Error(
          message +
            " at " +
            String(loc?.lineNumber ?? 1) +
            ":" +
            String(loc?.columnNumber ?? 1),
        );
      },
    }).parseFromString(source, "application/xml");
  },
  query(
    node: XmlNode,
    expression: string,
    namespaces: Record<string, string> = {},
  ) {
    return useNamespaces(namespaces)(expression, node as unknown as Node);
  },
  serialize(node: XmlNode) {
    return new XMLSerializer().serializeToString(node);
  },
};
