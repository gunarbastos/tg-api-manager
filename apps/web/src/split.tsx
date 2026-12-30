import { tr, formatNumber } from "./i18n";
import { toast } from "./feedback";
import { desktop, local, platform } from "./platform";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  defaults,
  geometry,
  handle,
  keyboardPosition,
  parseLayout,
  surfaceMinimum,
  type Divider,
  type Layout,
} from "./layout";

export async function resetLayout() {
  if (desktop) {
    await local("resize", JSON.stringify(defaults));
    platform.layout = null;
  } else
    localStorage.removeItem("tgam.layout." + platform.server + platform.user);
  window.dispatchEvent(new Event("tgam-layout-reset"));
}
export function useLayout(user: string) {
  const key = "tgam.layout." + user;
  const [layout, setLayout] = useState(() => {
    try {
      return parseLayout(desktop ? platform.layout : localStorage.getItem(key));
    } catch {
      return defaults;
    }
  });
  const layoutFailed = useRef(false);
  function failed() {
    if (!layoutFailed.current) toast(tr("Couldn’t save layout preferences."));
    layoutFailed.current = true;
  }
  function change(patch: Partial<Layout>) {
    setLayout((current) => ({ ...current, ...patch }));
    if (desktop) {
      const next = JSON.stringify({
        ...parseLayout(platform.layout),
        ...patch,
      });
      platform.layout = next;
      if (platform.access)
        void local("resize", next).then(() => {
          layoutFailed.current = false;
        }, failed);
      return;
    }
    try {
      // Other browser tabs may have resized a different divider since mount.
      const saved = parseLayout(localStorage.getItem(key));
      localStorage.setItem(key, JSON.stringify({ ...saved, ...patch }));
      layoutFailed.current = false;
    } catch {
      failed();
    }
  }
  useLayoutEffect(() => {
    function reset() {
      setLayout(defaults);
    }
    window.addEventListener("tgam-layout-reset", reset);
    return () => {
      window.removeEventListener("tgam-layout-reset", reset);
    };
  }, []);
  return { layout, change };
}
export type Preferences = ReturnType<typeof useLayout>;

export function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry)
        setSize({
          width: Math.floor(entry.contentRect.width),
          height: Math.floor(entry.contentRect.height),
        });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return { ref, ...size };
}

const labels = {
  sidebar: "Collections width",
  footer: "Server and timeout",
  side: "Request and response",
  stack: "Request and response",
} as const;
interface SplitProps {
  kind: Divider;
  className: string;
  preferences: Preferences;
  children: [ReactNode, ReactNode];
  stacked?: boolean;
}
export function Split({
  kind,
  className,
  preferences,
  children: [before, after],
  stacked = false,
}: SplitProps) {
  const { layout, change } = preferences;
  const { ref, width, height } = useSize();
  const vertical = kind === "sidebar" || kind === "side";
  const axis = vertical ? "vertical" : "horizontal";
  const length = vertical ? width : height;
  const { min, max, position, limit, stored } = geometry(
    kind,
    length,
    layout[kind],
    stacked,
  );
  const drag = useRef<{
    pointer: number;
    offset: number;
    start: number;
    kind: Divider;
  } | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const current = preview === null ? position : limit(preview);
  const reset = () => {
    change({ [kind]: defaults[kind] });
  };
  const commit = (value: number) => {
    change({ [kind]: stored(value) });
  };
  const tracks = String(current) + "px " + String(handle) + "px minmax(0,1fr)";
  const template = vertical
    ? { gridTemplateColumns: tracks }
    : { gridTemplateRows: tracks };
  return (
    <div
      className={className + " split"}
      ref={ref}
      style={{
        ...(after && length ? template : {}),
        minHeight:
          kind === "footer" ? surfaceMinimum(!!after, stacked) : undefined,
      }}
    >
      {before}
      {after && (
        <div
          role="separator"
          className="splitter"
          aria-label={tr(labels[kind])}
          aria-orientation={axis}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={current}
          aria-valuetext={
            formatNumber(
              kind === "footer"
                ? Math.max(0, length - handle - current)
                : current,
            ) +
            " " +
            tr("pixels")
          }
          tabIndex={0}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              pointer: event.pointerId,
              offset: vertical ? event.clientX : event.clientY,
              start: position,
              kind,
            };
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (start?.pointer !== event.pointerId || start.kind !== kind)
              return;
            const coordinate = vertical ? event.clientX : event.clientY;
            setPreview(limit(start.start + coordinate - start.offset));
          }}
          onPointerUp={(event) => {
            const start = drag.current;
            if (start?.pointer !== event.pointerId) return;
            const delta =
              (vertical ? event.clientX : event.clientY) - start.offset;
            if (delta && start.kind === kind) commit(start.start + delta);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
            setPreview(null);
          }}
          onDoubleClick={reset}
          onKeyDown={(event) => {
            const target = keyboardPosition(
              event.key,
              vertical,
              current,
              min,
              max,
            );
            if (target !== null) {
              event.preventDefault();
              commit(target);
            }
            if (event.key === "Enter") {
              event.preventDefault();
              reset();
            }
          }}
        />
      )}
      {after}
    </div>
  );
}
