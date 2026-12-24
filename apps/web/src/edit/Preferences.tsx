import { useState } from "react";
import {
  chord,
  context,
  device,
  effective,
  keys,
  title,
  type Options,
  type StorageOptions,
} from "./options";
const checks = {
  numbers: "Line numbers",
  guides: "Indent guides",
  brackets: "Match brackets",
  fold: "Folding",
  whitespace: "Show whitespace",
  wrap: "Wrap code",
  prose: "Wrap prose",
  completion: "Suggest automatically",
  indent: "Automatic indentation",
  pair: "Close pairs",
  tags: "Close tags",
  surround: "Wrap selection",
  diagnostics: "Live diagnostics",
  detect: "Detect indentation",
  spaces: "Use spaces",
  blink: "Blink cursor",
  ligatures: "Ligatures",
};
export function Preferences({
  value,
  set,
}: {
  value: StorageOptions;
  set: (v: StorageOptions) => void;
}) {
  const [local, scope] = useState(false),
    [query, filter] = useState(""),
    [record, listen] = useState(""),
    [binding, capture] = useState(""),
    [error, warn] = useState("");
  const key = local ? device : "account",
    p = effective(value, local);
  const update = (v: Partial<Options>) => {
    set({ ...value, [key]: { ...value[key], ...v } });
  };
  const shortcuts = { ...value[key]?.shortcuts };
  function assign() {
    const shortcuts = { ...value[key]?.shortcuts };
    if (!binding) return;
    const conflicts = Object.keys(keys).filter(
      (k) =>
        k !== record &&
        (![context(k), context(record)].includes("Row") ||
          context(k) === context(record) ||
          [context(k), context(record)].includes("Application")) &&
        p.shortcuts[k]?.some(
          (s) =>
            s === binding ||
            s.startsWith(binding + " ") ||
            binding.startsWith(s + " "),
        ),
    );
    if (
      conflicts.length &&
      !confirm("Replace conflicting shortcut for " + conflicts.join(", ") + "?")
    )
      return;
    for (const k of [record, ...conflicts])
      shortcuts[k] = (p.shortcuts[k] ?? []).filter(
        (s) =>
          s !== binding &&
          !s.startsWith(binding + " ") &&
          !binding.startsWith(s + " "),
      );
    shortcuts[record]?.push(binding);
    update({ shortcuts });
    listen("");
  }
  return (
    <details className="preferences">
      <summary>Editors &amp; keyboard shortcuts</summary>
      <label>
        <input
          type="checkbox"
          checked={local}
          onChange={(e) => {
            scope(e.target.checked);
            listen("");
          }}
        />
        Override for {device} only
      </label>
      <div className="option-grid">
        {Object.entries({
          theme: [
            "Follow app",
            "TGAM Dark",
            "Light",
            "High Contrast Dark",
            "High Contrast Light",
          ],
          cursor: ["Line", "Block", "Underline"],
          language: ["en-US", "pt-BR"],
          severity: ["Information", "Warning", "Error"],
        }).map(([k, list]) => (
          <label key={k}>
            {k}
            <select
              value={p[k as "theme"]}
              onChange={(e) => {
                update({ [k]: e.target.value });
              }}
            >
              {list.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        ))}
        <label>
          Font
          <input
            value={p.font}
            maxLength={70}
            onChange={(e) => {
              update({ font: e.target.value });
            }}
          />
        </label>
        {(
          [
            ["size", 9, 36, 1],
            ["height", 1, 3, 0.1],
            ["width", 1, 8, 1],
            ["bytes", 8, 32, 8],
          ] as const
        ).map(([k, min, max, step]) => (
          <label key={k}>
            {k === "width"
              ? "Tab width"
              : k === "bytes"
                ? "Bytes/row"
                : k === "height"
                  ? "Line height"
                  : "Size"}
            <input
              type="number"
              min={min}
              max={max}
              step={step}
              value={p[k]}
              onChange={(e) => {
                update({ [k]: Number(e.target.value) });
              }}
            />
          </label>
        ))}
        {Object.entries(checks).map(([k, label]) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={p[k as keyof typeof checks]}
              onChange={(e) => {
                update({ [k]: e.target.checked });
              }}
            />
            {label}
          </label>
        ))}
      </div>
      <h3>Keyboard shortcuts</h3>
      <input
        placeholder="Filter action or shortcut"
        value={query}
        onChange={(e) => {
          filter(e.target.value);
        }}
      />
      {record && (
        <div className="record">
          <input
            autoFocus
            readOnly
            aria-label="Record shortcut"
            placeholder="Press one or two shortcuts"
            value={binding}
            onKeyDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (e.key === "Escape") {
                listen("");
                return;
              }
              const next = chord(e.nativeEvent);
              if (!next || e.repeat) return;
              if (!/^(Mod-|Alt-|F\d+$|Shift-F\d+$)/.test(next)) {
                warn("Use a modifier or function key.");
                return;
              }
              warn("");
              capture(
                binding && !binding.includes(" ") ? binding + " " + next : next,
              );
            }}
          />
          <span>{error || record}</span>
          <button type="button" onClick={assign}>
            Assign
          </button>
          <button
            type="button"
            onClick={() => {
              listen("");
            }}
          >
            Cancel
          </button>
        </div>
      )}
      <div className="bindings">
        {Object.keys(keys)
          .filter((k) =>
            (k + " " + title(k, p)).toLowerCase().includes(query.toLowerCase()),
          )
          .map((k) => (
            <div key={k}>
              <span>
                {k} · {context(k)}
                {shortcuts[k] ? " *" : ""}
                <br />
                {title(k, p) || "Unbound"}
              </span>
              <button
                type="button"
                onClick={() => {
                  listen(k);
                  capture("");
                  warn("");
                }}
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => {
                  update({ shortcuts: { ...shortcuts, [k]: [] } });
                }}
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = { ...shortcuts };
                  Reflect.deleteProperty(next, k);
                  update({ shortcuts: next });
                }}
              >
                Reset
              </button>
            </div>
          ))}
      </div>
      <button
        type="button"
        onClick={() => {
          update({ shortcuts: {} });
        }}
      >
        Reset all shortcuts
      </button>
      <button
        type="button"
        onClick={() => {
          set({ ...value, [key]: {} });
        }}
      >
        Reset {key} editor settings
      </button>
      <p>
        Esc then Tab leaves a code editor. Alt+click adds a cursor. Browser and
        system shortcuts may take priority.
      </p>
    </details>
  );
}
