import { useState, type ReactNode } from "react";
import { labelText as l } from "../i18n";
import { Icon } from "../icons";
import { families, icons, descriptions, type Family } from "./model";

export function Select({
  label,
  value,
  options,
  onChange,
  raw = false,
}: {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (next: string) => void;
  raw?: boolean;
}) {
  return (
    <label>
      {l(label)}
      <select
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      >
        {options.map((op, i) => (
          <option key={i} value={op}>
            {raw ? op : l(op)}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Text({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label>
      {l(label)}
      <input
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    </label>
  );
}
export function Numeric({
  label,
  value,
  onChange,
  min = 1,
  max = 1000000,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <label>
      {l(label)}
      <input
        type="number"
        min={min}
        max={max}
        value={draft ?? value}
        onChange={(e) => {
          setDraft(e.target.value);
          if (e.target.value !== "")
            onChange(
              Math.min(max, Math.max(min, Math.round(e.target.valueAsNumber))),
            );
        }}
        onBlur={() => {
          setDraft(undefined);
        }}
      />
    </label>
  );
}
export function Switch({
  choices,
  value,
  onChange,
}: {
  choices: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="test-switch">
      {choices.map((op) => (
        <button
          key={op}
          aria-pressed={op === value}
          onClick={() => {
            onChange(op);
          }}
        >
          {l(op)}
        </button>
      ))}
    </div>
  );
}
export function Group({ children }: { children: ReactNode }) {
  return <div className="test-group">{children}</div>;
}
export function Fields({ children }: { children: ReactNode }) {
  return <div className="test-fields">{children}</div>;
}
export function Status({ value }: { value: string }) {
  return (
    <span className="test-status" data-status={value}>
      {l(value)}
    </span>
  );
}
export function Types({
  select,
  value,
}: {
  select: (f: Family) => void;
  value?: Family;
}) {
  return (
    <div className="test-types">
      {families.map((f) => (
        <button
          key={f}
          data-type={f}
          aria-pressed={f === value}
          onClick={() => {
            select(f);
          }}
        >
          <Icon name={icons[f]} />
          <span>
            <strong>{l(f)}</strong>
            <small>{l(descriptions[f])}</small>
          </span>
        </button>
      ))}
    </div>
  );
}
export function Rows({
  columns,
  rows,
}: {
  columns: string[];
  rows: ReactNode[][];
}) {
  return (
    <div className="test-table">
      <table>
        <thead>
          <tr>
            {columns.map((v, i) => (
              <th key={i}>{l(v)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Chart({
  label,
  points,
  labels,
  unit,
}: {
  label: string;
  points: number[];
  labels: string[];
  unit: string;
}) {
  const peak = Math.max(1, ...points) * 1.08;
  const x = (i: number) => 4 + (92 * i) / Math.max(1, points.length - 1);
  const y = (v: number) => 96 - (v * 90) / peak;
  return (
    <Group>
      <div className="line">
        <b>{l(label)}</b>
        <span>
          {points.at(-1)}
          {unit}
        </span>
      </div>
      <div
        className="test-chart"
        role="img"
        aria-label={points
          .map((p, i) => String(labels[i]) + " · " + String(p) + unit)
          .join(", ")}
      >
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d="M0 6H100 M0 51H100 M0 96H100"
            stroke="var(--ui-line)"
            vectorEffect="non-scaling-stroke"
          />
          <polyline
            points={points.map((v, i) => [x(i), y(v)].join(",")).join(" ")}
            fill="none"
            stroke="var(--ui-accent)"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {points.map((v, i) => (
          <i
            key={i}
            title={String(labels[i]) + " · " + String(v) + unit}
            style={{ left: String(x(i)) + "%", top: String(y(v)) + "%" }}
          />
        ))}
      </div>
      <div className="line">
        {labels.map((v, i) =>
          i % Math.ceil(labels.length / 6) === 0 || i === labels.length - 1 ? (
            <small key={i}>{v}</small>
          ) : null,
        )}
      </div>
    </Group>
  );
}
