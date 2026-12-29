import type {
  Authorization,
  Definition,
  Entry,
  Field,
  Hook,
  Item,
  Phase,
  Result,
  ResponseIdentity,
  ScriptLibrary,
  ScriptDataset,
} from "./rest.js";

function validName(name: unknown, names: Set<string>): name is string {
  return (
    typeof name === "string" &&
    name.length > 0 &&
    name.trim() === name &&
    name.length <= 150 &&
    !names.has(name) &&
    !/\p{Cc}/u.test(name) &&
    name.isWellFormed()
  );
}
export function validDatasets(
  kind: string,
  input: unknown,
): input is ScriptDataset[] | undefined {
  if (input === undefined) return true;
  if (
    !["workspace", "collection", "folder"].includes(kind) ||
    !Array.isArray(input)
  )
    return false;
  const names = new Set<string>();
  for (const row of input as unknown[]) {
    if (!row || typeof row !== "object" || !("name" in row) || !("json" in row))
      return false;
    const { name, json } = row;
    if (
      !validName(name, names) ||
      typeof json !== "string" ||
      json.length > 1048576 ||
      !json.isWellFormed()
    )
      return false;
    try {
      if (!Array.isArray(JSON.parse(json))) return false;
    } catch {
      return false;
    }
    names.add(name);
  }
  return true;
}
export function validLibraries(
  kind: string,
  libraries: unknown,
): libraries is ScriptLibrary[] | undefined {
  if (libraries === undefined) return true;
  if (
    !["workspace", "collection", "folder"].includes(kind) ||
    !Array.isArray(libraries)
  )
    return false;
  const names = new Set<string>();
  for (const row of libraries as unknown[]) {
    if (!row || typeof row !== "object" || !("name" in row) || !("code" in row))
      return false;
    const { name, code } = row;
    if (
      !validName(name, names) ||
      typeof code !== "string" ||
      code.length > 131072 ||
      code.includes("\0") ||
      !code.isWellFormed()
    )
      return false;
    names.add(name);
  }
  return true;
}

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
        ...source,
        id: item.id,
        name: item.name || "Untitled",
        kind: item.kind,
        index: i,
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
  retries?: number;
  detailed?: boolean;
  live?: boolean;
  memory?: number;
  concurrency?: number;
  parentId?: string;
  iteration?: { index: number; count: number; row: unknown };
  packages?: Record<string, string>;
  timezoneOffset?: number;
  files?: Record<
    string,
    {
      available: boolean;
      size: number;
      readable?: boolean;
      name?: string;
      modified?: string;
      mime?: string;
    }
  >;
  localBindings?: {
    connections?: import("./connections.js").Profile[];
    files: Record<string, string>;
    environment: string | null;
    request: string;
  };
  id: string;
  location: "desktop" | "server";
  environment: Entry | null;
  parents: Entry[];
  item: Item;
  timeout: number;
  verify: boolean;
  personal: string[];
  overrides?: Pick<
    import("./script-personal.js").PersonalChange,
    "key" | "revision" | "environment"
  >[];
  privateKeys?: string[];
  selectedEnvironment?: string | null;
  stagedOverrides?: import("./script-personal.js").PersonalChange[];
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
export interface HostCall {
  op: string;
  payload: unknown;
}
export interface Suspension {
  token: string;
  call: HostCall;
}
export interface PhaseInput {
  resume?: { token: string; result: { value?: unknown; error?: string } };
  id: string;
  seconds: number;
  start?: Program;
  end?: Pick<End, "error">;
}
export interface EventLine {
  result?: import("./script-results.js").ScriptResult;
  attempt?: number;
  kind:
    "log" | "warn" | "error" | "pass" | "fail" | "skipped" | "done" | "result";
  message: string;
  source: string;
  sourceId?: string | null;
  phase: Phase;
}
export interface RequestVerdict {
  status: "success" | "failure";
  reason: string;
}
export interface RequestSkip {
  reason: string;
  rollback: boolean;
}
export interface Outcome {
  decompress?: boolean;
  personalChanges?: import("./script-personal.js").PersonalChange[];
  attachments?: Record<string, import("./script-local.js").InlineAttachment>;
  routing?: { proxy?: string; certificate?: string };
  skipped?: RequestSkip;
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
// Both the masked UI and the isolated worker derive these from the same
// Send UUID. No request details need to be copied between the two.
export function responseIds(
  sendId: string,
  requestId: string,
  attempt: number,
  result: Result,
): ResponseIdentity[] {
  const statuses =
    result.transfers?.map((row) => row.status) ??
    result.redirectStatuses ??
    result.trace?.map((row) => row.status);
  return (statuses?.length ? statuses : [result.status]).map(
    (status, redirect) => ({
      id: [sendId, attempt, redirect].join("."),
      sendId,
      requestId: requestId || null,
      attempt,
      redirect,
      status,
    }),
  );
}
export interface Report {
  responses?: ResponseIdentity[];
  skipped?: RequestSkip;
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
