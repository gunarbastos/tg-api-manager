export interface Target {
  id: string;
  name: string;
  method: string;
  path: string;
}
export interface Source {
  name: string;
  targets: Target[];
  example?: string;
  status?: number;
}
export const templates = {
  Request: [
    "Single request",
    "Positive",
    "Negative",
    "Boundary values",
    "Dataset",
    "Random inputs",
    "Authorization matrix",
  ],
  Workflow: [
    "Chained requests",
    "Conditional workflow",
    "Asynchronous job",
    "Collection in order",
  ],
  Regression: [
    "Saved example",
    "Baseline run",
    "Two environments",
    "Two API versions",
    "Collection regression",
  ],
  Contract: [
    "JSON Schema",
    "OpenAPI",
    "XSD",
    "WSDL",
    "Business rule",
    "Data consistency",
    "Database verification",
  ],
  Performance: [
    "Fixed iterations",
    "Fixed duration",
    "Target throughput",
    "Benchmark",
    "Load",
    "Stress ramp",
    "Spike",
    "Soak",
    "Capacity",
    "Concurrent clients",
    "Scalability",
  ],
  Reliability: [
    "Idempotency",
    "Recovery",
    "Retry on failure",
    "Concurrent updates",
    "Poll until complete",
  ],
  "Test suite": ["Selected tests", "Multiple suites"],
} as const;
export type Family = keyof typeof templates;
export const families = Object.keys(templates) as Family[];
export const icons = {
  Request: "flask",
  Workflow: "branch",
  Regression: "copy",
  Contract: "task",
  Performance: "bolt",
  Reliability: "history",
  "Test suite": "folder",
} as const;
export const descriptions = {
  Request: "Status, body, boundaries and roles",
  Workflow: "Ordered steps, branches and cleanup",
  Regression: "Examples, baselines and environments",
  Contract: "Schemas, API definitions and data rules",
  Performance: "Load, stress and throughput profiles",
  Reliability: "Retries, polling and concurrency",
  "Test suite": "Group tests and review one report",
};
function example(
  id: string,
  method: string,
  name: string,
  path: string,
): Target {
  return { id, method, name, path };
}
const create = example("create", "POST", "Create order", "/orders");
const read = example("read", "GET", "Read order", "/orders/{{orderId}}");
const stock = example("stock", "GET", "Check inventory", "/stock/{{sku}}");
const cancel = example(
  "cancel",
  "DELETE",
  "Cancel order",
  "/orders/{{orderId}}",
);
const products = example("products", "GET", "List products", "/products");
const health = example("health", "GET", "Service health", "/health");
const submit = example("submit", "POST", "Submit job", "/jobs");
const poll = example("poll", "GET", "Job status", "/jobs/{{jobId}}");
const shipment = example("shipment", "SOAP", "Find shipment", "/soap");
const lifecycle = [create, read, stock, cancel];
export const samples = [...lifecycle, products, health, submit, poll, shipment];
export interface Check {
  type: string;
  path: string;
  op: string;
  expected: string;
}
export function newCheck(type: string, expected: string, path = ""): Check {
  return {
    type,
    expected,
    path,
    op: type === "Response time (ms)" ? "<" : "=",
  };
}
export interface Step {
  target: Target;
  checks: Check[];
  when: string;
  condition: string;
  comparison: string;
  expected: string;
  failure: string;
  retries: number;
  capture: string;
  field: string;
  lifetime: string;
  hooks: boolean;
  inputs: { key: string; from: string; value: string }[];
}
export const defaultStatus = (t: Target) =>
  t.id === "submit"
    ? 202
    : t.method === "POST"
      ? 201
      : t.method === "DELETE"
        ? 204
        : 200;
export function newStep(target: Target): Step {
  const inputs =
    target.id === "create"
      ? ["sku", "qty"]
      : target.id === "stock"
        ? ["sku"]
        : target.id === "read" || target.id === "cancel"
          ? ["orderId"]
          : target.id === "poll"
            ? ["jobId"]
            : [];
  return {
    target,
    checks: [newCheck("HTTP status", String(defaultStatus(target)))],
    when: "Always",
    condition: "row.qty",
    comparison: ">",
    expected: "0",
    failure: "Continue",
    retries: 0,
    capture:
      target.id === "create"
        ? "orderId"
        : target.id === "submit"
          ? "jobId"
          : "",
    field: "id",
    lifetime: "Iteration",
    hooks: true,
    inputs: inputs.map((key) => ({
      key,
      from: key === "orderId" || key === "jobId" ? key : "row." + key,
      value: "",
    })),
  };
}
export function profile(preset: string) {
  const fixed = ["Fixed iterations", "Benchmark"].includes(preset);
  const target = ["Target throughput", "Load"].includes(preset);
  return {
    preset,
    mode: fixed
      ? "Fixed iterations"
      : target
        ? "Target throughput"
        : "Fixed duration",
    iterations: preset === "Benchmark" ? 100 : 3000,
    duration: preset === "Soak" ? 3600 : 300,
    automatic: preset === "Fixed iterations",
    clients: preset === "Benchmark" ? 1 : 20,
    limited: target || preset === "Fixed iterations",
    rate: target ? 50 : 200,
    unit: "Requests/s",
    delay: 0,
    cutoff: 0,
    shape:
      preset === "Stress ramp"
        ? "Ramp"
        : preset === "Scalability"
          ? "Steps"
          : ["Spike", "Capacity"].includes(preset)
            ? preset
            : "Constant",
    initial: 2,
    stages: 5,
    p95: 500,
    error: 1,
  };
}
export type Profile = ReturnType<typeof profile>;
export function generator(key: string, kind: string) {
  return { key, kind, values: "A-102, B-410, C-200", min: 1, max: 25 };
}
export function makeTest(
  id: number,
  family: Family,
  variant: string,
  name: string,
  source?: Source,
) {
  const suite = family === "Test suite";
  const workflow = family === "Workflow";
  const load = family === "Performance";
  const asyncJob = ["Poll until complete", "Asynchronous job"].includes(
    variant,
  );
  const conditional = variant === "Conditional workflow";
  const retry = ["Recovery", "Retry on failure"].includes(variant);
  const regression = family === "Regression";
  const expected = variant === "Negative" ? 422 : source?.status;
  const list = suite
    ? []
    : source
      ? source.targets
      : asyncJob
        ? [submit, poll]
        : variant === "Collection regression" ||
            variant === "Collection in order"
          ? [...lifecycle, products, health]
          : workflow
            ? lifecycle
            : regression || variant === "JSON Schema" || variant === "OpenAPI"
              ? [read]
              : variant === "XSD" || variant === "WSDL"
                ? [shipment]
                : family === "Contract"
                  ? [create, read]
                  : variant === "Idempotency" ||
                      variant === "Concurrent updates"
                    ? [create, create]
                    : variant === "Single request" || retry
                      ? [health]
                      : load && variant !== "Fixed iterations"
                        ? [products]
                        : [create];
  const input =
    conditional || variant === "Dataset"
      ? "Dataset"
      : variant === "Random inputs" || variant === "Fixed iterations"
        ? "Random data"
        : variant === "Boundary values"
          ? "Boundary values"
          : variant === "Authorization matrix"
            ? "Roles"
            : "Fixed values";
  const steps = list.map((t, i) => {
    const step = newStep(t);
    if (expected !== undefined)
      step.checks = [newCheck("HTTP status", String(expected))];
    else if (
      input === "Roles" ||
      (t.id === "create" && input !== "Fixed values")
    )
      step.checks = [newCheck("HTTP status", "row.status")];
    if (conditional) {
      if (i === 0) step.failure = "End iteration";
      else
        step.when =
          t.id === "cancel" ? "Cleanup if orderId exists" : "If orderId exists";
      if (t.id === "read")
        step.checks.push(newCheck("Saved example", "Accepted order"));
    }
    if (asyncJob && t.id === "poll")
      step.checks.push(newCheck("JSON field", "complete", "state"));
    if (retry) step.retries = 2;
    return step;
  });
  return {
    id,
    name,
    family,
    variant,
    steps,
    input,
    dataset: "Order cases",
    seed: 7301,
    quantity: variant === "Negative" ? 0 : 2,
    sku: "A-102",
    bounds: "-1, 0, 1, 999, 1000, 1001",
    role: "All roles",
    repeat: 1,
    iterations: 10,
    generators: [
      generator("sku", "Pick from list"),
      generator("qty", "Integer"),
    ],
    performance: load || variant === "Concurrent updates",
    profile: profile(
      load
        ? variant
        : variant === "Concurrent updates"
          ? "Concurrent clients"
          : "Fixed iterations",
    ),
    host: variant === "Database verification" ? "Desktop" : "Server",
    environment: "Staging",
    credentials: "My saved credentials",
    renewal: "Use saved policy",
    scenario: retry
      ? "Timeout"
      : conditional || regression || variant === "Concurrent updates"
        ? "Regression"
        : "Clean",
    limit: 2000,
    timeout: 60,
    reference: source?.example ?? "Accepted order",
    baseline: "#146",
    ignore: "id, createdAt",
    tolerance: 0,
    ordered: true,
    referenceEnv: "Development",
    version: "v2",
    referenceVersion: "v1",
    model:
      variant === "XSD" || variant === "WSDL"
        ? "Shipment envelope"
        : "Order response",
    poll: 1000,
    attempts: 5,
    members: suite ? (variant === "Multiple suites" ? [8, 10] : [1, 0, 2]) : [],
    stop: false,
  };
}
export type Test = ReturnType<typeof makeTest>;
export function fixtures() {
  const rows: [Family, string, string][] = [
    ["Workflow", "Conditional workflow", "Order lifecycle"],
    ["Request", "Single request", "Service health"],
    ["Regression", "Saved example", "Order regression"],
    ["Contract", "JSON Schema", "Order schema"],
    ["Performance", "Fixed iterations", "Random orders"],
    ["Performance", "Fixed duration", "Catalog load"],
    ["Reliability", "Poll until complete", "Job completion"],
    ["Request", "Authorization matrix", "Order permissions"],
    ["Test suite", "Selected tests", "Commerce smoke"],
    ["Request", "Boundary values", "Quantity bounds"],
    ["Test suite", "Selected tests", "Order checks"],
  ];
  return rows.map(([f, v, n], i) => ({
    ...makeTest(i, f, v, n),
    ...(i === 10 ? { members: [3, 7, 9] } : {}),
  }));
}
export function grouped(t: Test, tests: Test[]): Test[] {
  return t.family === "Test suite"
    ? t.members.flatMap((id) => {
        const child = tests.find((other) => other.id === id);
        return child ? [child, ...grouped(child, tests)] : [];
      })
    : [];
}
export function summary(p: Profile) {
  const total =
    p.mode === "Fixed iterations"
      ? p.iterations.toLocaleString("en-US") + " iterations"
      : p.duration % 60 === 0
        ? String(p.duration / 60) + " min"
        : String(p.duration) + " s";
  return [
    total,
    p.automatic ? "Automatic clients" : String(p.clients) + " clients",
    p.limited
      ? (p.mode === "Target throughput" ? "Target " : "Max ") +
        String(p.rate) +
        " " +
        p.unit.toLowerCase()
      : "No rate cap",
  ].join(" · ");
}
