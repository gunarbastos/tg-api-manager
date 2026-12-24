import { desktop } from "../platform";
export const keys: Record<string, string[]> = {
  Save: ["Mod-s"],
  Send: ["Mod-Enter"],
  Close: ["Mod-w"],
  Undo: ["Mod-z"],
  Redo: ["Mod-y", "Mod-Shift-z"],
  Find: ["Mod-f"],
  Replace: ["Mod-h"],
  Next: ["F3"],
  Previous: ["Shift-F3"],
  "Go to line": ["Mod-g"],
  Complete: ["Mod-Space"],
  Comment: ["Mod-/"],
  "Block comment": ["Shift-Alt-a"],
  Format: ["Shift-Alt-f"],
  "Move up": ["Alt-ArrowUp"],
  "Move down": ["Alt-ArrowDown"],
  "Duplicate up": ["Alt-Shift-ArrowUp"],
  "Duplicate down": ["Alt-Shift-ArrowDown"],
  "Delete line": ["Mod-Shift-k"],
  "Add match": ["Mod-d"],
  "Select matches": ["Mod-Shift-l"],
  Indent: ["Mod-]"],
  Outdent: ["Mod-["],
  Fold: ["Mod-Shift-["],
  Unfold: ["Mod-Shift-]"],
  Wrap: ["Alt-z"],
  "Next problem": ["F8"],
  "Previous problem": ["Shift-F8"],
  Bold: ["Mod-b"],
  Italic: ["Mod-i"],
  Link: ["Mod-k"],
  Strike: ["Mod-Shift-x"],
  Code: ["Mod-e"],
  Numbered: ["Mod-Shift-7"],
  Bullets: ["Mod-Shift-8"],
  "Row up": ["Alt-ArrowUp"],
  "Row down": ["Alt-ArrowDown"],
  "Expand selection": [],
  "Shrink selection": [],
  Reindent: [],
  Compact: [],
  Expand: [],
  "Paste Markdown": [],
};
export const defaults = {
  theme: "Follow app",
  font: "ui-monospace",
  size: 13,
  height: 1.5,
  spaces: true,
  width: 2,
  detect: true,
  cursor: "Line",
  language: "en-US",
  severity: "Information",
  blink: true,
  ligatures: false,
  numbers: true,
  guides: true,
  brackets: true,
  fold: true,
  whitespace: false,
  wrap: false,
  prose: true,
  completion: true,
  indent: true,
  pair: true,
  tags: true,
  surround: true,
  diagnostics: true,
  bytes: 16,
  shortcuts: {} as Record<string, string[]>,
};
export type Options = typeof defaults;
export type StorageOptions = Partial<
  Record<"account" | "desktop" | "web", Partial<Options>>
>;
export const device = desktop ? "desktop" : "web";
export function readOptions(value: unknown): StorageOptions {
  const result: StorageOptions = {};
  if (!value || typeof value !== "object") return result;
  for (const k of ["account", "desktop", "web"] as const) {
    const settings = (value as StorageOptions)[k];
    if (!settings || typeof settings !== "object") continue;
    const safe: Partial<Options> = {};
    for (const [name, v] of Object.entries(settings)) {
      if (!Object.hasOwn(defaults, name)) continue;
      if (name === "shortcuts") {
        const b: Record<string, string[]> = {};
        for (const [act, bindings] of Object.entries(settings.shortcuts ?? {}))
          if (
            Object.hasOwn(keys, act) &&
            Array.isArray(bindings) &&
            bindings.every(
              (key: unknown) => typeof key === "string" && key.length < 90,
            )
          )
            b[act] = bindings;
        safe.shortcuts = b;
      } else if (
        typeof v === "number" &&
        name !== "height" &&
        !Number.isInteger(v)
      )
        continue;
      else if (name === "bytes" && ![8, 16, 24, 32].includes(Number(v)))
        continue;
      else if (name === "width" && Number(v) > 8) continue;
      else if (name === "height" && Number(v) > 3) continue;
      else if (name === "size" && (Number(v) < 9 || Number(v) > 36)) continue;
      else if (
        typeof v === typeof defaults[name as keyof Options] &&
        (typeof v !== "number" || (v >= 1 && v <= 64))
      )
        Object.assign(safe, { [name]: v });
    }
    result[k] = safe;
  }
  return result;
}
export function effective(p: StorageOptions, local = true): Options {
  const override = local ? p[device] : undefined;
  return {
    ...defaults,
    ...p.account,
    ...override,
    shortcuts: { ...keys, ...p.account?.shortcuts, ...override?.shortcuts },
  };
}
export let options = effective({});
export function configure(v: unknown) {
  options = effective(readOptions(v));
  window.dispatchEvent(new Event("tgam-preferences"));
}
export function chord(e: KeyboardEvent) {
  if (
    ["Shift", "Alt", "Meta", "Control", "AltGraph", "Dead", "Process"].includes(
      e.key,
    ) ||
    e.isComposing ||
    e.getModifierState("AltGraph")
  )
    return "";
  const key =
    e.code === "BracketLeft"
      ? "["
      : e.code === "BracketRight"
        ? "]"
        : e.code.startsWith("Digit")
          ? e.code.slice(-1)
          : e.key === " "
            ? "Space"
            : e.key.length === 1
              ? e.key.toLowerCase()
              : e.key;
  return (
    (e.ctrlKey || e.metaKey ? "Mod-" : "") +
    (e.altKey ? "Alt-" : "") +
    (e.shiftKey ? "Shift-" : "") +
    key
  );
}
export function title(action: string, prefs = options) {
  return (prefs.shortcuts[action] ?? [])
    .map((s) =>
      s
        .replaceAll("Mod-", /Mac/.test(navigator.platform) ? "Cmd-" : "Ctrl-")
        .replaceAll("-", "+"),
    )
    .join(", ");
}
export function context(action: string) {
  if (["Save", "Send", "Close"].includes(action)) return "Application";
  if (action.startsWith("Row ")) return "Row";
  if (
    [
      "Bold",
      "Italic",
      "Link",
      "Strike",
      "Code",
      "Numbered",
      "Bullets",
      "Paste Markdown",
    ].includes(action)
  )
    return "Markdown";
  return "Editor";
}
let pending = "",
  until = 0,
  focus: EventTarget | null = null;
const handled = new WeakMap<KeyboardEvent, string>();
export function shortcut(e: KeyboardEvent, area = "Application") {
  if (handled.has(e)) return handled.get(e) ?? "";
  const pressed = chord(e);
  if (!pressed) return "";
  const combo =
    (Date.now() < until && focus === e.target ? pending : "") + pressed;
  pending = "";
  for (const [name, list] of Object.entries(options.shortcuts)) {
    const group = context(name);
    if (
      group !== "Application" &&
      group !== area &&
      !(group === "Editor" && area === "Markdown")
    )
      continue;
    if (list.includes(combo)) {
      handled.set(e, name);
      return name;
    }
    if (list.some((s) => s.startsWith(combo + " "))) {
      pending = combo + " ";
      until = Date.now() + 1800;
      focus = e.target;
      e.preventDefault();
      handled.set(e, "");
      return "";
    }
  }
  return "";
}
