import { DOMParser, XMLSerializer, type Node as XmlNode } from "@xmldom/xmldom";
import { useNamespaces } from "xpath";
export const xml = {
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
