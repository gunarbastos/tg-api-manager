import { MoveToVault } from "./MoveToVault";
import { tr } from "../i18n";
import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { Scope } from "./journal";
import { matchesReference, variables } from "./assist";
import { options, shortcut } from "./options";

// Keep native single-line inputs and their existing browser editing semantics.
export function Template(props: ComponentProps<"input">) {
  const scope = useContext(Scope),
    input = useRef<HTMLInputElement>(null),
    popup = useRef<HTMLDivElement>(null);
  const [query, search] = useState<string | null>(null),
    [selected, choose] = useState(0);
  const [selectedText, setSelectedText] = useState(false);
  const rows =
    query === null || !scope
      ? []
      : variables(scope.c, scope.t)
          .filter((v) => v.key.toLowerCase().includes(query.toLowerCase()))
          .slice(0, 30);
  const tokens =
    typeof props.value === "string"
      ? [...props.value.matchAll(/\{\{([^{}]+)\}\}/g)]
      : [];
  const available =
    scope && tokens.length ? variables(scope.c, scope.t) : undefined;
  const unresolved =
    available &&
    tokens.some(
      (m) =>
        !matchesReference(available, m[1]?.trim()).some((v) => !v.disabled),
    );
  const secure =
    available &&
    tokens.some((m) =>
      matchesReference(available, m[1]?.trim()).some((v) => v.secureId),
    );
  useLayoutEffect(() => {
    const panel = popup.current,
      field = input.current;
    if (!panel || !field) return;
    const bounds = field.getBoundingClientRect();
    panel.style.left =
      String(Math.max(5, Math.min(bounds.left, window.innerWidth - 335))) +
      "px";
    panel.style.top =
      String(
        bounds.bottom + 204 > window.innerHeight
          ? Math.max(5, bounds.top - 204)
          : bounds.bottom + 3,
      ) + "px";
    if (!panel.matches(":popover-open")) panel.showPopover();
    panel
      .querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [query, selected]);
  function apply(index: number) {
    const field = input.current,
      row = rows[index];
    if (!field || !row || row.disabled) return;
    const start = field.selectionStart ?? 0,
      end = field.selectionEnd ?? start;
    const token = /\{\{[^{}]*$/.exec(field.value.slice(0, start));
    field.setSelectionRange(
      token?.index ?? start,
      end + (field.value.slice(end, end + 2) === "}}" ? 2 : 0),
    );
    field.setRangeText(
      "{{" + row.key + "}}",
      field.selectionStart ?? 0,
      field.selectionEnd ?? 0,
      "end",
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
    search(null);
  }
  return (
    <>
      <input
        {...props}
        title={
          unresolved
            ? tr("Unresolved variable")
            : secure
              ? tr("Secure")
              : props.title
        }
        data-reference={unresolved ? "missing" : secure ? "secure" : undefined}
        ref={input}
        onSelect={(e) => {
          const el = e.currentTarget;
          const a = el.selectionStart ?? 0,
            b = el.selectionEnd ?? 0;
          setSelectedText(
            a < b &&
              !tokens.some((m) => m.index < b && m.index + m[0].length > a),
          );
          props.onSelect?.(e);
        }}
        onBlur={() => {
          search(null);
        }}
        onChange={(e) => {
          props.onChange?.(e);
          if (!scope || !options.completion) return;
          const token = /\{\{([^{}]*)$/.exec(
            e.target.value.slice(0, e.target.selectionStart ?? 0),
          );
          search(token?.[1] ?? null);
          choose(0);
        }}
        onKeyDown={(e) => {
          if (!scope || e.nativeEvent.isComposing) return;
          const field = e.currentTarget,
            a = field.selectionStart ?? 0,
            b = field.selectionEnd ?? a;
          if (shortcut(e.nativeEvent, "Editor") === "Complete") {
            e.preventDefault();
            search("");
            choose(0);
          } else if (query !== null && e.key === "Escape") {
            e.preventDefault();
            search(null);
          } else if (
            query !== null &&
            rows.length &&
            ["ArrowDown", "ArrowUp"].includes(e.key)
          ) {
            e.preventDefault();
            choose(
              (selected + (e.key === "ArrowDown" ? 1 : -1) + rows.length) %
                rows.length,
            );
          } else if (
            query !== null &&
            rows.length &&
            e.key === "Enter" &&
            !e.ctrlKey &&
            !e.metaKey
          ) {
            e.preventDefault();
            apply(selected);
          } else if (
            a !== b &&
            options.surround &&
            !e.ctrlKey &&
            !e.altKey &&
            !e.metaKey &&
            e.key.length === 1 &&
            "([{<\"'`".includes(e.key)
          ) {
            e.preventDefault();
            const end =
              (
                { "(": ")", "{": "}", "[": "]", "<": ">" } as Record<
                  string,
                  string
                >
              )[e.key] ?? e.key;
            field.setRangeText(
              e.key + field.value.slice(a, b) + end,
              a,
              b,
              "select",
            );
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.setSelectionRange(a + 1, b + 1);
          }
        }}
      />
      {scope &&
        !props.disabled &&
        !props.readOnly &&
        typeof props.value === "string" &&
        props.value &&
        (selectedText || (!tokens.length && props.type === "password")) && (
          <MoveToVault
            selection={() => {
              const el = input.current;
              if (!el) return;
              const start = el.selectionStart ?? 0,
                end = el.selectionEnd ?? 0;
              const whole = start === end;
              return {
                text: whole ? el.value : el.value.slice(start, end),
                replace: (reference) => {
                  el.setRangeText(
                    reference,
                    whole ? 0 : start,
                    whole ? el.value.length : end,
                    "end",
                  );
                  el.dispatchEvent(new Event("input", { bubbles: true }));
                  setSelectedText(false);
                },
              };
            }}
          />
        )}
      {scope && query !== null && (
        <div
          role="listbox"
          aria-label={tr("Variables")}
          popover="manual"
          ref={popup}
          className="var-menu"
        >
          {rows.length
            ? rows.map((v, i) => (
                <button
                  key={i}
                  role="option"
                  type="button"
                  aria-selected={selected === i}
                  disabled={v.disabled}
                  onMouseDown={(e) => {
                    e.preventDefault();
                  }}
                  onClick={() => {
                    apply(i);
                  }}
                >
                  {v.key} · {v.label} · {v.disabled ? tr("Disabled") : v.value}
                </button>
              ))
            : tr("No matching variable")}
        </div>
      )}
    </>
  );
}
