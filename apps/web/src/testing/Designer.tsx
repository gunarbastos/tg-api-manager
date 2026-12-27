import { useState } from "react";
import { labelText as l } from "../i18n";
import { Icon } from "../icons";
import {
  Select,
  Text,
  Numeric,
  Group,
  Fields,
  Switch,
  Rows,
  Chart,
} from "./controls";
import {
  templates,
  icons,
  grouped,
  newStep,
  newCheck,
  profile,
  generator,
  summary,
  type Step,
  type Target,
  type Test,
  type Profile,
} from "./model";
import { inputRow, clientsAt, count } from "./simulation";

type Edit = { test: Test; change: (patch: Partial<Test>) => void };
const modes = ["Functional", "Performance"];
const scopes = ["Staging", "Development", "QA"];
const checks = [
  "HTTP status",
  "Response time (ms)",
  "JSON field",
  "Response header",
  "Saved example",
];
const examples = ["Accepted order", "Pending order"];
const ops = ["=", "≠", "<", ">"];
function Inspector({
  step,
  edit,
  test,
}: {
  step: Step;
  edit: (patch: Partial<Step>) => void;
  test: Test;
}) {
  const [page, setPage] = useState("Checks");
  return (
    <div className="test-inspector">
      <Switch
        value={page}
        choices={["Checks", "Inputs", "Capture", "Control flow"]}
        onChange={setPage}
      />
      {page === "Checks" && (
        <>
          {step.checks.map((c, i) => {
            const update = (patch: Partial<typeof c>) => {
              edit({
                checks: step.checks.map((v, j) =>
                  j === i ? { ...v, ...patch } : v,
                ),
              });
            };
            return (
              <Fields key={i}>
                <Select
                  label="Check"
                  value={c.type}
                  options={checks}
                  onChange={(type) => {
                    update(
                      newCheck(
                        type,
                        type === "Response time (ms)"
                          ? "500"
                          : type === "Saved example"
                            ? "Accepted order"
                            : type === "HTTP status"
                              ? "200"
                              : "",
                        type === "Response header" ? "Content-Type" : "",
                      ),
                    );
                  }}
                />
                {c.type === "Saved example" ? (
                  <Select
                    label="Saved example"
                    value={c.expected}
                    options={examples}
                    onChange={(expected) => {
                      update({ expected });
                    }}
                  />
                ) : (
                  <>
                    {(c.type === "JSON field" ||
                      c.type === "Response header") && (
                      <Text
                        label="Field"
                        value={c.path}
                        onChange={(path) => {
                          update({ path });
                        }}
                      />
                    )}
                    <Select
                      label="Operator"
                      value={c.op}
                      options={ops}
                      onChange={(op) => {
                        update({ op });
                      }}
                    />
                    <Text
                      label="Expected"
                      value={c.expected}
                      onChange={(expected) => {
                        update({ expected });
                      }}
                    />
                  </>
                )}
                <button
                  className="icon"
                  aria-label={l("Remove check")}
                  onClick={() => {
                    edit({ checks: step.checks.filter((v) => v !== c) });
                  }}
                >
                  <Icon name="close" />
                </button>
              </Fields>
            );
          })}
          <div className="line">
            <button
              className="mini"
              onClick={() => {
                edit({
                  checks: [
                    ...step.checks,
                    newCheck("Response time (ms)", "500"),
                  ],
                });
              }}
            >
              <Icon name="add" />
              {l("Add check")}
            </button>
            {step.target.id === "create" && (
              <label>
                <input
                  type="checkbox"
                  checked={step.hooks}
                  onChange={(e) => {
                    edit({ hooks: e.target.checked });
                  }}
                />
                {l("Saved test · JSON response")}
              </label>
            )}
          </div>
        </>
      )}
      {page === "Inputs" && (
        <>
          {step.inputs.map((b, i) => {
            const update = (patch: Partial<typeof b>) => {
              edit({
                inputs: step.inputs.map((v, j) =>
                  j === i ? { ...v, ...patch } : v,
                ),
              });
            };
            return (
              <Fields key={i}>
                <Text
                  label="Request variable"
                  value={b.key}
                  onChange={(key) => {
                    update({ key });
                  }}
                />
                <Select
                  label="Value from"
                  value={b.from}
                  raw
                  options={[
                    ...new Set([
                      b.from,
                      "row.sku",
                      "row.qty",
                      "row.status",
                      "Literal",
                      ...test.generators.map((g) => "row." + g.key),
                      ...test.steps.map((s) => s.capture).filter(Boolean),
                    ]),
                  ]}
                  onChange={(from) => {
                    update({ from });
                  }}
                />
                {b.from === "Literal" && (
                  <Text
                    label="Value"
                    value={b.value}
                    onChange={(value) => {
                      update({ value });
                    }}
                  />
                )}
                <button
                  className="icon"
                  aria-label={l("Remove mapping")}
                  onClick={() => {
                    edit({ inputs: step.inputs.filter((v) => v !== b) });
                  }}
                >
                  <Icon name="close" />
                </button>
              </Fields>
            );
          })}
          <button
            className="mini"
            onClick={() => {
              edit({
                inputs: [
                  ...step.inputs,
                  { key: "", from: "row.sku", value: "" },
                ],
              });
            }}
          >
            <Icon name="add" />
            {l("Map variable")}
          </button>
        </>
      )}
      {page === "Capture" && (
        <>
          <Fields>
            <Text
              label="Response JSON field"
              value={step.field}
              onChange={(field) => {
                edit({ field });
              }}
            />
            <Text
              label="Save as variable"
              value={step.capture}
              onChange={(capture) => {
                edit({ capture });
              }}
            />
            <Select
              label="Keep until end of"
              value={step.lifetime}
              options={["Iteration", "Run"]}
              onChange={(lifetime) => {
                edit({ lifetime });
              }}
            />
          </Fields>
          <small>{l("Captured values expire before the next run.")}</small>
        </>
      )}
      {page === "Control flow" && (
        <>
          <Fields>
            <Select
              label="Run when"
              value={step.when}
              options={[
                "Always",
                "If orderId exists",
                "If previous step passed",
                "If previous step failed",
                "Custom condition",
                "Cleanup if orderId exists",
              ]}
              onChange={(when) => {
                edit({ when });
              }}
            />
            <Select
              label="On failure"
              value={step.failure}
              options={["Continue", "End iteration", "Stop run"]}
              onChange={(failure) => {
                edit({ failure });
              }}
            />
            <Numeric
              label="Retries before action"
              min={0}
              max={5}
              value={step.retries}
              onChange={(retries) => {
                edit({ retries });
              }}
            />
          </Fields>
          {step.when === "Custom condition" && (
            <Fields>
              <Text
                label="Variable"
                value={step.condition}
                onChange={(condition) => {
                  edit({ condition });
                }}
              />
              <Select
                label="Operator"
                value={step.comparison}
                options={[...ops, "exists"]}
                onChange={(comparison) => {
                  edit({ comparison });
                }}
              />
              <Text
                label="Expected"
                value={step.expected}
                onChange={(expected) => {
                  edit({ expected });
                }}
              />
            </Fields>
          )}
        </>
      )}
    </div>
  );
}
function Rules({ test: t, change }: Edit) {
  if (t.family === "Regression")
    return (
      <Group>
        <h3>{l("Regression comparison")}</h3>
        <Fields>
          <Select
            label="Compare against"
            value={t.variant}
            options={templates.Regression}
            onChange={(variant) => {
              change({ variant });
            }}
          />
          {t.variant === "Saved example" && (
            <Select
              label="Expected response"
              value={t.reference}
              raw
              options={[...new Set([t.reference, ...examples])]}
              onChange={(reference) => {
                change({ reference });
              }}
            />
          )}
          {t.variant === "Two environments" && (
            <>
              <Select
                label="Reference environment"
                value={t.referenceEnv}
                options={scopes}
                onChange={(referenceEnv) => {
                  change({ referenceEnv });
                }}
              />
              <Select
                label="Target environment"
                value={t.environment}
                options={scopes}
                onChange={(environment) => {
                  change({ environment });
                }}
              />
            </>
          )}
          {t.variant === "Two API versions" && (
            <>
              <Text
                label="Reference version"
                value={t.referenceVersion}
                onChange={(referenceVersion) => {
                  change({ referenceVersion });
                }}
              />
              <Text
                label="Target version"
                value={t.version}
                onChange={(version) => {
                  change({ version });
                }}
              />
            </>
          )}
          {t.variant === "Baseline run" && (
            <Select
              label="Reference run"
              value={t.baseline}
              options={["#146", "#144", "#142"]}
              onChange={(baseline) => {
                change({ baseline });
              }}
            />
          )}
        </Fields>
        <Fields>
          <Text
            label="Ignore fields"
            value={t.ignore}
            onChange={(ignore) => {
              change({ ignore });
            }}
          />
          <Numeric
            label="Numeric tolerance (%)"
            min={0}
            max={100}
            value={t.tolerance}
            onChange={(tolerance) => {
              change({ tolerance });
            }}
          />
          <Select
            label="Array comparison"
            options={["Ordered", "Unordered"]}
            value={t.ordered ? "Ordered" : "Unordered"}
            onChange={(v) => {
              change({ ordered: v === "Ordered" });
            }}
          />
        </Fields>
      </Group>
    );
  if (t.family === "Contract")
    return (
      <Group>
        <h3>{l("Validation")}</h3>
        <Fields>
          <Select
            label="Rule"
            value={t.variant}
            options={templates.Contract}
            onChange={(variant) => {
              change({
                variant,
                model: ["XSD", "WSDL"].includes(variant)
                  ? "Shipment envelope"
                  : "Order response",
              });
            }}
          />
          {t.variant === "Database verification" ? (
            <Text
              label="Connection"
              value={t.model}
              onChange={(model) => {
                change({ model });
              }}
            />
          ) : (
            !["Business rule", "Data consistency"].includes(t.variant) && (
              <Select
                label="Saved definition"
                value={t.model}
                options={[
                  "Order response",
                  "Shipment envelope",
                  "Product list",
                ]}
                onChange={(model) => {
                  change({ model });
                }}
              />
            )
          )}
        </Fields>
        <pre>
          {t.variant === "Business rule"
            ? "total = quantity × price"
            : t.variant === "Data consistency"
              ? "response.id = orderId"
              : t.variant === "Database verification"
                ? "SELECT qty FROM orders WHERE id = :orderId"
                : t.model === "Shipment envelope"
                  ? "<Shipment><TrackingId>…</TrackingId></Shipment>"
                  : t.model === "Product list"
                    ? "Products { count: integer }"
                    : "Order { id: string, state: string, currency: string }"}
        </pre>
      </Group>
    );
  if (t.family === "Reliability" || t.variant === "Asynchronous job")
    return (
      <Group>
        <h3>{l(t.variant)}</h3>
        {t.variant === "Idempotency" ? (
          <small>{l("Repeat the same key and compare order IDs.")}</small>
        ) : t.variant === "Concurrent updates" ? (
          <small>{l("Clients submit the same revision.")}</small>
        ) : (
          <Fields>
            <Numeric
              label="Interval (ms)"
              value={t.poll}
              onChange={(poll) => {
                change({ poll });
              }}
            />
            {["Poll until complete", "Asynchronous job"].includes(
              t.variant,
            ) && (
              <Numeric
                label="Maximum attempts"
                value={t.attempts}
                max={100}
                onChange={(attempts) => {
                  change({ attempts });
                }}
              />
            )}
          </Fields>
        )}
      </Group>
    );
  return null;
}
function Steps({ test, change, requests }: Edit & { requests: Target[] }) {
  const [open, setOpen] = useState(0);
  const [selected, pick] = useState(requests[0]?.id ?? "");
  const target = requests.find((t) => t.id === selected);
  function move(i: number, to: number) {
    const steps = test.steps.slice();
    const item = steps[i];
    if (item) {
      steps.splice(i, 1);
      steps.splice(to, 0, item);
      setOpen(to);
      change({ steps });
    }
  }
  return (
    <>
      <Rules test={test} change={change} />
      <Fields>
        <label>
          {l("Saved request")}
          <select
            value={selected}
            onChange={(e) => {
              pick(e.target.value);
            }}
          >
            {requests.map((r) => (
              <option key={r.id} value={r.id}>
                {r.method} ·{" "}
                {r.id.length < 20 ? l("Sample") + " / " + r.name : r.path}
              </option>
            ))}
          </select>
        </label>
        <button
          disabled={!target}
          onClick={() => {
            if (target) {
              setOpen(test.steps.length);
              change({ steps: [...test.steps, newStep(target)] });
            }
          }}
        >
          <Icon name="add" />
          {l("Add step")}
        </button>
      </Fields>
      <div className="test-steps">
        {test.steps.map((s, i) => {
          const edit = (patch: Partial<Step>) => {
            change({
              steps: test.steps.map((v, j) =>
                i === j ? { ...v, ...patch } : v,
              ),
            });
          };
          const expanded = i === open;
          return (
            <div key={i}>
              {s.when !== "Always" && (
                <div className="test-condition">
                  <Icon name="branch" />
                  {s.when === "Custom condition"
                    ? [s.condition, s.comparison, s.expected].join(" ")
                    : l(s.when)}
                </div>
              )}
              <div className={s.when === "Always" ? "" : "test-nested"}>
                <button
                  className="test-step"
                  aria-expanded={expanded}
                  onClick={() => {
                    setOpen(expanded ? -1 : i);
                  }}
                >
                  <small>{i + 1}</small>
                  <b className={s.target.method}>{s.target.method}</b>
                  <span>
                    {s.target.name}
                    <small>{s.target.path}</small>
                  </span>
                  <small>
                    {s.capture ? "→ " + s.capture + " · " : ""}
                    {l("Checks")} {s.checks.length}
                  </small>
                  <Icon name={expanded ? "down" : "next"} />
                </button>
                {expanded && (
                  <>
                    <Inspector step={s} edit={edit} test={test} />
                    <div className="test-actions">
                      <button
                        className="mini"
                        disabled={i === 0}
                        onClick={() => {
                          move(i, i - 1);
                        }}
                      >
                        {l("Move up")}
                      </button>
                      <button
                        className="mini"
                        disabled={i === test.steps.length - 1}
                        onClick={() => {
                          move(i, i + 1);
                        }}
                      >
                        {l("Move down")}
                      </button>
                      <button
                        className="mini bad"
                        onClick={() => {
                          change({ steps: test.steps.filter((v) => v !== s) });
                        }}
                      >
                        {l("Remove step")}
                      </button>
                      <button
                        className="test-end"
                        onClick={() => {
                          setOpen(-1);
                        }}
                      >
                        {l("Done")}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
function DataEditor({ test: t, change }: Edit) {
  const data = Array.from({ length: Math.min(count(t), 6) }, (_, i) =>
    inputRow(t, i),
  );
  const keys = Object.keys(data[0] ?? {});
  return (
    <>
      <Group>
        <h3>{l("Input source")}</h3>
        <Switch
          value={t.input}
          choices={[
            "Fixed values",
            "Dataset",
            "Random data",
            "Boundary values",
            "Roles",
          ]}
          onChange={(input) => {
            change({ input });
          }}
        />
        {t.input === "Fixed values" && (
          <Fields>
            <Text
              label="SKU"
              value={t.sku}
              onChange={(sku) => {
                change({ sku });
              }}
            />
            <Numeric
              label="Quantity"
              min={-10000}
              value={t.quantity}
              onChange={(quantity) => {
                change({ quantity });
              }}
            />
          </Fields>
        )}
        {t.input === "Dataset" && (
          <Select
            label="Sample dataset"
            value={t.dataset}
            options={["Order cases", "Valid orders", "Invalid orders"]}
            onChange={(dataset) => {
              change({ dataset });
            }}
          />
        )}
        {t.input === "Boundary values" && (
          <Text
            label="Quantities"
            value={t.bounds}
            onChange={(bounds) => {
              change({ bounds });
            }}
          />
        )}
        {t.input === "Roles" && (
          <Select
            label="Role"
            value={t.role}
            options={["All roles", "Owner", "Reader", "Anonymous"]}
            onChange={(role) => {
              change({ role });
            }}
          />
        )}
        {t.input === "Random data" && (
          <>
            <Fields>
              <Numeric
                label="Random seed"
                min={0}
                value={t.seed}
                onChange={(seed) => {
                  change({ seed });
                }}
              />
              <button
                onClick={() => {
                  change({ seed: Math.floor(Math.random() * 1000000) });
                }}
              >
                {l("New seed")}
              </button>
            </Fields>
            {t.generators.map((g, i) => {
              const update = (patch: Partial<typeof g>) => {
                change({
                  generators: t.generators.map((v, j) =>
                    i === j ? { ...v, ...patch } : v,
                  ),
                });
              };
              return (
                <Fields key={i}>
                  <Text
                    label="Variable"
                    value={g.key}
                    onChange={(key) => {
                      update({ key });
                    }}
                  />
                  <Select
                    label="Generator"
                    value={g.kind}
                    options={[
                      "Pick from list",
                      "Integer",
                      "UUID",
                      "String",
                      "Date",
                      "Random dataset row",
                      "Fixed",
                    ]}
                    onChange={(kind) => {
                      update({ kind });
                    }}
                  />
                  {g.kind === "Integer" && (
                    <>
                      <Numeric
                        label="Min"
                        min={-1000000}
                        value={g.min}
                        onChange={(min) => {
                          update({ min });
                        }}
                      />
                      <Numeric
                        label="Max"
                        min={-1000000}
                        value={g.max}
                        onChange={(max) => {
                          update({ max });
                        }}
                      />
                    </>
                  )}
                  {g.kind === "String" && (
                    <Numeric
                      label="Length"
                      max={48}
                      value={g.max}
                      onChange={(max) => {
                        update({ max });
                      }}
                    />
                  )}
                  {["Pick from list", "Fixed"].includes(g.kind) && (
                    <Text
                      label="Values"
                      value={g.values}
                      onChange={(values) => {
                        update({ values });
                      }}
                    />
                  )}
                  <button
                    className="icon"
                    aria-label={l("Remove generator")}
                    onClick={() => {
                      change({
                        generators: t.generators.filter((v) => v !== g),
                      });
                    }}
                  >
                    <Icon name="close" />
                  </button>
                </Fields>
              );
            })}
            <button
              className="mini"
              onClick={() => {
                change({
                  generators: [...t.generators, generator("reference", "UUID")],
                });
              }}
            >
              <Icon name="add" />
              {l("Add generator")}
            </button>
          </>
        )}
        {!t.performance &&
          (t.input === "Random data" ? (
            <Numeric
              label="Iterations"
              value={t.iterations}
              onChange={(iterations) => {
                change({ iterations });
              }}
            />
          ) : (
            <Numeric
              label="Passes through inputs"
              max={100}
              value={t.repeat}
              onChange={(repeat) => {
                change({ repeat });
              }}
            />
          ))}
      </Group>
      <Group>
        <h3>{l("Input preview")}</h3>
        <Rows
          columns={keys}
          rows={data.map((row) => keys.map((key) => row[key]))}
        />
      </Group>
    </>
  );
}

type Presets = { profiles: Profile[]; keep: (p: Profile) => void };
function Load({ test, change, profiles, keep }: Edit & Presets) {
  const p = test.profile,
    fixed = p.mode === "Fixed iterations",
    target = p.mode === "Target throughput";
  const [name, setName] = useState(test.name);
  function update(patch: Partial<Profile>) {
    change({ profile: { ...p, ...patch, preset: "Custom" } });
  }
  return (
    <Group>
      <div className="line">
        <h3>{l("Execution profile")}</h3>
        <small>{l("Isolated worker")}</small>
      </div>
      <Fields>
        <Select
          label="Profile"
          value={p.preset}
          options={[
            ...profiles.map((v) => v.preset),
            ...templates.Performance,
            "Custom",
          ]}
          onChange={(v) => {
            change({
              profile:
                v === "Custom"
                  ? { ...p, preset: v }
                  : (profiles.find((item) => item.preset === v) ?? profile(v)),
            });
          }}
        />
        <Select
          label="Stop condition"
          value={p.mode}
          options={templates.Performance.slice(0, 3)}
          onChange={(mode) => {
            update({
              mode,
              limited: mode === "Target throughput" || p.limited,
              cutoff: 0,
            });
          }}
        />
        {fixed ? (
          <Numeric
            label="Total iterations"
            value={p.iterations}
            onChange={(iterations) => {
              update({ iterations });
            }}
          />
        ) : (
          <Numeric
            label="Duration (seconds)"
            value={p.duration}
            onChange={(duration) => {
              update({ duration });
            }}
          />
        )}
      </Fields>
      <Fields>
        <Select
          label="Concurrency"
          options={["Automatic", "Manual"]}
          value={p.automatic ? "Automatic" : "Manual"}
          onChange={(v) => {
            update({ automatic: v === "Automatic" });
          }}
        />
        {!p.automatic && (
          <Numeric
            label="Simultaneous clients"
            value={p.clients}
            max={10000}
            onChange={(clients) => {
              update({ clients });
            }}
          />
        )}
        <Numeric
          label="Delay per iteration (ms)"
          min={0}
          value={p.delay}
          onChange={(delay) => {
            update({ delay });
          }}
        />
        <Numeric
          label={fixed ? "Max seconds · 0 = none" : "Max iterations · 0 = none"}
          min={0}
          value={p.cutoff}
          onChange={(cutoff) => {
            update({ cutoff });
          }}
        />
      </Fields>
      <Fields>
        {!target && (
          <Select
            label="Rate"
            options={["Unlimited", "Rate limit"]}
            value={p.limited ? "Rate limit" : "Unlimited"}
            onChange={(v) => {
              update({ limited: v === "Rate limit" });
            }}
          />
        )}
        {p.limited && (
          <>
            <Numeric
              label={target ? "Target per second" : "Maximum per second"}
              value={p.rate}
              onChange={(rate) => {
                update({ rate });
              }}
            />
            <Select
              label="Rate unit"
              options={["Requests/s", "Iterations/s"]}
              value={p.unit}
              onChange={(unit) => {
                update({ unit });
              }}
            />
          </>
        )}
      </Fields>
      <Fields>
        <Select
          label="Load pattern"
          options={["Constant", "Ramp", "Spike", "Steps", "Capacity"]}
          value={p.shape}
          onChange={(shape) => {
            update({ shape });
          }}
        />
        {p.shape !== "Constant" && (
          <Numeric
            label="Starting clients"
            value={p.initial}
            onChange={(initial) => {
              update({ initial });
            }}
          />
        )}
        {["Steps", "Capacity"].includes(p.shape) && (
          <Numeric
            label="Stages"
            min={2}
            max={30}
            value={p.stages}
            onChange={(stages) => {
              update({ stages });
            }}
          />
        )}
      </Fields>
      {p.shape !== "Constant" && (
        <Chart
          label="Planned clients"
          unit=""
          points={Array.from({ length: 21 }, (_, i) => clientsAt(test, i / 20))}
          labels={Array.from({ length: 21 }, (_, i) => String(i * 5) + "%")}
        />
      )}
      <Fields>
        <Numeric
          label="Maximum p95 (ms)"
          value={p.p95}
          onChange={(p95) => {
            update({ p95 });
          }}
        />
        <Numeric
          label="Max failed attempts (%)"
          min={0}
          max={100}
          value={p.error}
          onChange={(error) => {
            update({ error });
          }}
        />
      </Fields>
      <small>{summary(p)}</small>
      <details>
        <summary>{l("Save as profile")}</summary>
        <Fields>
          <Text label="Profile name" value={name} onChange={setName} />
          <button
            disabled={!name.trim()}
            onClick={() => {
              const saved = { ...p, preset: l("Saved") + " · " + name };
              keep(saved);
              change({ profile: saved });
            }}
          >
            {l("Save profile")}
          </button>
        </Fields>
      </details>
    </Group>
  );
}
function Setup({
  test: t,
  change,
  profiles,
  keep,
  environments,
  username,
}: Edit & Presets & { environments: string[]; username: string }) {
  return (
    <>
      <div className="line">
        <Switch
          value={t.performance ? "Performance" : "Functional"}
          choices={modes}
          onChange={(v) => {
            change({ performance: v === "Performance" });
          }}
        />
        <small>
          {l(t.input)}
          {t.input === "Random data"
            ? " · " + l("Seed") + " " + String(t.seed)
            : ""}
        </small>
      </div>
      {t.performance ? (
        <Load test={t} change={change} profiles={profiles} keep={keep} />
      ) : (
        <Group>
          <h3>{l("Sequential execution")}</h3>
          <Fields>
            <Numeric
              label="Max requests"
              value={t.limit}
              onChange={(limit) => {
                change({ limit });
              }}
            />
            <Numeric
              label="Max seconds"
              value={t.timeout}
              onChange={(timeout) => {
                change({ timeout });
              }}
            />
          </Fields>
          <small>
            {count(t)} {l("Iterations")} · {t.steps.length} {l("Steps")}
          </small>
        </Group>
      )}
      <Group>
        <div className="line">
          <h3>{l("Execution context")}</h3>
          <small>
            {l("Run as")} @{username}
          </small>
        </div>
        <Fields>
          <Select
            label="Host"
            value={t.host}
            options={["Server", "Desktop", "Local Connector"]}
            onChange={(host) => {
              change({ host });
            }}
          />
          <Select
            label="Environment"
            raw
            value={t.environment}
            options={[...new Set([...environments, ...scopes, t.environment])]}
            onChange={(environment) => {
              change({ environment });
            }}
          />
          <Select
            label="Authorization"
            value={t.credentials}
            options={["My saved credentials", "No credentials"]}
            onChange={(credentials) => {
              change({ credentials });
            }}
          />
        </Fields>
        <Fields>
          {t.credentials !== "No credentials" && (
            <Select
              label="Token renewal"
              value={t.renewal}
              options={[
                "Use saved policy",
                "Never renew",
                "Renew before expiry",
              ]}
              onChange={(renewal) => {
                change({ renewal });
              }}
            />
          )}
          <Select
            label="Simulated responses"
            value={t.scenario}
            options={["Clean", "Regression", "Timeout"]}
            onChange={(scenario) => {
              change({ scenario });
            }}
          />
        </Fields>
        {t.variant === "Database verification" && t.host === "Server" && (
          <small>
            {l("Database verification requires Desktop or Local Connector.")}
          </small>
        )}
      </Group>
    </>
  );
}
export interface DesignProps extends Edit, Presets {
  tests: Test[];
  requests: Target[];
  environments: string[];
  username: string;
  run: () => void;
  save: () => void;
  running: boolean;
  changed: boolean;
  setup: boolean;
}
export function Designer(props: DesignProps) {
  const { test: t, tests, change, requests } = props;
  const suite = t.family === "Test suite";
  const first = suite
    ? "Members"
    : t.steps.length === 1 && t.family !== "Workflow"
      ? "Request"
      : "Steps";
  const [page, setPage] = useState(props.setup ? "Run setup" : "");
  const active = page || first;
  const members = grouped(t, tests).filter((m) => m.family !== "Test suite");
  const disabled =
    props.running ||
    !t.name.trim() ||
    (suite ? !members.length : !t.steps.length) ||
    (t.variant === "Database verification" && t.host === "Server");
  return (
    <>
      <div className="line">
        <div className="test-title">
          <Icon name={icons[t.family]} />
          <input
            aria-label={l("Test name")}
            value={t.name}
            onChange={(e) => {
              change({ name: e.target.value });
            }}
          />
        </div>
        <div className="test-actions">
          <button
            disabled={!props.changed || !t.name.trim()}
            onClick={props.save}
          >
            {l("Save")}
          </button>
          {active === "Run setup" ? (
            <button disabled={disabled} className="primary" onClick={props.run}>
              <Icon name="bolt" />
              {l(
                suite
                  ? "Run suite"
                  : t.performance
                    ? "Start performance run"
                    : "Start functional run",
              )}
            </button>
          ) : (
            <button
              className="primary"
              onClick={() => {
                setPage("Run setup");
              }}
            >
              <Icon name="bolt" />
              {l("Run…")}
            </button>
          )}
        </div>
      </div>
      <small>
        {l(t.family)} · {l(t.variant)}
        {props.changed ? " · " + l("Unsaved") : ""}
      </small>
      <div className="tabs">
        {[first, ...(suite ? [] : ["Iteration data"]), "Run setup"].map((v) => (
          <button
            key={v}
            aria-pressed={active === v}
            onClick={() => {
              setPage(v === first ? "" : v);
            }}
          >
            {l(v)}
          </button>
        ))}
      </div>
      {active === "Run setup" ? (
        <>
          {suite ? (
            <Group>
              {members.map((m, i) => (
                <div key={i} className="line">
                  <b>{m.name}</b>
                  <small>
                    {m.performance ? summary(m.profile) : l(m.variant)} ·{" "}
                    {m.environment}
                  </small>
                </div>
              ))}
            </Group>
          ) : (
            <Setup {...props} />
          )}
          <div className="line">
            <small>
              {l("One simulated report. Request history stays unchanged.")}
            </small>
          </div>
        </>
      ) : active === "Iteration data" ? (
        <DataEditor test={t} change={change} />
      ) : suite ? (
        <Group>
          <h3>{l("Included tests and suites")}</h3>
          {tests
            .filter(
              (m) =>
                m.id !== t.id && !grouped(m, tests).some((c) => c.id === t.id),
            )
            .map((m) => (
              <div className="line" key={m.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={t.members.includes(m.id)}
                    onChange={(e) => {
                      change({
                        members: e.target.checked
                          ? [...t.members, m.id]
                          : t.members.filter((id) => id !== m.id),
                      });
                    }}
                  />{" "}
                  {m.name}
                </label>
                <small>{l(m.family)}</small>
              </div>
            ))}
          <Select
            label="After a failed test"
            options={["Continue", "Stop suite"]}
            value={t.stop ? "Stop suite" : "Continue"}
            onChange={(v) => {
              change({ stop: v === "Stop suite" });
            }}
          />
        </Group>
      ) : (
        <Steps test={t} change={change} requests={requests} />
      )}
    </>
  );
}
