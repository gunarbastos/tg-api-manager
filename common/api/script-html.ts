// HTML stays in the guest. parse5 constructs inert trees with no browser,
// resource loader or event handlers.
import {
  parse,
  parseFragment,
  serialize,
  serializeOuter,
  defaultTreeAdapter as adapter,
  type DefaultTreeAdapterTypes as Tree,
} from "parse5";

type Match = (element: Tree.Element) => boolean;
function attribute(element: Tree.Element, key: string) {
  const normalized = key.toLowerCase();
  return element.attrs.find((attr) => attr.name.toLowerCase() === normalized);
}
function selector(input: string): Match {
  const invalid = () =>
    new Error("Invalid or unsupported CSS selector near " + input.slice(0, 40));
  function take(pattern: RegExp) {
    const match = pattern.exec(input);
    if (match) input = input.slice(match[0].length);
    return match;
  }
  function compound(): Match {
    const parts: Match[] = [];
    const tag = take(/^(?:\*|[\w-]+)/)?.[0].toLowerCase();
    if (tag) parts.push((e) => tag === "*" || e.tagName.toLowerCase() === tag);
    while (input) {
      const ident = take(/^([.#])([\w-]+)/);
      if (ident) {
        const name = ident[2] ?? "";
        parts.push((e) =>
          ident[1] === "#"
            ? attribute(e, "id")?.value === name
            : !!attribute(e, "class")?.value.split(/\s+/).includes(name),
        );
        continue;
      }
      const attr = take(
        /^\[\s*([\w:-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([\w-]+))\s*)?\]/,
      );
      if (!attr) break;
      const [, key = "", operator] = attr,
        expected = attr[3] ?? attr[4] ?? attr[5] ?? "";
      parts.push((e) => {
        const v = attribute(e, key)?.value;
        if (v === undefined) return false;
        switch (operator) {
          case undefined:
            return true;
          case "=":
            return v === expected;
          case "|=":
            return v === expected || v.startsWith(expected + "-");
          case "^=":
            return !!expected && v.startsWith(expected);
          case "$=":
            return !!expected && v.endsWith(expected);
          case "*=":
            return !!expected && v.includes(expected);
          default:
            return !!expected && v.split(/\s+/).includes(expected);
        }
      });
    }
    if (!parts.length) throw invalid();
    return (e) => parts.every((test) => test(e));
  }
  function path(): Match {
    let current = compound();
    while (input) {
      const space = take(/^\s+/);
      if (!input || input.startsWith(",")) break;
      const direct = !!take(/^>\s*/);
      if (!space && !direct) throw invalid();
      const base = current,
        right = compound();
      current = (e) => {
        if (!right(e)) return false;
        for (
          let parent = e.parentNode;
          parent && "tagName" in parent;
          parent = parent.parentNode
        ) {
          if (base(parent)) return true;
          if (direct) break;
        }
        return false;
      };
    }
    return current;
  }
  take(/^\s+/);
  const alternatives = [path()];
  while (take(/^,\s*/)) alternatives.push(path());
  return (element) => alternatives.some((test) => test(element));
}

function children(node: Tree.ParentNode) {
  return "content" in node ? node.content : node;
}
function text(node: Tree.ParentNode): string {
  return children(node)
    .childNodes.map((child) =>
      "value" in child ? child.value : "tagName" in child ? text(child) : "",
    )
    .join("");
}

class HtmlNode {
  readonly #node: Tree.ParentNode;
  constructor(node: Tree.ParentNode) {
    this.#node = node;
  }
  get tag() {
    return "tagName" in this.#node ? this.#node.tagName : null;
  }
  get text() {
    return text(this.#node);
  }
  set text(value: string) {
    if (typeof value !== "string") throw Error("Expected HTML text");
    const parent = children(this.#node);
    for (const child of parent.childNodes) child.parentNode = null;
    parent.childNodes = [];
    if (value) adapter.insertText(parent, value);
  }
  get html() {
    return serialize(this.#node);
  }
  set html(value: string) {
    if (typeof value !== "string") throw Error("Expected HTML source");
    const node = this.#node,
      parent = children(node);
    const source =
      "tagName" in node
        ? parseFragment(node, value, {})
        : node.nodeName === "#document"
          ? parse(value)
          : parseFragment(value);
    for (const child of parent.childNodes) child.parentNode = null;
    parent.childNodes = source.childNodes;
    for (const child of parent.childNodes) child.parentNode = parent;
  }
  serialize() {
    return "tagName" in this.#node ? serializeOuter(this.#node) : this.html;
  }
  get(name: string) {
    return "tagName" in this.#node
      ? attribute(this.#node, name)?.value
      : undefined;
  }
  set(name: string, value: string) {
    if (
      !("tagName" in this.#node) ||
      typeof value !== "string" ||
      typeof name !== "string" ||
      !/^[^\s"'<>/=\u0000]+$/.test(name)
    )
      throw Error("Invalid HTML attribute");
    const attr = attribute(this.#node, name);
    if (attr) attr.value = value;
    else this.#node.attrs.push({ name: name.toLowerCase(), value });
  }
  delete(name: string) {
    if (!("tagName" in this.#node)) return;
    const attr = attribute(this.#node, name);
    if (attr) this.#node.attrs.splice(this.#node.attrs.indexOf(attr), 1);
  }
  remove() {
    if ("tagName" in this.#node) adapter.detachNode(this.#node);
  }
  all(css: string) {
    const matches = selector(css);
    const nodes: HtmlNode[] = [];
    function visit(parent: Tree.ParentNode) {
      for (const node of children(parent).childNodes) {
        if (!("tagName" in node)) continue;
        if (matches(node)) nodes.push(new HtmlNode(node));
        visit(node);
      }
    }
    visit(this.#node);
    return nodes;
  }
  find(css: string) {
    return this.all(css)[0];
  }
}

export const html = {
  parse(source: string) {
    if (typeof source !== "string") throw Error("Expected HTML source");
    return new HtmlNode(parse(source));
  },
  fragment(source: string) {
    if (typeof source !== "string") throw Error("Expected HTML source");
    return new HtmlNode(parseFragment(source));
  },
};
