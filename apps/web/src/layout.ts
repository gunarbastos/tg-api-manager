export type Mode = "side" | "stack";
export type Divider = Mode | "sidebar" | "footer";
export const defaults = {
  mode: "side" as Mode,
  sidebar: 0, // Follow the window width until the first manual resize.
  footer: 48,
  side: 5 / 9,
  stack: 0.5,
};
export type Layout = typeof defaults;

export function parseLayout(raw: string | null): Layout {
  if (!raw) return defaults;
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object") return defaults;
    const result = { ...defaults };
    if ("mode" in data && data.mode === "stack") result.mode = "stack";
    for (const key of ["sidebar", "footer", "side", "stack"] as const) {
      const n: unknown = Reflect.get(data, key);
      const ratio = key === "side" || key === "stack";
      if (
        typeof n === "number" &&
        Number.isFinite(n) &&
        n > 0 &&
        (!ratio || n < 1)
      )
        result[key] = n;
    }
    return result;
  } catch {
    return defaults;
  }
}

export const handle = 9;
export const sideThreshold = 760;
const paneMinimum = 160;
const footerMinimum = 40;
const mainMinimum = (stacked: boolean) =>
  stacked ? paneMinimum * 2 + handle : paneMinimum;
export function surfaceMinimum(footer: boolean, stacked: boolean) {
  return mainMinimum(stacked) + (footer ? handle + footerMinimum : 0);
}
const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

// All coordinates describe the leading pane. The footer is stored as a
// trailing height. Temporary constraints never overwrite saved dimensions.
export function geometry(
  kind: Divider,
  length: number,
  preference: number,
  stacked = false,
) {
  const space = Math.max(0, length - handle);
  let min: number, max: number, initial: number;
  switch (kind) {
    case "sidebar":
      min = 200;
      max = space - 440;
      initial = preference || clamp(length * 0.22, 238, 340);
      break;
    case "footer":
      min = mainMinimum(stacked);
      max = space - footerMinimum;
      initial = space - preference;
      break;
    case "side":
      min = 330;
      max = space - 280;
      initial = space * preference;
      break;
    case "stack":
      min = paneMinimum;
      max = space - paneMinimum;
      initial = space * preference;
  }
  min = Math.min(min, space);
  max = Math.max(min, max);
  const limit = (n: number) => clamp(Math.round(n), min, max);
  function stored(position: number) {
    const px = limit(position);
    if (kind === "sidebar") return px;
    if (kind === "footer") return space - px;
    return space ? px / space : preference;
  }
  return { min, max, position: limit(initial), limit, stored };
}

export function keyboardPosition(
  key: string,
  vertical: boolean,
  value: number,
  min: number,
  max: number,
) {
  if (key === "Home") return min;
  if (key === "End") return max;
  if (key === (vertical ? "ArrowLeft" : "ArrowUp"))
    return Math.max(min, value - 10);
  if (key === (vertical ? "ArrowRight" : "ArrowDown"))
    return Math.min(max, value + 10);
  return null;
}
