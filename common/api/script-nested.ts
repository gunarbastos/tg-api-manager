import { emptyPayload } from "./payload.js";
import type { PersonalChange } from "./script-personal.js";
import { editUrl } from "./prepare.js";
import {
  field,
  newItem,
  type Definition,
  type Field,
  type Authorization,
  type Item,
  type Result,
} from "./rest.js";
import type { Program, Rows, Change } from "./scripts.js";

type Options = {
  timeout?: number;
  verifyTLS?: boolean;
  scripts?: boolean;
  iteration?: Program["iteration"];
};
interface Inline extends Options {
  url: string;
  method?: Definition["method"];
  headers?: Field[] | Record<string, string>;
  params?: Field[] | Record<string, string>;
  body?: unknown;
  payload?: Definition["payload"];
  soap?: Definition["soap"];
  decompress?: boolean;
  mode?: Definition["mode"];
  auth?: Authorization;
}
export interface Detached extends Definition, Options {
  headers: Field[];
  auth: Authorization;
  description: string;
}
export interface Nested {
  saved?: string;
  item?: Item;
  options: Options;
}
export interface NestedBatch {
  personalChanges?: PersonalChange[];
  requests: Nested[];
  session: Rows;
  changes: Change[];
}
export interface NestedResult {
  personalChanges?: PersonalChange[];
  error?: string;
  response?: Result;
  session?: Rows;
  changes?: Change[];
}
function rows(value: Inline["headers"]) {
  return Array.isArray(value)
    ? value
    : Object.entries(value ?? {}).map(([k, v]) => field(k, v));
}
export function nestedRequests<T>(
  p: Program,
  exchange: (op: string, payload: unknown) => unknown,
  read: () => {
    personalChanges?: PersonalChange[];
    session: Rows;
    changes: Change[];
  },
  apply: (
    changes: Change[],
    before: Rows,
    session: Rows,
    overrides?: PersonalChange[],
    initial?: PersonalChange[],
  ) => void,
  wrap: (result: Result) => T,
) {
  const queue: {
    task: Nested;
    resolve: (value: T) => void;
    reject: (error: Error) => void;
  }[] = [];
  function send(target: string | Inline | Detached, opts: Options = {}) {
    let task: Nested;
    if (typeof target === "string" && !/^https?:\/\//i.test(target)) {
      if (!target.trim()) throw Error("Expected a saved request name or ID");
      task = { saved: target, options: opts };
    } else {
      const src = typeof target === "string" ? { url: target } : target;
      const item = newItem("request", p.item.parent, "Script request");
      item.settings.auth = src.auth ?? {
        mode: "No Auth",
        value: "",
        key: "",
        query: false,
      };
      item.settings.headers = rows(src.headers);
      if ("decompress" in src) item.settings.decompress = src.decompress;
      if ("url" in src) {
        item.request = editUrl(item.request, src.url);
        item.request.method = src.method ?? "GET";
        if (src.soap) item.request.soap = src.soap;
        item.request.params.push(...rows(src.params));
        if (src.payload) {
          item.request.mode = src.mode ?? "Multipart";
          item.request.payload = src.payload;
        } else if (src.body instanceof Uint8Array) {
          item.request.mode = "Binary";
          item.request.payload = {
            ...emptyPayload(),
            source: "Hex",
            hex: Array.from(src.body, (b) =>
              b.toString(16).padStart(2, "0"),
            ).join(""),
          };
        } else if (src.body !== undefined) {
          item.request.mode =
            src.mode ?? (typeof src.body === "string" ? "Text" : "JSON");
          if (item.request.mode === "Form")
            item.request.form = rows(src.body as Inline["params"]);
          else
            item.request.body =
              typeof src.body === "string"
                ? src.body
                : JSON.stringify(src.body);
        }
      } else {
        const {
          method,
          base,
          fragment,
          params,
          mode,
          body,
          form,
          paths,
          payload,
          soap,
          stripComments,
        } = src;
        item.request = {
          method,
          base,
          fragment,
          params,
          mode,
          body,
          form,
          ...(paths ? { paths } : {}),
          ...(payload ? { payload } : {}),
          ...(soap ? { soap } : {}),
          ...(stripComments ? { stripComments } : {}),
        };
        item.description = src.description;
      }
      const options: Options = { ...opts, scripts: false };
      if (src.verifyTLS !== undefined) options.verifyTLS = src.verifyTLS;
      if (src.timeout !== undefined) options.timeout = src.timeout;
      task = { item, options };
    }
    const copy = JSON.parse(JSON.stringify(task)) as Nested;
    return new Promise<T>((resolve, reject) => {
      queue.push({ task: copy, resolve, reject });
    });
  }
  function flush() {
    if (!queue.length) return false;
    const jobs = queue.splice(0, Math.max(1, Math.min(6, p.concurrency ?? 3)));
    const { session, changes, personalChanges } = read();
    const results = exchange("requests", {
      requests: jobs.map((j) => j.task),
      session,
      changes,
      personalChanges,
    }) as NestedResult[];
    jobs.forEach(({ resolve, reject }, i) => {
      const result = results[i];
      if (!result?.response) {
        reject(Error(result?.error ?? "Missing nested response"));
        return;
      }
      apply(
        result.changes ?? [],
        session,
        result.session ?? session,
        result.personalChanges,
        personalChanges,
      );
      resolve(wrap(result.response));
    });
    return true;
  }
  return { send, flush };
}
