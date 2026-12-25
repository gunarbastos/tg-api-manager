import { tr } from "../i18n";
import { useLayoutEffect, useRef, useEffectEvent } from "react";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { goToNextCell, isInTable } from "prosemirror-tables";
import { projection, clipboard } from "./projection";
import { type Journal } from "./journal";
import type { Picture } from "../../../../common/api/images";
import { shortcut } from "./options";

interface Props {
  doc: Journal;
  value: string;
  preview: boolean;
  pictures: Record<string, Picture>;
  action: (name: string) => void;
  insert: (s: string, typing?: boolean) => void;
  file: (file: File) => void;
  warn: (s: string) => void;
  follow: (url: string, image: boolean) => void;
}
export function Visual(p: Props) {
  const { doc, preview, pictures, value } = p;
  const host = useRef<HTMLDivElement>(null),
    refresh = useRef<() => void>(() => {});
  const insert = useEffectEvent(p.insert),
    action = useEffectEvent(p.action),
    file = useEffectEvent(p.file),
    warn = useEffectEvent(p.warn),
    follow = useEffectEvent(p.follow);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    let text = doc.text,
      model = projection(text, pictures),
      live = true;
    const state = () => {
      const a = model.map(doc.selection[0], false),
        b = model.map(doc.selection[1], false);
      return EditorState.create({
        doc: model.doc,
        ...(a && b ? { selection: TextSelection.create(model.doc, a, b) } : {}),
      });
    };
    function select(a: number, b: number) {
      const start = model.map(a, true, a <= b ? 1 : -1);
      doc.selection = [
        start,
        a === b ? start : model.map(b, true, a <= b ? -1 : 1),
      ];
    }
    function protectedRange(from: number, to: number) {
      const span = model.spans.find((s) => from >= s.at && to <= s.at + s.size);
      if (!span) {
        warn(
          "This edit crosses Markdown boundaries. Use Markdown to edit the full source range.",
        );
        return true;
      }
      return false;
    }
    const v: EditorView = new EditorView(el, {
      state: state(),
      editable: () => !preview,
      attributes: {
        role: "textbox",
        "aria-label": preview ? tr("Markdown preview") : tr("Visual Markdown"),
        "aria-multiline": "true",
        tabindex: "0",
        spellcheck: "true",
      },
      dispatchTransaction(tr) {
        if (!tr.docChanged) {
          v.updateState(v.state.apply(tr));
          if (tr.selectionSet) select(tr.selection.anchor, tr.selection.head);
          return;
        }
        const before = v.state.doc.content,
          after = tr.doc.content;
        const from = before.findDiffStart(after),
          end = before.findDiffEnd(after);
        if (from == null || !end || preview) return;
        const extra = Math.max(0, from - Math.min(end.a, end.b));
        const to = end.a + extra;
        if (protectedRange(from, to)) {
          v.updateState(state());
          return;
        }
        select(from, to);
        const s = tr.doc.textBetween(from, end.b + extra, "\n");
        insert(s, true);
        if (text === doc.text) v.updateState(state());
        else refresh.current();
      },
      handleKeyDown(view, e) {
        const key = shortcut(e, "Markdown");
        if (
          key &&
          [
            "Undo",
            "Redo",
            "Bold",
            "Italic",
            "Strike",
            "Link",
            "Code",
            "Bullets",
            "Numbered",
            "Paste Markdown",
            "Indent",
            "Outdent",
          ].includes(key) &&
          !preview
        ) {
          action(key);
          return true;
        }
        if (preview || e.isComposing) return false;
        if (e.key === "Tab" && isInTable(view.state)) {
          if (
            !goToNextCell(e.shiftKey ? -1 : 1)(view.state, view.dispatch) &&
            !e.shiftKey
          )
            action("Append");
          return true;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return false;
        if (e.key === "Enter") {
          action(
            e.shiftKey ? "Break" : isInTable(view.state) ? "Row +" : "Enter",
          );
          return true;
        }
        return false;
      },
      handleDOMEvents: {
        click(_v, e) {
          const node =
            e.target instanceof Element
              ? e.target.closest<HTMLElement>("[data-url],[data-img]")
              : null;
          if (!node) return false;
          if (!preview && !e.ctrlKey && !e.metaKey && !node.dataset.img)
            return false;
          follow(
            node.dataset.url ?? node.dataset.img ?? "",
            !!node.dataset.img,
          );
          return true;
        },
        keydown(_v, e) {
          if (
            e.key === "Enter" &&
            e.target instanceof HTMLElement &&
            e.target.dataset.url
          ) {
            follow(e.target.dataset.url, false);
            e.preventDefault();
            return true;
          }
          return false;
        },
        paste(view, e) {
          e.preventDefault();
          const data = e.clipboardData;
          if (!data || preview) return true;
          const f = data.files[0];
          if (f) {
            file(f);
            return true;
          }
          const html = data.getData("text/html"),
            plain = data.getData("text/plain");
          const md = data.getData("text/markdown");
          const { from, to } = view.state.selection;
          if (protectedRange(from, to)) return true;
          select(from, to);
          if (
            !md &&
            html &&
            !view.state.selection.$from.parent.type.spec.code
          ) {
            if (html.length > 500000) {
              warn("Large rich paste. Use Paste Markdown for the plain text.");
              return true;
            }
            const result = clipboard(html);
            if (result.loss) {
              if (
                confirm(
                  tr(
                    "Unsupported formatting or resources. Paste plain text instead?",
                  ),
                )
              )
                insert(plain);
            } else insert(result.text);
          } else insert(md || plain);
          return true;
        },
        cut(view, e) {
          e.preventDefault();
          if (preview || view.state.selection.empty || !e.clipboardData)
            return true;
          const { from, to } = view.state.selection;
          if (protectedRange(from, to)) return true;
          select(from, to);
          e.clipboardData.setData(
            "text/plain",
            doc.text.slice(...doc.selection),
          );
          insert("");
          return true;
        },
        copy(view, e) {
          if (view.state.selection.empty || !e.clipboardData) return false;
          e.preventDefault();
          const { from, to } = view.state.selection;
          const fragment = view.serializeForClipboard(
            view.state.selection.content(),
          );
          e.clipboardData.setData("text/plain", fragment.text);
          e.clipboardData.setData("text/html", fragment.dom.innerHTML);
          const start = model.map(from, true),
            end = model.map(to, true, -1);
          const span = model.spans.find(
            (s) => s.at === from && s.at + s.size === to,
          );
          const syntax = span
            ? ["**", "__", "~~", "*", "_", "\x60"].find(
                (m) =>
                  text.slice(0, start).endsWith(m) &&
                  text.slice(end).startsWith(m),
              )
            : undefined;
          if (syntax)
            e.clipboardData.setData(
              "text/markdown",
              syntax + text.slice(start, end) + syntax,
            );
          else if (
            view.state.selection.$from.sameParent(view.state.selection.$to) &&
            !view.state.selection.$from.marks().length
          )
            e.clipboardData.setData("text/markdown", text.slice(start, end));
          return true;
        },
        dragstart(_v, e) {
          e.preventDefault();
          return true;
        },
        drop(view, e) {
          e.preventDefault();
          if (preview) return true;
          const hit = view.posAtCoords({ left: e.clientX, top: e.clientY });
          if (hit) select(hit.pos, hit.pos);
          const f = e.dataTransfer?.files[0];
          if (f) file(f);
          else insert(e.dataTransfer?.getData("text/plain") ?? "");
          return true;
        },
      },
    });
    let highlighted = false;
    function highlight() {
      if (!highlighted && /```|~~~/.test(text)) {
        highlighted = true;
        void import("./fences")
          .then(({ decorate }) => {
            if (live) v.setProps({ decorations: (s) => decorate(s.doc) });
          })
          .catch(() => {
            if (live) warn("Code highlighting unavailable");
          });
      }
    }
    refresh.current = () => {
      if (text === doc.text) return;
      text = doc.text;
      model = projection(text, pictures);
      v.updateState(state());
      highlight();
      if (v.hasFocus() && !v.composing) v.dispatch(v.state.tr.scrollIntoView());
    };
    highlight();
    el.scrollTop = doc.visualScroll;
    return () => {
      live = false;
      doc.visualScroll = el.scrollTop;
      v.destroy();
    };
  }, [doc, pictures, preview]);
  useLayoutEffect(() => {
    refresh.current();
  }, [value]);
  return <div className="visual-host" ref={host} />;
}
