// Results cross the worker boundary as data. Validate on both sides before
// using user-provided dimensions to construct an interactive view.
export type Column = string | { key: string; label: string };
export type Row = unknown[] | Record<string, unknown>;
export interface Chart {
  type: "line" | "bar" | "scatter" | "pie";
  labels: (string | number)[];
  series: { name: string; values: (number | null)[] }[];
  unit?: string;
}
export type ScriptResult =
  | { type: "text"; value: string }
  | { type: "json"; value: unknown }
  | { type: "table"; rows: Row[]; columns: Column[] }
  | { type: "chart"; chart: Chart }
  | { type: "visualize"; template: string; data: unknown };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function table(rows: Row[], columns?: Column[]): ScriptResult {
  if (columns === undefined) {
    if (!Array.isArray(rows) || !rows.every(record))
      throw Error("Supply columns for positional rows");
    columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  }
  return { type: "table", rows, columns };
}

export function validResult(input: unknown): input is ScriptResult {
  if (!record(input)) return false;
  if (input.type === "text") return typeof input.value === "string";
  if (input.type === "json") return "value" in input;
  if (input.type === "visualize")
    return typeof input.template === "string" && "data" in input;
  if (input.type === "table") {
    const { rows, columns } = input;
    return (
      Array.isArray(rows) &&
      Array.isArray(columns) &&
      columns.length <= 128 &&
      rows.length * columns.length <= 50000 &&
      columns.every(
        (c: unknown) =>
          typeof c === "string" ||
          (record(c) &&
            typeof c.key === "string" &&
            typeof c.label === "string"),
      ) &&
      rows.every(
        (r: unknown) =>
          record(r) || (Array.isArray(r) && r.length === columns.length),
      )
    );
  }
  if (input.type !== "chart" || !record(input.chart)) return false;
  const { type, labels, series, unit } = input.chart;
  if (
    !(
      type === "bar" ||
      type === "line" ||
      type === "scatter" ||
      type === "pie"
    ) ||
    (unit !== undefined && typeof unit !== "string") ||
    !Array.isArray(labels) ||
    !labels.length ||
    !labels.every(
      (x: unknown) =>
        Number.isFinite(x) || (type !== "scatter" && typeof x === "string"),
    ) ||
    !Array.isArray(series) ||
    !series.length ||
    series.length > 16 ||
    series.length * labels.length > 4096 ||
    (type === "pie" && (series.length !== 1 || labels.length > 100))
  )
    return false;
  return series.every(
    (s: unknown) =>
      record(s) &&
      typeof s.name === "string" &&
      Array.isArray(s.values) &&
      s.values.length === labels.length &&
      s.values.every(
        (n: unknown) =>
          n === null ||
          (typeof n === "number" &&
            Number.isFinite(n) &&
            (type !== "pie" || n >= 0)),
      ),
  );
}
