// This jar never consumes the browser's cookies or TGAM's own HTTP responses.
import { Cookie, CookieJar, type SerializedCookie } from "tough-cookie";
export type CookieUpdate = [url: string, line: string];
export type CookiePolicy = {
  legacy?: boolean;
  insecure?: boolean;
  access: "none" | "current" | "selected" | "all";
  domains: string[];
};
export function targetURL(address: string) {
  const url = new URL(address);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw Error("Use an HTTP(S) cookie URL.");
  url.search = "";
  url.hash = "";
  return url;
}
function address(cookie: Cookie) {
  const host = cookie.domain;
  if (!host) throw Error("Missing cookie domain.");
  return "https://" + (host.includes(":") ? "[" + host + "]" : host) + "/";
}
export class TargetJar {
  private jar: CookieJar;
  private options: Pick<CookiePolicy, "legacy" | "insecure">;
  constructor(
    rows: SerializedCookie[] = [],
    options: Pick<CookiePolicy, "legacy" | "insecure"> = {},
  ) {
    this.options = options;
    this.jar = new CookieJar(undefined, {
      allowSecureOnLocal: false,
      looseMode: !!options.legacy,
      prefixSecurity: options.legacy ? "unsafe-disabled" : "silent",
    });
    for (const row of rows) {
      const cookie = Cookie.fromJSON(row);
      if (
        !cookie ||
        !cookie.domain ||
        !cookie.path ||
        !cookie.key ||
        (cookie.expiryTime() ?? Infinity) <= Date.now()
      )
        continue;
      this.jar.setCookieSync(cookie, address(cookie), { ignoreError: true });
    }
  }
  entries() {
    return this.jar.serializeSync().cookies.flatMap((row) => {
      const cookie = Cookie.fromJSON(row);
      return cookie && (cookie.expiryTime() ?? Infinity) > Date.now()
        ? [cookie]
        : [];
    });
  }
  serialize() {
    return this.entries().map((row) => row.toJSON());
  }
  set(url: string, line: string, automatic = false) {
    const target = targetURL(url);
    const parsed = Cookie.parse(line, { loose: !!this.options.legacy });
    if (!parsed) {
      if (automatic) return;
      throw Error("Invalid Set-Cookie value.");
    }
    // Store a deadline rather than renewing Max-Age whenever a jar is opened.
    if (typeof parsed.maxAge === "number") {
      parsed.expires = new Date(
        Math.min(
          8640000000000000,
          Math.max(0, Date.now() + parsed.maxAge * 1000),
        ),
      );
      parsed.maxAge = null;
    }
    const cookie = this.jar.setCookieSync(parsed, target.href, {
      ignoreError: automatic,
    });
    if (!cookie && !automatic) throw Error("Cookie rejected for this URL.");
    return cookie;
  }
  capture(url: string, headers: [string, string][], updates: CookieUpdate[]) {
    for (const [name, line] of headers) {
      if (name.toLowerCase() !== "set-cookie") continue;
      const target = targetURL(url).href;
      if (this.set(target, line, true)) updates.push([target, line]);
    }
  }
  header(url: string) {
    const target = targetURL(url);
    if (this.options.insecure) target.protocol = "https:";
    return this.jar.getCookieStringSync(target.href);
  }
  applicable(url: string) {
    return this.jar.getCookiesSync(targetURL(url).href);
  }
  replace(remove: (cookie: Cookie) => boolean) {
    const before = this.entries();
    const keep = before.filter((c) => !remove(c));
    this.jar = new TargetJar(
      keep.map((row) => row.toJSON()),
      this.options,
    ).jar;
    return before.length - keep.length;
  }
  // One in-memory libcurl cookie engine per Send. No cookie files on disk.
  netscape() {
    return this.entries().map((c) => {
      const expires = c.expiryTime() ?? Infinity;
      const row = [
        (c.hostOnly ? "" : ".") + String(c.domain),
        c.hostOnly ? "FALSE" : "TRUE",
        c.path ?? "/",
        c.secure && !this.options.insecure ? "TRUE" : "FALSE",
        Number.isFinite(expires) ? String(Math.floor(expires / 1000)) : "0",
        c.key,
        c.value,
      ];
      if (row.some((x) => /[\r\n\t\0]/.test(x)))
        throw Error("Invalid cookie value.");
      return row.join("\t");
    });
  }
  call(policy: CookiePolicy, current: string, payload: unknown) {
    if (!payload || typeof payload !== "object")
      throw Error("Expected a cookie operation.");
    const { op, url, name, line, path } = payload as Record<string, unknown>;
    if (typeof url !== "string") throw Error("Expected a cookie URL.");
    const target = targetURL(url),
      domain = target.hostname;
    const allowed = (host: string) =>
      policy.access === "all" ||
      (policy.access === "selected"
        ? policy.domains.includes(host)
        : host === current);
    if (policy.access === "none" || !allowed(domain))
      throw Error("Cookie domain not allowed by your settings.");
    const matches = (cookie: Cookie) =>
      cookie.key === name && (path === undefined || cookie.path === path);
    const output = (cookie: Cookie) => ({
      ...cookie.toJSON(),
      name: cookie.key,
      path: cookie.path,
      secure: cookie.secure,
      httpOnly: cookie.httpOnly,
    });
    if (op === "list") return this.applicable(url).map(output);
    if (op === "get" && typeof name === "string") {
      const found = this.applicable(url).find(matches);
      return found ? output(found) : null;
    }
    if (op === "set" && typeof line === "string") {
      const attr = Cookie.parse(line, { loose: !!this.options.legacy })?.domain;
      if (attr && !allowed(attr))
        throw Error("Cookie domain not allowed by your settings.");
      const value = this.set(url, line);
      return value ? output(value) : null;
    }
    if (op === "clear")
      return this.replace((cookie) => cookie.domain === domain);
    if (op === "delete" && typeof name === "string") {
      const ids = this.applicable(url).filter(matches);
      return this.replace((cookie) =>
        ids.some(
          (row) =>
            row.domain === cookie.domain &&
            row.key === cookie.key &&
            row.path === cookie.path,
        ),
      );
    }
    throw Error("Invalid cookie operation.");
  }
}
