import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import * as http from "node:http";
import * as https from "node:https";
import type { Prepared } from "../../../common/api/prepare.js";
import type { Result } from "../../../common/api/rest.js";
import { Problem } from "./library.js";

// Public destinations can be disabled independently. Private grants are exact
// hostname:port pairs. Link-local and metadata services cannot be granted.
export interface Policy {
  public: boolean;
  privateTargets: string[];
}
export function policy(): Policy {
  return {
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
  if (!isIP(ip) || blocked.check(ip, type)) return false;
  if (internal.check(ip, type)) return config.privateTargets.includes(host);
  return config.public;
}
const reserved =
  /^(?:connection|keep-alive|proxy-.*|upgrade|expect|te|trailer|transfer-encoding|host|content-length|accept-encoding)$/i;
function outgoing(input: Prepared, url: URL) {
  const headers: string[] = [
    "Host",
    url.host,
    "Connection",
    "close",
    "Accept-Encoding",
    "identity",
  ];
  for (const [key, value] of input.headers) {
    if (reserved.test(key))
      throw new Problem("Remove transport-managed headers before sending.");
    try {
      http.validateHeaderName(key);
      http.validateHeaderValue(key, value);
    } catch {
      throw new Problem("Invalid header name or value.");
    }
    headers.push(key, value);
  }
  if (input.body || ["POST", "PUT", "PATCH", "QUERY"].includes(input.method))
    headers.push("Content-Length", String(Buffer.byteLength(input.body)));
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
) {
  const headers = outgoing(input, url);
  // Connect to the checked address, keeping the original Host and TLS name.
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const options: https.RequestOptions = {
    hostname: ip,
    port: url.port || undefined,
    method: input.method,
    path: url.pathname + url.search,
    headers,
    agent: false,
    signal,
    rejectUnauthorized: verify,
  };
  if (url.protocol === "https:" && !isIP(hostname))
    options.servername = hostname;
  return new Promise<Result>((resolve, reject) => {
    const send = url.protocol === "https:" ? https.request : http.request;
    const req = send(options, (res) => {
      const chunks: Buffer[] = [];
      let bytes = 0;
      res.on("error", reject);
      res.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 2097152) {
          res.destroy(new Problem("Response exceeds 2 MiB.", 502));
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () => {
        const rows: [string, string][] = [];
        for (let i = 0; i < res.rawHeaders.length; i += 2)
          rows.push([res.rawHeaders[i] ?? "", res.rawHeaders[i + 1] ?? ""]);
        resolve({
          status: res.statusCode ?? 0,
          statusText: res.statusMessage ?? "",
          url: url.href,
          body: Buffer.concat(chunks).toString("utf8"),
          headers: rows,
          elapsed: 0,
          bytes,
        });
      });
    });
    req.on("error", reject);
    req.end(input.body);
  });
}
export async function execute(
  input: Prepared,
  timeout: number,
  cancel: AbortSignal,
  config: Policy = policy(),
  verify = true,
  redirectsAllowed = true,
): Promise<Result> {
  const start = performance.now();
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(timeout * 1000)]);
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
  try {
    for (let redirects = 0; redirects <= 5; redirects++) {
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
      const response = await sendOnce(
        input,
        target,
        addresses[0].address,
        signal,
        verify,
      );
      const location = response.headers.find(
        ([k]) => k.toLowerCase() === "location",
      )?.[1];
      if (
        !redirectsAllowed ||
        !location ||
        ![301, 302, 303, 307, 308].includes(response.status)
      )
        return { ...response, elapsed: Math.round(performance.now() - start) };
      const next = URL.parse(location, target);
      if (
        !next ||
        next.protocol !== url.protocol ||
        next.origin !== url.origin ||
        next.username ||
        next.password
      )
        throw new Problem(
          "Blocked redirect to another origin or invalid destination.",
          403,
        );
      if (
        (response.status === 303 && input.method !== "HEAD") ||
        ([301, 302].includes(response.status) && input.method === "POST")
      )
        input = { ...input, body: "", method: "GET" };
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
  }
}
