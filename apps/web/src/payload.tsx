import { useState, useRef } from "react";
import { effective } from "../../../common/api/prepare";
import { lineage } from "../../../common/api/rest";
import { type Definition } from "../../../common/api/rest";
import {
  part,
  generated,
  emptyPayload,
  delimiter,
  slots,
  type Payload,
  type Part,
} from "../../../common/api/payload";
import { desktop } from "./platform";
import { Hex, fromBase64 } from "./edit/Hex";
import { Code } from "./edit/Code";
import { detect } from "./edit/language";
import { native, remember, type Binding } from "./files";
import { Rows } from "./fields";
import type { Tab, Client } from "./client";
type Context = { c: Client; t: Tab };
function FileCell({
  ctx,
  id,
  add,
}: {
  ctx: Context;
  id: string;
  add?: (files: Binding[]) => void;
}) {
  const { c, t } = ctx;
  const picker = useRef<HTMLInputElement>(null);
  const [preview, view] = useState(""),
    [text, asText] = useState(false),
    [path, show] = useState("");
  const override = t.next.get(id),
    b = override ?? t.files.get(id);
  const [previous, rememberBinding] = useState(b);
  if (previous !== b) {
    rememberBinding(b);
    view("");
    show("");
  }
  function forget(file?: Binding) {
    if (file?.token)
      void native(c, "forget", file.token).catch(() => undefined);
  }
  function assign(files: Binding[], once: boolean) {
    const [first, ...rest] = files;
    if (!first) return;
    if (
      rest.length + (t.item.request.payload?.parts.length ?? 0) > 500 &&
      rest.length
    ) {
      files.forEach(forget);
      c.patch(t, {
        failure: "Select fewer files. Multipart supports up to 500 parts.",
      });
      return;
    }
    forget(override);
    if (!once) forget(t.files.get(id));
    view("");
    show("");
    if (once) t.next.set(id, first);
    else {
      t.files.set(id, first);
      t.next.delete(id);
      if (rest.length) add?.(rest);
      c.run(() => remember(c, t, id, first));
    }
    c.patch(t, { failure: "", generation: (t.generation ?? 0) + 1 });
  }
  function pick(once: boolean) {
    if (desktop)
      c.run(async () => {
        assign(
          await native<Binding[]>(c, "pick", "", { multiple: !!add && !once }),
          once,
        );
      });
    else if (picker.current) {
      picker.current.multiple = !!add && !once;
      picker.current.dataset.once = String(once);
      picker.current.click();
    }
  }
  return (
    <div className="file-cell">
      {!desktop && (
        <input
          hidden
          type="file"
          ref={picker}
          aria-label="Local file"
          onChange={(e) => {
            const rows = Array.from(e.target.files ?? [], (file) => ({
              name: file.name,
              size: file.size,
              file,
              modified: new Date(file.lastModified).toISOString(),
            }));
            assign(rows, e.target.dataset.once === "true");
            e.target.value = "";
          }}
        />
      )}
      <button
        disabled={!!t.running}
        className="mini"
        title={b?.name ?? "Choose file"}
        onClick={() => {
          pick(false);
        }}
      >
        {b
          ? (override ? "Next Send · " : "") +
            b.name +
            " · " +
            String(b.size) +
            " B"
          : "Choose file"}
      </button>
      <details>
        <summary aria-label="File actions">•••</summary>
        <button
          className="mini"
          disabled={!!t.running}
          onClick={() => {
            pick(true);
          }}
        >
          Use another file for next Send
        </button>
        {b && (
          <>
            <button
              className="mini"
              disabled={!!t.running}
              onClick={() => {
                forget(b);
                if (override) t.next.delete(id);
                else {
                  t.files.delete(id);
                  c.run(() => remember(c, t, id));
                }
                view("");
                show("");
                c.patch(t, { generation: (t.generation ?? 0) + 1 });
              }}
            >
              {override ? "Clear override" : "Forget file"}
            </button>
            {desktop && (
              <button
                className="mini"
                onClick={() => {
                  c.run(async () => {
                    show(await native(c, "path", b.token));
                  });
                }}
              >
                Show local path
              </button>
            )}
            <span>{path}</span>
            <button
              className="mini"
              onClick={() => {
                c.run(async () => {
                  const raw = b.file
                    ? btoa(
                        String.fromCharCode(
                          ...new Uint8Array(
                            await b.file.slice(0, 4096).arrayBuffer(),
                          ),
                        ),
                      )
                    : await native<string>(c, "preview", b.token);
                  view(raw || "empty");
                });
              }}
            >
              Preview
            </button>
            {preview && (
              <>
                <button
                  className="mini"
                  onClick={() => {
                    asText(!text);
                  }}
                >
                  {text ? "Hex" : "Text"}
                </button>
                {preview === "empty" ? (
                  "0 B"
                ) : text ? (
                  <Code
                    label="Local text preview"
                    lang="Text"
                    value={new TextDecoder().decode(
                      Uint8Array.from(atob(preview), (c) => c.charCodeAt(0)),
                    )}
                  />
                ) : (
                  <Hex value={fromBase64(preview)} />
                )}
                <small>First 4 KiB · local only</small>
              </>
            )}
          </>
        )}
      </details>
    </div>
  );
}
export function PayloadEditor({
  editorId,
  d,
  change,
  context,
}: {
  d: Definition;
  change: (d: Partial<Definition>) => void;
  context: Context | undefined;
  editorId: string;
}) {
  const p = d.payload ?? emptyPayload(),
    rows = p.parts,
    drag = useRef("");
  const update = (patch: Partial<Payload>) => {
    change({ payload: { ...p, ...patch } });
  };
  function move(i: number, to: number) {
    const parts = [...rows];
    const [r] = parts.splice(i, 1);
    if (r) {
      parts.splice(to, 0, r);
      update({ parts });
    }
  }
  const contentTypes = context
    ? effective([
        ...lineage(context.c.library.entries, context.t.item.parent),
        context.t.item,
      ]).headers.filter((h) => h.row.key.toLowerCase() === "content-type")
    : [];
  const mismatch =
    d.mode === "Multipart" &&
    (p.content === "Omit" ||
      contentTypes.length > 1 ||
      contentTypes.some(({ row }) => {
        const declared =
          /^multipart\/form-data\s*;.*?boundary\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(
            row.value,
          );
        return (
          !declared || (p.custom && p.boundary !== (declared[1] ?? declared[2]))
        );
      }));
  const missing = context
    ? slots(d).filter(
        (id) => !context.t.files.has(id) && !context.t.next.has(id),
      ).length
    : 0;
  return (
    <div className="parts">
      <div className="part-settings">
        {d.mode === "Multipart" ? (
          <>
            <label>
              Boundary{" "}
              <select
                value={p.custom ? "Custom" : "Automatic"}
                onChange={(e) => {
                  update({ custom: e.target.value === "Custom" });
                }}
              >
                <option>Automatic</option>
                <option>Custom</option>
              </select>
            </label>
            {p.custom && (
              <input
                aria-label="Boundary"
                value={p.boundary}
                onChange={(e) => {
                  update({ boundary: e.target.value });
                }}
              />
            )}
          </>
        ) : (
          <label>
            Source{" "}
            <select
              value={p.source}
              onChange={(e) => {
                update({ source: e.target.value as Payload["source"] });
              }}
            >
              <option>File</option>
              <option>Hex</option>
            </select>
          </label>
        )}
        <label>
          Content-Type{" "}
          <select
            value={p.content}
            onChange={(e) => {
              update({ content: e.target.value as Payload["content"] });
            }}
          >
            <option>Automatic</option>
            <option>Explicit</option>
            <option>Omit</option>
          </select>
        </label>
      </div>
      {d.mode === "Binary" ? (
        p.source === "Hex" ? (
          <>
            <Hex
              id={editorId + "Hex"}
              value={p.hex}
              set={(hex) => {
                update({ hex });
              }}
            />
            <small>Inline hex is shared on Save.</small>
          </>
        ) : context ? (
          <FileCell ctx={context} id="binary" />
        ) : (
          <small>Local file required on Send</small>
        )
      ) : (
        <>
          {rows.map((r, i) => {
            const patch = (v: Partial<Part>) => {
              update({
                parts: rows.map((x) => (x.id === r.id ? { ...r, ...v } : x)),
              });
            };
            const insert = (...more: Part[]) => {
              update({
                parts: [...rows.slice(0, i + 1), ...more, ...rows.slice(i + 1)],
              });
            };
            return (
              <div
                className={"part" + (r.enabled ? "" : " muted")}
                key={r.id}
                onDragOver={(e) => {
                  e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const from = rows.findIndex((x) => x.id === drag.current);
                  if (from >= 0) move(from, i);
                }}
              >
                <div className="part-main">
                  <span
                    title="Drag to reorder"
                    draggable
                    onDragStart={(e) => {
                      drag.current = r.id;
                      e.dataTransfer.setData("text/plain", String(i));
                    }}
                    onDragEnd={() => {
                      drag.current = "";
                    }}
                  >
                    ⠿
                  </span>
                  <input
                    type="checkbox"
                    aria-label={"Enabled part " + String(i + 1)}
                    checked={r.enabled}
                    onChange={(e) => {
                      patch({ enabled: e.target.checked });
                    }}
                  />
                  <input
                    aria-label="Part key"
                    placeholder="Key"
                    value={r.key}
                    onChange={(e) => {
                      patch({ key: e.target.value });
                    }}
                  />
                  <select
                    aria-label="Part type"
                    value={r.kind}
                    onChange={(e) => {
                      const file = e.target.value === "File";
                      patch({
                        kind: file ? "File" : "Text",
                        filename: file ? "Selected" : "Omit",
                      });
                    }}
                  >
                    <option>Text</option>
                    <option>File</option>
                  </select>
                  {r.kind === "Text" ? (
                    <Code
                      label="Part value"
                      id={editorId + r.id}
                      value={r.value}
                      template
                      lang={detect(r.mime, r.value)}
                      set={(value) => {
                        patch({ value });
                      }}
                    />
                  ) : context ? (
                    <FileCell
                      ctx={context}
                      id={r.id}
                      add={(files) => {
                        const extra = files.map((b) => {
                          const next = { ...r, id: crypto.randomUUID() };
                          context.t.files.set(next.id, b);
                          return next;
                        });
                        insert(...extra);
                      }}
                    />
                  ) : (
                    <small>File</small>
                  )}
                  <input
                    disabled={r.override}
                    aria-label="Part Content-Type"
                    placeholder={
                      r.override
                        ? "Override"
                        : r.media === "Omit"
                          ? "Omitted"
                          : "Auto"
                    }
                    value={r.media === "Explicit" ? r.mime : ""}
                    onChange={(e) => {
                      patch({ media: "Explicit", mime: e.target.value });
                    }}
                  />
                </div>
                <details>
                  <summary>
                    Part details {r.override ? " · custom headers" : ""}
                  </summary>
                  <div className="part-settings">
                    <button
                      className="mini"
                      disabled={!i}
                      onClick={() => {
                        move(i, i - 1);
                      }}
                    >
                      Move up
                    </button>
                    <button
                      className="mini"
                      disabled={i === rows.length - 1}
                      onClick={() => {
                        move(i, i + 1);
                      }}
                    >
                      Move down
                    </button>
                    <button
                      className="mini"
                      onClick={() => {
                        insert({ ...r, id: crypto.randomUUID() });
                      }}
                    >
                      Duplicate
                    </button>
                    <button
                      className="mini"
                      onClick={() => {
                        update({ parts: rows.filter((x) => x !== r) });
                      }}
                    >
                      Remove
                    </button>
                  </div>
                  <input
                    aria-label="Part description"
                    placeholder="Description"
                    value={r.description}
                    onChange={(e) => {
                      patch({ description: e.target.value });
                    }}
                  />
                  {!r.override && (
                    <div className="part-settings">
                      <label>
                        Filename{" "}
                        <select
                          value={r.filename}
                          onChange={(e) => {
                            patch({
                              filename: e.target.value as Part["filename"],
                            });
                          }}
                        >
                          {r.kind === "File" && <option>Selected</option>}
                          <option>Custom</option>
                          <option>Omit</option>
                        </select>
                      </label>
                      {r.filename === "Custom" && (
                        <input
                          aria-label="Outgoing filename"
                          value={r.name}
                          onChange={(e) => {
                            patch({ name: e.target.value });
                          }}
                        />
                      )}
                      <label>
                        Content-Type{" "}
                        <select
                          value={r.media}
                          onChange={(e) => {
                            patch({ media: e.target.value as Part["media"] });
                          }}
                        >
                          <option>Automatic</option>
                          <option>Explicit</option>
                          <option>Omit</option>
                        </select>
                      </label>
                    </div>
                  )}
                  <h3>
                    {r.override ? "All part headers" : "Additional headers"}
                  </h3>
                  <button
                    className="mini"
                    onClick={() => {
                      patch({
                        override: !r.override,
                        headers: r.override
                          ? r.headers.filter(
                              (h) =>
                                !/^content-(type|disposition)$/i.test(h.key),
                            )
                          : [...generated(r), ...r.headers],
                      });
                    }}
                  >
                    {r.override
                      ? "Restore generated headers"
                      : "Override generated headers"}
                  </button>
                  <Rows
                    rows={r.headers}
                    change={(headers) => {
                      patch({ headers });
                    }}
                    reorder
                  />
                </details>
              </div>
            );
          })}
          <button
            className="mini"
            onClick={() => {
              update({ parts: [...rows, part()] });
            }}
          >
            + Add part
          </button>
        </>
      )}
      <div className="part-note">
        {mismatch ? "Content-Type and multipart framing may disagree. " : ""}
        {missing ? String(missing) + " local file(s) needed. " : ""}
        {p.content === "Explicit" ? "Set Content-Type in Headers. " : ""}
        {p.custom && !delimiter.test(p.boundary)
          ? "Nonstandard boundary. "
          : ""}
        {rows.some((r) => r.override || r.headers.length)
          ? "Review nonstandard part headers."
          : ""}
      </div>
    </div>
  );
}
