import type { Element } from "@xmldom/xmldom";
import { child, children, escapeXml, parseXml } from "./soap.js";
const xsd = "http://www.w3.org/2001/XMLSchema";
const attribute = (node: Element | undefined, key: string) =>
  node?.getAttribute(key) ?? "";
export const xsi = "http://www.w3.org/2001/XMLSchema-instance";

export function formModel(sources: string[]) {
  const roots = sources.map(parseXml);
  function reference(e: Element, field: string, kind: string) {
    const parts = attribute(e, field).split(":");
    const local = parts.pop();
    const ns = e.lookupNamespaceURI(parts[0] ?? null) ?? "";
    return roots
      .filter((s) => attribute(s, "targetNamespace") === ns)
      .flatMap((s) => children(s, xsd, kind))
      .find((n) => attribute(n, "name") === local);
  }
  function field(node: Element, choice: boolean) {
    const ref = node.hasAttribute("ref")
      ? reference(node, "ref", "element")
      : node;
    if (!ref) return;
    const name = attribute(ref, "name");
    if (!/^[_\p{L}][\p{L}\p{N}_.-]*$/u.test(name)) return;
    const schema = roots.find((r) => r === ref.parentNode || r.contains(ref));
    const qualified =
      ref.parentNode === schema ||
      (attribute(ref, "form") || attribute(schema, "elementFormDefault")) ===
        "qualified";
    const ns = qualified ? attribute(schema, "targetNamespace") : "";
    const type =
      child(ref, xsd, "complexType") ?? reference(ref, "type", "complexType");
    const restriction = child(
      child(ref, xsd, "simpleType") ?? reference(ref, "type", "simpleType"),
      xsd,
      "restriction",
    );
    const options = children(restriction, xsd, "enumeration").map((e) =>
      attribute(e, "value"),
    );
    const initial = attribute(ref, "fixed") || attribute(ref, "default");
    return {
      name,
      ns,
      choice,
      type,
      options,
      initial,
      required: attribute(node, "minOccurs") !== "0",
      multiple: !["", "0", "1"].includes(attribute(node, "maxOccurs")),
      label: attribute(ref, "type") || attribute(restriction, "base"),
      xml:
        "<" +
        name +
        ' xmlns="' +
        escapeXml(ns) +
        '">' +
        escapeXml(initial) +
        "</" +
        name +
        ">",
    };
  }
  type Field = NonNullable<ReturnType<typeof field>>;
  function members(parent?: Element, depth = 0, choice = false): Field[] {
    if (!parent || depth > 24) return [];
    const rows: Field[] = [];
    for (const node of Array.from(parent.children)) {
      if (node.namespaceURI !== xsd || attribute(node, "maxOccurs") === "0")
        continue;
      if (node.localName === "element") {
        const next = field(node, choice);
        if (next) rows.push(next);
      } else if (
        ["all", "choice", "sequence", "complexContent", "extension"].includes(
          node.localName ?? "",
        )
      ) {
        rows.push(
          ...members(node, depth + 1, choice || node.localName === "choice"),
        );
      }
    }
    return rows;
  }
  return {
    roots: roots.flatMap((r) => members(r)),
    members,
    attributes: (type?: Element) =>
      children(type, xsd, "attribute")
        .map((a) => attribute(a, "name"))
        .filter((n) => /^[_\p{L}][\p{L}\p{N}_.-]*$/u.test(n) && n !== "xmlns"),
  };
}
