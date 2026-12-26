import { pack } from "./vault.js";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { PoolClient } from "pg";
import { detail, Problem, uuid, validate } from "./library.js";
import type { Result } from "../../../common/api/rest.js";
import type { Change, PhaseInput } from "../../../common/api/scripts.js";

export async function commitVariables(
  db: PoolClient,
  w: string,
  changes: Change[],
  master?: Buffer,
  automated = false,
) {
  if (
    !Array.isArray(changes) ||
    !changes.length ||
    changes.length > 2000 ||
    changes.some(
      (c) =>
        Object.is(c, null) ||
        typeof c !== "object" ||
        typeof c.id !== "string" ||
        !("after" in c) ||
        !("before" in c),
    )
  )
    throw new Problem("Invalid variable changes.");
  for (const id of new Set(changes.map((c) => c.id))) {
    if (!uuid.test(id)) throw new Problem("Invalid variable owner.");
    const item = await detail(db, w, id, master);
    if (item.kind === "request") throw new Problem("Invalid variable scope.");
    let changed = false;
    const rows = item.settings.variables;
    const protectedRows = new Map(
      rows.filter((v) => v.secure).map((v) => [v.key, v.secureId]),
    );
    for (const c of changes.filter((c) => c.id === id)) {
      if (
        typeof c.key !== "string" ||
        (c.after !== null && c.after.key !== c.key)
      )
        throw new Problem("Invalid variable.");
      const index = rows.findIndex((f) => f.key === c.key);
      const now = rows[index] ?? null;
      if (isDeepStrictEqual(now, c.after)) continue;
      if (automated && protectedRows.has(c.key))
        throw new Problem("Use the secure variable tools.");
      if (!isDeepStrictEqual(now, c.before))
        throw new Problem(
          "Variable changed in " +
            item.name +
            ": " +
            c.key +
            ". No script changes saved.",
          409,
        );
      if (c.after === null) rows.splice(index, 1);
      else if (index < 0) rows.push(c.after);
      else rows[index] = c.after;
      changed = true;
    }
    if (changed) {
      validate(item);
      for (const row of rows) {
        const secureId = protectedRows.get(row.key);
        if (secureId) {
          row.secure = true;
          row.secureId = secureId;
          delete row.raw;
        } else if (row.secure || "sealed" in row)
          throw new Problem("Invalid variable.");
      }
      item.settings.variables = pack(rows, w, id, master);
      await db.query(
        "UPDATE rest_items SET settings=$3,revision=revision+1 WHERE workspace_id=$1 AND id=$2",
        [w, id, item.settings],
      );
    }
  }
}

interface Job {
  // undefined until reserved, null during a transfer or after a transport error.
  response?: Result | null;
  retried?: boolean;
  worker: ChildProcessWithoutNullStreams;
  busy: boolean;
  timer: NodeJS.Timeout;
}
const limit = 16 * 1024 * 1024;
export function scriptWorkers() {
  const jobs = new Map<string, Job>();
  function stop(key: string) {
    const job = jobs.get(key);
    if (!job) return;
    jobs.delete(key);
    clearTimeout(job.timer);
    job.worker.kill("SIGKILL");
  }
  function clear(session = "") {
    for (const key of jobs.keys()) if (key.startsWith(session)) stop(key);
  }
  function reserve(session: string, w: string, id: string) {
    const key = session + ":" + w + ":" + id;
    const job = jobs.get(key);
    if (!job || job.busy || job.response !== undefined)
      throw new Problem("Script execution expired or already used.", 409);
    job.response = null;
    // Bind to the actual worker, even if cancellation frees this ID.
    return (response: Result) => {
      if (jobs.get(key) === job) job.response = response;
    };
  }
  async function phase(
    session: string,
    w: string,
    input: PhaseInput | null,
    signal: AbortSignal,
  ) {
    if (!input || !uuid.test(input.id)) throw new Problem("Invalid execution.");
    const key = session + ":" + w + ":" + input.id;
    if (!input.start && !input.end) {
      stop(key);
      return {};
    }
    if (
      !Number.isInteger(input.seconds) ||
      input.seconds < 1 ||
      input.seconds > 60
    )
      throw new Problem("Invalid script timeout.");
    if (input.start) {
      if (
        jobs.has(key) ||
        jobs.size >= 16 ||
        [...jobs.keys()].filter((k) => k.startsWith(session + ":")).length >= 6
      )
        throw new Problem("Too many concurrent scripts.", 429);
      const worker = spawn(
        resolve("common/engine/target/release/tgam-script"),
        [],
        { env: {} },
      );
      const ended = () => {
        if (jobs.get(key)?.worker === worker) stop(key);
      };
      worker.stdin.on("error", ended);
      worker.on("error", ended);
      worker.once("exit", ended);
      jobs.set(key, {
        worker,
        busy: false,
        timer: setTimeout(() => {
          stop(key);
        }, 600000),
      });
    }
    const job = jobs.get(key);
    if (!job || job.busy)
      throw new Problem("Script execution expired or busy.", 409);
    if (input.end && !input.end.error && !job.response)
      throw new Problem("Script response unavailable.", 409);
    job.busy = true;
    const child = job.worker;
    try {
      const output = await new Promise<unknown>((resolve, reject) => {
        let data = "",
          size = 0;
        const abort = () => {
          finish("Script cancelled.");
        };
        const close = () => {
          finish("Script worker stopped.");
        };
        const timer = setTimeout(() => {
          finish("Script timed out.");
        }, input.seconds * 1000);
        function finish(message?: string) {
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
          child.off("close", close);
          child.stdout.off("data", read);
          if (message) {
            reject(new Problem(message));
            return;
          }
          try {
            resolve(JSON.parse(data));
          } catch {
            reject(new Problem("Invalid script result."));
          }
        }
        function read(chunk: string) {
          size += Buffer.byteLength(chunk);
          if (size > limit) {
            finish("Script output exceeds limit.");
            return;
          }
          data += chunk;
          if (chunk.endsWith("\n")) finish();
        }
        child.once("close", close);
        child.stdout.setEncoding("utf8").on("data", read);
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) {
          abort();
          return;
        }
        child.stdin.write(
          JSON.stringify(
            input.start
              ? { ...input.start, location: "server" }
              : {
                  response: job.response ?? null,
                  error: job.response ? null : input.end?.error,
                },
          ) + "\n",
        );
      });
      if (!output || typeof output !== "object" || "failure" in output) {
        stop(key);
      } else if (input.end) {
        if ("retry" in output && output.retry === true && !job.retried) {
          job.retried = true;
          delete job.response;
        } else stop(key);
      }
      return output;
    } catch (error) {
      if (jobs.get(key) === job) stop(key);
      throw error;
    } finally {
      job.busy = false;
    }
  }
  return {
    clear,
    phase,
    reserve,
    touch(session: string, w: string, id: string) {
      jobs.get(session + ":" + w + ":" + id)?.timer.refresh();
    },
  };
}
