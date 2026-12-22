import { useContext, useMemo, useRef, useState } from "react";
import { Code } from "./Code";
import { compactHex } from "../../../../common/api/payload";
import { journal, Scope } from "./journal";
import { options, shortcut } from "./options";

const pair = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
export function fromBase64(raw: string) {
  const data = atob(raw),
    hex = Array.from({ length: 256 }, (_, i) => pair(i));
  let s = "";
  for (let i = 0; i < data.length; i++) s += hex[data.charCodeAt(i)] ?? "";
  return s;
}
export function Hex({
  value,
  set,
  id = "binary",
}: {
  value: string;
  set?: (s: string) => void;
  id?: string;
}) {
  const scope = useContext(Scope),
    doc = journal(scope?.t ?? null, id, value);
  const [source, toggle] = useState(false),
    [pos, move] = useState(0),
    [top, scroll] = useState(0),
    [ascii, mode] = useState(false),
    [overwrite, replace] = useState(true),
    [half, high] = useState(""),
    [query, find] = useState(""),
    [error, warn] = useState("");
  const grid = useRef<HTMLDivElement>(null);
  const bytes = useMemo(() => {
    try {
      return compactHex(value).toUpperCase();
    } catch {
      return null;
    }
  }, [value]);
  const width = options.bytes,
    length = (bytes?.length ?? 0) / 2,
    rows = Math.floor(length / width) + 1,
    start = Math.max(0, Math.floor(top / 25) - 1);
  const offset = Math.min(pos, length);
  function go(i: number) {
    const next = Math.min(length, Math.max(0, i));
    move(next);
    high("");
    warn("");
    const el = grid.current,
      y = Math.floor(next / width) * 25;
    if (el) {
      if (y < el.scrollTop || y + 25 > el.scrollTop + el.clientHeight)
        el.scrollTop = Math.max(0, y - 50);
      el.focus();
    }
  }
  function write(hex: string, remove: number) {
    if (!set || bytes === null) return;
    let begin = value.length,
      end = value.length,
      count = 0;
    for (let i = 0; i < value.length; i++)
      if (/\S/.test(value.charAt(i))) {
        if (count === offset * 2) begin = i;
        if (count === (offset + remove) * 2) {
          end = i;
          break;
        }
        count++;
      }
    if (!remove) end = begin;
    const next = value.slice(0, begin) + hex + value.slice(end);
    doc.change(next, [begin + hex.length, begin + hex.length]);
    set(next);
    go(offset + hex.length / 2);
  }
  const raw = source || bytes === null;
  return (
    <div data-theme={options.theme} className="hex-edit">
      <div className="edit-bar">
        <button
          type="button"
          disabled={bytes === null}
          onClick={() => {
            toggle(!source);
          }}
        >
          {raw ? "Grid" : "Hex source"}
        </button>
        {bytes === null
          ? "Incomplete hex · source retained"
          : String(length) +
            " B · 0x" +
            offset.toString(16) +
            (half ? " · " + half + "_" : "")}
        {!raw && (
          <>
            <button
              type="button"
              onClick={() => {
                mode(!ascii);
                go(offset);
              }}
            >
              {ascii ? "ASCII" : "Hex"}
            </button>
            {set && (
              <button
                type="button"
                onClick={() => {
                  replace(!overwrite);
                }}
              >
                {overwrite ? "Overwrite" : "Insert"}
              </button>
            )}
            <input
              aria-label="Byte offset or search"
              placeholder="0x10 or search"
              value={query}
              onChange={(e) => {
                find(e.target.value);
              }}
            />
            <button
              type="button"
              onClick={() => {
                const n = Number(query);
                if (Number.isInteger(n) && n >= 0 && n <= length) go(n);
                else warn("Invalid offset");
              }}
            >
              Go
            </button>
            <button
              type="button"
              onClick={() => {
                try {
                  const needle = ascii
                    ? Array.from(new TextEncoder().encode(query), pair).join("")
                    : compactHex(query).toUpperCase();
                  if (needle && bytes) {
                    for (let i = 1; i <= length; i++) {
                      const at = (offset + i) % length;
                      if (bytes.startsWith(needle, at * 2)) {
                        go(at);
                        return;
                      }
                    }
                  }
                  warn("No match");
                } catch {
                  warn("Enter complete byte pairs");
                }
              }}
            >
              Find
            </button>
            <button
              type="button"
              onClick={() =>
                void navigator.clipboard.writeText(bytes).then(
                  () => {
                    warn("Hex copied");
                  },
                  () => {
                    warn("Copy failed");
                  },
                )
              }
            >
              Copy hex
            </button>
          </>
        )}
      </div>
      {raw ? (
        <Code
          label="Hex bytes"
          lang="Hex"
          fixed
          doc={doc}
          value={value}
          {...(set ? { set } : {})}
        />
      ) : (
        <div
          className="hex-grid"
          ref={grid}
          tabIndex={0}
          role="grid"
          aria-label="Byte grid"
          aria-readonly={!set}
          onScroll={(e) => {
            scroll(e.currentTarget.scrollTop);
          }}
          onPaste={(e) => {
            if (!set) return;
            e.preventDefault();
            try {
              const s = e.clipboardData.getData("text/plain");
              const hex = ascii
                ? Array.from(new TextEncoder().encode(s), pair).join("")
                : compactHex(s);
              write(hex, overwrite ? hex.length / 2 : 0);
            } catch {
              warn("Incomplete paste. Use Hex source.");
            }
          }}
          onKeyDown={(e) => {
            const key = shortcut(e.nativeEvent, "Editor");
            if (set && (key === "Undo" || key === "Redo")) {
              e.preventDefault();
              if (doc.travel(key === "Undo")) set(doc.text);
              high("");
              return;
            }
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            const n = (
              {
                ArrowLeft: -1,
                ArrowRight: 1,
                ArrowUp: -width,
                ArrowDown: width,
                Home: -offset,
                End: length - offset,
                PageUp: -8 * width,
                PageDown: 8 * width,
              } as Record<string, number>
            )[e.key];
            if (n !== undefined) go(offset + n);
            else if (!set) return;
            else if (e.key === "Escape") high("");
            else if (e.key === "Insert") replace(!overwrite);
            else if (e.key === "Delete") write("", 1);
            else if (ascii && /^[ -~]$/.test(e.key))
              write(pair(e.key.charCodeAt(0)), overwrite ? 1 : 0);
            else if (!ascii && /^[\da-f]$/i.test(e.key)) {
              if (half) write(half + e.key, overwrite ? 1 : 0);
              else high(e.key);
            } else return;
            e.preventDefault();
          }}
        >
          <div style={{ height: rows * 25, position: "relative" }}>
            {Array.from(
              { length: Math.min(80, Math.max(0, rows - start)) },
              (_, i) => {
                const row = start + i,
                  index = row * width;
                const cells = Array.from(
                  { length: Math.min(width, length - index + 1) },
                  (_, j) => bytes.slice((index + j) * 2, (index + j) * 2 + 2),
                );
                return (
                  <div role="row" key={row} style={{ top: row * 25 }}>
                    <small>{index.toString(16).padStart(8, "0")} </small>
                    {cells.map((b, j) => (
                      <span
                        role="gridcell"
                        key={j}
                        aria-selected={offset === index + j}
                        onClick={() => {
                          mode(false);
                          go(index + j);
                        }}
                      >
                        {b || "__"}{" "}
                      </span>
                    ))}
                    {" ".repeat((width - cells.length) * 3 + 1)}
                    {cells.map((b, j) => (
                      <span
                        key={j}
                        aria-selected={offset === index + j}
                        onClick={() => {
                          mode(true);
                          go(index + j);
                        }}
                      >
                        {b
                          ? String.fromCharCode(parseInt(b, 16)).replace(
                              /[^ -~]/g,
                              ".",
                            )
                          : "_"}
                      </span>
                    ))}
                  </div>
                );
              },
            )}
          </div>
        </div>
      )}
      {error && (
        <button
          type="button"
          className="floating-note"
          onClick={() => {
            warn("");
          }}
        >
          {error}
        </button>
      )}
    </div>
  );
}
