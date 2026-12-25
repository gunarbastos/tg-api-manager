import { tr, labelText } from "../i18n";
import { useLayoutEffect, useRef, useState } from "react";
import { MergeView } from "@codemirror/merge";
import { EditorView, lineNumbers } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import type { Client, Tab } from "../client";
import type { Item } from "../../../../common/api/rest";
function sections(i: Item) {
  const b = i.settings.book;
  return {
    "All fields": JSON.stringify(i, null, 2),
    "Request body": i.request.body,
    "Internal Markdown": b?.docs ?? "",
    "Public description": b?.publish?.description ?? "",
    Description: i.description,
  };
}
export function Compare({ t, c }: { t: Tab; c: Client }) {
  const [latest, set] = useState<Item | null>(null),
    [original, base] = useState(false),
    [key, choose] = useState<keyof ReturnType<typeof sections>>("All fields");
  const host = useRef<HTMLDivElement>(null);
  const a = original ? t.saved : latest;
  useLayoutEffect(() => {
    if (!host.current || !a) return;
    const extensions = [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      EditorView.lineWrapping,
      lineNumbers(),
    ];
    const diff = new MergeView({
      parent: host.current,
      a: { doc: sections(a)[key], extensions },
      b: { doc: sections(t.item)[key], extensions },
      diffConfig: { scanLimit: 500, timeout: 1000 },
    });
    return () => {
      diff.destroy();
    };
  }, [a, key, t.item]);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          c.run(async () => {
            set(await c.call<Item>("/items/" + t.item.id));
          });
        }}
      >
        {tr("Compare")}
      </button>
      {latest && (
        <dialog
          className="compare"
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onClose={() => {
            set(null);
          }}
        >
          <div className="line">
            <select
              aria-label={tr("Compare against")}
              value={original ? "Original" : "Latest"}
              onChange={(e) => {
                base(e.target.value === "Original");
              }}
            >
              <option value="Latest">{tr("Latest")}</option>
              {t.saved && <option value="Original">{tr("Original")}</option>}
            </select>{" "}
            {tr("↔ Current draft")}
            <select
              aria-label={tr("Compare field")}
              value={key}
              onChange={(e) => {
                choose(e.target.value as typeof key);
              }}
            >
              {Object.keys(sections(t.item)).map((k) => (
                <option key={k} value={k}>
                  {labelText(k)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                set(null);
              }}
            >
              {tr("Keep editing")}
            </button>
          </div>
          <div ref={host} />
        </dialog>
      )}
    </>
  );
}
