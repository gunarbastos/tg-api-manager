import { xmlJob } from "./soap-message.js";
import { cryptoOperation } from "./script-crypto.js";
import { codec } from "./script-codec.js";
import { nextTick } from "./script-clock.js";
import { pack, prepareVariables } from "./vault.js";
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
    const previous = {
      settings: { ...item.settings, variables: rows.slice() },
    };
    const protectedRows = new Map(
      rows.filter((v) => v.secure).map((v) => [v.key, v]),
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
      if (automated && (protectedRows.has(c.key) || c.after?.secure))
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
        const original = protectedRows.get(row.key);
        if (original?.secureId) {
          row.secure = true;
          row.secureId = original.secureId;
          delete row.familiar;
          delete row.destinationList;
          if (original.familiar) row.familiar = original.familiar;
          if (original.destinationList)
            row.destinationList = original.destinationList;
          delete row.raw;
        } else if (row.secureId !== undefined || "sealed" in row)
          throw new Problem("Invalid variable.");
      }
      // Use the editor's conversion path to allocate fresh identities and
      // invalidate undo data that may contain the old plaintext.
      await prepareVariables(db, w, master, item, previous);
      item.settings.variables = pack(rows, w, id, master);
      await db.query(
        "UPDATE rest_items SET settings=$3,revision=revision+1 WHERE workspace_id=$1 AND id=$2",
        [w, id, item.settings],
      );
    }
  }
}

type Reader = (offset: number, length: number) => Promise<string>;
interface Job {
  streams?: unknown[];
  read?: Reader;
  pending?: { token: string; pre: boolean; deadline: number };
  // undefined until reserved, null during a transfer or after a transport error.
  response?: Result | null;
  retries: number;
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
    if (!job || job.busy || job.pending || job.response !== undefined)
      throw new Problem("Script execution expired or already used.", 409);
    job.response = null;
    // Bind to the actual worker, even if cancellation frees this ID.
    const capture = (response: Result, read?: Reader) => {
      if (jobs.get(key) === job) {
        job.response = response;
        if (read) job.read = read;
      }
    };
    let pending = Promise.resolve();
    const stream = job.streams?.length
      ? (direction: string, chunk: Buffer, signal: AbortSignal) => {
          if (!job.streams?.includes(direction)) return Promise.resolve();
          pending = pending.then(async () => {
            for (let offset = 0; offset < chunk.length; offset += 65536) {
              if (jobs.get(key) !== job || job.response !== null)
                throw new Problem("Script stream expired.");
              const data = chunk
                .subarray(offset, offset + 65536)
                .toString("base64");
              const reply = (await phase(
                session,
                w,
                { id, seconds: 60 },
                signal,
                { stream: direction, data },
              )) as { failure?: string };
              if (reply.failure) throw new Problem(reply.failure);
            }
          });
          return pending;
        }
      : undefined;
    return Object.assign(capture, { stream });
  }
  async function phase(
    session: string,
    w: string,
    input: PhaseInput | null,
    signal: AbortSignal,
    frame?: { stream: string; data: string } | { transmit: string },
  ) {
    if (!input || !uuid.test(input.id)) throw new Problem("Invalid execution.");
    const key = session + ":" + w + ":" + input.id;
    if (!frame && !input.resume && !input.start && !input.end) {
      stop(key);
      return {};
    }
    if (
      !Number.isInteger(input.seconds) ||
      input.seconds < 1 ||
      input.seconds > 3600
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
        retries: Math.max(0, Math.min(20, input.start.retries ?? 1)),
        busy: false,
        timer: setTimeout(() => {
          if (!jobs.get(key)?.busy) stop(key);
        }, 600000),
      });
    }
    const job = jobs.get(key);
    if (!job || job.busy)
      throw new Problem("Script execution expired or busy.", 409);
    if (input.end && !input.end.error && !job.response)
      throw new Problem("Script response unavailable.", 409);
    const pending = job.pending;
    if (pending || input.resume) {
      if (
        !pending ||
        pending.token !== input.resume?.token ||
        input.start ||
        input.end ||
        Object.is(input.resume.result, null) ||
        typeof input.resume.result !== "object"
      )
        throw new Problem("Invalid script continuation.", 409);
      delete job.pending;
    }
    const pre = pending?.pre ?? !!input.start;
    const deadline = pending?.deadline ?? Date.now() + input.seconds * 1000;
    job.busy = true;
    const active = job;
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
        const timer = setTimeout(
          () => {
            finish("Script timed out.");
          },
          Math.max(0, deadline - Date.now()),
        );
        let wait: NodeJS.Timeout | undefined;
        function answerClock() {
          const value = nextTick();
          if (value === null) wait = setTimeout(answerClock, 1);
          else child.stdin.write(String(value) + "\n");
        }
        let finished = false;
        function finish(message?: string, suspension?: unknown) {
          if (finished) return;
          finished = true;
          clearTimeout(wait);
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
          child.off("close", close);
          child.stdout.off("data", read);
          if (message) {
            reject(new Problem(message));
            return;
          }
          try {
            resolve(suspension ?? JSON.parse(data));
          } catch {
            reject(new Problem("Invalid script result."));
          }
        }
        function read(chunk: string) {
          data += chunk;
          if (data === "@tick\n") {
            data = "";
            answerClock();
            return;
          }
          size += Buffer.byteLength(chunk);
          if (size > limit) {
            finish("Script output exceeds limit.");
            return;
          }
          if (!chunk.endsWith("\n")) return;
          if (!data.startsWith("@host ")) {
            finish();
            return;
          }
          try {
            const call = JSON.parse(data.slice(6)) as {
              op: string;
              payload: unknown;
            };
            data = "";
            size = 0;
            if (frame) throw Error("Unexpected host call during transfer");
            if (
              ["requests", "oauth", "personalCrypto", "jar", "events"].includes(
                call.op,
              )
            ) {
              const token = crypto.randomUUID();
              active.pending = { token, pre, deadline };
              finish(undefined, { token, call });
              return;
            }
            void (async () => {
              if (call.op === "range" && active.read && !pre) {
                const range = call.payload as {
                  offset: number;
                  length: number;
                };
                return await active.read(range.offset, range.length);
              }
              if (call.op === "validateSoap") {
                const data = call.payload as {
                  source: string;
                  schemas: string[];
                };
                if (
                  typeof data.source !== "string" ||
                  !Array.isArray(data.schemas) ||
                  !data.schemas.length ||
                  data.schemas.length > 128 ||
                  !data.schemas.every((v) => typeof v === "string") ||
                  data.source.length + data.schemas.join("").length > 4194304
                )
                  throw Error("Invalid SOAP validation input.");
                return await xmlJob("envelope", data.source, ...data.schemas);
              }
              if (call.op === "crypto") return cryptoOperation(call.payload);
              if (call.op === "codec") return codec(call.payload);
              throw Error(
                "Operation unavailable on Server. Local resources require Desktop or the Local Connector.",
              );
            })()
              .then(
                (value) => ({ value }),
                (e: unknown) => ({
                  error:
                    e instanceof Error ? e.message : "Script operation failed.",
                }),
              )
              .then((reply) => {
                if (!finished) child.stdin.write(JSON.stringify(reply) + "\n");
              })
              .catch(() => {
                finish("Script host failed.");
              });
          } catch {
            finish("Invalid script command.");
          }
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
            frame ??
              input.resume?.result ??
              (input.start
                ? { ...input.start, location: "server" }
                : {
                    response: job.response ?? null,
                    error: job.response ? null : input.end?.error,
                  }),
          ) + "\n",
        );
      });
      if (frame) return output;
      if (
        pre &&
        output &&
        typeof output === "object" &&
        "streams" in output &&
        Array.isArray(output.streams)
      )
        job.streams = output.streams as unknown[];
      if (
        !output ||
        typeof output !== "object" ||
        "failure" in output ||
        "skipped" in output
      ) {
        stop(key);
      } else if (!job.pending && !pre) {
        if ("retry" in output && output.retry === true && job.retries > 0) {
          job.retries--;
          delete job.response;
          delete job.read;
        } else stop(key);
      }
      return output;
    } catch (error) {
      if (jobs.get(key) === job) stop(key);
      throw error;
    } finally {
      job.busy = false;
      if (jobs.get(key) === job) job.timer.refresh();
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
