import { formatMessage, tr, labelText } from "../i18n";
import { invalid } from "../feedback";
import { useState, type ReactNode } from "react";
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
const labels = {
  theme: "Theme",
  font: "Font",
  size: "Font size",
  height: "Line height",
  cursor: "Cursor",
  width: "Tab width",
  bytes: "Bytes per row",
  severity: "Minimum severity",
  ...checks,
};
const fonts = [
  "ui-monospace",
  "Cascadia Code",
  "Consolas",
  "Courier New",
  "DejaVu Sans Mono",
  "Fira Code",
  "JetBrains Mono",
  "Liberation Mono",
  "Menlo",
  "Monaco",
  "Source Code Pro",
];
const menus = {
  theme: [
    "Follow app",
    "TGAM Dark",
    "Light",
    "High Contrast Dark",
    "High Contrast Light",
  ],
  cursor: ["Line", "Block", "Underline"],
  severity: ["Information", "Warning", "Error"],
};
const numbers = {
  size: [9, 36, 1],
  height: [1, 3, 0.1],
  width: [1, 8, 1],
  bytes: [8, 32, 8],
} as const;
const clientName = device === "web" ? "Web" : "Desktop";
type Option = keyof typeof labels;
function display(v: string | number | boolean) {
  return typeof v === "boolean" ? (v ? "On" : "Off") : String(v);
}
export function Preferences({
  value,
  set,
  show,
  children,
}: {
  children: ReactNode;
  show: (
    group: "Editor" | "Keybinds" | "My overrides",
    terms: string,
  ) => boolean;
  value: StorageOptions;
  set: (v: StorageOptions) => void;
}) {
  const [local, scope] = useState(false),
    [record, listen] = useState(""),
    [binding, capture] = useState("");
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
      !confirm(
        formatMessage(
          "Assign {binding} to {action} and remove conflicting shortcuts from {conflicts}?",
          {
            binding,
            action: labelText(record),
            conflicts: conflicts.map((k) => labelText(k)).join(", "),
          },
        ),
      )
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
  const base = effective(value, false);
  function removeOption(name: Option) {
    const next = { ...value[device] };
    Reflect.deleteProperty(next, name);
    set({ ...value, [device]: next });
  }
  function resetShortcut(name: string, target: typeof key) {
    const next = { ...value[target]?.shortcuts };
    Reflect.deleteProperty(next, name);
    set({ ...value, [target]: { ...value[target], shortcuts: next } });
  }
  const heading = (name: string) => (
    <div className="line">
      <h2>{labelText(name)}</h2>
      <div className="setting-scope">
        {[false, true].map((client) => (
          <button
            key={String(client)}
            type="button"
            aria-pressed={client === local}
            onClick={(e) => {
              const bad = e.currentTarget
                .closest(".settings")
                ?.querySelector<HTMLInputElement>(
                  '[data-category="Editor"] input:invalid',
                );
              if (bad) {
                bad.reportValidity();
                return;
              }
              scope(client);
              listen("");
            }}
          >
            {client ? clientName + " " + tr("overrides") : tr("Account")}
          </button>
        ))}
      </div>
    </div>
  );
  const editorNames = Object.keys(labels) as Option[];
  const match = (name: Option) =>
    show(
      "Editor",
      labelText(labels[name]) +
        " " +
        labels[name] +
        " " +
        (name === "font" ? fonts.join(" ") : name),
    );
  function render(name: Option) {
    if (Object.hasOwn(checks, name)) {
      const k = name as keyof typeof checks;
      return (
        <label className="check">
          <input
            type="checkbox"
            checked={p[k]}
            onChange={(e) => {
              update({ [name]: e.target.checked });
            }}
          />
          {labelText(labels[name])}
        </label>
      );
    }
    if (name === "font")
      return (
        <Font
          value={p.font}
          change={(font) => {
            update({ font });
          }}
        />
      );
    if (Object.hasOwn(menus, name)) {
      const k = name as keyof typeof menus;
      return (
        <label>
          {labelText(labels[name])}
          <select
            value={p[k]}
            onChange={(e) => {
              update({ [name]: e.target.value });
            }}
          >
            {menus[k].map((v) => (
              <option key={v} value={v}>
                {labelText(v)}
              </option>
            ))}
          </select>
        </label>
      );
    }
    const k = name as keyof typeof numbers;
    const [min, max, step] = numbers[k];
    return (
      <label>
        {labelText(labels[name])}
        <input
          type="number"
          required
          min={min}
          max={max}
          step={step}
          value={p[k] || ""}
          onChange={(e) => {
            update({ [name]: Number(e.target.value) });
          }}
        />
      </label>
    );
  }
  const actions = Object.keys(keys).filter((k) =>
    show(
      "Keybinds",
      "keyboard shortcuts " +
        k +
        " " +
        context(k) +
        " " +
        (title(k, p) || "Unbound"),
    ),
  );
  const overrides = editorNames.filter(
    (k) =>
      Object.hasOwn(value[device] ?? {}, k) &&
      show("My overrides", clientName + " Editor " + labelText(labels[k])),
  );
  const bindings = Object.keys(value[device]?.shortcuts ?? {}).filter((k) =>
    show("My overrides", clientName + " Keybinds " + k),
  );
  const applied = effective(value);
  return (
    <>
      <div data-category="Keybinds">
        {heading("Keybinds")}
        <section hidden={!actions.length}>
          {record && (
            <div className="record">
              <input
                autoFocus
                readOnly
                data-record-shortcut=""
                aria-label={tr("Record shortcut")}
                placeholder={tr("Press one or two shortcuts")}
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
                    invalid(
                      tr("Use a modifier or function key."),
                      "input[data-record-shortcut]",
                    );
                    return;
                  }

                  capture(
                    binding && !binding.includes(" ")
                      ? binding + " " + next
                      : next,
                  );
                }}
              />
              <span>{labelText(record)}</span>
              <button type="button" onClick={assign}>
                {tr("Assign")}
              </button>
              <button
                type="button"
                onClick={() => {
                  listen("");
                }}
              >
                {tr("Cancel")}
              </button>
            </div>
          )}
          <div className="bindings">
            {actions.map((k) => (
              <div key={k}>
                <span>
                  {labelText(k)} · {labelText(context(k))}
                  {shortcuts[k] ? " *" : ""}
                  <br />
                  {title(k, p) || tr("Unbound")}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    listen(k);
                    capture("");
                  }}
                >
                  {tr("Add")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    update({ shortcuts: { ...shortcuts, [k]: [] } });
                  }}
                >
                  {tr("Clear")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resetShortcut(k, key);
                  }}
                >
                  {local ? tr("Use account") : tr("Reset")}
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
            {tr("Reset all shortcuts")}
          </button>
        </section>
      </div>
      <div data-category="Editor">
        {heading("Editor")}
        <section hidden={!editorNames.some(match)}>
          {editorNames.map((name) => (
            <div key={name} hidden={!match(name)}>
              <div className="preference-line">
                {render(name)}
                {local &&
                  (Object.hasOwn(value[device] ?? {}, name) ? (
                    <>
                      <small>
                        {tr("Account ·") + " "}
                        {labelText(display(base[name]))}
                      </small>
                      <button
                        type="button"
                        className="use-account"
                        onClick={() => {
                          removeOption(name);
                        }}
                      >
                        {tr("Use account")}
                      </button>
                    </>
                  ) : (
                    <small>{tr("From account")}</small>
                  ))}
              </div>
              {name === "font" && (
                <div
                  className="font-sample"
                  style={{
                    fontFamily: p.font + ", monospace",
                    fontSize: p.size >= 9 && p.size <= 36 ? p.size : 13,
                  }}
                >
                  const total = items.length; 0O 1Il =&gt; {"{}"}
                </div>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() => {
              const next = { ...value[key] };
              for (const name of editorNames)
                Reflect.deleteProperty(next, name);
              set({ ...value, [key]: next });
            }}
          >
            {key === "account"
              ? tr("Reset account editor settings")
              : key === "web"
                ? tr("Reset web editor settings")
                : tr("Reset desktop editor settings")}
          </button>
        </section>
      </div>
      <div data-category="My overrides">
        <h2>{tr("My overrides")}</h2>
        <section hidden={!overrides.length && !bindings.length}>
          <h3>
            {clientName} <small>{tr("Account")}</small>
          </h3>
          {overrides.map((k) => (
            <div key={k} className="line">
              <span>
                {tr("Editor ·") + " "}
                {labelText(labels[k])}
                <small>
                  {labelText(display(base[k]))} →{" "}
                  {labelText(display(applied[k]))}
                </small>
              </span>
              <button
                type="button"
                onClick={() => {
                  removeOption(k);
                }}
              >
                {tr("Use account")}
              </button>
            </div>
          ))}
          {bindings.map((k) => (
            <div key={k} className="line">
              <span>
                {tr("Keybinds ·") + " "}
                {labelText(k)}
                <small>
                  {title(k, base) || tr("Unbound")} →{" "}
                  {title(k, applied) || tr("Unbound")}
                </small>
              </span>
              <button
                type="button"
                onClick={() => {
                  resetShortcut(k, device);
                }}
              >
                {tr("Use account")}
              </button>
            </div>
          ))}
        </section>
        {children}
      </div>
    </>
  );
}

function Font({
  value,
  change,
}: {
  value: string;
  change: (font: string) => void;
}) {
  const [query, filter] = useState<string>();
  const [index, highlight] = useState(-1);
  const name = (font: string) =>
    font === "ui-monospace" ? "System monospace" : font;
  const options = fonts.filter((font) =>
    name(font)
      .toLowerCase()
      .includes(query?.toLowerCase() ?? ""),
  );
  const open = query !== undefined && options.length > 0;
  function close() {
    filter(undefined);
    highlight(-1);
  }
  return (
    <label>
      {tr("Font")}
      <span className="font-picker">
        <input
          role="combobox"
          autoComplete="off"
          aria-label={tr("Font")}
          aria-controls="editor-fonts"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-activedescendant={
            index < 0 ? undefined : "font-" + String(index)
          }
          maxLength={70}
          value={name(value)}
          onFocus={(e) => {
            e.target.select();
          }}
          onClick={(e) => {
            e.currentTarget.select();
            filter("");
          }}
          onBlur={close}
          onKeyDown={(e) => {
            if (e.key === "Escape" && open) {
              e.preventDefault();
              close();
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              const next = options[index];
              if (next) change(next);
              close();
              return;
            }
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            if (!open) {
              filter("");
              return;
            }
            const next =
              (index +
                (e.key === "ArrowDown" ? 1 : index < 0 ? 0 : -1) +
                options.length) %
              options.length;
            highlight(next);
            document
              .getElementById("font-" + String(next))
              ?.scrollIntoView({ block: "nearest" });
          }}
          onChange={(e) => {
            filter(e.target.value);
            highlight(-1);
            change(e.target.value);
          }}
        />
        <span id="editor-fonts" role="listbox" hidden={!open}>
          {options.map((font, i) => (
            <span
              key={font}
              id={"font-" + String(i)}
              role="option"
              aria-selected={i === index || (index === -1 && value === font)}
              style={{ fontFamily: font + ",monospace" }}
              onMouseDown={(e) => {
                e.preventDefault();
              }}
              onClick={(e) => {
                e.preventDefault();
                change(font);
                close();
              }}
            >
              {name(font)}
            </span>
          ))}
        </span>
      </span>
    </label>
  );
}
