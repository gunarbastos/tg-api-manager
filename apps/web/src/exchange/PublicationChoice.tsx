import { labelText, tr } from "../i18n";
import { useLayoutEffect, useRef } from "react";
import type { Example } from "../../../../common/api/interchange";
import { Icon } from "../icons";

export function PublicationChoice<T extends string>({
  label,
  choices,
  selected,
  select,
  disabled,
  eyes = false,
}: {
  label: string;
  choices: readonly T[];
  selected: T;
  select: (value: T) => void;
  disabled?: (value: T) => boolean;
  eyes?: boolean;
}) {
  const marker = useRef<HTMLSpanElement>(null);
  const last = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const pill = marker.current,
      previous = last.current;
    const next = pill?.parentElement;
    if (!pill || !next) return;
    last.current = next;
    if (
      !previous?.isConnected ||
      previous === next ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const a = previous.getBoundingClientRect(),
      b = next.getBoundingClientRect();
    pill.animate(
      [
        {
          transform:
            "translate(" +
            String(a.left - b.left) +
            "px," +
            String(a.top - b.top) +
            "px)",
          width: String(a.width) + "px",
        },
        { transform: "translate(0,0)", width: String(b.width) + "px" },
      ],
      { duration: 165, easing: "cubic-bezier(.2,.75,.25,1)" },
    );
  }, [selected]);
  return (
    <div className="publish-options" role="group" aria-label={label}>
      {choices.map((choice) => (
        <button
          type="button"
          key={choice}
          aria-pressed={selected === choice}
          disabled={disabled?.(choice)}
          onClick={() => {
            if (selected !== choice) select(choice);
          }}
        >
          {selected === choice && (
            <span aria-hidden="true" className="publish-marker" ref={marker} />
          )}
          {eyes && <Icon name={choice === "Include" ? "eye" : "eyeOff"} />}
          {labelText(choice)}
        </button>
      ))}
    </div>
  );
}

export function ExampleChoice({
  example: e,
  set,
}: {
  example: Example;
  set: (v: Example) => void;
}) {
  return (
    <PublicationChoice
      label={tr("Publish") + " " + e.name}
      choices={["None", "Request Only", "Response Only", "Full"] as const}
      selected={e.publication}
      disabled={(choice) =>
        ((choice === "Full" || choice === "Request Only") && !e.input) ||
        ((choice === "Full" || choice === "Response Only") && !e.output)
      }
      select={(publication) => {
        set({ ...e, publication });
      }}
    />
  );
}

export function exampleSource(e: Example) {
  const request = e.publication !== "Response Only" && !!e.input;
  const response = e.publication !== "Request Only" && !!e.output;
  if (request && response && !!e.publicInput !== !!e.publicOutput)
    return e.publicInput
      ? "Public request · Original response"
      : "Original request · Public response";
  return (request && e.publicInput) || (response && e.publicOutput)
    ? "Public copy"
    : "Original";
}
