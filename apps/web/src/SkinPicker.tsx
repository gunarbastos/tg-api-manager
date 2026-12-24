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

function paint(id: string) {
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
  initial,
  locked,
}: {
  initial: string;
  locked: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [saved, setSaved] = useState(initial);
  const [preview, setPreview] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = preview ?? saved;
  useLayoutEffect(() => {
    if (locked) panel.current?.hidePopover();
    paint(locked ? saved : current);
  }, [current, locked, saved]);

  async function apply() {
    setBusy(true);
    setError("");
    try {
      await api("/settings/skin", { skin: current } satisfies SkinSelection);
      setSaved(current);
      panel.current?.hidePopover();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="skin-toggle icon"
        aria-label="Choose app skin"
        title={"App skin · " + label(current)}
        popoverTarget="skins"
      >
        <Icon name="palette" />
      </button>
      <div
        ref={panel}
        popover="auto"
        id="skins"
        role="dialog"
        aria-label="App skin"
        onBeforeToggle={(event) => {
          if (event.newState === "closed") {
            setPreview(null);
            setFilter("all");
            setError("");
          }
        }}
        onToggle={(event) => {
          if (event.newState === "open")
            panel.current
              ?.querySelector(".skin-grid [aria-pressed=true]")
              ?.scrollIntoView({ block: "nearest" });
        }}
      >
        <div className="line">
          <h2>App skin</h2>
          <div className="skin-filters" role="group" aria-label="Color scheme">
            {["all", "light", "dark"].map((mode) => (
              <button
                key={mode}
                aria-pressed={mode === filter}
                onClick={() => {
                  setFilter(mode);
                  panel.current?.querySelector(".skin-grid")?.scrollTo(0, 0);
                }}
              >
                {label(mode)}
              </button>
            ))}
          </div>
        </div>
        <div className="skin-grid">
          {catalog
            .filter((t) => filter === "all" || filter === t.scheme)
            .map((t) => (
              <button
                key={t.id}
                aria-pressed={current === t.id}
                disabled={busy}
                style={{ background: t.background, color: t.text }}
                onClick={() => {
                  setPreview(t.id);
                  setError("");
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
        {error && <div role="alert">{error}</div>}
        <footer>
          <small aria-live="polite">
            {current === saved ? "Current" : "Preview"} · {label(current)}
          </small>
          <button
            disabled={busy}
            popoverTarget="skins"
            popoverTargetAction="hide"
          >
            Cancel
          </button>
          <button
            disabled={busy || current === saved}
            className="primary"
            onClick={() => {
              void apply();
            }}
          >
            Apply
          </button>
        </footer>
      </div>
    </>
  );
}
