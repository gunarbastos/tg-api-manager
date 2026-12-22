import hl from "highlight.js/lib/core";
import delphi from "highlight.js/lib/languages/delphi";
import php from "highlight.js/lib/languages/php";
import cs from "highlight.js/lib/languages/csharp";
import js from "highlight.js/lib/languages/javascript";
import ts from "highlight.js/lib/languages/typescript";
import python from "highlight.js/lib/languages/python";
import powershell from "highlight.js/lib/languages/powershell";
import bash from "highlight.js/lib/languages/bash";
import batch from "highlight.js/lib/languages/dos";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import graphql from "highlight.js/lib/languages/graphql";
import css from "highlight.js/lib/languages/css";
import ini from "highlight.js/lib/languages/ini";
import json from "highlight.js/lib/languages/json";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import markdown from "highlight.js/lib/languages/markdown";
import { parseFragment, type DefaultTreeAdapterMap as Tree } from "parse5";
import { Decoration, DecorationSet } from "prosemirror-view";
import type { Node } from "prosemirror-model";
for (const [id, grammar] of Object.entries({
  delphi,
  php,
  csharp: cs,
  javascript: js,
  typescript: ts,
  python,
  powershell,
  bash,
  dos: batch,
  rust,
  sql,
  graphql,
  css,
  ini,
  json,
  xml,
  yaml,
  markdown,
}))
  hl.registerLanguage(id, grammar);
hl.registerAliases("objectpascal", { languageName: "delphi" });
export function decorate(doc: Node) {
  const dec: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock" || node.content.size > 32768) return;
    const language = String(node.attrs.lang).split(/\s/)[0];
    if (!language || !hl.getLanguage(language)) return;
    const result = hl.highlight(node.textContent, {
      language,
      ignoreIllegals: true,
    });
    let at = pos + 1;
    function visit(n: Tree["childNode"]) {
      if ("value" in n) at += n.value.length;
      if ("tagName" in n) {
        const from = at;
        n.childNodes.forEach(visit);
        const cls = n.attrs.find((a) => a.name === "class")?.value;
        if (cls && at > from)
          dec.push(Decoration.inline(from, at, { class: cls }));
      }
    }
    parseFragment(result.value).childNodes.forEach(visit);
  });
  return DecorationSet.create(doc, dec);
}
