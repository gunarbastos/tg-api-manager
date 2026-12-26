import { equal } from "./interchange.js";

type Key = string | number;
type Path = string | Key[];
type Select = (node: unknown) => unknown[];
type Test = (node: unknown) => boolean;
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function get(input: unknown, path: Path, fallback?: unknown) {
  let node = input;
  for (const key of typeof path === "string" ? path.split(".") : path) {
    if (!object(node) || !Object.hasOwn(node, key)) return fallback;
    node = node[key];
  }
  return node;
}

function merge(...values: unknown[]): unknown {
  let result: unknown = {};
  for (const value of values) {
    if (Array.isArray(value)) result = value.map((v: unknown) => merge(v));
    else if (object(value)) {
      const base: Record<string, unknown> =
        object(result) && !Array.isArray(result) ? result : {};
      for (const [key, item] of Object.entries(value)) {
        const before = Object.hasOwn(base, key) ? base[key] : undefined;
        Object.defineProperty(base, key, {
          value: merge(before, item),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      result = base;
    } else result = value;
  }
  return result;
}

function groupBy(
  rows: unknown[],
  by: Path | ((row: unknown, index: number) => Key),
) {
  const groups = new Map<string, unknown[]>();
  rows.forEach((row, index) => {
    const key = String(
      typeof by === "function" ? by(row, index) : get(row, by),
    );
    const entries = groups.get(key) ?? [];
    entries.push(row);
    groups.set(key, entries);
  });
  return Object.fromEntries(groups);
}

function children(node: unknown): unknown[] {
  return object(node) ? Object.values(node) : [];
}
function member(key: string): Select {
  return (node) =>
    object(node) && !Array.isArray(node) && Object.hasOwn(node, key)
      ? [node[key]]
      : [];
}
function descend(select: Select): Select {
  return (node) => {
    const pending: unknown[] = [node],
      output: unknown[] = [];
    while (pending.length) {
      const next = pending.pop();
      if (!object(next)) continue;
      for (const item of select(next)) output.push(item);
      for (const child of children(next).reverse())
        if (object(child)) pending.push(child);
    }
    return output;
  };
}
function slice(
  start: number | undefined,
  stop: number | undefined,
  step: number,
): Select {
  return (node) => {
    if (!Array.isArray(node) || step === 0) return [];
    const result: unknown[] = [];
    const low = step > 0 ? 0 : -1,
      high = node.length + low;
    const index = (i: number) =>
      Math.min(high, Math.max(low, i < 0 ? node.length + i : i));
    const end = stop === undefined ? (step > 0 ? high : low) : index(stop);
    for (
      let i = start === undefined ? (step > 0 ? low : high) : index(start);
      step > 0 ? i < end : i > end;
      i += step
    )
      result.push(node[i]);
    return result;
  };
}

// Parse selectors and predicates as data. A path never becomes JavaScript.
function query(input: unknown, path: string) {
  const root = JSON.parse(JSON.stringify(input)) as unknown;
  let pos = 0;
  function invalid(): never {
    throw Error("Invalid or unsupported JSONPath at offset " + String(pos));
  }
  function space() {
    while (/\s/.test(path.charAt(pos))) pos++;
  }
  function take(s: string) {
    space();
    if (!path.startsWith(s, pos)) return false;
    pos += s.length;
    return true;
  }
  function expect(token: string) {
    if (!take(token)) invalid();
  }
  function read(pattern: RegExp) {
    space();
    const value = pattern.exec(path.slice(pos))?.[0];
    if (value) pos += value.length;
    return value;
  }
  function stringToken() {
    space();
    const quote = path.charAt(pos);
    if (quote !== "'" && quote !== '"') return;
    pos++;
    let token = '"';
    while (pos < path.length) {
      const c = path.charAt(pos++);
      if (c === quote) return JSON.parse(token + '"') as string;
      if (c === "\\") {
        const next = path.charAt(pos++);
        token += next === "'" && quote === "'" ? "'" : "\\" + next;
      } else token += c === '"' ? '\\"' : c;
    }
    return invalid();
  }
  function integer() {
    const value = read(/^-?(?:0|[1-9]\d*)/);
    if (!value) return;
    if (!Number.isSafeInteger(Number(value))) invalid();
    return Number(value);
  }
  function selector(): Select {
    if (take("*")) return children;
    if (take("?")) {
      const test = or();
      return (node) => children(node).filter(test);
    }
    const key = stringToken();
    if (key !== undefined) return member(key);
    const start = integer();
    if (take(":")) {
      const end = integer(),
        step = take(":") ? integer() : undefined;
      return slice(start, end, step ?? 1);
    }
    if (start === undefined) return invalid();
    return (node) =>
      Array.isArray(node) && start >= -node.length && start < node.length
        ? [node.at(start) as unknown]
        : [];
  }
  function steps(): Select {
    const segments: Select[] = [];
    for (;;) {
      const recursive = take("..");
      let pick: Select;
      if (take("[")) {
        const selectors = [selector()];
        while (take(",")) selectors.push(selector());
        expect("]");
        pick = (node) => selectors.flatMap((select) => select(node));
      } else if (recursive || take(".")) {
        pick = take("*")
          ? children
          : member(read(/^[\p{L}_][\p{L}\p{M}\d_]*/u) ?? invalid());
      } else break;
      segments.push(recursive ? descend(pick) : pick);
    }
    return (node) =>
      segments.reduce<unknown[]>((list, step) => list.flatMap(step), [node]);
  }
  function operand(): Select {
    if (take("@")) return steps();
    if (take("$")) {
      const select = steps();
      return () => select(root);
    }
    const text = stringToken();
    if (text !== undefined) return () => [text];
    const value = JSON.parse(
      read(
        /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/,
      ) ?? invalid(),
    ) as unknown;
    return () => [value];
  }
  function atom(): Test {
    if (take("!")) {
      const test = atom();
      return (node) => !test(node);
    }
    if (take("(")) {
      const test = or();
      expect(")");
      return test;
    }
    const left = operand();
    const op = read(/^(?:==|!=|>=|<=|<|>)/);
    if (!op) return (node) => left(node).length > 0;
    const right = operand();
    return (node) => {
      const a = left(node),
        b = right(node);
      if (a.length > 1 || b.length > 1) invalid();
      const x = a[0],
        y = b[0];
      const same = equal(x, y);
      if (op === "==" || op === "!=") return op === "==" ? same : !same;
      if (same) return op === "<=" || op === ">=";
      if (
        (typeof x === "number" && typeof y === "number") ||
        (typeof x === "string" && typeof y === "string")
      )
        return op.startsWith("<") ? x < y : x > y;
      return false;
    };
  }
  function and(): Test {
    const terms = [atom()];
    while (take("&&")) terms.push(atom());
    return (node) => terms.every((test) => test(node));
  }
  function or(): Test {
    const terms = [and()];
    while (take("||")) terms.push(and());
    return (node) => terms.some((test) => test(node));
  }
  expect("$");
  const select = steps();
  space();
  if (pos !== path.length) invalid();
  return select(root);
}

export const data = { get, merge, groupBy, query };
