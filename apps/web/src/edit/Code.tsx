import { Snippets } from "./Snippets";
import { tr, formatNumber, labelText, useLanguages } from "../i18n";
import { copyText, toast } from "../feedback";
import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useEffect,
  useEffectEvent,
} from "react";
import {
  EditorState,
  EditorSelection,
  type StateCommand,
} from "@codemirror/state";
import { MoveToVault } from "./MoveToVault";
import { EditorView, type Command } from "@codemirror/view";
import * as cmds from "@codemirror/commands";
import { foldCode, unfoldCode } from "@codemirror/language";
import {
  openSearchPanel,
  gotoLine,
  findNext,
  findPrevious,
  selectNextOccurrence,
  selectSelectionMatches,
} from "@codemirror/search";
import { startCompletion } from "@codemirror/autocomplete";
import {
  openLintPanel,
  nextDiagnostic,
  previousDiagnostic,
  diagnosticCount,
} from "@codemirror/lint";
import { getIndent, kit } from "./editorKit";
import { languages, jsonLayout, alignTable } from "./language";
import { Journal, Scope, journal, sourceOffset, viewOffset } from "./journal";
import { options, title } from "./options";
import { variables, help } from "./assist";
import type { Phase } from "../../../../common/api/rest";
import "./edit.less";

interface Props {
  label: string;
  value: string;
  set?: (s: string) => void;
  lang: string;
  phase?: Phase;
  strip?: boolean;
  template?: boolean;
  id?: string;
  doc?: Journal;
  action?: (name: string) => void;
  line?: number | undefined;
  fixed?: boolean;
}
const commands: Record<string, Command | StateCommand> = {
  Find: openSearchPanel,
  Replace: openSearchPanel,
  Next: findNext,
  Previous: findPrevious,
  "Go to line": gotoLine,
  Complete: startCompletion,
  Comment: cmds.toggleComment,
  "Block comment": cmds.toggleBlockComment,
  "Move up": cmds.moveLineUp,
  "Move down": cmds.moveLineDown,
  "Duplicate up": cmds.copyLineUp,
  "Duplicate down": cmds.copyLineDown,
  "Delete line": cmds.deleteLine,
  "Add match": selectNextOccurrence,
  "Select matches": selectSelectionMatches,
  Indent: cmds.indentMore,
  Outdent: cmds.indentLess,
  Fold: foldCode,
  Unfold: unfoldCode,
  "Next problem": nextDiagnostic,
  "Previous problem": previousDiagnostic,
  Problems: openLintPanel,
  "Expand selection": cmds.selectParentSyntax,
  "Shrink selection": cmds.selectSyntaxLeft,
  Reindent: cmds.indentSelection,
};
export function Code(p: Props) {
  const {
    effective: { applicationLanguage, scriptingLanguage },
  } = useLanguages();
  const scope = useContext(Scope),
    host = useRef<HTMLDivElement>(null),
    editor = useRef<EditorView | null>(null);
  const { label, phase, template, strip, line } = p,
    readonly = !p.set;
  const [own] = useState(() => new Journal(p.value));
  const id = p.id ?? label;
  const doc = p.doc ?? (scope && p.id ? journal(scope.t, id, p.value) : own);
  const [override, choose] = useState(""),
    lang = override || p.lang;
  const [wrap, setWrap] = useState<boolean>(),
    [expanded, expand] = useState(false),
    [message, report] = useState(""),
    [status, show] = useState({ line: 1, column: 1, selected: 0 }),
    [menu, open] = useState(false),
    [count, issues] = useState(0),
    [off, suspend] = useState(false),
    [retry, force] = useState(false),
    [prefs, update] = useState(options);
  useLayoutEffect(() => {
    const el = host.current?.parentElement;
    if (!el || !expanded) return;
    el.popover = "manual";
    el.showPopover();
    return () => {
      el.hidePopover();
      el.removeAttribute("popover");
    };
  }, [expanded]);
  const big =
    p.value.length > 300000 ||
    (p.value.length > 32000 &&
      p.value.split("\n").some((l) => l.length > 32000));
  const live = (!big || retry) && !off;
  const wrapped =
    wrap ?? (["Text", "Markdown"].includes(lang) ? prefs.prose : prefs.wrap);
  const change = (next: string) => p.set?.(next);
  const notify = useEffectEvent(change);
  const custom = (name: string) => p.action?.(name);
  const env = scope?.c.environment,
    rev = scope?.c.library.version,
    client = scope?.c,
    tab = scope?.t,
    locked = !!tab?.saving;
  const execute = (key: string, v: EditorView) => {
    const sel = v.state.selection.main;
    try {
      report("");
      open(false);
      if (key === "Wrap") {
        setWrap(!wrapped);
        return true;
      }
      if (key === "Expand") {
        expand((x) => !x);
        return true;
      }
      if (key === "Copy") {
        void copyText(
          doc.text.slice(
            sourceOffset(doc.text, sel.from),
            sourceOffset(doc.text, sel.to),
          ) || doc.text,
        );
        return true;
      }
      if (key === "Undo" || key === "Redo") {
        if (!readonly && !locked && doc.travel(key === "Undo")) {
          change(doc.text);
          sync(v, doc);
        }
        return true;
      }
      if (key === "Compact" || key === "Format") {
        if (readonly || locked) return true;
        const from = sel.empty ? 0 : sel.from,
          to = sel.empty ? v.state.doc.length : sel.to;
        const text = v.state.sliceDoc(from, to);
        if (lang === "JSON" || lang === "Markdown") {
          const result =
            lang === "JSON"
              ? jsonLayout(text, getIndent(text), key === "Compact")
              : alignTable(text);
          v.dispatch({ changes: { from, to, insert: result } });
        } else if (["JavaScript", "HTML", "XML", "YAML"].includes(lang)) {
          if (lang === "YAML" || lang === "HTML" || lang === "XML") {
            if (
              lang === "YAML" ||
              />\s*[^<\s]|<pre|<script|<style|xml:space/i.test(text)
            )
              throw Error(
                "Whitespace may be significant. Select lines and use Reindent.",
              );
          }
          if (sel.empty) v.dispatch({ selection: { anchor: 0, head: to } });
          cmds.indentSelection(v);
        } else toast(tr("No safe formatter for this language."));
        return true;
      }
      if (
        readonly &&
        ![
          "Find",
          "Next",
          "Previous",
          "Go to line",
          "Select matches",
          "Add match",
          "Fold",
          "Unfold",
          "Expand selection",
          "Shrink selection",
        ].includes(key)
      )
        return true;
      const run = commands[key];
      if (run) {
        run(v);
        return true;
      }
      custom(key);
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : tr("Cannot format safely"));
      return true;
    }
  };
  const runCommand = useEffectEvent(execute);
  useEffect(() => {
    const reload = () => {
      update(options);
    };
    window.addEventListener("tgam-preferences", reload);
    return () => {
      window.removeEventListener("tgam-preferences", reload);
    };
  }, []);
  useLayoutEffect(() => {
    if (!host.current) return;
    const vars =
      (phase || template) && client && tab
        ? variables(
            client,
            tab,
            phase ? scriptingLanguage : applicationLanguage,
          )
        : null;
    const unit = getIndent(doc.text),
      read = readonly || locked;
    const at = (p: number) => viewOffset(doc.text, p);
    const restoreFocus = host.current.dataset.focus === "yes";
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: doc.text,
        selection: { anchor: at(doc.selection[0]), head: at(doc.selection[1]) },
        extensions: [
          EditorView.contentAttributes.of({
            "aria-label": label,
            spellcheck: "false",
            autocapitalize: "off",
            tabindex: "0",
            "aria-readonly": String(read),
          }),
          kit(
            lang,
            phase,
            vars,
            !!strip,
            read,
            wrapped,
            live,
            unit,
            (s, v) => runCommand(s, v),
            (id, library) =>
              client?.run(async () => {
                if (!library) {
                  await client.open(id);
                  return;
                }
                const target =
                  tab?.item.id === id ? tab : await client.tabFor(id);
                client.patch(target, {
                  pane: "Scripts",
                  scriptLibrary: JSON.stringify([id, library]),
                });
                client.focus(target);
              }),
          ),
          EditorView.updateListener.of((u) => {
            const main = u.state.selection.main;
            const previous = doc.text;
            let next = previous;
            if (u.docChanged && !read && !syncing.has(u.view)) {
              let pos = 0;
              next = "";
              u.changes.iterChanges((from, to, _a, _b, insert) => {
                const before = sourceOffset(previous, from);
                next +=
                  previous.slice(pos, before) +
                  insert.sliceString(
                    0,
                    insert.length,
                    previous.includes("\r\n") ? "\r\n" : "\n",
                  );
                pos = sourceOffset(previous, to);
              });
              next += previous.slice(pos);
              const end: [number, number] = [
                sourceOffset(next, main.anchor),
                sourceOffset(next, main.head),
              ];
              doc.change(
                next,
                end,
                u.transactions.some((t) => t.isUserEvent("input.type")),
              );
              notify(next);
            } else if (u.selectionSet)
              doc.selection = [
                sourceOffset(next, main.anchor),
                sourceOffset(next, main.head),
              ];
            const row = u.state.doc.lineAt(main.head);
            show({
              line: row.number,
              column: main.head - row.from + 1,
              selected: main.to - main.from,
            });
            issues(diagnosticCount(u.state));
            if (phase && u.docChanged) {
              const call = /\b(tgam(?:\.\w+)+)\([^)]*$/.exec(
                u.state.sliceDoc(Math.max(0, main.head - 200), main.head),
              );
              report(call?.[1] ?? "");
            }
          }),
        ],
      }),
    });
    host.current.style.setProperty(
      "--indent",
      String(unit === "\t" ? prefs.width : unit.length) + "ch",
    );
    editor.current = view;
    if (restoreFocus) view.focus();
    view.scrollDOM.scrollTop = doc.scroll;
    return () => {
      if (view.dom.parentElement)
        view.dom.parentElement.dataset.focus = view.hasFocus ? "yes" : "no";
      doc.scroll = view.scrollDOM.scrollTop;
      view.destroy();
      editor.current = null;
    };
  }, [
    doc,
    applicationLanguage,
    scriptingLanguage,
    client,
    tab,
    env,
    rev,
    label,
    phase,
    template,
    strip,
    lang,
    wrapped,
    live,
    readonly,
    locked,
    prefs,
  ]);
  useLayoutEffect(() => {
    if (editor.current && doc.text !== p.value) {
      Object.assign(doc, new Journal(p.value));
      sync(editor.current, doc);
    } else if (
      editor.current &&
      p.doc &&
      editor.current.state.doc.toString() !== p.value.replace(/\r\n?/g, "\n")
    )
      sync(editor.current, doc);
  }, [doc, p.value, p.doc]);
  useLayoutEffect(() => {
    const v = editor.current;
    if (line && v) {
      v.dispatch({
        selection: {
          anchor: v.state.doc.line(Math.min(line, v.state.doc.lines)).from,
        },
        scrollIntoView: true,
      });
      v.focus();
    }
  }, [line]);
  const button = (s: string) => (
    <button
      type="button"
      key={s}
      title={title(s)}
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onClick={() => {
        const v = editor.current;
        if (v) {
          v.focus();
          execute(s, v);
        }
      }}
    >
      {labelText(s)}
    </button>
  );
  return (
    <div
      className={"source-edit" + (expanded ? " full-editor" : "")}
      data-theme={prefs.theme}
      data-cursor={prefs.cursor}
      data-guides={live && prefs.guides}
      style={{
        fontFamily: prefs.font + ",monospace",
        fontSize: prefs.size,
        lineHeight: prefs.height,
        fontVariantLigatures: prefs.ligatures ? "normal" : "none",
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          report("");
          open(false);
          if (!e.defaultPrevented) expand(false);
        }
      }}
    >
      <div className="code-host" ref={host} />
      <div className="source-status">
        {status.selected > 0 && (phase || template) && !readonly && !locked && (
          <MoveToVault
            selection={() => {
              const v = editor.current;
              if (!v) return;
              const { from, to } = v.state.selection.main;
              return {
                text: v.state.sliceDoc(from, to),
                replace: (insert) => {
                  v.dispatch({ changes: { from, to, insert } });
                },
              };
            }}
          />
        )}
        {phase && client && !readonly && !locked && (
          <Snippets client={client} phase={phase} editor={editor} />
        )}
        <span>
          {tr("Ln")} {formatNumber(status.line)}
          {tr(", Col")} {formatNumber(status.column)}
          {status.selected > 0 &&
            " · " + formatNumber(status.selected) + " " + tr("selected")}
        </span>
        {big && (
          <button
            type="button"
            onClick={() => {
              force(!retry);
            }}
          >
            {retry ? tr("Reduce") : tr("Reduced assistance · Retry")}
          </button>
        )}
        {count > 0 && (
          <button
            type="button"
            onClick={() => {
              if (editor.current) openLintPanel(editor.current);
            }}
          >
            ⚠ {formatNumber(count)}
          </button>
        )}
        {p.fixed || phase ? (
          <small>{labelText(lang)}</small>
        ) : (
          <select
            aria-label={label + " " + tr("language")}
            value={override}
            onChange={(e) => {
              choose(e.target.value);
            }}
          >
            <option value="">
              {tr("Auto ·") + " "}
              {labelText(p.lang)}
            </option>
            {languages.map((l) => (
              <option key={l} value={l}>
                {labelText(l)}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          title={tr("Editor commands")}
          aria-label={tr("Editor commands")}
          onClick={() => {
            open(!menu);
          }}
        >
          •••
        </button>
        <button
          type="button"
          title={tr("Expand or restore")}
          aria-label={tr("Expand or restore editor")}
          onClick={() => {
            expand(!expanded);
          }}
        >
          {expanded ? "↙" : "⛶"}
        </button>
      </div>
      {help(message) && (
        <button
          type="button"
          role="status"
          className="floating-note"
          onClick={() => {
            report("");
          }}
        >
          {help(message)}
        </button>
      )}
      {menu && (
        <div className="editor-menu">
          {[
            "Find",
            "Go to line",
            "Wrap",
            "Copy",
            "Fold",
            "Unfold",
            "Select matches",
            ...(readonly
              ? []
              : [
                  "Undo",
                  "Redo",
                  "Replace",
                  "Format",
                  "Reindent",
                  "Complete",
                  "Comment",
                  "Block comment",
                  "Problems",
                  ...(lang === "JSON" ? ["Compact"] : []),
                ]),
          ].map(button)}
          <button
            type="button"
            onClick={() => {
              suspend(!off);
              open(false);
            }}
          >
            {off ? tr("Enable") : tr("Pause")}
            {" " + tr("assistance")}
          </button>
        </div>
      )}
    </div>
  );
}
const syncing = new WeakSet<EditorView>();
function sync(v: EditorView, doc: Journal) {
  syncing.add(v);
  try {
    v.dispatch({
      changes: { from: 0, to: v.state.doc.length, insert: doc.text },
      selection: EditorSelection.single(
        viewOffset(doc.text, doc.selection[0]),
        viewOffset(doc.text, doc.selection[1]),
      ),
      scrollIntoView: true,
    });
  } finally {
    syncing.delete(v);
  }
}
