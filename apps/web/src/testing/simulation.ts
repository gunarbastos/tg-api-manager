import {
  defaultStatus,
  fixtures,
  profile,
  type Test,
  type Step,
  type Check,
} from "./model.ts";
// Deterministic fixtures for the design preview. There is deliberately no
// transport, script evaluator, credential resolution or request history here.
const cases = [
  ["Standard", "A-102", 2],
  ["Express", "B-410", 1],
  ["Bulk", "C-200", 5],
  ["Invalid qty", "A-102", 0],
] as const;
export type Data = Record<string, string | number>;
function random(seed: number, index: number) {
  let n =
    Math.imul(seed + Math.imul(index + 1, 2654435761), 1664525) + 1013904223;
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
}
function dataset(test: Test) {
  return test.dataset === "Valid orders"
    ? cases.slice(0, 3)
    : test.dataset === "Invalid orders"
      ? cases.slice(3)
      : cases;
}
export function count(test: Test) {
  switch (test.input) {
    case "Random data":
      return test.iterations;
    case "Dataset":
      return dataset(test).length * test.repeat;
    case "Boundary values":
      return test.bounds.split(",").length * test.repeat;
    case "Roles":
      return (test.role === "All roles" ? 3 : 1) * test.repeat;
    default:
      return test.repeat;
  }
}
export function inputRow(t: Test, i: number): Data {
  const row: Data = { sku: t.sku, qty: t.quantity };
  const assign = (c: (typeof cases)[number]) => {
    row.label = c[0];
    row.sku = c[1];
    row.qty = c[2];
  };
  if (t.input === "Dataset") {
    const rows = dataset(t);
    assign(rows[i % rows.length] ?? cases[0]);
  }
  if (t.input === "Boundary values") {
    const values = t.bounds.split(",");
    row.qty = Number(values[i % values.length]);
  }
  if (t.input === "Random data") {
    for (const [k, g] of t.generators.entries()) {
      const rand = (offset = 0) => random(t.seed, i * 373 + k * 57 + offset);
      const values = g.values.split(",").map((v) => v.trim());
      const key = g.key;
      switch (g.kind) {
        case "Pick from list":
          row[key] = values[Math.floor(rand() * values.length)] ?? "";
          break;
        case "Integer":
          row[key] =
            Math.min(g.min, g.max) +
            Math.floor(rand() * (Math.abs(g.max - g.min) + 1));
          break;
        case "String":
          row[key] = Array.from({ length: Math.min(48, g.max) }, (_, j) =>
            String.fromCharCode(65 + Math.floor(rand(j) * 26)),
          ).join("");
          break;
        case "UUID":
          row[key] = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx"
            .split("")
            .map((c, j) =>
              c === "x"
                ? Math.floor(rand(j) * 16).toString(16)
                : c === "y"
                  ? (8 + Math.floor(rand(j) * 4)).toString(16)
                  : c,
            )
            .join("");
          break;
        case "Date":
          row[key] = new Date(Date.UTC(2026, 0, 1 + Math.floor(rand() * 365)))
            .toISOString()
            .slice(0, 10);
          break;
        case "Random dataset row":
          assign(cases[Math.floor(rand() * cases.length)] ?? cases[0]);
          break;
        default:
          row[key] = g.values;
      }
    }
  }
  row.status = Number(row.qty) > 0 && Number(row.qty) <= 1000 ? 201 : 422;
  if (t.input === "Roles") {
    const role =
      t.role === "All roles"
        ? (["Owner", "Reader", "Anonymous"][i % 3] ?? "")
        : t.role;
    row.role = role;
    const first = t.steps[0];
    if (first)
      row.status =
        role === "Anonymous"
          ? 401
          : role === "Reader" && !["GET", "HEAD"].includes(first.target.method)
            ? 403
            : defaultStatus(first.target);
  }
  return row;
}
function compare(op: string, actual: string, expected: string) {
  switch (op) {
    case "exists":
      return actual !== "Missing";
    case "≠":
      return actual !== expected;
    case ">":
      return Number(actual) > Number(expected);
    case "<":
      return Number(actual) < Number(expected);
    default:
      return actual === expected;
  }
}
function allowed(s: Step, vars: Data, previous: string) {
  switch (s.when) {
    case "If orderId exists":
    case "Cleanup if orderId exists":
      return !!vars.orderId;
    case "If previous step passed":
      return previous === "Passed";
    case "If previous step failed":
      return previous === "Failed" || previous === "Error";
    case "Custom condition":
      return compare(
        s.comparison,
        String(vars[s.condition] ?? "Missing"),
        s.expected,
      );
    default:
      return true;
  }
}
export interface Observation {
  title: string;
  expected: string;
  actual: string;
  pass: boolean;
}
export interface Attempt {
  iteration: number;
  step: number;
  attempt: number;
  status: string;
  reason: string;
  code: number;
  ms: number;
  checks: Observation[];
  values: Data;
  response: Data;
  output: string;
  clients: number;
}
export const failed = (a: Attempt) =>
  a.status === "Failed" || a.status === "Error";
function inspect(
  test: Test,
  s: Step,
  a: Attempt,
  vars: Data,
  row: Data,
  bad: boolean,
) {
  const body = a.response;
  function check(
    title: string,
    expected: string,
    actual: string | number | undefined,
    op = "=",
  ) {
    const value = String(actual ?? "Missing");
    a.checks.push({
      title,
      expected: (op === "=" ? "" : op + " ") + expected,
      actual: value,
      pass: compare(op, value, expected),
    });
  }
  function checkRule(c: Check) {
    if (c.type === "Saved example") {
      check(
        c.expected + " · $.state",
        c.expected === "Pending order" ? "pending" : "accepted",
        body.state,
      );
      return;
    }
    const key = c.path.replace(/^\$\./, "");
    const value =
      c.type === "HTTP status"
        ? a.code
        : c.type === "Response time (ms)"
          ? a.ms
          : c.type === "Response header"
            ? key.toLowerCase() === "content-type"
              ? "application/json"
              : undefined
            : body[key];
    check(
      c.type + (key ? " · " + key : ""),
      String(vars[c.expected] ?? c.expected),
      value,
      c.op,
    );
  }
  for (const c of s.checks) checkRule(c);
  if (s.hooks && s.target.id === "create")
    check("Saved test · JSON response", "application/json", "application/json");
  if (test.family === "Regression") {
    const ref =
      test.variant === "Two environments"
        ? test.referenceEnv
        : test.variant === "Two API versions"
          ? test.referenceVersion
          : test.variant === "Baseline run"
            ? test.baseline
            : test.reference;
    const ignore = test.ignore
      .split(",")
      .map((v) => v.trim().replace(/^\$\./, ""));
    const same =
      (test.variant === "Two environments" &&
        test.referenceEnv === test.environment) ||
      (test.variant === "Two API versions" &&
        test.referenceVersion === test.version);
    if (!ignore.includes("state") && body.state)
      check(
        ref + " · $.state",
        same
          ? String(body.state)
          : ref === "Pending order"
            ? "pending"
            : "accepted",
        body.state,
      );
    if (!ignore.includes("currency") && body.currency)
      check(ref + " · $.currency", "USD", body.currency);
    if (!ignore.includes("id") && body.id)
      check(ref + " · $.id", "ORD-8042", body.id);
    if (test.variant !== "Saved example" && !same) {
      if (!ignore.includes("total") && body.total !== undefined) {
        check(
          ref + " · $.total ±" + String(test.tolerance) + "%",
          "40",
          body.total,
        );
        const last = a.checks.at(-1);
        if (last)
          last.pass = Math.abs(Number(body.total) - 40) <= 0.4 * test.tolerance;
      }
      if (!ignore.includes("items") && body.items)
        check(
          ref + " · $.items",
          "A,B",
          test.ordered
            ? body.items
            : String(body.items).split(",").sort().join(","),
        );
    }
  }
  if (test.family === "Contract") {
    if (test.variant === "Business rule")
      check(
        "total = quantity × price",
        String(Number(row.qty) * 20),
        body.total,
      );
    else if (test.variant === "Database verification")
      check(test.model + " · orders.qty", String(row.qty), bad ? 0 : row.qty);
    else if (test.variant === "Data consistency") {
      if (a.step > 0)
        check("Created and retrieved ID", String(vars.orderId), body.id);
    } else {
      const valid =
        test.model === "Shipment envelope"
          ? !!body.TrackingId
          : test.model === "Product list"
            ? typeof body.count === "number"
            : !!body.id && !!body.state && !!body.currency;
      check(
        test.variant + " · " + test.model,
        "Valid",
        valid ? "Valid" : "Missing fields",
      );
    }
  }
  if (test.variant === "Idempotency" && a.step === 1)
    check("No duplicate order", String(vars.orderId), body.id);
  if (test.variant === "Concurrent updates")
    check("Revision collisions", "0", bad ? 1 : 0);
}
export function clientsAt(t: Test, q: number) {
  const p = t.profile,
    top = p.automatic
      ? Math.max(1, Math.ceil(p.rate * 0.25 * t.steps.length))
      : p.clients;
  const low = Math.min(top, p.initial);
  if (p.shape === "Constant") return top;
  if (p.shape === "Spike") return q >= 0.35 && q < 0.65 ? top : low;
  return Math.round(
    low +
      (top - low) *
        (p.shape === "Ramp"
          ? q
          : Math.floor(Math.min(0.999, q) * p.stages) / (p.stages - 1)),
  );
}
function iteration(
  t: Test,
  i: number,
  id: number,
  clients: number,
  carry: Data,
) {
  const row = inputRow(t, i),
    vars: Data = { ...carry };
  for (const [key, v] of Object.entries(row)) vars["row." + key] = v;
  const result: Attempt[] = [];
  let previous = "",
    skip = false,
    stop = false;
  for (const [j, s] of t.steps.entries()) {
    const cleanup = s.when === "Cleanup if orderId exists";
    const values: Data = Object.fromEntries(
      s.inputs.map((b) => [
        b.key,
        b.from === "Literal"
          ? b.value
          : (vars[b.from] ?? (b.key === "orderId" ? "ORD-8042" : "Missing")),
      ]),
    );
    const base: Attempt = {
      iteration: i + 1,
      step: j,
      attempt: 1,
      status: "Skipped",
      reason: "",
      code: 0,
      ms: 0,
      checks: [],
      values,
      response: {},
      output: "",
      clients,
    };
    if (!allowed(s, vars, previous) || (skip && !cleanup)) {
      result.push({
        ...base,
        reason:
          skip && !cleanup
            ? "Earlier failure ended this iteration"
            : s.when + " · false",
      });
      continue;
    }
    const poll =
      s.target.id === "poll" ||
      (["Asynchronous job", "Poll until complete"].includes(t.variant) &&
        j === t.steps.length - 1);
    const attempts = poll ? Math.min(t.attempts, 3) : s.retries + 1;
    for (let n = 1; n <= attempts; n++) {
      const bad =
        t.scenario === "Regression" &&
        (t.performance
          ? (i + id) % 17 === 0
          : t.family !== "Workflow" || row.label === "Express");
      const timeout =
        n === 1 &&
        (t.scenario === "Timeout" ||
          (t.scenario === "Regression" &&
            (t.performance ? (i + id) % 41 === 0 : row.label === "Bulk"))) &&
        j === Math.min(1, t.steps.length - 1);
      const ms = timeout
        ? 1000
        : Math.round(
            (s.target.method === "GET" ? 86 : 135) +
              ((id * 17 + i * 31 + j * 13) % 57) +
              Math.max(0, clients - 25) * 4 +
              Math.abs(Math.sin((i + id) / 24)) * 26,
          );
      const a: Attempt = {
        ...base,
        ms,
        attempt: n,
        checks: [],
        status: "Passed",
      };
      if (timeout) {
        a.status = "Error";
        a.reason = "ETIMEDOUT · No HTTP response";
      } else {
        const qty = Number(values.qty ?? row.qty);
        a.code =
          t.input === "Roles"
            ? Number(row.status)
            : s.target.id === "create" && (qty <= 0 || qty > 1000)
              ? 422
              : defaultStatus(s.target);
        const key = "ORD-" + String(8000 + i);
        a.response =
          a.code >= 400
            ? {
                error:
                  a.code === 422 ? "Quantity outside range" : "Access denied",
              }
            : poll
              ? { state: n >= 3 ? "complete" : "pending" }
              : s.target.method === "SOAP"
                ? { TrackingId: "TG-" + String(i) }
                : s.target.id === "health"
                  ? { healthy: "true" }
                  : s.target.id === "products"
                    ? { count: 12 }
                    : s.target.id === "stock"
                      ? { available: 25 }
                      : s.target.method === "DELETE"
                        ? {}
                        : {
                            id: values.orderId ?? key,
                            state: bad ? "pending" : "accepted",
                            currency: "USD",
                            total: bad ? 42 : qty * 20,
                            items: bad ? "B,A" : "A,B",
                            qty,
                          };
        if (poll && n < attempts) a.status = "Polling";
        else {
          inspect(t, s, a, vars, row, bad);
          if (a.checks.some((c) => !c.pass)) {
            a.status = "Failed";
            a.reason = a.checks
              .filter((c) => !c.pass)
              .map((c) => c.title)
              .join(", ");
          }
        }
        const value = a.response[s.field];
        if (s.capture && value !== undefined) {
          vars[s.capture] = value;
          a.output = s.capture + " = " + String(value);
          if (s.lifetime === "Run") carry[s.capture] = value;
        }
      }
      previous = a.status;
      vars["previous.status"] = a.code;
      result.push(a);
      if (a.status === "Passed") break;
      if (n === attempts && s.failure !== "Continue") {
        skip = true;
        if (s.failure === "Stop run") stop = true;
      }
    }
  }
  return { result, stop };
}
export interface Run {
  id: number;
  test: Test;
  date: string;
  items: Attempt[];
  seconds: number;
  iterations: number;
  reason: string;
  parts: Run[];
  members?: Test[];
}
export function simulate(t: Test, id: number, date: string): Run {
  const p = t.profile,
    load = t.performance,
    fixed = p.mode === "Fixed iterations";
  const goal = load ? (fixed ? p.iterations : p.cutoff || Infinity) : count(t);
  const deadline = load
    ? fixed
      ? p.cutoff || Infinity
      : p.duration
    : t.timeout;
  const run: Run = {
    id,
    test: t,
    date,
    items: [],
    seconds: 0,
    iterations: 0,
    reason: "",
    parts: [],
  };
  const carry: Data = {};
  let sent = 0;
  // Store a bounded sample of iterations. Very long profiles extrapolate totals.
  const sample = Math.max(1, Math.floor(10000 / Math.max(1, t.steps.length)));
  for (let i = 0; i < Math.min(sample, goal); i++) {
    const q = i / Math.min(sample, goal);
    const clients = load ? clientsAt(t, q) : 1;
    const { result, stop } = iteration(t, i, id, clients, carry);
    const requests = result.filter((a) => a.ms).length;
    const elapsed = result.reduce(
      (sum, a) => sum + a.ms + (a.attempt > 1 ? t.poll : 0),
      0,
    );
    const seconds = load
      ? Math.max(
          (elapsed + p.delay) / clients / 1000,
          p.limited ? (p.unit === "Requests/s" ? requests : 1) / p.rate : 0,
        )
      : elapsed / 1000;
    if (
      run.seconds + seconds > deadline ||
      (!load && sent + requests > t.limit)
    ) {
      if (!load) run.reason = "Run limit reached";
      else run.seconds = deadline;
      break;
    }
    run.items.push(...result);
    run.iterations++;
    run.seconds += seconds;
    sent += requests;
    if (stop) {
      run.reason = "Stopped on failure";
      break;
    }
  }
  if (load && run.iterations === sample && run.seconds > 0 && !run.reason) {
    const rate = sample / run.seconds;
    run.iterations = Math.min(goal, Math.floor(deadline * rate));
    run.seconds = Math.min(deadline, run.iterations / rate);
    if (!fixed && run.iterations < goal) run.seconds = deadline;
  }
  return run;
}
interface Metrics {
  requests: number;
  ratio: number;
  errors: number;
  p50: number;
  p95: number;
  p99: number;
  rate: number;
  status: string;
  skipped: number;
}
export function metrics(r: Run): Metrics {
  const sent = r.items.filter((a) => a.ms),
    errors = sent.filter(failed).length;
  const times = sent.map((a) => a.ms).sort((a, b) => a - b);
  const scale = r.iterations / Math.max(1, r.items.at(-1)?.iteration ?? 1);
  const parts = r.parts.map(metrics);
  const requests = parts.length
    ? parts.reduce((sum, v) => sum + v.requests, 0)
    : Math.round(sent.length * scale);
  const totalErrors = parts.length
    ? parts.reduce((sum, v) => sum + v.errors, 0)
    : Math.round(errors * scale);
  const ratio = (totalErrors * 100) / Math.max(1, requests);
  const quant = (p: number) => times[Math.ceil(times.length * p) - 1] ?? 0;
  const failedRun = r.parts.length
    ? parts.some((x) => x.status !== "Passed")
    : r.test.performance
      ? ratio > r.test.profile.error || quant(0.95) > r.test.profile.p95
      : sent.some(
          (a, i) => failed(a) && sent[i + 1]?.attempt !== a.attempt + 1,
        );
  const status: string =
    r.reason || (!requests ? "Skipped" : failedRun ? "Failed" : "Passed");
  return {
    requests,
    ratio,
    errors: totalErrors,
    p50: quant(0.5),
    p95: quant(0.95),
    p99: quant(0.99),
    rate: requests / Math.max(0.001, r.seconds),
    status,
    skipped: parts.length
      ? parts.reduce((sum, v) => sum + v.skipped, 0)
      : Math.round((r.items.length - sent.length) * scale),
  };
}
export function suiteRun(
  test: Test,
  tests: Test[],
  id: number,
  date: string,
): Run {
  const parts: Run[] = [];
  for (const t of tests) {
    const part = simulate(t, id, date);
    parts.push(part);
    if (test.stop && metrics(part).status !== "Passed") break;
  }
  return {
    id,
    date,
    test,
    parts,
    members: tests,
    items: parts.flatMap((p) => p.items),
    seconds: parts.reduce((n, r) => n + r.seconds, 0),
    reason: "",
    iterations: 0,
  };
}
export function sampleRuns() {
  const [order] = fixtures();
  if (!order) return [];
  return Array.from({ length: 12 }, (_, i) => {
    const t = structuredClone(order);
    t.performance = i % 2 === 1;
    t.scenario = i % 5 === 0 || i === 1 ? "Regression" : "Clean";
    if (t.performance) {
      t.input = "Fixed values";
      t.profile = {
        ...profile("Fixed iterations"),
        iterations: 500,
        automatic: false,
        clients: 8 + i,
        rate: 50,
      };
    }
    return simulate(
      t,
      148 - i,
      "Dec " +
        String(26 - Math.floor(i / 2)) +
        " · " +
        (t.performance ? "09:12" : "14:35"),
    );
  });
}
