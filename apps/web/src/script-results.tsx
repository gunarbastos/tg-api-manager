import { useState } from "react";
import type { Chart, ScriptResult } from "../../../common/api/script-results";
import { copyText } from "./feedback";
import { tr } from "./i18n";

function display(value: unknown) {
  if (value === undefined) return "—";
  return typeof value === "string" ? value : JSON.stringify(value);
}
export function resultText(result: ScriptResult) {
  if (result.type === "text") return result.value;
  if (result.type === "visualize") return JSON.stringify(result.data, null, 2);
  return JSON.stringify(
    result.type === "table"
      ? result.rows
      : result.type === "chart"
        ? result.chart
        : result.value,
    null,
    2,
  );
}
function Tree({ value, name }: { value: unknown; name?: string }) {
  const [open, show] = useState(name === undefined);
  const [limit, more] = useState(50);
  const prefix = name === undefined ? "" : name + " = ";
  if (!value || typeof value !== "object")
    return (
      <div>
        {prefix}
        {JSON.stringify(value)}
      </div>
    );
  const entries = Object.entries(value as Record<string, unknown>);
  return (
    <details
      open={open}
      onToggle={(e) => {
        show(e.currentTarget.open);
      }}
    >
      <summary>
        {prefix}
        {Array.isArray(value)
          ? "[ " + String(entries.length) + " ]"
          : "{ " + String(entries.length) + " }"}
      </summary>
      {open && (
        <div className="result-nested">
          {entries.slice(0, limit).map(([key, v]) => (
            <Tree key={key} value={v} name={key} />
          ))}
          {entries.length > limit && (
            <button
              onClick={() => {
                more(limit + 50);
              }}
            >
              {tr("Next")}
            </button>
          )}
        </div>
      )}
    </details>
  );
}

type TableResult = Extract<ScriptResult, { type: "table" }>;
function Table({ rows, columns }: TableResult) {
  const [filter, search] = useState("");
  const [sort, order] = useState({ index: -1, sign: 1 });
  const [page, go] = useState(0);
  const keys = columns.map((c) => (typeof c === "string" ? c : c.key));
  const query = filter.toLowerCase();
  const data = rows
    .map((row) =>
      Array.isArray(row)
        ? row
        : keys.map((key) => (Object.hasOwn(row, key) ? row[key] : undefined)),
    )
    .filter(
      (row) =>
        !query ||
        row.some((cell) => display(cell).toLowerCase().includes(query)),
    );
  if (sort.index >= 0)
    data.sort((a, b) => {
      const x = a[sort.index],
        y = b[sort.index];
      return (
        sort.sign *
        (typeof x === "number" && typeof y === "number"
          ? x - y
          : display(x).localeCompare(display(y)))
      );
    });
  const start = page * 25;
  return (
    <div className="result-table">
      <div className="line">
        <input
          aria-label={tr("Filter rows")}
          placeholder={tr("Filter rows")}
          value={filter}
          onChange={(e) => {
            search(e.target.value);
            go(0);
          }}
        />
        <small>
          {data.length} / {rows.length}
        </small>
        {data.length > 25 && (
          <>
            <button
              disabled={!page}
              onClick={() => {
                go(page - 1);
              }}
            >
              {tr("Previous")}
            </button>
            <span>
              {page + 1} / {Math.ceil(data.length / 25)}
            </span>
            <button
              disabled={start + 25 >= data.length}
              onClick={() => {
                go(page + 1);
              }}
            >
              {tr("Next")}
            </button>
          </>
        )}
      </div>
      <table>
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th
                key={i}
                aria-sort={
                  sort.index === i
                    ? sort.sign === 1
                      ? "ascending"
                      : "descending"
                    : "none"
                }
              >
                <button
                  onClick={() => {
                    order({
                      index: i,
                      sign: sort.index === i ? -sort.sign : 1,
                    });
                    go(0);
                  }}
                >
                  {typeof c === "string" ? c : c.label}
                  {sort.index === i ? (sort.sign === 1 ? " ↑" : " ↓") : ""}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.slice(start, start + 25).map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>
                  <button
                    disabled={cell === undefined}
                    title={tr("Copy")}
                    onClick={() => void copyText(display(cell))}
                  >
                    {display(cell)}
                  </button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
const color = (i: number) =>
  "hsl(" + String(Math.round(211 + i * 137.5) % 360) + " 66% 50%)";

function Plot({ chart, name }: { chart: Chart; name: string }) {
  const { type, series, labels, unit = "" } = chart;
  const values = series.flatMap((s) => s.values).filter((n) => n !== null);
  const scale = Math.max(...values.map(Math.abs)) || 1;
  const lo = Math.min(0, ...values) / scale,
    hi = Math.max(0, ...values) / scale;
  const y = (n: number) => 200 - ((n / scale - lo) / (hi - lo || 1)) * 178;
  const step = 500 / labels.length;
  const xs = type === "scatter" ? labels.map(Number) : [];
  const xmax = Math.max(...xs),
    xmin = Math.min(...xs);
  const xscale = Math.max(Math.abs(xmin), Math.abs(xmax)) || 1;
  const x = (i: number) =>
    type === "scatter"
      ? xmax === xmin
        ? 330
        : 80 +
          (500 * (Number(labels[i]) / xscale - xmin / xscale)) /
            (xmax / xscale - xmin / xscale)
      : 80 + step * (i + 0.5);
  const pie = series[0]?.values ?? [];
  const total = pie.reduce<number>((sum, n) => sum + (n ?? 0) / scale, 0);
  const label = (n: number | null) =>
    n === null ? "—" : String(n) + (unit ? " " + unit : "");
  return (
    <div className="result-chart">
      <svg viewBox="0 0 600 240" role="img" aria-label={name}>
        {type === "pie" ? (
          pie.map((n, i) => {
            if (!n) return null;
            const start =
              pie
                .slice(0, i)
                .reduce<number>((sum, v) => sum + (v ?? 0) / scale, 0) / total;
            return (
              <circle
                key={i}
                cx="300"
                cy="120"
                r="53"
                fill="none"
                stroke={color(i)}
                strokeWidth="106"
                pathLength="1"
                strokeDasharray={String(n / scale / total) + " 1"}
                transform={"rotate(" + String(360 * start - 90) + " 300 120)"}
              >
                <title>
                  {labels[i]} · {label(n)}
                </title>
              </circle>
            );
          })
        ) : (
          <>
            <path
              d={"M80 22 V200 M80 " + String(y(0)) + " H580"}
              stroke="currentColor"
              opacity="0.4"
              fill="none"
            />
            {[
              ...new Set([Math.max(0, ...values), 0, Math.min(0, ...values)]),
            ].map((n) => (
              <text key={n} x={74} y={y(n) + 4} textAnchor="end">
                {Number(n.toPrecision(4))}
              </text>
            ))}
            {type === "scatter" ? (
              <>
                <text x="80" y="223">
                  {xmin}
                </text>
                {xmin !== xmax && (
                  <text x="580" textAnchor="end" y="223">
                    {xmax}
                  </text>
                )}
              </>
            ) : (
              labels.map(
                (l, i) =>
                  i % Math.ceil(labels.length / 6) === 0 && (
                    <text key={i} textAnchor="middle" x={x(i)} y={223}>
                      {String(l).slice(0, 12)}
                    </text>
                  ),
              )
            )}
            {series.map((s, j) => (
              <g key={j} fill={color(j)}>
                {s.values.map((n, i) => {
                  if (n === null) return null;
                  const prev = s.values[i - 1];
                  const width = (step * 0.8) / series.length;
                  return (
                    <g key={i}>
                      <title>
                        {s.name} · {labels[i]} · {label(n)}
                      </title>
                      {type === "bar" ? (
                        <rect
                          x={x(i) - step * 0.4 + width * j}
                          y={Math.min(y(n), y(0))}
                          width={width}
                          height={Math.max(1, Math.abs(y(n) - y(0)))}
                        />
                      ) : (
                        <>
                          {type === "line" && prev != null && (
                            <line
                              x1={x(i - 1)}
                              y1={y(prev)}
                              x2={x(i)}
                              y2={y(n)}
                              stroke={color(j)}
                              strokeWidth={2}
                            />
                          )}
                          <circle cx={x(i)} cy={y(n)} r={3} />
                        </>
                      )}
                    </g>
                  );
                })}
              </g>
            ))}
          </>
        )}
      </svg>
      <div className="line">
        {type === "pie" ? (
          <>
            {series[0]?.name}
            {pie.map((n, i) => (
              <span key={i}>
                <b style={{ color: color(i) }}>●</b> {labels[i]} · {label(n)}
              </span>
            ))}
          </>
        ) : (
          <>
            {series.map((s, i) => (
              <span key={i}>
                <b style={{ color: color(i) }}>●</b> {s.name}
              </span>
            ))}
            {unit}
          </>
        )}
      </div>
    </div>
  );
}
export function ResultView({
  result,
  name,
}: {
  result: ScriptResult;
  name: string;
}) {
  if (result.type === "visualize")
    return (
      <details>
        <summary>{tr("Source data")}</summary>
        <pre>{resultText(result)}</pre>
      </details>
    );
  if (result.type === "text")
    return <div className="result-text">{result.value}</div>;
  return (
    <div className="result-view">
      {result.type === "json" ? (
        <Tree value={result.value} />
      ) : result.type === "table" ? (
        <Table {...result} />
      ) : (
        <Plot chart={result.chart} name={name} />
      )}
      <details>
        <summary>
          {result.type === "json" ? tr("Raw") : tr("Source data")}
        </summary>
        <button onClick={() => void copyText(resultText(result))}>
          {tr("Copy raw")}
        </button>
        <pre>{resultText(result)}</pre>
      </details>
    </div>
  );
}
