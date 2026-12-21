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
      this.offset += frame.length;
      this.size += bytes.length;
      await this.file.writeFile(frame);
    }
  }
  async *read() {
    const file = this.file;
    this.check();
    if (!file) return;
    const buf = Buffer.alloc(65568);
    for (let offset = 0; offset < this.offset;) {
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
  files = new Map<string, Spool>();
  response = new Spool();
  updated = Date.now();
  progress = { phase: "Preparing", bytes: 0, total: 0 };
  ready = false;
  private busy = false;
  private released = false;
  finish() {
    this.busy = false;
  }
  private total = 0;
  async upload(slot: string, stream: Readable) {
    if (
      this.busy ||
      this.ready ||
      this.released ||
      typeof slot !== "string" ||
      this.files.has(slot) ||
      this.files.size >= 500 ||
      !/^[-a-z0-9_]{1,80}$/i.test(slot)
    )
      throw new Problem("Invalid upload.");
    this.busy = true;
    const file = new Spool();
    this.files.set(slot, file);
    try {
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        this.updated = Date.now();
        this.total += chunk.length;
        if (this.total > requestLimit)
          throw new Problem("Upload exceeds configured limit.", 413);
        await file.write(chunk);
      }
      if (!this.files.has(slot)) throw new Problem("Transfer expired.", 410);
    } catch (e) {
      file.close();
      this.files.delete(slot);
      throw e;
    } finally {
      this.busy = false;
    }
  }
  plan(input: Prepared, transfer: Transfer) {
    if (this.busy || this.released)
      throw new Problem("Transfer still active.", 409);
    const parts: (Buffer | Spool)[] = [];
    let size = 0,
      preview = "";
    for (const s of input.payload?.segments ?? [{ text: input.body }]) {
      let piece: Buffer | Spool;
      if ("file" in s) {
        const file = this.files.get(s.file);
        if (!file || file.size !== transfer.files[s.file]?.size)
          throw new Problem("Missing or incomplete attachment.");
        piece = file;
        size += file.size;
        preview += "<" + String(file.size) + " bytes>";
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
      async *read() {
        for (const p of parts)
          if (Buffer.isBuffer(p)) {
            if (p.length) yield p;
          } else yield* p.read();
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
    for (const file of this.files.values()) file.close();
    this.files.clear();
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
