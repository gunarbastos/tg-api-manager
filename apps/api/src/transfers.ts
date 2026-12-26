import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { open, unlink, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Problem, uuid } from "./library.js";
import type { Execution } from "../../../common/api/rest.js";
import type { Prepared } from "../../../common/api/prepare.js";
import { quote } from "../../../common/api/payload.js";

const mib = 1048576;
function limit(key: string, fallback: number) {
  const n = Number(process.env[key]);
  return Number.isSafeInteger(n) && n > 0 && n <= 1048576
    ? n * mib
    : fallback * mib;
}
export const requestLimit = limit("TGAM_REQUEST_MIB", 2048),
  responseLimit = limit("TGAM_RESPONSE_MIB", 2048),
  quota = limit("TGAM_TEMP_MIB", 8192);
let used = 0;
// Unlink on open inside the Linux API container. Only this process holds
// the file and ephemeral key. Authenticate each record before forwarding.
class Spool {
  private key = randomBytes(32);
  private file?: FileHandle;
  private closed = false;
  private check() {
    if (this.closed) throw new Problem("Transfer expired.", 410);
  }
  private records: { file: number; start: number }[] = [];
  private offset = 0;
  size = 0;
  async write(data: Buffer) {
    this.check();
    if (!this.file) {
      const path = join(tmpdir(), "tgam-" + crypto.randomUUID());
      const fd = await open(path, "wx+", 0o600);
      try {
        await unlink(path);
        this.check();
      } catch (e) {
        await fd.close();
        throw e;
      }
      this.file = fd;
    }
    for (let i = 0; i < data.length; i += 65536) {
      this.check();
      const bytes = data.subarray(i, i + 65536);
      const iv = randomBytes(12),
        cipher = createCipheriv("aes-256-gcm", this.key, iv);
      const length = Buffer.alloc(4);
      length.writeUInt32BE(bytes.length);
      cipher.setAAD(Buffer.from(String(this.offset)));
      const frame = Buffer.concat([
        length,
        iv,
        cipher.update(bytes),
        cipher.final(),
        cipher.getAuthTag(),
      ]);
      if (used + frame.length > quota)
        throw new Problem("Temporary storage limit exceeded.", 507);
      used += frame.length;
      this.records.push({ file: this.offset, start: this.size });
      this.offset += frame.length;
      this.size += bytes.length;
      await this.file.writeFile(frame);
    }
  }
  async range(start: number, size: number) {
    if (
      !Number.isSafeInteger(start) ||
      start < 0 ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      size > 262144 ||
      start + size > this.size
    )
      throw new Problem("Outside downloaded response.");
    const result = Buffer.alloc(size);
    if (!size) return "";
    let low = 0,
      high = this.records.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if ((this.records[mid]?.start ?? Infinity) <= start) low = mid;
      else high = mid;
    }
    const record = this.records[low];
    if (!record) throw new Problem("Response unavailable.");
    let skip = start - record.start,
      position = 0;
    for await (const block of this.read(record.file)) {
      position += block.copy(result, position, skip);
      if (position === size) return result.toString("base64");
      skip = 0;
    }
    throw new Problem("Incomplete response range.");
  }
  async *read(begin = 0) {
    const file = this.file;
    this.check();
    if (!file) return;
    const buf = Buffer.alloc(65568);
    for (let offset = begin; offset < this.offset;) {
      const { bytesRead } = await file.read(buf, 0, buf.length, offset);
      const n = buf.readUInt32BE(0);
      if (bytesRead < 32 + n || n > 65536)
        throw new Problem("Incomplete temporary data.", 502);
      const cipher = createDecipheriv(
        "aes-256-gcm",
        this.key,
        buf.subarray(4, 16),
      );
      cipher.setAAD(Buffer.from(String(offset)));
      cipher.setAuthTag(buf.subarray(16 + n, 32 + n));
      yield Buffer.concat([
        cipher.update(buf.subarray(16, 16 + n)),
        cipher.final(),
      ]);
      offset += 32 + n;
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    used -= this.offset;
    this.key.fill(0);
    void this.file?.close().catch(() => undefined);
  }
}
type Transfer = NonNullable<Execution["transfer"]>;
export class Job {
  stream?:
    | ((direction: string, chunk: Buffer, signal: AbortSignal) => Promise<void>)
    | undefined;

  response = new Spool();
  updated = Date.now();
  progress = { phase: "Preparing", bytes: 0, total: 0 };
  ready = false;
  private busy = false;
  private released = false;
  finish() {
    this.busy = false;
  }
  plan(input: Prepared, transfer: Transfer) {
    if (this.busy || this.released)
      throw new Problem("Transfer still active.", 409);
    const parts: Buffer[] = [];
    let size = 0,
      preview = "";
    for (const s of input.payload?.segments ?? [{ text: input.body }]) {
      let piece: Buffer;
      if ("file" in s) {
        const file = transfer.files[s.file];
        if (typeof file?.generated !== "string" || file.token !== undefined)
          throw new Problem(
            "Local files require Desktop or the Local Connector.",
          );
        piece = Buffer.from(file.generated, "base64");
        if (
          piece.toString("base64") !== file.generated ||
          piece.length !== file.size
        )
          throw new Problem("Invalid generated file.");
        size += piece.length;
        preview += "<" + String(piece.length) + " bytes>";
      } else {
        if ("filename" in s) {
          const name = transfer.files[s.filename]?.name;
          if (typeof name !== "string" || /[\r\n\0/\\]/.test(name))
            throw new Problem("Invalid selected filename.");
          piece = Buffer.from(quote(name));
        } else
          piece = "hex" in s ? Buffer.from(s.hex, "hex") : Buffer.from(s.text);
        size += piece.length;
        preview +=
          "hex" in s
            ? piece.subarray(0, 4096).toString("hex")
            : piece.subarray(0, 8192).toString("utf8");
      }
      parts.push(piece);
      preview = preview.slice(0, 8192);
    }
    if (size > (input.payload ? requestLimit : mib))
      throw new Problem("Prepared request exceeds the size limit.", 413);
    this.ready = true;
    this.busy = true;
    this.progress.phase = "Preparing";
    return {
      size,
      preview,
      *read() {
        for (const p of parts) if (p.length) yield p;
      },
    };
  }
  reset() {
    this.response.close();
    this.response = new Spool();
  }
  download() {
    return Readable.from(this.response.read());
  }
  close(uploadsOnly = false) {
    this.released = true;

    if (!uploadsOnly) this.response.close();
  }
}
export function transfers() {
  const jobs = new Map<string, Job>();
  const remove = (prefix: string) => {
    for (const [key, j] of jobs)
      if (key.startsWith(prefix)) {
        j.close();
        jobs.delete(key);
      }
  };
  const timer = setInterval(() => {
    for (const [key, j] of jobs)
      if (Date.now() - j.updated > 3900000) remove(key);
  }, 60000);
  timer.unref();
  return {
    remove,
    stop() {
      clearInterval(timer);
      remove("");
    },
    job(session: string, w: string, id: string, create = false) {
      if (!session || !uuid.test(id))
        throw new Problem("Invalid transfer.", 403);
      const key = session + ":" + w.toLowerCase() + ":" + id;
      let job = jobs.get(key);
      if (!job && create && jobs.size < 500) {
        job = new Job();
        jobs.set(key, job);
      }
      if (!job) throw new Problem("Transfer unavailable.", 404);
      job.updated = Date.now();
      return job;
    },
  };
}
