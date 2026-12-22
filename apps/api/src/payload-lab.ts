// Development-only, stateless target. No submitted names are used as paths.
import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
function pdf() {
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  const stream = "BT /F1 20 Tf 50 200 Td (TGAM Payload Lab) Tj ET";
  for (const object of [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 300] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "<< /Length " +
      String(stream.length) +
      " >>\nstream\n" +
      stream +
      "\nendstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]) {
    offsets.push(out.length);
    out += String(offsets.length) + " 0 obj\n" + object + "\nendobj\n";
  }
  return Buffer.from(
    out +
      "xref\n0 6\n0000000000 65535 f \n" +
      offsets.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("") +
      "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" +
      String(out.length) +
      "\n%%EOF\n",
  );
}
const sample = Buffer.from("00ff410080fe0d0a", "hex");
export const samples = new Map<string, [Buffer, string]>([
  ["invoice.pdf", [pdf(), "application/pdf"]],
  ["empty.bin", [Buffer.alloc(0), "application/octet-stream"]],
  ["filter.bin", [sample, "application/octet-stream"]],
  ["unknown.bin", [sample, "application/x-tgam"]],
  ["misleading.bin", [sample, "text/plain"]],
  [
    "pixel.png",
    [
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
      "image/png",
    ],
  ],
  [
    "error.zip",
    [
      Buffer.from(
        "UEsDBBQAAAAAAAAAIQAs8qAUFAAAABQAAAAJAAAAZXJyb3IudHh0VEdBTSB0ZXN0IGVycm9yIDQyMgpQSwECFAMUAAAAAAAAACEALPKgFBQAAAAUAAAACQAAAAAAAAAAAAAAgAEAAAAAZXJyb3IudHh0UEsFBgAAAAABAAEANwAAADsAAAAAAA==",
        "base64",
      ),
      "application/zip",
    ],
  ],
]);
const hash = (v: Buffer) => createHash("sha256").update(v).digest("hex");
function inspect(data: Buffer, type: string) {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/.exec(type);
  if (!m) return [];
  const mark = Buffer.from("--" + (m[1] ?? m[2] ?? ""));
  const result = [];
  let offset = data.indexOf(mark);
  while (offset >= 0 && result.length < 500) {
    const start = offset + mark.length + 2;
    offset = data.indexOf(mark, start);
    if (offset < 0) break;
    const split = data.indexOf("\r\n\r\n", start);
    if (split < 0 || split > offset) break;
    const bytes = data.subarray(split + 4, offset - 2);
    result.push({
      headers: data
        .subarray(start, Math.min(split, start + 4096))
        .toString()
        .split("\r\n"),
      bytes: bytes.length,
      hex: bytes.subarray(0, 32).toString("hex"),
      sha256: hash(bytes),
    });
  }
  return result;
}
export function payloadLab(
  req: IncomingMessage,
  res: ServerResponse,
  executionHost: string,
) {
  const path = req.url?.split("?")[0]?.slice("/payload/".length) ?? "";
  const sample = samples.get(path);
  if (sample) {
    const [data, mime] = sample;
    res.writeHead(path === "error.zip" ? 422 : 200, {
      "Content-Type": mime,
      "Content-Disposition": 'attachment; filename="' + path + '"',
      "Content-Length": data.length,
      "X-SHA256": hash(data),
    });
    res.end(data);
    return;
  }
  if (path === "slow" || path === "large") {
    const chunk = Buffer.alloc(65536, 0xab);
    let count = 128;
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": chunk.length * count,
    });
    function write() {
      if (res.destroyed) return;
      if (!count--) {
        res.end();
        return;
      }
      if (res.write(chunk)) setTimeout(write, path === "slow" ? 120 : 1);
      else
        res.once("drain", () => setTimeout(write, path === "slow" ? 120 : 1));
    }
    write();
    return;
  }
  const digest = createHash("sha256"),
    chunks: Buffer[] = [];
  let size = 0;
  req.on("data", (data: Buffer) => {
    digest.update(data);
    size += data.length;
    if (size <= 8388608) chunks.push(data);
    if (path === "throttle") {
      req.pause();
      setTimeout(() => req.resume(), 40);
    }
  });
  req.on("end", () => {
    if (["301", "302", "303", "307", "308"].includes(path)) {
      res.writeHead(Number(path), { Location: "/payload/inspect" });
      res.end();
      return;
    }
    const data = Buffer.concat(chunks);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        executionHost,
        method: req.method,
        bytes: size,
        sha256: digest.digest("hex"),
        hex: data.subarray(0, 32).toString("hex"),
        headers: req.rawHeaders,
        parts:
          size <= 8388608
            ? inspect(data, req.headers["content-type"] ?? "")
            : "Part inspection limited to 8 MiB",
      }),
    );
  });
}
