import { formatMessage } from "./i18n";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

type Anchor = { left: number; top: number; bottom: number };

export function useTreeActions(label: string) {
  const id = useId();
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const menu = panel.current;
    if (!anchor || !menu) return;
    menu.showPopover();
    const { offsetWidth: width, offsetHeight: height } = menu;
    const top =
      anchor.bottom + height <= window.innerHeight - 6
        ? anchor.bottom
        : anchor.top - height;
    const left = Math.min(anchor.left, window.innerWidth - width - 6);
    menu.style.left = String(Math.max(6, left)) + "px";
    menu.style.top = String(Math.max(6, top)) + "px";
    menu
      .querySelector<HTMLButtonElement>("button:enabled")
      ?.focus({ preventScroll: true });
    const dismiss = (event: Event) => {
      if (
        event.target instanceof Node &&
        (menu.contains(event.target) || button.current?.contains(event.target))
      )
        return;
      menu.hidePopover();
    };
    // A right click can fire contextmenu before pointerup. Native light
    // dismissal would immediately close the popover on that same pointerup.
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [anchor]);

  const trigger: ComponentProps<"button"> = {
    "aria-label": label,
    "aria-expanded": !!anchor,
    ref: button,
    "aria-controls": anchor ? id : undefined,
    onClick(event) {
      event.preventDefault();
      setAnchor(anchor ? null : event.currentTarget.getBoundingClientRect());
    },
  };
  return {
    trigger,
    button,
    setAnchor,
    popover: (actions: () => ReactNode) =>
      anchor && (
        <div
          id={id}
          ref={panel}
          popover="manual"
          className="options"
          role="group"
          aria-label={label}
          onToggle={(event) => {
            if (event.newState === "closed") setAnchor(null);
          }}
          onClick={(event) => {
            if (
              event.target instanceof Element &&
              event.target.closest("button")
            )
              event.currentTarget.hidePopover();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.currentTarget.hidePopover();
              button.current?.focus({ preventScroll: true });
              return;
            }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
              return;
            event.preventDefault();
            const buttons = [
              ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
                "button:enabled",
              ),
            ];
            const index = buttons.findIndex(
              (button) => button === event.target,
            );
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? buttons.length - 1
                  : (index +
                      (event.key === "ArrowUp" ? -1 : 1) +
                      buttons.length) %
                    buttons.length;
            buttons[next]?.focus();
          }}
        >
          {actions()}
        </div>
      ),
  };
}

export function ActionRow({
  name,
  actions,
  children,
  ...props
}: ComponentProps<"div"> & { name: string; actions: () => ReactNode }) {
  const {
    trigger,
    button: dots,
    setAnchor,
    popover,
  } = useTreeActions(formatMessage("Actions for {name}", { name }));
  return (
    <>
      <div
        {...props}
        className="tree-row"
        onContextMenu={(event) => {
          event.preventDefault();
          const button = dots.current;
          if (!button) return;
          button.focus({ preventScroll: true });
          setAnchor(
            event.clientX || event.clientY
              ? {
                  left: event.clientX,
                  top: event.clientY,
                  bottom: event.clientY,
                }
              : button.getBoundingClientRect(),
          );
        }}
      >
        {children}
        <button className="icon dots" {...trigger}>
          ···
        </button>
      </div>
      {popover(actions)}
    </>
  );
}
