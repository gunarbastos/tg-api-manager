import { useState } from "react";
import { labelText as l } from "../i18n";
import { Icon } from "../icons";
import { Chart, Fields, Group, Rows, Select, Status, Switch } from "./controls";
import {
  failed,
  inputRow,
  metrics,
  type Run,
  type Attempt,
} from "./simulation";
import { summary, type Test } from "./model";

const number = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const duration = (s: number) =>
  s < 1 ? number(s * 1000) + " ms" : number(s) + " s";
const mode = (r: Run) =>
  r.test.family === "Test suite"
    ? "Test suite"
    : r.test.performance
      ? "Performance"
      : "Functional";
export function RunList({
  runs,
  open,
}: {
  runs: Run[];
  open: (r: Run) => void;
}) {
  return (
    <Rows
      columns={[
        "Run",
        "Test",
        "Mode",
        "Result",
        "Requests",
        "Duration",
        "Started",
      ]}
      rows={runs.map((r) => {
        const m = metrics(r);
        return [
          <button
            className="mini"
            key="open"
            onClick={() => {
              open(r);
            }}
          >
            #{r.id}
          </button>,
          r.test.name,
          l(mode(r)),
          <Status key="status" value={m.status} />,
          number(m.requests),
          duration(r.seconds),
          r.date,
        ];
      })}
    />
  );
}
function Stats({ data }: { data: [string, string | number][] }) {
  return (
    <div className="test-stats">
      {data.map(([k, v]) => (
        <div key={k}>
          <small>{l(k)}</small>
          <b>{v}</b>
        </div>
      ))}
    </div>
  );
}
function LoadChart({ run: r }: { run: Run }) {
  const [metric, setMetric] = useState("p95 latency");
  const events = r.items.filter((a) => a.ms);
  const values: number[] = [],
    labels: string[] = [];
  const size = Math.max(1, Math.ceil(events.length / 12));
  for (let i = 0; i < events.length; i += size) {
    const batch = events.slice(i, i + size);
    const m = metrics({
      ...r,
      items: batch,
      iterations: batch.at(-1)?.iteration ?? 0,
    });
    const seconds = batch.reduce((sum, a) => sum + a.ms / a.clients, 0) / 1000;
    const rate = batch.length / Math.max(0.001, seconds);
    const p = r.test.profile;
    values.push(
      metric === "Failure rate"
        ? Number(m.ratio.toFixed(2))
        : metric === "Active clients"
          ? (batch[0]?.clients ?? 0)
          : metric === "Throughput"
            ? Math.round(
                p.limited && p.unit === "Requests/s"
                  ? Math.min(rate, p.rate)
                  : rate,
              )
            : m.p95,
    );
    labels.push(duration(((i + batch.length) / events.length) * r.seconds));
  }
  return (
    <>
      <Switch
        choices={[
          "p95 latency",
          "Throughput",
          "Failure rate",
          "Active clients",
        ]}
        value={metric}
        onChange={setMetric}
      />
      {values.length > 0 && (
        <Chart
          label={metric}
          points={values}
          labels={labels}
          unit={
            metric === "Failure rate"
              ? "%"
              : metric === "Throughput"
                ? " /s"
                : metric === "p95 latency"
                  ? " ms"
                  : ""
          }
        />
      )}
    </>
  );
}
function Detail({
  item: a,
  test: t,
  close,
}: {
  item: Attempt;
  test: Test;
  close: () => void;
}) {
  const [page, setPage] = useState("Checks");
  const target = t.steps[a.step]?.target;
  return (
    <Group>
      <div className="line">
        <div className="test-actions">
          <Status value={a.status} />
          <b>{target?.name}</b>
          <small>
            {l("Iteration")} {a.iteration} · {l("Attempt")}{" "}
            {a.ms ? a.attempt : "—"}
          </small>
        </div>
        <button className="icon" onClick={close} aria-label={l("Close")}>
          <Icon name="close" />
        </button>
      </div>
      <Switch
        choices={["Checks", "Exchange", "Data"]}
        value={page}
        onChange={setPage}
      />
      {a.reason && (
        <span className={failed(a) ? "bad" : "note"}>{a.reason}</span>
      )}
      {page === "Checks" && a.checks.length > 0 && (
        <Rows
          columns={["Check", "Expected", "Actual", "Result"]}
          rows={a.checks.map((c) => [
            c.title,
            c.expected,
            c.actual,
            <Status key="status" value={c.pass ? "Passed" : "Failed"} />,
          ])}
        />
      )}
      {page === "Exchange" &&
        (a.ms ? (
          <>
            <pre>
              {target?.method} {target?.path}
              {"\n"}
              {JSON.stringify(a.values, null, 2)}
            </pre>
            <pre>
              {a.code ? "HTTP " + String(a.code) : a.reason} · {a.ms} ms{"\n"}
              {JSON.stringify(a.response, null, 2)}
            </pre>
          </>
        ) : (
          <small>{l("No request sent")}</small>
        ))}
      {page === "Data" && (
        <>
          <pre>{JSON.stringify(inputRow(t, a.iteration - 1), null, 2)}</pre>
          <small>{a.output || l("No values captured")}</small>
        </>
      )}
    </Group>
  );
}
function Attempts({ run: r }: { run: Run }) {
  const t = r.test;
  const [focus, focusOn] = useState<Attempt | undefined>(
    () => r.items.find(failed) ?? r.items[0],
  );
  const [filter, setFilter] = useState(() =>
    r.items.some(failed) ? "Failures" : "All",
  );
  const [index, choose] = useState("");
  const [page, setPage] = useState(0);
  const [step, setStep] = useState(-1);
  const rows = r.items.filter(
    (a) =>
      (filter === "All" || failed(a)) &&
      (!index || Number(index) === a.iteration) &&
      (step < 0 || step === a.step),
  );
  const limit = Math.ceil(rows.length / 10);
  function reset() {
    setPage(0);
    focusOn(undefined);
  }
  return (
    <>
      <details>
        <summary>{l("Summary by step")}</summary>
        <Rows
          columns={["Step", "Sent", "Skipped", "Failures"]}
          rows={t.steps.map((s, i) => {
            const data = r.items.filter((a) => a.step === i);
            return [
              <button
                key="link"
                className="mini"
                onClick={() => {
                  reset();
                  setStep(i);
                  setFilter("All");
                  choose("");
                }}
              >
                {s.target.name}
              </button>,
              data.filter((a) => a.ms).length,
              data.filter((a) => !a.ms).length,
              data.filter(failed).length,
            ];
          })}
        />
      </details>
      <div className="line">
        <h3>
          {l("Step results")} · {number(rows.length)}
        </h3>
        <div className="test-actions">
          <Switch
            choices={["All", "Failures"]}
            value={filter}
            onChange={(v) => {
              reset();
              setFilter(v);
            }}
          />
          {step >= 0 && (
            <button
              className="mini"
              onClick={() => {
                setStep(-1);
                reset();
              }}
            >
              {t.steps[step]?.target.name}
              <Icon name="close" />
            </button>
          )}
          <input
            className="test-index"
            aria-label={l("Iteration")}
            placeholder={l("Iteration")}
            type="number"
            min={1}
            value={index}
            onChange={(e) => {
              reset();
              choose(e.target.value);
              setFilter("All");
            }}
          />
        </div>
      </div>
      {focus && (
        <Detail
          key={r.items.indexOf(focus)}
          test={t}
          item={focus}
          close={() => {
            focusOn(undefined);
          }}
        />
      )}
      <Rows
        columns={["Iteration", "Step", "Result", "HTTP", "Time", "Attempt"]}
        rows={rows.slice(page * 10, page * 10 + 10).map((a) => [
          a.iteration,
          <button
            className="mini"
            key="step"
            onClick={() => {
              focusOn(a);
            }}
          >
            {a.step + 1}. {t.steps[a.step]?.target.name}
          </button>,
          <Status key="outcome" value={a.status} />,
          a.code || "—",
          a.ms ? duration(a.ms / 1000) : "—",
          a.ms ? a.attempt : "—",
        ])}
      />
      {limit > 1 && (
        <div className="line">
          <button
            disabled={!page}
            onClick={() => {
              focusOn(undefined);
              setPage(page - 1);
            }}
          >
            {l("Previous")}
          </button>
          {page + 1} / {limit}
          <button
            disabled={page + 1 >= limit}
            onClick={() => {
              focusOn(undefined);
              setPage(page + 1);
            }}
          >
            {l("Next")}
          </button>
        </div>
      )}
    </>
  );
}
export function Report({
  run,
  progress,
  stop,
  busy,
  repeat,
  compare,
  username,
}: {
  run: Run;
  progress: number;
  stop: () => void;
  busy: boolean;
  repeat: () => void;
  compare: () => void;
  username: string;
}) {
  const [child, select] = useState<Run>();
  const live = progress < 1;
  const r = child ?? run,
    t = r.test;
  const m = metrics(r),
    load = t.performance;
  const done = Math.floor(r.parts.length * progress);
  return (
    <>
      {child && (
        <button
          className="mini"
          onClick={() => {
            select(undefined);
          }}
        >
          <Icon name="back" />
          {l("Back to suite report")}
        </button>
      )}
      <div className="line">
        <div className="test-actions">
          <h2>
            {t.name} · #{r.id}
          </h2>
          <Status value={live ? "Running" : m.status} />
        </div>
        {live ? (
          <button className="bad" onClick={stop}>
            {l("Cancel run")}
          </button>
        ) : (
          !child && (
            <div className="test-actions">
              <button onClick={compare}>{l("Compare")}</button>
              <button disabled={busy} onClick={repeat}>
                {l("Run again")}
              </button>
            </div>
          )
        )}
      </div>
      <small>
        {l(mode(r))} · @{username} · {t.host} · {t.environment} · {r.date}
      </small>
      {live && (
        <>
          <progress aria-label={l("Run progress")} value={progress} max={1} />
          <small>{Math.round(progress * 100)}%</small>
        </>
      )}
      {t.family === "Test suite" ? (
        <>
          <Stats
            data={[
              ["Completed tests", done],
              [
                "Passed",
                r.parts
                  .slice(0, done)
                  .filter((v) => metrics(v).status === "Passed").length,
              ],
              [
                "Failed",
                r.parts
                  .slice(0, done)
                  .filter((v) => metrics(v).status === "Failed").length,
              ],
            ]}
          />
          <Rows
            columns={["Test", "Mode", "Result", "Requests", "Duration"]}
            rows={r.parts.map((part, i) => [
              <button
                className="mini"
                key="member"
                disabled={live}
                onClick={() => {
                  select(part);
                }}
              >
                {part.test.name}
              </button>,
              l(mode(part)),
              <Status
                key="value"
                value={
                  i < done
                    ? metrics(part).status
                    : i === done
                      ? "Running"
                      : "Queued"
                }
              />,
              i < done ? number(metrics(part).requests) : "—",
              i < done ? duration(part.seconds) : "—",
            ])}
          />
        </>
      ) : (
        <>
          <Stats
            data={
              load
                ? [
                    ["Requests", number(m.requests)],
                    ["Throughput", number(m.rate) + " /s"],
                    ["p50", duration(m.p50 / 1000)],
                    ["p95", duration(m.p95 / 1000)],
                    ["p99", duration(m.p99 / 1000)],
                    ["Failure rate", number(m.ratio) + "%"],
                  ]
                : [
                    ["Requests", number(m.requests)],
                    ["Iterations", number(r.iterations)],
                    ["Failed attempts", m.errors],
                    ["Skipped", m.skipped],
                    ["Duration", duration(r.seconds)],
                  ]
            }
          />
          {load && (
            <>
              <small>
                {summary(t.profile)} · {duration(r.seconds)} · {l("Iterations")}{" "}
                {number(r.iterations)} · {l("p95 latency")} ≤{" "}
                {duration(t.profile.p95 / 1000)} · {l("Failures")} ≤{" "}
                {t.profile.error}%
              </small>
              <LoadChart run={r} />
            </>
          )}
          {r.iterations > (r.items.at(-1)?.iteration ?? 0) && (
            <small>
              {l("Estimated totals. Details show a sample of iterations.")}
            </small>
          )}
          {live ? (
            <Rows
              columns={["Iteration", "Step", "Result", "Time"]}
              rows={r.items
                .slice(-5)
                .reverse()
                .map((a) => [
                  a.iteration,
                  t.steps[a.step]?.target.name,
                  l(a.status),
                  a.ms ? duration(a.ms / 1000) : "—",
                ])}
            />
          ) : (
            <Attempts run={r} />
          )}
        </>
      )}
    </>
  );
}
export function Analysis({
  runs,
  initial,
  trends,
  open,
}: {
  runs: Run[];
  initial: Run;
  trends: boolean;
  open: (r: Run) => void;
}) {
  const [test, setTest] = useState(initial.test.id);
  const [kind, setKind] = useState(mode(initial));
  const [base, setBase] = useState<number>();
  const [target, setTarget] = useState(initial.id);
  const list = runs.filter((r) => r.test.id === test && mode(r) === kind);
  const b = list.find((r) => r.id === target) ?? list[0];
  const a = list.find((r) => r.id === base) ?? list.find((r) => r !== b);
  const points = list
    .filter((r) => r.reason !== "Cancelled")
    .slice(0, 12)
    .reverse();
  const labels = points.map((r) => "#" + String(r.id));
  const items = points.map(metrics);
  const choices = new Map(runs.map((r) => [r.test.id, r.test.name]));
  const metricsFor = (r: Run) => {
    const m = metrics(r);
    return [m.requests, m.errors, m.skipped, m.p95, m.ratio, m.rate];
  };
  const names = [
    "Requests",
    "Failed attempts",
    "Skipped",
    "p95 latency (ms)",
    "Failure rate (%)",
    "Throughput",
  ];
  return (
    <>
      <h2>{l(trends ? "Trends" : "Compare runs")}</h2>
      <Fields>
        <label>
          {l("Test")}
          <select
            value={test}
            onChange={(e) => {
              const id = Number(e.target.value);
              setTest(id);
              const r = runs.find((v) => v.test.id === id);
              if (r) setKind(mode(r));
            }}
          >
            {[...choices].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <Select
          label="Mode"
          value={kind}
          options={[
            ...new Set(runs.filter((r) => r.test.id === test).map(mode)),
          ]}
          onChange={setKind}
        />
      </Fields>
      {!a || !b ? (
        <small>{l("Two runs of the same test and mode are needed.")}</small>
      ) : trends ? (
        <>
          <Chart
            label="p95 latency"
            labels={labels}
            points={items.map((m) => m.p95)}
            unit=" ms"
          />
          <Chart
            label="Failure rate"
            labels={labels}
            points={items.map((m) => Number(m.ratio.toFixed(2)))}
            unit="%"
          />
          <Chart
            label="Throughput"
            labels={labels}
            points={items.map((m) => Number(m.rate.toFixed(1)))}
            unit=" /s"
          />
          <div className="test-actions">
            {points.map((r) => (
              <button
                className="mini"
                key={r.id}
                onClick={() => {
                  open(r);
                }}
              >
                #{r.id}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <Fields>
            {[a, b].map((r, i) => (
              <label key={i}>
                {l(i ? "Compare with" : "Baseline")}
                <select
                  value={r.id}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (i) setTarget(n);
                    else setBase(n);
                  }}
                >
                  {list.map((v) => (
                    <option key={v.id} value={v.id}>
                      #{v.id} · {v.date} · {l(metrics(v).status)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </Fields>
          {a === b ? (
            <small>{l("Choose two different runs.")}</small>
          ) : (
            <Rows
              columns={[
                "Metric",
                "#" + String(a.id),
                "#" + String(b.id),
                "Change",
              ]}
              rows={metricsFor(a).map((v, i) => {
                const next = metricsFor(b)[i] ?? 0;
                return [
                  l(names[i] ?? ""),
                  number(v),
                  number(next),
                  (next > v ? "+" : "") + number(next - v),
                ];
              })}
            />
          )}
          <div className="line">
            {[a, b].map((r, i) => (
              <button
                key={i}
                onClick={() => {
                  open(r);
                }}
              >
                {l("Open")} #{r.id}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}
