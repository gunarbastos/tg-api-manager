import { tr, labelText } from "../i18n";
import { Icon } from "../icons";
import { toast as warn, problem } from "../feedback";
import {
  useCallback,
  useLayoutEffect,
  useContext,
  useMemo,
  useState,
  useRef,
} from "react";
import { Code } from "./Code";
import { Visual } from "./Visual";
import { journal, Scope } from "./journal";
import { safeUrl, tableAction, md } from "./projection";
import { desktop, local } from "../platform";
import {
  imageTypes,
  raster,
  type Picture,
} from "../../../../common/api/images";
import { RemoteImages } from "./RemoteImages";
import { title, options } from "./options";

type Props = {
  value: string;
  set: (text: string) => void;
  id: string;
  copy?: string;
};
const empty = {};
const table = [
  "Row +",
  "Row −",
  "↑",
  "↓",
  "Column +",
  "Column −",
  "←",
  "→",
  "Left",
  "Center",
  "Right",
];
const commandGroups = [
  [
    ["Undo", "undo"],
    ["Redo", "redo"],
  ],
  [
    ["Bold", "bold"],
    ["Italic", "italic"],
    ["Strike", "strike", "Strikethrough"],
    ["Code", "code", "Inline code"],
  ],
  [
    ["Bullets", "bullets", "Bulleted list"],
    ["Numbered", "numbered", "Numbered list"],
    ["Task", "task", "Task list"],
    ["Outdent", "outdent"],
    ["Indent", "indent"],
    ["Quote", "quote", "Blockquote"],
  ],
  [
    ["Link", "link"],
    ["Image", "image"],
    ["Block", "block", "Code block"],
  ],
] as const;
const marks: Record<string, string> = {
  Bold: "**",
  Italic: "_",
  Strike: "~~",
  Code: "`",
};
export function Markdown(p: Props) {
  const scope = useContext(Scope);
  return <Document key={(scope?.t.key ?? "") + ":" + p.id} {...p} />;
}
function Document(p: Props) {
  const scope = useContext(Scope),
    tab = scope?.t ?? null,
    doc = journal(tab, p.id, p.value);
  const [display, show] = useState(doc.mode),
    [menu, open] = useState(""),
    [url, link] = useState(""),
    [alt, name] = useState(""),
    [caption, describe] = useState(""),
    [expanded, expand] = useState(false),
    [remote, loaded] = useState<Record<string, Picture>>({});
  const add = useCallback((images: Record<string, Picture>) => {
    loaded((prev) => ({ ...prev, ...images }));
  }, []);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !expanded) return;
    el.popover = "manual";
    el.showPopover();
    return () => {
      el.hidePopover();
      el.removeAttribute("popover");
    };
  }, [expanded]);
  const assets = tab?.item.settings.book?.assets ?? empty;
  const pictures = useMemo(() => ({ ...assets, ...remote }), [assets, remote]);
  const large = p.value.length > 300000,
    mode = large ? "Markdown" : display;
  function save(text: string, a: number, b = a, typing = false) {
    if (tab?.saving) return;
    doc.change(text, [a, b], typing);
    p.set(text);
  }
  function range() {
    const [x, y] = doc.selection;
    return [Math.min(x, y), Math.max(x, y)] as const;
  }
  function insert(s: string, typing = false) {
    const [a, b] = range();
    if (mode === "Visual") {
      if (!typing && doc.text.includes("\r\n")) s = s.replace(/\r?\n/g, "\r\n");
      const node = md
        .parse(doc.text.replaceAll("\r\n", "\n"))
        .resolveInner(doc.text.slice(0, a).replaceAll("\r\n", "\n").length, 1);
      if (
        node.name === "TableCell" ||
        node.getChild("TableCell") ||
        node.parent?.name === "TableCell"
      ) {
        if (/[\r\n]|(?<!\\)\|/.test(s)) {
          warn("Use Markdown to insert table delimiters or multiple lines.");
          return;
        }
      }
      if (
        doc.text.slice(a, b).includes("\n") &&
        !node.type.is("CodeText") &&
        s !== doc.text.slice(a, b)
      ) {
        warn("Use Markdown to replace multiple lines safely.");
        return;
      }
    }
    save(
      doc.text.slice(0, a) + s + doc.text.slice(b),
      a + s.length,
      a + s.length,
      typing,
    );
  }
  async function file(f: File) {
    if (!scope || !tab || !imageTypes.has(f.type) || f.size > 3145728) {
      warn("Select a PNG, JPEG, GIF or WebP up to 3 MiB.");
      return;
    }
    const start = doc.text;
    if (doc.text.slice(...range()).includes("\n")) {
      warn("Select one inline location for the image.");
      return;
    }
    const bytes = new Uint8Array(await f.arrayBuffer());
    let data = "";
    for (let i = 0; i < bytes.length; i += 32768)
      data += String.fromCharCode(...bytes.subarray(i, i + 32768));
    data = btoa(data);
    if (
      !raster(f.type, data) ||
      doc.text !== start ||
      !root.current ||
      tab.saving
    ) {
      warn("Invalid image or draft changed. Try again.");
      return;
    }
    const book = tab.item.settings.book ?? {},
      current = book.assets ?? {};
    const path =
      Object.keys(current).find((k) => current[k]?.data === data) ??
      "assets/" + crypto.randomUUID() + "." + String(imageTypes.get(f.type));
    const next = { ...current, [path]: { type: f.type, data } };
    if (
      Object.keys(next).length > 64 ||
      Object.values(next).reduce((n, v) => n + v.data.length, 0) > 16777216
    ) {
      warn("Images exceed 64 files or 12 MiB for this item.");
      return;
    }
    scope.c.edit(tab, {
      settings: { ...tab.item.settings, book: { ...book, assets: next } },
    });
    insert(
      "![" +
        ((menu === "Image" ? alt : "") || f.name).replace(/[[\]\\]/g, "\\$&") +
        "](" +
        path +
        ")",
    );
    open("");
  }
  function follow(target: string, image: boolean) {
    if (image || !scope) return;
    const address = safeUrl(target.replace(/^<|>$/g, ""));
    if (!address) return;
    if (desktop) scope.c.run(() => local("external", address));
    else window.open(address, "_blank", "noopener,noreferrer");
  }
  function action(key: string) {
    open("");
    const [a, b] = range(),
      text = doc.text,
      selected = text.slice(a, b),
      left = text.slice(0, a),
      right = text.slice(b),
      nl = text.includes("\r\n") ? "\r\n" : "\n";
    if (key === "Undo" || key === "Redo") {
      if (!tab?.saving && doc.travel(key === "Undo")) p.set(doc.text);
      return;
    }
    if (key === "Copy from") {
      if (
        p.copy !== undefined &&
        confirm(tr("Replace this field with a copy from the other audience?"))
      )
        save(p.copy, 0);
      return;
    }
    if (key === "Paste Markdown") {
      void Promise.resolve()
        .then(() => navigator.clipboard.readText())
        .then(
          (s) => {
            if (doc.text === text && root.current) insert(s);
          },
          () => {
            problem(tr("Clipboard access unavailable. Paste in Markdown."));
          },
        );
      return;
    }
    if (key === "Link" || key === "Image" || key === "Block") {
      let n = md.parse(text).resolveInner(a, 1);
      while (n.parent && n.name !== key && n.name !== "FencedCode")
        n = n.parent;
      const edit =
        n.name === key || (key === "Block" && n.name === "FencedCode");
      const target = n.getChild(key === "Block" ? "CodeInfo" : "URL"),
        hint = n.getChild("LinkTitle"),
        end = n.getChildren("LinkMark")[1]?.from;
      if (edit && key !== "Block" && !target) {
        warn("Edit the reference in Markdown to preserve its definition.");
        return;
      }
      if (edit && key === "Block" && n.getChildren("CodeMark").length !== 2) {
        warn("Edit the unfinished block in Markdown.");
        return;
      }
      if (edit) doc.select(n.from, n.to);
      name(
        edit
          ? key === "Block"
            ? n.getChild("CodeText")
              ? text.slice(
                  n.getChild("CodeText")?.from,
                  n.getChild("CodeText")?.to,
                )
              : ""
            : text.slice(n.firstChild?.to, end)
          : selected,
      );
      describe(edit && hint ? text.slice(hint.from + 1, hint.to - 1) : "");
      link(edit && target ? text.slice(target.from, target.to) : "");
      open(key);
      return;
    }
    if (key === "Paste plain text") {
      void Promise.resolve()
        .then(() => navigator.clipboard.readText())
        .then(
          (s) => {
            if (doc.text === text && root.current)
              insert(s.replace(/([\\\x60*_[\]<>~|])/g, "\\$1"));
          },
          () => {
            problem(tr("Couldn’t paste from the clipboard."));
          },
        );
      return;
    }
    const marker = marks[key];
    if (marker) {
      if (left.endsWith(marker) && right.startsWith(marker))
        save(
          left.slice(0, -marker.length) + selected + right.slice(marker.length),
          a - marker.length,
          b - marker.length,
        );
      else
        save(
          left + marker + selected + marker + right,
          a + marker.length,
          b + marker.length,
        );
      return;
    }
    if (key === "Table" && selected) {
      warn("Place the cursor where the table should be inserted.");
      return;
    }
    if (key === "Table") {
      insert(
        (a ? nl + nl : "") +
          "| Name | Value |" +
          nl +
          "| --- | --- |" +
          nl +
          "| Key | Data |" +
          nl +
          nl,
      );
      return;
    }
    if (table.includes(key) || key === "Append") {
      const result = tableAction(text, a, key);
      if (result) save(result.text, result.pos);
      else warn("Place the cursor in a regular Markdown table cell.");
      return;
    }
    const line = left.slice(left.lastIndexOf("\n") + 1);
    if (key === "Enter" || key === "Break") {
      const prefix = /^(\s*)([-+*] |> |(\d+)\. )(\[[xX ]\] )?/.exec(line);
      if (key === "Enter" && prefix?.[0] === line) {
        save(left.slice(0, -line.length) + right, a - line.length);
        return;
      }
      insert(
        key === "Break"
          ? "  " + nl
          : nl +
              (prefix
                ? (prefix[1] ?? "") +
                  (prefix[3]
                    ? String(Number(prefix[3]) + 1) + ". "
                    : (prefix[2] ?? "")) +
                  (prefix[4] ? "[ ] " : "")
                : ""),
      );
      return;
    }
    const token =
      (
        {
          Bullets: "- ",
          Numbered: "1. ",
          Task: "- [ ] ",
          Quote: "> ",
          Indent: "    ",
        } as Record<string, string>
      )[key] ?? (/^H[1-6]$/.test(key) ? "#".repeat(Number(key[1])) + " " : "");
    const block = (line + selected).replace(/^([^\r\n]*)/gm, (s) =>
      key === "Outdent"
        ? s.replace(/^( {1,4}|\t)/, "")
        : key.startsWith("H") || key === "Paragraph"
          ? token + s.replace(/^#{1,6}\s+/, "")
          : s.startsWith(token) && key !== "Indent"
            ? s.slice(token.length)
            : token + s,
    );
    save(
      left.slice(0, a - line.length) + block + right,
      a - line.length + block.length,
    );
  }
  function apply() {
    const fence = "`".repeat(
      Array.from(alt.matchAll(/`+/g)).reduce(
        (n, m) => Math.max(n, m[0].length + 1),
        3,
      ),
    );
    const label = alt.replace(/(?<!\\)[[\]]/g, "\\$&");
    const dest = url.includes(" ") ? "<" + url + ">" : url;
    const s =
      menu === "Block"
        ? fence + url + "\n" + alt + "\n" + fence
        : (menu === "Image" ? "!" : "") +
          "[" +
          (label || "link") +
          "](" +
          dest +
          (caption ? ' "' + caption.replaceAll('"', '\\"') + '"' : "") +
          ")";
    const [a, b] = range(),
      next = doc.text.includes("\r\n") ? s.replace(/\r?\n/g, "\r\n") : s;
    save(doc.text.slice(0, a) + next + doc.text.slice(b), a + next.length);
    open("");
  }
  return (
    <div
      ref={root}
      data-theme={options.theme}
      className={"md-editor" + (expanded ? " full-editor" : "")}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          if (menu) open("");
          else expand(false);
        }
      }}
    >
      <div className="edit-bar">
        {["Visual", "Markdown", "Preview"].map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            disabled={large && m !== "Markdown"}
            onClick={() => {
              doc.display(m);
              show(m);
              open("");
            }}
          >
            {labelText(m)}
          </button>
        ))}
        <button
          type="button"
          className="doc-expand"
          onClick={() => {
            expand(!expanded);
          }}
          title={
            expanded ? tr("Restore documentation") : tr("Expand documentation")
          }
          aria-label={
            expanded ? tr("Restore documentation") : tr("Expand documentation")
          }
        >
          <Icon name={expanded ? "collapse" : "expand"} />
        </button>
      </div>
      {mode !== "Preview" && (
        <div
          className="edit-bar formatting"
          role="group"
          aria-label={tr("Format documentation")}
        >
          <select
            aria-label={tr("Paragraph style")}
            value=""
            onChange={(e) => {
              action(e.target.value);
            }}
          >
            <option value="">{tr("Style")}</option>
            {["Paragraph", "H1", "H2", "H3", "H4", "H5", "H6"].map((h) => (
              <option key={h} value={h}>
                {labelText(h)}
              </option>
            ))}
          </select>
          {commandGroups.map((group) => (
            <span className="format-group" key={group[0][0]}>
              {group.map(([k, icon, label]) => (
                <button
                  type="button"
                  key={k}
                  data-command={k}
                  aria-label={labelText(label ?? k)}
                  title={[labelText(label ?? k), title(k)]
                    .filter(Boolean)
                    .join(" · ")}
                  onMouseDown={(e) => {
                    e.preventDefault();
                  }}
                  onClick={() => {
                    action(k);
                  }}
                >
                  <Icon name={icon} />
                </button>
              ))}
            </span>
          ))}
          {(
            [
              ["Table", ["Table", ...table]],
              [
                "More",
                [
                  "Paste Markdown",
                  "Paste plain text",
                  ...(p.copy !== undefined ? ["Copy from"] : []),
                ],
              ],
            ] as const
          ).map(([label, values]) => (
            <span
              key={label}
              className="format-menu"
              title={labelText(label) + " " + tr("actions")}
            >
              <Icon name={label === "Table" ? "table" : "more"} />
              <Icon name="down" />
              <select
                aria-label={labelText(label) + " " + tr("actions")}
                value=""
                onChange={(e) => {
                  action(e.target.value);
                }}
              >
                <option value="">{labelText(label)}</option>
                {values.map((s) => (
                  <option key={s} value={s}>
                    {s === "Table" ? tr("Insert table") : labelText(s)}
                  </option>
                ))}
              </select>
            </span>
          ))}
        </div>
      )}
      {mode !== "Markdown" && scope && (
        <RemoteImages client={scope.c} value={p.value} root={root} add={add} />
      )}
      {mode === "Markdown" ? (
        <Code
          doc={doc}
          label={tr("Markdown source")}
          lang="Markdown"
          fixed
          value={p.value}
          set={p.set}
          action={action}
        />
      ) : (
        <Visual
          doc={doc}
          value={p.value}
          pictures={pictures}
          preview={mode === "Preview" || !!tab?.saving}
          action={action}
          file={(f) => void file(f)}
          follow={follow}
          insert={insert}
          warn={warn}
        />
      )}
      {menu && (
        <div className="md-popup">
          <strong>{menu}</strong>
          <input
            autoFocus
            placeholder={
              menu === "Block"
                ? tr("Language")
                : tr("Destination or asset path")
            }
            value={url}
            onChange={(e) => {
              link(e.target.value);
            }}
          />
          {menu !== "Block" && (
            <>
              <input
                placeholder={tr("Label or alternative text")}
                value={alt}
                onChange={(e) => {
                  name(e.target.value);
                }}
              />
              <input
                placeholder={tr("Title")}
                value={caption}
                onChange={(e) => {
                  describe(e.target.value);
                }}
              />
            </>
          )}
          {menu === "Image" && (
            <>
              <input
                aria-label={tr("Attach image")}
                type="file"
                accept="image/png,image/gif,image/jpeg,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void file(f);
                }}
              />
              {Object.entries(assets as Record<string, Picture>).map(
                ([path, img]) => (
                  <button
                    key={path}
                    onClick={() => {
                      link(path);
                    }}
                  >
                    <img
                      width="32"
                      alt=""
                      src={"data:" + img.type + ";base64," + img.data}
                    />
                    {path}
                  </button>
                ),
              )}
            </>
          )}
          <button type="button" onClick={apply}>
            {tr("Apply")}
          </button>
          <button
            type="button"
            onClick={() => {
              open("");
            }}
          >
            {tr("Cancel")}
          </button>
        </div>
      )}
    </div>
  );
}
export function Description(p: Props) {
  const [open, show] = useState(false);
  return (
    <div className="description-edit">
      <input
        placeholder={tr("Description")}
        readOnly={/[\r\n]/.test(p.value)}
        onDoubleClick={() => {
          show(true);
        }}
        value={p.value}
        onChange={(e) => {
          p.set(e.target.value);
        }}
      />
      <button
        type="button"
        title={tr("Edit description")}
        onClick={() => {
          show(true);
        }}
      >
        ¶
      </button>
      {open && (
        <dialog
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onClose={() => {
            show(false);
          }}
        >
          <button
            type="button"
            onClick={() => {
              show(false);
            }}
          >
            {tr("Done")}
          </button>
          <Markdown {...p} />
        </dialog>
      )}
    </div>
  );
}
