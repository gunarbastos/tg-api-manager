import {
  TargetJar,
  type CookieUpdate,
} from "../../../common/api/target-cookies.js";
import { digest, ntlmHeader } from "./signing.js";
import { once } from "node:events";
import { responseLimit, type Job } from "./transfers.js";
import type {
  TransferSizes,
  Trace,
  Execution,
} from "../../../common/api/rest.js";
type Run = { job: Job; plan: ReturnType<Job["plan"]>; trace: Trace[] };
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import * as http from "node:http";
import * as https from "node:https";
import type { Prepared } from "../../../common/api/prepare.js";
import type { Result } from "../../../common/api/rest.js";
import { Problem } from "./library.js";

// Public destinations can be disabled independently. Private grants are exact
// hostname:port pairs. Special addresses need a separate exact IP and port.
export interface Policy {
  public: boolean;
  exceptions?: string[];
  privateTargets: string[];
}
export function policy(): Policy {
  return {
    exceptions: (process.env.TGAM_TARGET_EXCEPTIONS ?? "")
      .toLowerCase()
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    public: process.env.TGAM_ALLOW_PUBLIC !== "false",
    privateTargets: (
      (process.env.TGAM_ENV === "development" &&
      process.env.TGAM_FIXTURE === "multi-user"
        ? "127.0.0.1:" + (process.env.TGAM_ECHO_PORT ?? "9081") + ","
        : "") + (process.env.TGAM_PRIVATE_TARGETS ?? "")
    )
      .toLowerCase()
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  };
}
const blocked = new BlockList(),
  internal = new BlockList();
blocked.addSubnet("0.0.0.0", 8);
blocked.addSubnet("169.254.0.0", 16);
blocked.addSubnet("224.0.0.0", 3);
blocked.addAddress("100.100.100.200");
blocked.addAddress("168.63.129.16");
blocked.addSubnet("::", 96, "ipv6");
blocked.addSubnet("fe80::", 10, "ipv6");
blocked.addSubnet("ff00::", 8, "ipv6");
blocked.addSubnet("64:ff9b::", 96, "ipv6");
blocked.addSubnet("2002::", 16, "ipv6");
blocked.addSubnet("2001::", 32, "ipv6");
blocked.addAddress("fd20:ce::254", "ipv6");
blocked.addAddress("fd00:ec2::254", "ipv6");
internal.addSubnet("10.0.0.0", 8);
internal.addSubnet("127.0.0.0", 8);
internal.addSubnet("172.16.0.0", 12);
internal.addSubnet("192.168.0.0", 16);
internal.addSubnet("100.64.0.0", 10);
internal.addSubnet("198.18.0.0", 15);
internal.addSubnet("fc00::", 7, "ipv6");
internal.addSubnet("fec0::", 10, "ipv6");
export function allowed(ip: string, host: string, config: Policy) {
  const type = isIP(ip) === 6 ? "ipv6" : "ipv4";
  if (!isIP(ip)) return false;
  if (blocked.check(ip, type)) {
    const literal =
      (type === "ipv6" ? "[" + ip + "]" : ip) +
      host.slice(host.lastIndexOf(":"));
    return literal === host && !!config.exceptions?.includes(literal);
  }
  if (internal.check(ip, type)) return config.privateTargets.includes(host);
  return config.public;
}
const reserved =
  /^(?:connection|keep-alive|proxy-.*|upgrade|expect|te|trailer|transfer-encoding|host|content-length)$/i;
function outgoing(input: Prepared, url: URL, run?: Run) {
  const headers: string[] = [];
  const auto = (key: string) =>
    !input.headers.some(([name]) => name.toLowerCase() === key) &&
    !input.transport?.omit?.includes(key);
  if (auto("host")) headers.push("Host", url.host);
  if (auto("connection"))
    headers.push(
      "Connection",
      input.negotiate?.mode === "NTLM" ? "keep-alive" : "close",
    );
  if (auto("accept-encoding")) headers.push("Accept-Encoding", "identity");
  for (const [key, value] of input.headers) {
    if (reserved.test(key) && !input.transport?.manual)
      throw new Problem("Remove transport-managed headers before sending.");
    try {
      http.validateHeaderName(key);
      http.validateHeaderValue(key, value);
    } catch {
      throw new Problem("Invalid header name or value.");
    }
    headers.push(key, value);
  }
  if (
    auto("content-length") &&
    auto("transfer-encoding") &&
    (input.payload ||
      input.body ||
      ["POST", "PUT", "PATCH", "QUERY"].includes(input.method))
  )
    headers.push(
      "Content-Length",
      String(run?.plan.size ?? Buffer.byteLength(input.body)),
    );
  if (
    Buffer.byteLength(headers.join(" ")) > 65536 ||
    Buffer.byteLength(input.body) > 1048576 ||
    url.href.length > 32768
  )
    throw new Problem("Prepared request exceeds the size limit.");
  return headers;
}
function sendOnce(
  input: Prepared,
  url: URL,
  ip: string,
  signal: AbortSignal,
  verify: boolean,
  run?: Run,
  agent?: http.Agent,
  reuse = false,
) {
  const headers = outgoing(input, url, run);
  // Connect to the checked address, keeping the original Host and TLS name.
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const options: https.RequestOptions = {
    hostname: ip,
    port: url.port || undefined,
    method: input.method,
    path: url.pathname + url.search,
    headers,
    agent: agent ?? false,
    signal,
    rejectUnauthorized: verify,
  };
  if (url.protocol === "https:" && !isIP(hostname))
    options.servername = hostname;
  return new Promise<Result>((resolve, reject) => {
    const send = url.protocol === "https:" ? https.request : http.request;
    const sent: Buffer[] = [],
      received: Buffer[] = [];
    let remaining = 4194304,
      clipped = false;
    function record(list: Buffer[], data: Buffer) {
      if (data.length > remaining) clipped = true;
      if (remaining > 0) {
        list.push(Buffer.from(data.subarray(0, remaining)));
        remaining = Math.max(0, remaining - data.length);
      }
    }
    const req = send(options, (res) => {
      void (async () => {
        const preview = 1024 * (input.transport?.previewKiB ?? 2048);
        const chunks: Buffer[] = [];
        let bytes = 0;
        let incomplete = false;
        if (run) {
          run.job.reset();
          run.job.progress = {
            phase: "Receiving",
            bytes: 0,
            total: Number(res.headers["content-length"] ?? 0),
          };
        }
        for await (const part of res as AsyncIterable<Buffer>) {
          const chunk = part.subarray(0, Math.max(0, responseLimit - bytes));
          if (bytes < preview) chunks.push(chunk.subarray(0, preview - bytes));
          bytes += chunk.length;
          if (run) {
            run.job.progress.bytes = bytes;
            run.job.updated = Date.now();
            await run.job.stream?.("download", chunk, signal);
            await run.job.response.write(chunk);
          } else if (bytes > 2097152)
            throw new Problem("Response exceeds 2 MiB.", 502);
          if (chunk.length !== part.length) {
            incomplete = true;
            break;
          }
        }
        const rows: [string, string][] = [];
        for (let i = 0; i < res.rawHeaders.length; i += 2)
          rows.push([res.rawHeaders[i] ?? "", res.rawHeaders[i + 1] ?? ""]);
        const buf = Buffer.concat(chunks);
        // Node exposes parsed header pairs, losing original whitespace. Use
        // canonical HTTP/1 framing and label the reconstruction as estimated.
        const declared = Number(res.headers["content-length"] ?? NaN);
        const receivedHeaders =
          (
            "HTTP/" +
            res.httpVersion +
            " " +
            String(res.statusCode) +
            " " +
            (res.statusMessage ?? "") +
            "\r\n\r\n"
          ).length + rows.reduce((n, [k, v]) => n + k.length + v.length + 4, 0);
        const sentHeaders =
          (input.method + " " + url.pathname + url.search + " HTTP/1.1\r\n\r\n")
            .length + headers.reduce((n, field) => n + field.length + 2, 0);
        if (run)
          run.trace.push({
            method: input.method,
            url: url.href,
            status: res.statusCode ?? 0,
            headers: Array.from({ length: headers.length / 2 }, (_, i) => [
              headers[2 * i] ?? "",
              headers[2 * i + 1] ?? "",
            ]),
            ...(input.transport?.wire
              ? {
                  wire: {
                    source: "Node HTTP/1 socket",
                    sent: Buffer.concat(sent).toString("base64"),
                    received: Buffer.concat(received).toString("base64"),
                    truncated: clipped || incomplete || !req.writableFinished,
                  },
                }
              : {}),
            bytes: run.plan.size,
            preview:
              input.transport?.capture && !input.payload
                ? input.body
                : run.plan.preview,
            warnings: input.payload?.warnings ?? [],
          });
        resolve({
          transfers: [
            {
              status: res.statusCode ?? 0,
              sentHeaders,
              sentBody: run?.plan.size ?? Buffer.byteLength(input.body),
              estimatedUpload: !req.writableFinished,
              receivedHeaders,
              estimatedHeaders: true,
              receivedBody: bytes,
              declared: Number.isSafeInteger(declared) ? declared : null,
              encoded: !/^identity$/i.test(
                res.headers["content-encoding"] ?? "identity",
              ),
              incomplete,
            },
          ],
          status: res.statusCode ?? 0,
          statusText: res.statusMessage ?? "",
          url: url.href,
          body: buf.toString("utf8"),
          headers: rows,
          elapsed: 0,
          bytes,
          ...(run
            ? {
                raw: buf.toString("base64"),
                truncated: bytes > preview || incomplete,
                incomplete,
              }
            : {}),
        });
      })().catch(reject);
    });
    if (input.transport?.wire)
      req.once("socket", (socket: import("node:net").Socket) => {
        const receive = (data: Buffer) => {
          record(received, data);
        };
        socket.prependListener("data", receive);
        // Keep the exact method for restoration. The proxy forwards the socket receiver.
        // eslint-disable-next-line @typescript-eslint/unbound-method
        const original = socket.write;
        const write = new Proxy(original, {
          apply(fn, stream: unknown, args: unknown[]) {
            const [data, encoding] = args;
            if (typeof data === "string")
              record(
                sent,
                Buffer.from(
                  data,
                  typeof encoding === "string"
                    ? (encoding as BufferEncoding)
                    : "utf8",
                ),
              );
            else if (data instanceof Uint8Array)
              record(sent, Buffer.from(data));
            return Reflect.apply(fn, stream, args) as boolean;
          },
        });
        socket.write = write;
        const restore = () => {
          socket.off("data", receive);
          if (socket.write === write) socket.write = original;
        };
        req.once("close", restore);
        req.once("finish", () => {
          if (socket.write === write) socket.write = original;
        });
      });
    req.on("error", reject);
    if (reuse)
      req.on("socket", () => {
        if (!req.reusedSocket)
          req.destroy(
            new Problem("NTLM connection was lost before authentication."),
          );
      });
    if (run && input.payload) {
      const progress = (run.job.progress = {
        phase: "Sending",
        bytes: 0,
        total: run.plan.size,
      });
      void (async () => {
        for (const chunk of run.plan.read()) {
          signal.throwIfAborted();
          if (req.destroyed) return;
          await run.job.stream?.("upload", chunk, signal);
          if (!req.write(chunk)) await once(req, "drain", { signal });
          progress.bytes += chunk.length;
          run.job.updated = Date.now();
        }
        req.end();
      })().catch((e: unknown) =>
        req.destroy(e instanceof Error ? e : Error("Read failed.")),
      );
    } else {
      if (run)
        run.job.progress = {
          phase: "Sending",
          bytes: run.plan.size,
          total: run.plan.size,
        };
      if (run?.job.stream && input.body) {
        void run.job
          .stream("upload", Buffer.from(input.body), signal)
          .then(() => {
            req.end(input.body);
          })
          .catch((err: unknown) => {
            req.destroy(
              err instanceof Error ? err : Error("Upload interrupted"),
            );
          });
      } else req.end(input.body);
    }
  });
}
export async function execute(
  input: Prepared,
  timeout: number,
  cancel: AbortSignal,
  config: Policy = policy(),
  verify = true,
  redirectsAllowed = true,
  job?: Job,
  transfer?: Execution["transfer"],
  jar?: TargetJar,
  recheck?: () => Promise<void>,
): Promise<Result> {
  const start = performance.now();
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(timeout * 1000)]);
  if (input.transport?.literal)
    throw new Problem("Send as written requires Desktop or Local Connector.");
  const url = URL.parse(input.address);
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    !/^https?:\/\//i.test(input.address)
  )
    throw new Problem(
      "Enter an HTTP or HTTPS URL without embedded credentials.",
    );
  let target = url;
  const run: Run | undefined =
    job && transfer
      ? { job, plan: job.plan(input, transfer), trace: [] }
      : undefined;
  if (input.payload && !run)
    throw new Problem("Payload transfer context required.");
  try {
    const transfers: TransferSizes[] = [];
    const updates: CookieUpdate[] = [];
    const opts = input.transport;
    const limit =
      opts?.follow === false
        ? 0
        : Number.isInteger(opts?.hops)
          ? Math.min(100, Math.max(0, opts?.hops ?? 5))
          : 5;
    for (let redirects = 0; redirects <= limit; redirects++) {
      signal.throwIfAborted();
      if (target.port === "0" || target.href.length > 32768)
        throw new Problem("Invalid port or URL too long.");
      const hostname = target.hostname.replace(/^\[|\]$/g, "");
      const authority =
        target.hostname +
        ":" +
        (target.port || (target.protocol === "https:" ? "443" : "80"));
      const addresses = await Promise.race([
        lookup(hostname, { all: true }),
        new Promise<never>((_, reject) => {
          signal.addEventListener(
            "abort",
            () => {
              reject(new Error("Stopped"));
            },
            { once: true },
          );
        }),
      ]);
      if (
        !addresses[0] ||
        addresses.some((a) => !allowed(a.address, authority, config))
      )
        throw new Problem(
          "Destination blocked by the installation's outbound policy.",
          403,
        );
      if (redirects) await recheck?.();
      const challenge = input.negotiate;
      const ip = addresses[0].address;
      const authRequest = {
        ...input,
        address: target.href,
        headers: [...input.headers],
      };
      function replay() {
        if (!jar || input.headers.some(([k]) => k.toLowerCase() === "cookie"))
          return;
        authRequest.headers = authRequest.headers.filter(
          ([k]) => k.toLowerCase() !== "cookie",
        );
        const value = jar.header(target.href);
        if (value) authRequest.headers.push(["Cookie", value]);
      }
      replay();
      const agent =
        challenge?.mode === "NTLM"
          ? new (target.protocol === "https:" ? https.Agent : http.Agent)({
              keepAlive: true,
              maxSockets: 1,
            })
          : undefined;
      let response: Result;
      try {
        if (agent)
          authRequest.headers.push(["Authorization", ntlmHeader(authRequest)]);
        response = await sendOnce(
          authRequest,
          target,
          ip,
          signal,
          verify,
          run,
          agent,
        );
        transfers.push(...(response.transfers ?? []));
        jar?.capture(target.href, response.headers, updates);
        if (challenge && response.status === 401 && !response.incomplete) {
          const offered = response.headers
            .filter(([k]) => k.toLowerCase() === "www-authenticate")
            .map(([, v]) => v);
          const header = offered.find((h) =>
            agent ? /\bNTLM\s+/i.test(h) : /\bDigest\s+/i.test(h),
          );
          if (header) {
            await recheck?.();
            if (agent)
              authRequest.headers = [
                ...input.headers,
                ["Authorization", ntlmHeader(authRequest, header)],
              ];
            else if (challenge.mode === "Digest")
              digest(authRequest, challenge.options, header);
            else throw new Problem("Unsupported authentication negotiation.");
            replay();
            response = await sendOnce(
              authRequest,
              target,
              ip,
              signal,
              verify,
              run,
              agent,
              !!agent,
            );
            transfers.push(...(response.transfers ?? []));
            jar?.capture(target.href, response.headers, updates);
          }
        }
      } finally {
        agent?.destroy();
      }
      const location = response.headers.find(
        ([k]) => k.toLowerCase() === "location",
      )?.[1];
      const next = location ? URL.parse(location, target) : null;
      const stop303 =
        response.status === 303 &&
        (!["GET", "HEAD"].includes(input.method) ||
          !!input.body ||
          !!input.payload);
      if (
        response.incomplete ||
        !redirectsAllowed ||
        !location ||
        ![301, 302, 303, 307, 308].includes(response.status) ||
        !next ||
        !["http:", "https:"].includes(next.protocol) ||
        (next.origin !== target.origin &&
          (!opts?.crossOrigin ||
            (opts.origins && !opts.origins.includes(next.origin)) ||
            (input.payload && !opts.forwardFiles) ||
            (!!input.body && !opts.forwardCredentials))) ||
        next.username ||
        next.password ||
        stop303 ||
        redirects === limit
      )
        return {
          ...response,
          transfers,
          ...(updates.length ? { cookieUpdates: updates } : {}),
          ...(challenge && transfers.length > 1
            ? { authentication: challenge.mode }
            : {}),
          elapsed: Math.round(performance.now() - start),
          ...(run ? { trace: run.trace } : {}),
        };
      if (next.origin !== target.origin && !opts?.forwardCredentials) {
        input = {
          ...input,
          headers: input.headers.filter(([k]) =>
            /^(accept|accept-encoding|content-type|content-length|user-agent)$/i.test(
              k,
            ),
          ),
        };
        delete input.negotiate;
        jar = undefined;
      }
      target = next;
    }
    throw new Problem("Too many redirects.", 502);
  } catch (err) {
    if (err instanceof Problem) throw err;
    if (cancel.aborted) throw new Problem("Request cancelled.", 499);
    if (signal.aborted) throw new Problem("Request timed out.", 504);
    const code =
      err instanceof Error &&
      "code" in err &&
      typeof err.code === "string" &&
      /^[A-Z0-9_]+$/.test(err.code)
        ? " (" + err.code + ")"
        : "";
    throw new Problem(
      "Transport failed" +
        code +
        ". Check the server network, URL and TLS certificate.",
      502,
    );
  } finally {
    run?.job.finish();
  }
}
