import { tr } from "./i18n";
import { toast } from "./feedback";
import { useState, useRef } from "react";
import { type Definition } from "../../../common/api/rest";
import {
  part,
  generated,
  emptyPayload,
  slots,
  type Payload,
  type Part,
} from "../../../common/api/payload";
import { desktop, localExecution } from "./platform";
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
      toast(tr("Select up to 500 multipart parts."));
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
    if (localExecution())
      c.run(async () => {
        assign(
          await native<Binding[]>(c, "pick", "", { multiple: !!add && !once }),
          once,
        );
      });
    else toast(tr("Local files require Desktop or the Local Connector."));
  }
  return (
    <div className="file-cell">
      <button
        disabled={!!t.running}
        className="mini"
        key={b ? "bound" : "empty"}
        data-file-slot={id}
        title={b?.name ?? tr("Choose file")}
        onClick={() => {
          pick(false);
        }}
      >
        {b
          ? (override ? tr("Next Send ·") + " " : "") +
            b.name +
            " · " +
            String(b.size) +
            " B"
          : tr("Choose file")}
      </button>
      <details>
        <summary aria-label={tr("File actions")}>•••</summary>
        <button
          className="mini"
          disabled={!!t.running}
          onClick={() => {
            pick(true);
          }}
        >
          {tr("Use another file for next Send")}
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
              {override ? tr("Clear override") : tr("Forget file")}
            </button>
            {b.token && !override && (
              <label>
                <input
                  type="checkbox"
                  checked={!b.transient}
                  disabled={!!t.running}
                  onChange={(e) => {
                    const next = { ...b, transient: !e.target.checked };
                    t.files.set(id, next);
                    c.run(() => remember(c, t, id, next));
                    c.patch(t, { generation: (t.generation ?? 0) + 1 });
                  }}
                />
                {tr("Remember file")}
              </label>
            )}
            {b.origin && (
              <button
                className="mini"
                disabled={!!t.running}
                onClick={() => {
                  const next = { ...b };
                  delete next.origin;
                  (override ? t.next : t.files).set(id, next);
                  if (!override) c.run(() => remember(c, t, id, next));
                  c.patch(t, { generation: (t.generation ?? 0) + 1 });
                }}
              >
                {tr("Forget destination")}
              </button>
            )}
            {b.token && (
              <label>
                <input
                  type="checkbox"
                  checked={!!b.readable}
                  disabled={!!t.running}
                  onChange={(e) => {
                    const readable = e.target.checked;
                    c.run(async () => {
                      await native(
                        c,
                        "access",
                        b.token,
                        { readable },
                        (t.item.id || t.key) + ":" + id,
                      );
                      b.readable = readable;
                      if (!override) await remember(c, t, id, b);
                      c.patch(t, { generation: (t.generation ?? 0) + 1 });
                    });
                  }}
                />{" "}
                {tr("Allow script access")}
              </label>
            )}
            {desktop && (
              <button
                className="mini"
                onClick={() => {
                  c.run(async () => {
                    show(await native(c, "path", b.token));
                  });
                }}
              >
                {tr("Show local path")}
              </button>
            )}
            <span>{path}</span>
            <button
              className="mini"
              onClick={() => {
                c.run(async () => {
                  const raw = await native<string>(c, "preview", b.token);
                  view(raw || "empty");
                });
              }}
            >
              {tr("Preview")}
            </button>
            {preview && (
              <>
                <button
                  className="mini"
                  onClick={() => {
                    asText(!text);
                  }}
                >
                  {text ? "Hex" : tr("Text")}
                </button>
                {preview === "empty" ? (
                  "0 B"
                ) : text ? (
                  <Code
                    label={tr("Local text preview")}
                    lang="Text"
                    value={new TextDecoder().decode(
                      Uint8Array.from(atob(preview), (c) => c.charCodeAt(0)),
                    )}
                  />
                ) : (
                  <Hex value={fromBase64(preview)} />
                )}
                <small>{tr("First 4 KiB · local only")}</small>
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
              {tr("Boundary")}{" "}
              <select
                value={p.custom ? "Custom" : "Automatic"}
                onChange={(e) => {
                  update({ custom: e.target.value === "Custom" });
                }}
              >
                <option value="Automatic">{tr("Automatic")}</option>
                <option value="Custom">{tr("Custom")}</option>
              </select>
            </label>
            {p.custom && (
              <input
                aria-label={tr("Boundary")}
                value={p.boundary}
                onChange={(e) => {
                  update({ boundary: e.target.value });
                }}
              />
            )}
          </>
        ) : (
          <label>
            {tr("Source")}{" "}
            <select
              value={p.source}
              onChange={(e) => {
                update({ source: e.target.value as Payload["source"] });
              }}
            >
              <option value="File">{tr("File")}</option>
              <option value="Hex">{tr("Hex")}</option>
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
            <option value="Automatic">{tr("Automatic")}</option>
            <option value="Explicit">{tr("Explicit")}</option>
            <option value="Omit">{tr("Omit")}</option>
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
          </>
        ) : context ? (
          <FileCell ctx={context} id="binary" />
        ) : (
          <small>{tr("Local file required on Send")}</small>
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
                    title={tr("Drag to reorder")}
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
                    aria-label={tr("Enabled part") + " " + String(i + 1)}
                    checked={r.enabled}
                    onChange={(e) => {
                      patch({ enabled: e.target.checked });
                    }}
                  />
                  <input
                    aria-label={tr("Part key")}
                    placeholder={tr("Key")}
                    value={r.key}
                    onChange={(e) => {
                      patch({ key: e.target.value });
                    }}
                  />
                  <select
                    aria-label={tr("Part type")}
                    value={r.kind}
                    onChange={(e) => {
                      const file = e.target.value === "File";
                      patch({
                        kind: file ? "File" : "Text",
                        filename: file ? "Selected" : "Omit",
                      });
                    }}
                  >
                    <option value="Text">{tr("Text")}</option>
                    <option value="File">{tr("File")}</option>
                  </select>
                  {r.kind === "Text" ? (
                    <Code
                      label={tr("Part value")}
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
                    <small>{tr("File")}</small>
                  )}
                  <input
                    disabled={r.override}
                    aria-label={tr("Part Content-Type")}
                    placeholder={
                      r.override
                        ? tr("Override")
                        : r.media === "Omit"
                          ? tr("Omitted")
                          : tr("Auto")
                    }
                    value={r.media === "Explicit" ? r.mime : ""}
                    onChange={(e) => {
                      patch({ media: "Explicit", mime: e.target.value });
                    }}
                  />
                </div>
                <details>
                  <summary>
                    {tr("Part details") + " "}
                    {r.override ? " " + tr("· custom headers") : ""}
                  </summary>
                  <div className="part-settings">
                    <button
                      className="mini"
                      disabled={!i}
                      onClick={() => {
                        move(i, i - 1);
                      }}
                    >
                      {tr("Move up")}
                    </button>
                    <button
                      className="mini"
                      disabled={i === rows.length - 1}
                      onClick={() => {
                        move(i, i + 1);
                      }}
                    >
                      {tr("Move down")}
                    </button>
                    <button
                      className="mini"
                      onClick={() => {
                        insert({ ...r, id: crypto.randomUUID() });
                      }}
                    >
                      {tr("Duplicate")}
                    </button>
                    <button
                      className="mini"
                      onClick={() => {
                        update({ parts: rows.filter((x) => x !== r) });
                      }}
                    >
                      {tr("Remove")}
                    </button>
                  </div>
                  <input
                    aria-label={tr("Part description")}
                    placeholder={tr("Description")}
                    value={r.description}
                    onChange={(e) => {
                      patch({ description: e.target.value });
                    }}
                  />
                  {!r.override && (
                    <div className="part-settings">
                      <label>
                        {tr("Filename")}{" "}
                        <select
                          value={r.filename}
                          onChange={(e) => {
                            patch({
                              filename: e.target.value as Part["filename"],
                            });
                          }}
                        >
                          {r.kind === "File" && (
                            <option value="Selected">{tr("Selected")}</option>
                          )}
                          <option value="Custom">{tr("Custom")}</option>
                          <option value="Omit">{tr("Omit")}</option>
                        </select>
                      </label>
                      {r.filename === "Custom" && (
                        <input
                          aria-label={tr("Outgoing filename")}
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
                          <option value="Automatic">{tr("Automatic")}</option>
                          <option value="Explicit">{tr("Explicit")}</option>
                          <option value="Omit">{tr("Omit")}</option>
                        </select>
                      </label>
                    </div>
                  )}
                  <h3>
                    {r.override
                      ? tr("All part headers")
                      : tr("Additional headers")}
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
                      ? tr("Restore generated headers")
                      : tr("Override generated headers")}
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
            {tr("+ Add part")}
          </button>
        </>
      )}
      {missing > 0 && (
        <div className="part-note">
          {missing}
          {" " + tr("missing") + " "}
          {missing === 1 ? tr("file") : tr("files")}
        </div>
      )}
    </div>
  );
}
