import { StreamLanguage } from "@codemirror/language";
import { tr, locale, scriptLocale, editorPhrases } from "../i18n";
import {
  EditorState,
  EditorSelection,
  Prec,
  type Extension,
} from "@codemirror/state";
import {
  EditorView,
  keymap,
  drawSelection,
  lineNumbers,
  highlightActiveLine,
  highlightWhitespace,
  rectangularSelection,
  hoverTooltip,
  Decoration,
  MatchDecorator,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import {
  HighlightStyle,
  syntaxHighlighting,
  indentUnit,
  bracketMatching,
  foldGutter,
  syntaxTree,
} from "@codemirror/language";
import { tags } from "@lezer/highlight";
import {
  defaultKeymap,
  insertNewline,
  indentLess,
  indentMore,
} from "@codemirror/commands";
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  acceptCompletion,
  completionStatus,
} from "@codemirror/autocomplete";
import { linter, lintGutter } from "@codemirror/lint";
import { search, highlightSelectionMatches } from "@codemirror/search";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { xml } from "@codemirror/lang-xml";
import { html } from "@codemirror/lang-html";
import { yaml } from "@codemirror/lang-yaml";
import { markdown } from "@codemirror/lang-markdown";
import { GFM } from "@lezer/markdown";
import { options, shortcut, context } from "./options";
import { diagnostics } from "./language";
import { matchesReference, help, suggestions, type Variables } from "./assist";
import type { Phase } from "../../../../common/api/rest";
import { jsonComments } from "../../../../common/api/json";

function marks(pattern: RegExp, kind: string) {
  const decorator = new MatchDecorator({
    regexp: pattern,
    decoration: Decoration.mark({ class: "tg-" + kind }),
  });
  return ViewPlugin.fromClass(
    class {
      decorations;
      constructor(v: EditorView) {
        this.decorations = decorator.createDeco(v);
      }
      update(u: ViewUpdate) {
        this.decorations = decorator.updateDeco(u, this.decorations);
      }
    },
    { decorations: (v) => v.decorations },
  );
}
const languages: Record<string, () => Extension> = {
  GraphQL: () =>
    StreamLanguage.define({
      token(stream) {
        if (stream.eatSpace()) return null;
        if (stream.match(/#.*/)) return "comment";
        if (stream.match(/"(?:[^"\\]|\\.)*"/)) return "string";
        if (
          stream.match(
            /(?:mutation|query|fragment|subscription|on|true|false|null)\b/,
          )
        )
          return "keyword";
        if (stream.match(/[$@]\w+/)) return "variableName";
        if (stream.match(/-?\d+(?:\.\d+)?/)) return "number";
        if (stream.match(/\w+/)) return "propertyName";
        stream.next();
        return null;
      },
    }),
  JSON: () => json(),
  JavaScript: () => javascript(),
  HTML: () => html({ autoCloseTags: options.tags }),
  XML: () => xml({ autoCloseTags: options.tags }),
  YAML: () => yaml(),
  Markdown: () => markdown({ extensions: GFM, addKeymap: false }),
  HTTP: () => marks(/^[^:\r\n]+(?=:)/g, "header"),
  Form: () => marks(/[^&=]+(?==)/g, "header"),
  Hex: () => marks(/\b00\b/g, "muted"),
};
export const style = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.modifier, tags.heading, tags.meta, tags.tagName],
    class: "tg-key",
  },
  { tag: [tags.string, tags.regexp, tags.link, tags.url], class: "tg-string" },
  {
    tag: [
      tags.propertyName,
      tags.attributeName,
      tags.function(tags.variableName),
      tags.typeName,
    ],
    class: "tg-header",
  },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], class: "tg-num" },
  { tag: tags.comment, class: "tg-muted" },
]);
export function getIndent(text: string) {
  const m = options.detect ? /^( +|\t+)\S/m.exec(text)?.[1] : null;
  return m && m.length <= 8
    ? m
    : options.spaces
      ? " ".repeat(options.width)
      : "\t";
}
export function kit(
  lang: string,
  phase: Phase | undefined,
  vars: Variables | null,
  strip: boolean,
  read: boolean,
  wrap: boolean,
  live: boolean,
  unit: string,
  execute: (s: string, v: EditorView) => boolean,
  go: (id: string, library?: string) => void,
) {
  const p = options;
  // Capture a selection before the browser mutates contenteditable. Some
  // engines deliver multi-line replacements as a deletion and an insertion.
  function surround(v: EditorView, text: string) {
    if (
      read ||
      !p.surround ||
      v.state.selection.main.empty ||
      text.length !== 1 ||
      !"([{<\x60'\"".includes(text)
    )
      return false;
    const end =
      ({ "(": ")", "[": "]", "{": "}", "<": ">" } as Record<string, string>)[
        text
      ] ?? text;
    v.dispatch(
      v.state.changeByRange((r) => ({
        changes: [
          { from: r.from, insert: text },
          { from: r.to, insert: end },
        ],
        range: EditorSelection.range(r.from + 1, r.to + 1),
      })),
    );
    return true;
  }
  const ext: Extension[] = [
    EditorState.phrases.of(editorPhrases()),
    EditorState.readOnly.of(read),
    EditorView.editable.of(!read),
    EditorState.allowMultipleSelections.of(true),
    drawSelection({ cursorBlinkRate: p.blink ? 1200 : 0 }),
    rectangularSelection(),
    EditorState.tabSize.of(p.width),
    indentUnit.of(unit),
    highlightActiveLine(),
    search({ top: true }),
    highlightSelectionMatches(),
    ...(p.numbers ? [lineNumbers()] : []),
    ...(wrap ? [EditorView.lineWrapping] : []),
    Prec.highest(
      EditorView.domEventHandlers({
        beforeinput(e, v) {
          if (
            e.isComposing ||
            !e.cancelable ||
            e.inputType !== "insertText" ||
            !e.data
          )
            return false;
          return surround(v, e.data);
        },
        keydown(e, v) {
          if (e.isComposing) return false;
          if (!e.ctrlKey && !e.metaKey && !e.altKey && surround(v, e.key))
            return true;
          if (e.key === "Escape") {
            v.setTabFocusMode(1600);
            return false;
          }
          if (
            e.key === "Tab" &&
            completionStatus(v.state) === "active" &&
            !e.shiftKey
          )
            return acceptCompletion(v);

          const action = shortcut(
            e,
            lang === "Markdown" ? "Markdown" : "Editor",
          );
          if (action && context(action) !== "Application")
            return execute(action, v);
          if (e.defaultPrevented) return true;
          if (read) return false;
          if (!p.indent && e.key === "Enter" && !e.ctrlKey && !e.metaKey)
            return insertNewline(v);
          return false;
        },
      }),
    ),
  ];
  if (live) {
    ext.push(languages[lang]?.() ?? [], syntaxHighlighting(style));
    if (p.guides && lang !== "Text")
      ext.push(marks(/^(?: {2,}|\t+)/g, "indent"));
    if (p.fold) ext.push(foldGutter());
    if (p.brackets) ext.push(bracketMatching());
    if (p.whitespace) ext.push(highlightWhitespace());
    if (vars) ext.push(marks(/\{\{[^{}]+\}\}/g, "variable"));
    if (lang === "JSON") {
      ext.push(
        EditorState.languageData.of(() => [
          { commentTokens: { line: "//", block: { open: "/*", close: "*/" } } },
        ]),
        EditorView.decorations.compute(["doc"], (state) =>
          Decoration.set(
            jsonComments(state.doc.toString()).ranges.map((r) =>
              Decoration.mark({ class: "tg-muted" }).range(r.from, r.to),
            ),
          ),
        ),
      );
    }
    if (!read && p.diagnostics)
      ext.push(
        lintGutter(),
        linter(
          (v) => {
            const value = v.state.doc.toString(),
              list = diagnostics(value, lang, phase, vars, strip);
            if (lang === "HTML")
              syntaxTree(v.state).iterate({
                enter(n) {
                  if (n.type.isError && list.length < 100)
                    list.push({
                      from: n.from,
                      to: n.to,
                      severity: "error",
                      message: tr("Check HTML structure"),
                    });
                },
              });
            return list;
          },
          { delay: 480, hideOn: (tr) => tr.docChanged },
        ),
      );
    if (!read)
      ext.push(
        EditorState.languageData.of(() => [
          {
            autocomplete: (ctx: Parameters<typeof suggestions>[0]) =>
              suggestions(
                ctx,
                vars ?? Object.assign([], { libraries: [] }),
                phase,
                lang,
              ),
          },
        ]),
        autocompletion({
          activateOnTyping: p.completion,
          icons: true,
          defaultKeymap: true,
          closeOnBlur: true,
        }),
      );
    if (vars || phase)
      ext.push(
        hoverTooltip((view, pos) => {
          const line = view.state.doc.lineAt(pos);
          for (const m of line.text.matchAll(
            /\{\{([^{}]+)\}\}|(?:tgam|console)(?:\.\w+)+/g,
          )) {
            const at = line.from + m.index;
            if (at > pos || at + m[0].length < pos) continue;
            const rows = m[1]
              ? vars && matchesReference(vars, m[1].trim())
              : undefined;
            const msg = m[1]
              ? rows?.length
                ? m[1]
                : tr("Unresolved variable", phase ? scriptLocale() : locale())
              : help(m[0]);
            if (!msg) return null;
            return {
              pos: at,
              end: at + m[0].length,
              create() {
                const dom = document.createElement("div");
                dom.className = "editor-help";
                dom.textContent = msg;
                if (!m[1]) {
                  const link = document.createElement("button");
                  link.textContent = tr("Reference", scriptLocale());
                  link.onclick = () =>
                    window.dispatchEvent(
                      new CustomEvent("tgam-help", { detail: m[0] }),
                    );
                  dom.append(link);
                }
                if (m[0] === "tgam.library" && vars) {
                  const call = /^\(\s*(["'])([^"'\\]+)\1/.exec(
                    line.text.slice(m.index + m[0].length),
                  );
                  if (call)
                    for (const lib of vars.libraries.filter(
                      (row) => row.name === call[2],
                    )) {
                      const open = document.createElement("button");
                      open.textContent = lib.owner + " · " + lib.name;
                      open.onclick = () => {
                        go(lib.id, lib.name);
                      };
                      dom.append(open);
                    }
                }
                for (const r of rows ?? []) {
                  const b = document.createElement("button");
                  b.textContent =
                    r.label +
                    " · " +
                    (r.disabled
                      ? tr("Disabled", phase ? scriptLocale() : locale())
                      : r.value);
                  b.disabled = !r.id;
                  b.onclick = () => {
                    go(r.id);
                  };
                  dom.append(b);
                }
                return { dom };
              },
            };
          }
          return null;
        }),
      );
  }
  if (!read) {
    if (p.pair && lang !== "Text" && lang !== "Hex")
      ext.push(
        EditorState.languageData.of(() => [
          {
            closeBrackets: {
              brackets: [
                "(",
                "[",
                "{",
                '"',
                ...(lang === "JSON" ? [] : ["'", String.fromCharCode(96)]),
                ...(["HTML", "XML", "Markdown"].includes(lang) ? ["<"] : []),
              ],
            },
          },
        ]),
        closeBrackets(),
        keymap.of(closeBracketsKeymap),
      );
    ext.push(
      keymap.of([
        {
          key: "Tab",
          run: (v) =>
            v.state.selection.main.empty
              ? (v.dispatch(v.state.replaceSelection(unit)), true)
              : indentMore(v),
          shift: indentLess,
        },
      ]),
    );
  }
  ext.push(
    keymap.of(
      defaultKeymap.filter(
        (k) =>
          !/(Mod|Ctrl|Alt|Meta)-/.test(k.key ?? "") ||
          /Arrow|Backspace|Delete|Home|End|Mod-a$/.test(k.key ?? ""),
      ),
    ),
  );
  return ext;
}
