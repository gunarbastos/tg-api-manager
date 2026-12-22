import { parser, GFM } from "@lezer/markdown";
import type { SyntaxNode } from "@lezer/common";
import { Schema, type Node as PMNode, type Mark } from "prosemirror-model";
import { tableNodes } from "prosemirror-tables";
import { parseFragment, type DefaultTreeAdapterMap as Tree } from "parse5";
import { type Picture, raster } from "../../../../common/api/images";
export const md = parser.configure(GFM);
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*", toDOM: () => ["p", 0] },
    heading: {
      group: "block",
      attrs: { level: {} },
      content: "inline*",
      toDOM: (n) => ["h" + String(n.attrs.level), 0],
    },
    bullet: { group: "block", content: "item+", toDOM: () => ["ul", 0] },
    ordered: {
      group: "block",
      content: "item+",
      attrs: { start: {} },
      toDOM: (n) => ["ol", { start: String(n.attrs.start) }, 0],
    },
    item: { content: "block+", toDOM: () => ["li", 0] },
    quote: {
      group: "block",
      content: "block+",
      toDOM: () => ["blockquote", 0],
    },
    source: {
      group: "block",
      content: "text*",
      code: true,
      toDOM: () => [
        "pre",
        { class: "unknown", "aria-label": "Preserved Markdown source" },
        0,
      ],
    },
    codeBlock: {
      group: "block",
      attrs: { lang: {} },
      content: "text*",
      code: true,
      toDOM: (n) => [
        "pre",
        { "data-language": String(n.attrs.lang) },
        ["code", 0],
      ],
    },
    rule: { group: "block", toDOM: () => ["hr"] },
    ...tableNodes({
      tableGroup: "block",
      cellContent: "paragraph",
      cellAttributes: {
        align: {
          default: "left",
          setDOMAttr(v, a) {
            a.style = "text-align:" + String(v);
          },
        },
      },
    }),
    picture: {
      group: "inline",
      inline: true,
      atom: true,
      attrs: { src: {}, alt: {}, url: {} },
      toDOM: (n) =>
        n.attrs.src
          ? [
              "img",
              {
                src: String(n.attrs.src),
                alt: String(n.attrs.alt),
                title: String(n.attrs.url),
              },
            ]
          : [
              "span",
              {
                class: "unloaded",
                "data-img": String(n.attrs.url),
                title: String(n.attrs.url),
              },
              "▧ " + String(n.attrs.alt || "Image") + " · Load",
            ],
    },
    text: { group: "inline" },
  },
  marks: {
    strong: { toDOM: () => ["strong", 0] },
    em: { toDOM: () => ["em", 0] },
    strike: { toDOM: () => ["s", 0] },
    code: { toDOM: () => ["code", 0] },
    link: {
      attrs: { url: {} },
      toDOM: (m) => [
        "span",
        {
          role: "link",
          tabindex: "0",
          "data-url": String(m.attrs.url),
          title: String(m.attrs.url),
        },
        0,
      ],
    },
  },
});
export function safeUrl(url: string) {
  try {
    const u = new URL(url);
    if (["http:", "https:"].includes(u.protocol) && !u.username && !u.password)
      return u.href;
  } catch {
    return "";
  }
  return "";
}
export function imageURL(url: string, pictures: Record<string, Picture>) {
  const p = Object.hasOwn(pictures, url) ? pictures[url] : undefined;
  if (p && raster(p.type, p.data))
    return "data:" + p.type + ";base64," + p.data;
  const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,([a-z0-9+/=]+)$/i.exec(
    url,
  );
  return m && raster(m[1] ?? "", m[2] ?? "") ? url : "";
}
function children(n: SyntaxNode) {
  const out: SyntaxNode[] = [];
  for (let x = n.firstChild; x; x = x.nextSibling) out.push(x);
  return out;
}
interface Span {
  start: number;
  end: number;
  at: number;
  size: number;
  block: number;
  kind: string;
}
export function projection(
  source: string,
  pictures: Record<string, Picture> = {},
) {
  const text = source.replace(/\r\n?/g, "\n");
  const offsets: number[] = [];
  if (text.length !== source.length) {
    for (let i = 0; i < source.length; i++) {
      offsets.push(i);
      if (source[i] === "\r" && source[i + 1] === "\n") i++;
    }
    offsets.push(source.length);
  }
  const lengths = new Map<PMNode, [number, number]>();
  const raw = (node: SyntaxNode) => text.slice(node.from, node.to);
  const record = (node: PMNode, a: number, b: number) => {
    lengths.set(node, [a, b]);
    return node;
  };
  function plain(a: number, b: number, marks: Mark[] = []): PMNode[] {
    if (a >= b) return [];
    return [record(schema.text(text.slice(a, b), marks), a, b)];
  }
  const links = new Map<string, string>();
  const roots = children(md.parse(text).topNode);
  for (const n of roots)
    if (n.name === "LinkReference") {
      const label = n.getChild("LinkLabel"),
        url = n.getChild("URL");
      if (label && url) links.set(raw(label).toLowerCase(), raw(url));
    }
  function inline(
    n: SyntaxNode,
    from: number,
    to: number,
    marks: Mark[] = [],
  ): PMNode[] {
    const result: PMNode[] = [];
    for (const child of children(n)) {
      const { name, from: a, to: b } = child;
      if (a < from || b > to) continue;
      const type = (
        {
          StrongEmphasis: "strong",
          Emphasis: "em",
          InlineCode: "code",
          Strikethrough: "strike",
          Link: "link",
        } as Record<string, string>
      )[name];
      if (!type && name !== "Image") continue;
      const edge = child.firstChild?.to ?? a,
        last = child.lastChild?.from ?? b;
      const end = child.getChildren("LinkMark")[1]?.from ?? last;
      const label = text.slice(edge, end);
      const ref = child.getChild("LinkLabel");
      const target = child.getChild("URL");
      const url = target
        ? raw(target)
        : (links.get((ref ? raw(ref) : "[" + label + "]").toLowerCase()) ?? "");
      result.push(...plain(from, a, marks));
      if (name === "Image")
        result.push(
          record(
            schema.node("picture", {
              url,
              alt: label,
              src: imageURL(url, pictures),
            }),
            a,
            b,
          ),
        );
      else if (type)
        result.push(
          ...inline(child, edge, end, [...marks, schema.mark(type, { url })]),
        );
      from = b;
    }
    return [...result, ...plain(from, to, marks)];
  }
  function block(n: SyntaxNode, depth = 0): PMNode {
    const { from: a, to: b, name } = n;
    const fallback = () =>
      record(schema.node("source", null, plain(a, b)), a, b);
    if (depth > 32) return fallback();
    const nest = () =>
      children(n)
        .filter((c) => !["QuoteMark", "ListMark"].includes(c.name))
        .map((c) => block(c, depth + 1));
    try {
      if (name === "Paragraph" || name === "Task" || name === "TableCell")
        return record(schema.node("paragraph", null, inline(n, a, b)), a, b);
      if (name.startsWith("ATXHeading")) {
        const start = n.firstChild?.to ?? a;
        const x =
          start + (/^[ \t]*/.exec(text.slice(start, b))?.[0].length ?? 0);
        return record(
          schema.node(
            "heading",
            { level: Number(name.slice(-1)) },
            inline(n, x, b),
          ),
          x,
          b,
        );
      }
      if (name === "HorizontalRule") return schema.node("rule");
      if (name === "Blockquote") return schema.node("quote", null, nest());
      if (name === "BulletList" || name === "OrderedList")
        return schema.node(
          name === "BulletList" ? "bullet" : "ordered",
          { start: parseInt(raw(n)) || 1 },
          nest(),
        );
      if (name === "ListItem") return schema.node("item", null, nest());
      if (name === "FencedCode") {
        const body = n.getChild("CodeText"),
          lang = n.getChild("CodeInfo");
        if (!body || n.getChildren("CodeMark").length !== 2) return fallback();
        return record(
          schema.node(
            "codeBlock",
            { lang: lang ? raw(lang) : "" },
            plain(body.from, body.to),
          ),
          body.from,
          body.to,
        );
      }
      if (name === "Table") {
        const t = readTable(text, n);
        if (!t) return fallback();
        const rows = children(n).filter((x) => x.name !== "TableDelimiter");
        const nodes = rows.map((row, i) => {
          const cells = row.getChildren("TableCell");
          const edges = row.getChildren("TableDelimiter").map((c) => c.from);
          if (row.from !== edges[0]) edges.unshift(row.from - 1);
          if (row.to - 1 !== edges.at(-1)) edges.push(row.to);
          if (edges.length !== t.cols + 1) throw Error("Complex table");
          return schema.node(
            "table_row",
            null,
            edges.slice(1).map((end, j) => {
              const start = (edges[j] ?? 0) + 1,
                cell = cells.find((c) => c.from >= start && c.to <= end);
              const at = Math.min(start + 1, end);
              return schema.node(
                i ? "table_cell" : "table_header",
                { align: t.align[j] },
                cell
                  ? block(cell, depth + 1)
                  : record(schema.node("paragraph"), at, at),
              );
            }),
          );
        });
        return schema.node("table", null, nodes);
      }
      return fallback();
    } catch {
      return fallback();
    }
  }
  const nodes = roots.map((n) => block(n));
  if (!nodes.length || text.endsWith("\n"))
    nodes.push(record(schema.node("paragraph"), text.length, text.length));
  const doc = schema.node("doc", null, nodes),
    spans: Span[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    let count = 0;
    node.forEach((child, offset) => {
      const range = lengths.get(child);
      if (!range) return;
      count++;
      spans.push({
        at: pos + 1 + offset,
        size: child.nodeSize,
        start: range[0],
        end: range[1],
        block: pos,
        kind: node.type.name,
      });
    });
    const range = lengths.get(node);
    if (!count && range)
      spans.push({
        at: pos + 1,
        size: 0,
        start: range[0],
        end: range[1],
        block: pos,
        kind: node.type.name,
      });
  });
  function map(pos: number, toSource: boolean, bias = 1) {
    if (!toSource && offsets.length) {
      let a = 0,
        b = offsets.length - 1;
      while (a < b) {
        const mid = (a + b) >> 1;
        if ((offsets[mid] ?? 0) < pos) a = mid + 1;
        else b = mid;
      }
      pos = a;
    }
    let dist = Infinity,
      best = 0;
    for (const s of spans) {
      const a = toSource ? s.at : s.start,
        b = toSource ? s.at + s.size : s.end,
        x = toSource ? s.start : s.at,
        y = toSource ? s.end : s.at + s.size;
      const d = Math.max(0, a - pos, pos - b);
      if (d < dist || (d === dist && bias > 0)) {
        best = pos <= a ? x : pos >= b ? y : x + Math.min(y - x, pos - a);
        dist = d;
      }
      if (d === 0 && pos < b) break;
    }
    return toSource ? (offsets[best] ?? best) : best;
  }
  return { doc, spans, map };
}
export function readTable(text: string, n: SyntaxNode) {
  const rows = text
    .slice(n.from, n.to)
    .split(/\r?\n/)
    .map((l) =>
      l
        .trim()
        .replace(/^\||\|$/g, "")
        .split(/(?<!\\)\|/)
        .map((s) => s.trim()),
    );
  const cols = rows[0]?.length ?? 0,
    align =
      rows[1]?.map((d) =>
        d.endsWith(":") ? (d.startsWith(":") ? "center" : "right") : "left",
      ) ?? [];
  if (
    !cols ||
    !rows.every((r) => r.length === cols) ||
    rows.some((r) => r.some((x) => x.includes("`") && x.includes("|")))
  )
    return null;
  return { rows, cols, align };
}
export function tableAction(text: string, pos: number, action: string) {
  const lf = text.replace(/\r\n/g, "\n");
  if (lf === text) return changeTable(text, pos, action);
  const loc = text.slice(0, pos).replaceAll("\r\n", "\n").length;
  const result = changeTable(lf, loc, action);
  if (!result) return null;
  const offset = (at: number) => at + lf.slice(0, at).split("\n").length - 1;
  const a = offset(result.from),
    b = offset(result.to);
  const next = result.text
    .slice(result.from, result.text.length - (lf.length - result.to))
    .replaceAll("\n", "\r\n");
  return {
    text: text.slice(0, a) + next + text.slice(b),
    pos:
      a +
      result.text.slice(result.from, result.pos).replaceAll("\n", "\r\n")
        .length,
  };
}
function changeTable(text: string, pos: number, action: string) {
  let node: SyntaxNode | null = md.parse(text).resolveInner(pos, 1);
  while (node && node.name !== "Table") node = node.parent;
  if (!node) return null;
  const t = readTable(text, node);
  if (!t) return null;
  const { rows, cols } = t,
    prefix = text.slice(node.from, pos).split("\n");
  let row = prefix.length - 1,
    col = Math.max(
      0,
      Math.min(
        cols - 1,
        (prefix
          .at(-1)
          ?.trimStart()
          .replace(/^\|/, "")
          .split(/(?<!\\)\|/).length ?? 1) - 1,
      ),
    );
  const content = rows[row];
  if (!content || row === 1) return null;
  if (action === "Row +" || action === "Append") {
    row = action === "Append" ? rows.length : row ? row + 1 : 2;
    rows.splice(
      row,
      0,
      Array.from({ length: cols }, () => " "),
    );
    if (action === "Append") col = 0;
  } else if (action === "Row −" && row >= 2) rows.splice(row, 1);
  else if (action === "Column +") {
    for (const [i, r] of rows.entries())
      r.splice(col + 1, 0, i === 1 ? "---" : " ");
    col++;
  } else if (action === "Column −" && cols > 1)
    for (const r of rows) r.splice(col, 1);
  else if (["Left", "Right", "Center"].includes(action) && rows[1])
    rows[1][col] =
      action === "Left" ? ":---" : action === "Right" ? "---:" : ":---:";
  else if (action === "←" || action === "→") {
    const j = col + (action === "←" ? -1 : 1);
    if (j < 0 || j >= cols) return null;
    for (const r of rows) r.splice(j, 0, ...r.splice(col, 1));
    col = j;
  } else if (action === "↑" || action === "↓") {
    const i = row + (action === "↑" ? -1 : 1);
    if (row < 2 || i < 2 || i >= rows.length) return null;
    rows.splice(i, 0, ...rows.splice(row, 1));
    row = i;
  } else return null;
  const lines = rows.map((r) => "| " + r.join(" | ") + " |"),
    nl = text.includes("\r\n") ? "\r\n" : "\n";
  const target = Math.min(row, lines.length - 1);
  const at =
    node.from +
    lines.slice(0, target).reduce((o, s) => o + s.length + nl.length, 0) +
    2 +
    (rows[target]?.slice(0, col).reduce((o, s) => o + s.length + 3, 0) ?? 0);
  return {
    from: node.from,
    to: node.to,
    text: text.slice(0, node.from) + lines.join(nl) + text.slice(node.to),
    pos: at,
  };
}
// Parse clipboard data without creating live elements, attributes or resources.
export function clipboard(html: string) {
  const root = parseFragment(html);
  let loss = false;
  function visit(node: Tree["childNode"], depth: number): string {
    if (depth > 40) {
      loss = true;
      return "";
    }
    if ("value" in node) return node.value.replace(/([\\`*_[\]<>])/g, "\\$1");
    if (!("tagName" in node)) return "";
    const tag = node.tagName,
      attr = (k: string) => node.attrs.find((a) => a.name === k)?.value ?? "";
    if (
      [
        "script",
        "style",
        "iframe",
        "object",
        "svg",
        "img",
        "form",
        "video",
        "audio",
        "template",
      ].includes(tag)
    ) {
      loss = true;
      return "";
    }
    if (attr("colspan") || attr("rowspan")) loss = true;
    const body = node.childNodes.map((n) => visit(n, depth + 1)).join("");
    if (
      ![
        "a",
        "span",
        "b",
        "strong",
        "em",
        "i",
        "s",
        "del",
        "code",
        "pre",
        "br",
        "ol",
        "ul",
        "li",
        "p",
        "div",
        "table",
        "tr",
        "td",
        "th",
        "tbody",
        "thead",
        "tfoot",
      ].includes(tag) &&
      !/^h[1-6]$/.test(tag)
    )
      loss = true;
    if (tag === "pre" || tag === "code") {
      const literal = (x: Tree["childNode"], n = 0): string =>
        n > 40
          ? ""
          : "value" in x
            ? x.value
            : "childNodes" in x
              ? x.childNodes.map((z) => literal(z, n + 1)).join("")
              : "";
      const code = literal(node);
      const fence = "\x60".repeat(
        Array.from(code.matchAll(/\x60+/g)).reduce(
          (n, m) => Math.max(n, m[0].length + 1),
          tag === "pre" ? 3 : 1,
        ),
      );
      return tag === "pre"
        ? "\n" +
            fence +
            "\n" +
            code +
            (code.endsWith("\n") ? "" : "\n") +
            fence +
            "\n"
        : fence + code + fence;
    }
    if (tag === "a") {
      const u = safeUrl(attr("href"));
      if (u) return "[" + body + "](<" + u + ">)";
      loss = true;
    }
    if (tag === "br") return "  \n";
    if (/^h[1-6]$/.test(tag))
      return "#".repeat(Number(tag[1])) + " " + body + "\n\n";
    if (tag === "li")
      return (
        (node.parentNode &&
        "tagName" in node.parentNode &&
        node.parentNode.tagName === "ol"
          ? "1. "
          : "- ") +
        body.trim().replaceAll("\n", "\n    ") +
        "\n"
      );
    if (["ul", "ol", "p", "div", "table"].includes(tag))
      return "\n" + body + "\n";
    if (tag === "tr")
      return (
        "|" +
        body.trimEnd() +
        "\n" +
        (node.childNodes.some((n) => "tagName" in n && n.tagName === "th")
          ? "|" +
            " --- |".repeat(
              node.childNodes.filter((n) => "tagName" in n).length,
            ) +
            "\n"
          : "")
      );
    if (tag === "td" || tag === "th")
      return " " + body.trim().replaceAll("|", "\\|") + " |";
    const wrap =
      (
        {
          b: "**",
          strong: "**",
          em: "*",
          i: "*",
          s: "~~",
          del: "~~",
          code: "`",
          pre: "\n```\n",
        } as Record<string, string>
      )[tag] ?? "";
    return wrap + body + wrap;
  }
  return {
    text: root.childNodes
      .map((n) => visit(n, 0))
      .join("")
      .trim(),
    loss,
  };
}
