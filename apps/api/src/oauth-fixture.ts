// Development-only, independent of the TGAM OAuth client and its storage.
import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
interface ClientGrant {
  client: string;
  scope: string;
  identity: string;
  generation: number;
  family: string;
  expires: number;
}
interface Device {
  client: string;
  scope: string;
  user: string;
  decision: string;
  expires: number;
  next: number;
}
const random = () => randomBytes(24).toString("base64url");
export function provider(host: string, web: string, port: number) {
  const consents = new Map<string, { url: URL; expires: number }>();
  const codes = new Map<
    string,
    { url: URL; identity: string; expires: number }
  >();
  const devices = new Map<string, Device>();
  const access = new Map<string, ClientGrant>();
  const refresh = new Map<string, ClientGrant>();
  const counters = new Map<string, number>();
  const local = "http://127.0.0.1:" + String(port);
  const sweep = () => {
    for (const map of [consents, codes, devices, access, refresh])
      for (const [k, v] of map) if (v.expires < Date.now()) map.delete(k);
  };
  return (
    req: IncomingMessage,
    res: ServerResponse,
    body: string,
    publicOnly = false,
  ) => {
    const url = new URL(req.url ?? "/", local);
    const path = url.pathname;
    const q = url.searchParams,
      form = new URLSearchParams(body);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    );
    function json(data: object, status = 200) {
      res.writeHead(status, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(data));
    }
    function error(error: string) {
      return json({ error }, 400);
    }
    function html(message: string, fields = "") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(
        `<!doctype html><meta name="viewport" content="width=device-width"><title>OAuth Playground</title><style>body{background:#15171d;color:#eef1ff;font:16px system-ui;max-width:440px;margin:9vh auto;padding:32px}input,button{padding:12px;background:#272b37;color:white;border:1px solid #555b70;border-radius:7px;margin:6px 0}input{width:95%}button{cursor:pointer;padding-inline:24px}button:first-of-type{background:#3559de}small{color:#98adff}</style><small>TGAM · OAuth Playground · ${host}</small><h1>${message}</h1>${fields ? `<p>Allow the demo store client to access your test account?</p><form method="post">${fields}<label>Provider username<input name="username" required autocomplete="off"></label><label>Password<input type="password" name="password" required autocomplete="off"></label><button name="decision" value="allow">Allow</button> <button name="decision" value="deny">Deny</button></form>` : ""}`,
      );
    }
    const identity = form.get("username") ?? "";
    const login =
      ["olivia", "daniel"].includes(identity) &&
      form.get("password") === process.env.TGAM_OAUTH_PASSWORD &&
      !!process.env.TGAM_OAUTH_PASSWORD;
    const decision = form.get("decision") === "allow" ? "allow" : "deny";
    sweep();
    if (path === "/authorize") {
      if (req.method === "GET") {
        const cb = URL.parse(q.get("redirect_uri") ?? "");
        if (
          !cb ||
          cb.search ||
          cb.hash ||
          cb.username ||
          cb.password ||
          !(host === "server"
            ? cb.href.startsWith(web + "/api/oauth/callback/")
            : cb.protocol === "http:" &&
              cb.hostname === "127.0.0.1" &&
              cb.pathname.startsWith("/oauth/callback/")) ||
          !/[a-f0-9]{32}$/.test(cb.pathname) ||
          q.get("client_id") !== "store-" + host ||
          !["code", "token"].includes(q.get("response_type") ?? "") ||
          !q.get("state") ||
          (q.get("state") === "test-state-Variable" &&
            q.get("code_challenge") !== "v".repeat(48)) ||
          ((q.has("code_challenge_method") || q.has("code_challenge")) &&
            (q.get("response_type") !== "code" ||
              !["plain", "S256"].includes(
                q.get("code_challenge_method") ?? "",
              ) ||
              !q.get("code_challenge")))
        )
          return error("invalid_request");
        const ticket = random();
        consents.set(ticket, { url, expires: Date.now() + 300000 });
        return html(
          "Sign in and consent",
          `<input type="hidden" name="ticket" value="${ticket}">`,
        );
      }
      const ticket = form.get("ticket") ?? "";
      const entry = consents.get(ticket);
      if (!entry || !login)
        return html("Invalid login or expired consent. Go back and retry.");
      consents.delete(ticket);
      const original = entry.url.searchParams;
      const callback = new URL(original.get("redirect_uri") ?? "");
      callback.searchParams.set("state", original.get("state") ?? "");
      if (original.get("response_type") === "token") {
        const fragment = new URLSearchParams(callback.search);
        callback.search = "";
        if (decision === "deny") fragment.set("error", "access_denied");
        else {
          const token = random(),
            scope = original.get("scope") ?? "";
          access.set(token, {
            client: "store-" + host,
            identity,
            scope,
            generation: 1,
            family: random(),
            expires: Date.now() + 3600000,
          });
          fragment.set("access_token", token);
          fragment.set("token_type", "Bearer");
          fragment.set("scope", scope);
          fragment.set("expires_in", "3600");
        }
        callback.hash = fragment.toString();
      } else if (decision === "deny")
        callback.searchParams.set("error", "access_denied");
      else {
        const code = random();
        codes.set(code, {
          url: entry.url,
          identity,
          expires: Date.now() + 60000,
        });
        callback.searchParams.set("code", code);
      }
      res.writeHead(303, { Location: callback.href });
      res.end();
      return;
    }
    if (path === "/activate") {
      if (req.method === "GET")
        return html(
          "Authorize a device",
          '<label>Device code<input name="code" required></label>',
        );
      const d = [...devices.values()].find(
        (d) => d.user === form.get("code")?.trim().toUpperCase() && !d.decision,
      );
      if (!d || !login)
        return html("Invalid login or code. Go back and retry.");
      d.decision = decision === "allow" ? identity : "denied";
      return html("Decision recorded. Return to TGAM.");
    }
    if (publicOnly) return json({}, 404);
    if (path.startsWith("/protected/")) {
      const header = req.headers.authorization ?? "";
      const prefix =
        path === "/protected/custom"
          ? "Token "
          : path === "/protected/raw"
            ? ""
            : "Bearer ";
      const token =
        path === "/protected/query"
          ? header || q.getAll("access_token").length !== 1
            ? ""
            : (q.get("access_token") ?? "")
          : header.startsWith(prefix)
            ? header.slice(prefix.length)
            : "";
      const g = access.get(token);
      const count = (counters.get(path) ?? 0) + 1;
      counters.set(path, count);
      if (!g || path.endsWith("/401")) {
        res.setHeader("WWW-Authenticate", 'Bearer error="invalid_token"');
        return json(
          { count, executionHost: host, error: "invalid_token" },
          401,
        );
      }
      if (!g.scope.split(" ").includes("products.read"))
        return json({ error: "insufficient_scope" }, 403);
      return json({
        executionHost: host,
        issuedBy: host,
        identity: g.identity,
        scope: g.scope,
        generation: g.generation,
        count,
        method: req.method,
        body,
        rawHeaders: req.rawHeaders,
        headers: req.headers,
      });
    }
    if (
      req.method !== "POST" ||
      !req.headers["content-type"]?.startsWith(
        "application/x-www-form-urlencoded",
      )
    )
      return error("invalid_request");
    const basic = req.headers.authorization?.startsWith("Basic ")
      ? Buffer.from(req.headers.authorization.slice(6), "base64").toString()
      : "";
    const client = basic.split(":")[0] || form.get("client_id") || "";
    if (
      client !== "store-" + host &&
      !(
        client === "service-" + host &&
        process.env.TGAM_OAUTH_PASSWORD &&
        (basic.split(":")[1] || form.get("client_secret")) ===
          process.env.TGAM_OAUTH_PASSWORD
      )
    )
      return error("invalid_client");
    let scope = form.get("scope") ?? "";
    if (scope === "invalid") return error("invalid_scope");
    if (path === "/device") {
      const device = random(),
        user = randomBytes(4).toString("hex").toUpperCase();
      devices.set(device, {
        user,
        client,
        scope,
        decision: "",
        expires: Date.now() + 120000,
        next: Date.now() + 950,
      });
      return json({
        device_code: device,
        user_code: user,
        expires_in: 120,
        interval: 1,
        verification_uri:
          "http://localhost:" +
          String(host === "server" ? process.env.TGAM_CONSENT_PORT : port) +
          "/activate",
      });
    }
    if (path === "/revoke") {
      const token = form.get("token") ?? "";
      const grant = access.get(token) ?? refresh.get(token);
      if (grant?.client === client)
        for (const m of [access, refresh])
          for (const [id, v] of m) if (v.family === grant.family) m.delete(id);
      return json({});
    }
    if (path === "/refresh") {
      if (
        form.get("grant_type") !== "refresh_token" ||
        q.get("phase") !== "rotation" ||
        req.headers["x-refresh"] !== "yes" ||
        req.headers["x-exchange"] ||
        form.get("audience") !== "renew"
      )
        return error("invalid_request");
    } else if (path !== "/token") return error("invalid_request");
    if (
      q.has("phase") &&
      path === "/token" &&
      (q.get("phase") !== "exchange" ||
        req.headers["x-exchange"] !== "yes" ||
        req.headers["x-refresh"] ||
        form.get("audience") !== "initial")
    )
      return error("invalid_request");
    let generation = 1,
      who = "",
      family = random();
    const type = form.get("grant_type");
    if (type === "authorization_code") {
      const code = form.get("code") ?? "",
        entry = codes.get(code);
      codes.delete(code);
      const original = entry?.url.searchParams;
      if (
        !entry ||
        !original ||
        original.get("redirect_uri") !== form.get("redirect_uri") ||
        original.get("client_id") !== client ||
        (original.get("code_challenge_method") === "S256"
          ? createHash("sha256")
              .update(form.get("code_verifier") ?? "")
              .digest("base64url")
          : form.get("code_verifier")) !== original.get("code_challenge")
      )
        return error("invalid_grant");
      who = entry.identity;
      scope = original.get("scope") ?? "";
    } else if (type === "client_credentials" && client === "service-" + host)
      who = "inventory";
    else if (type === "password" && login) who = identity;
    else if (type === "refresh_token") {
      const id = form.get("refresh_token") ?? "",
        g = refresh.get(id);
      if (!g || g.client !== client) return error("invalid_grant");
      refresh.delete(id);
      who = g.identity;
      generation = g.generation + 1;
      scope = g.scope;
      family = g.family;
    } else if (type === "urn:ietf:params:oauth:grant-type:device_code") {
      const id = form.get("device_code") ?? "",
        d = devices.get(id);
      if (!d || d.client !== client) return error("expired_token");
      if (d.next > Date.now()) return error("slow_down");
      d.next = Date.now() + 950;
      if (!d.decision) return error("authorization_pending");
      devices.delete(id);
      if (d.decision === "denied") return error("access_denied");
      who = d.decision;
      scope = d.scope;
    } else return error("unauthorized_client");
    if (scope === "invalid") return error("invalid_scope");
    const ttl = scope.includes("short") ? 6 : 3600;
    const grant = {
      client,
      scope,
      identity: who,
      generation,
      family,
      expires: Date.now() + ttl * 1000,
    };
    const token = random(),
      rotation = random();
    access.set(token, grant);
    const id = scope.split(" ").includes("openid") ? random() : "";
    if (id) access.set(id, { ...grant, identity: "id-" + who });
    if (type !== "client_credentials")
      refresh.set(rotation, { ...grant, expires: Date.now() + 86400000 });
    return json({
      access_token: token,
      ...(id ? { id_token: id } : {}),
      token_type: "Bearer",
      scope,
      ...(type === "client_credentials" ? {} : { refresh_token: rotation }),
      ...(scope.includes("unknown") ? {} : { expires_in: ttl }),
    });
  };
}
