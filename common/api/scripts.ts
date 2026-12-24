import type {
  Authorization,
  Definition,
  Entry,
  Field,
  Hook,
  Item,
  Phase,
  Result,
} from "./rest.js";

export function hook(item: Entry | Item, phase: Phase): Hook {
  return (
    item.settings.scripts?.[phase] ?? {
      code: "",
      enabled: true,
      inheritance: {},
    }
  );
}

export function scriptChain(chain: (Item | Entry)[], phase: Phase) {
  return chain
    .map((item, i) => {
      const source = hook(item, phase);
      let allowed = true;
      for (const child of chain.slice(i + 1))
        allowed = hook(child, phase).inheritance[item.id] ?? allowed;
      return {
        id: item.id,
        name: item.name || "Untitled",
        ...source,
        allowed,
        active: allowed && source.enabled,
      };
    })
    .filter((s) => s.code.trim());
}

export type Rows = [string, unknown][];
export interface Change {
  id: string;
  key: string;
  before: Field | null;
  after: Field | null;
}
export interface Program {
  uuids?: string[];
  timezoneOffset?: number;
  files?: Record<string, { available: boolean; size: number }>;
  id: string;
  location: "desktop" | "server";
  environment: Entry | null;
  parents: Entry[];
  item: Item;
  timeout: number;
  verify: boolean;
  personal: string[];
  oauth: { name: string; id: string }[];
  session: Rows;
}
export interface TransferFailure {
  type: string;
  code: string;
  message: string;
  elapsed: number;
}
export interface End {
  response: Result | null;
  error: TransferFailure | null;
}
export interface PhaseInput {
  id: string;
  seconds: number;
  start?: Program;
  end?: Pick<End, "error">;
}
export interface EventLine {
  kind: "log" | "warn" | "error" | "pass" | "fail" | "done";
  message: string;
  source: string;
  phase: Phase;
}
export interface RequestVerdict {
  status: "success" | "failure";
  reason: string;
}
export interface Outcome {
  verdict?: RequestVerdict;
  retry?: boolean;
  failure?: string;
  events: EventLine[];
  changes: Change[];
  session: Rows;
  request: Definition;
  headers: Field[];
  auth: Authorization;
  shared: Field[];
  temporary: Field[];
  literal: boolean;
  timeout: number;
  verify: boolean;
}
export interface Report {
  changedVariables?: { id: string; key: string }[];
  verdict?: RequestVerdict;
  firstAttempt?: { status: string; elapsed: number; reason: string };
  events: EventLine[];
  pre?: number;
  post?: number;
  http?: number;
  total?: number;
  verify?: boolean;
  phase: string;
}

// Compare only touched keys. A concurrent identical write is idempotent.
export function mergeSession(
  original: Rows,
  staged: Rows,
  current: Rows,
): Rows {
  const next = new Map(current),
    start = new Map(original),
    end = new Map(staged);
  for (const key of new Set([...start.keys(), ...end.keys()])) {
    const a = JSON.stringify(start.get(key)),
      b = JSON.stringify(end.get(key)),
      now = JSON.stringify(next.get(key));
    if (a === b || now === b) continue;
    if (a !== now) throw new Error("Session variable changed: " + key);
    if (end.has(key)) next.set(key, end.get(key));
    else next.delete(key);
  }
  return [...next];
}
