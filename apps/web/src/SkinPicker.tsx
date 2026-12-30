import { tr, labelText } from "./i18n";
import { problem } from "./feedback";
import { useLayoutEffect, useRef, useState } from "react";
import themes from "daisyui/theme/object";
import { defaultSkin, type SkinSelection } from "../../../common/api/skins";
import { api, errorMessage } from "./api";
import { Icon } from "./icons";
import "./skins.less";

const names: Record<string, string> = {
  tgam: "TGAM Dark",
  cmyk: "CMYK",
  caramellatte: "Caramel Latte",
  lofi: "Lo-Fi",
};
function label(id: string) {
  return names[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
}
const catalog = [defaultSkin, ...Object.keys(themes).sort()].map((id) => {
  const t = themes[id];
  return {
    id,
    scheme: t?.["color-scheme"] ?? "dark",
    background: t?.["--color-base-100"] ?? "#131518",
    text: t?.["--color-base-content"] ?? "#f1f3f7",
    swatches: t
      ? [t["--color-primary"], t["--color-secondary"], t["--color-accent"]]
      : ["#497df9", "#c198ff", "#70d7a7"],
  };
});

export function paint(id: string) {
  const root = document.documentElement;
  root.dataset.skin = id;
  const theme = themes[id];
  root.style.colorScheme = theme?.["color-scheme"] ?? "dark";
  // Only the package's palette is applied. Layout and control sizes stay fixed.
  for (const key of Object.keys(themes.light)) {
    if (!key.startsWith("--color-")) continue;
    root.style.setProperty(
      key,
      theme?.[key as keyof typeof themes.light] ?? "",
    );
  }
}

export function SkinPicker({
  saved,
  setSaved,
  locked,
}: {
  saved: string;
  setSaved: (id: string) => void;
  locked: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);

  const [preview, setPreview] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const [busy, setBusy] = useState(false);

  const current = preview ?? saved;
  useLayoutEffect(() => {
    if (locked) panel.current?.hidePopover();
    paint(locked ? saved : current);
  }, [current, locked, saved]);

  async function apply() {
    setBusy(true);

    try {
      await api("/settings/skin", { skin: current } satisfies SkinSelection);
      setSaved(current);
      panel.current?.hidePopover();
    } catch (err) {
      problem(errorMessage(err), tr("Couldn’t apply skin"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="skin-toggle icon"
        aria-label={tr("Choose app skin")}
        title={tr("App skin ·") + " " + label(current)}
        popoverTarget="skins"
      >
        <Icon name="palette" />
      </button>
      <div
        ref={panel}
        popover="auto"
        id="skins"
        role="dialog"
        aria-label={tr("App skin")}
        onBeforeToggle={(event) => {
          if (event.newState === "closed") {
            setPreview(null);
            setFilter("all");
          }
        }}
        onToggle={(event) => {
          if (event.newState === "open")
            panel.current
              ?.querySelector(".skin-grid [aria-pressed=true]")
              ?.scrollIntoView({ block: "nearest" });
        }}
      >
        <SkinGrid
          current={current}
          busy={busy}
          setPreview={setPreview}
          filter={filter}
          setFilter={setFilter}
        />
        <footer>
          <small aria-live="polite">
            {current === saved ? tr("Current") : tr("Preview")} ·{" "}
            {label(current)}
          </small>
          <button
            disabled={busy}
            popoverTarget="skins"
            popoverTargetAction="hide"
          >
            {tr("Cancel")}
          </button>
          <button
            disabled={busy || current === saved}
            className="primary"
            onClick={() => {
              void apply();
            }}
          >
            {tr("Apply")}
          </button>
        </footer>
      </div>
    </>
  );
}
export const skinNames = catalog.map((t) => label(t.id)).join(" ");
export function SkinGrid({
  current,
  busy = false,
  setPreview,
  filter,
  setFilter,
}: {
  current: string;
  busy?: boolean;
  setPreview: (id: string) => void;
  filter: string;
  setFilter: (mode: string) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  return (
    <>
      {" "}
      <div className="line">
        <b>{tr("App skin")}</b>
        <div
          className="skin-filters"
          role="group"
          aria-label={tr("Color scheme")}
        >
          {["all", "light", "dark"].map((mode) => (
            <button
              type="button"
              key={mode}
              aria-pressed={mode === filter}
              onClick={() => {
                setFilter(mode);
                grid.current?.scrollTo(0, 0);
              }}
            >
              {labelText(label(mode))}
            </button>
          ))}
        </div>
      </div>
      <div className="skin-grid" ref={grid}>
        {catalog
          .filter((t) => filter === "all" || filter === t.scheme)
          .map((t) => (
            <button
              type="button"
              key={t.id}
              aria-pressed={current === t.id}
              disabled={busy}
              style={{ background: t.background, color: t.text }}
              onClick={() => {
                setPreview(t.id);
              }}
            >
              <span>{label(t.id)}</span>
              {current === t.id && <Icon name="check" />}
              <span className="skin-samples" aria-hidden="true">
                {t.swatches.map((color, i) => (
                  <i key={i} style={{ background: color }} />
                ))}
              </span>
            </button>
          ))}
      </div>
    </>
  );
}
