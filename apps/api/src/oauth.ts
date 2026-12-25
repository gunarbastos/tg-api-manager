import {
  callbackMessages,
  callbackLanguage,
  type Language,
} from "../../../common/api/languages.js";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { Pool } from "pg";
import {
  grants,
  type Plan,
  type Pairs,
  type OAuthCommand,
  type OAuthStatus,
} from "../../../common/api/oauth.js";
import type { Prepared } from "../../../common/api/prepare.js";
import type { Result } from "../../../common/api/rest.js";
import { execute } from "./execute.js";
import { Problem, isText } from "./library.js";
import { fingerprint } from "./oauth-config.js";

interface Grant {
  access: string;
  refresh: string;
  acquired: number;
  expires: number | null;
  scope: string;
  uncertain?: boolean;
}
interface Private {
  stamp: string;
  secret: string;
  verify: boolean;
  auto: boolean;
  allowHttp: boolean;
  grant?: Grant;
}
interface Attempt {
  language: Language;
  id: string;
  key: string;
  session: string;
  stamp: string;
  expires: number;
  state: string;
  verifier: string;
  cookie: string;
  callback: string;
  issuer: string;
  code?: string;
  error?: string;
  device?: string;
  next: number;
  interval: number;
}
type Context = {
  plan: Plan;
  w: string;
  user: string;
  session: string;
  signal: AbortSignal;
  valid: () => Promise<boolean>;
};
const random = () => randomBytes(32).toString("base64url");
function providerError(value: unknown) {
  const code = typeof value === "string" ? value : "";
  return new Problem(
    "OAuth provider: " +
      ([
        "invalid_client",
        "invalid_grant",
        "invalid_request",
        "invalid_scope",
        "access_denied",
        "expired_token",
        "unauthorized_client",
        "unsupported_grant_type",
        "server_error",
        "temporarily_unavailable",
        "unsupported_token_type",
      ].includes(code)
        ? code
        : "unexpected response"),
    422,
  );
}
function formEncode(s: string) {
  return new URLSearchParams([["", s]]).toString().slice(1);
}
export function challenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}
function authorize(plan: Plan, a: Attempt) {
  const u = new URL(plan.authorization);
  for (const [k, v] of [
    ...plan.authorizationParams,
    ["response_type", "code"],
    ["client_id", plan.client],
    ["redirect_uri", a.callback],
    ["state", a.state],
    ["code_challenge", challenge(a.verifier)],
    ["code_challenge_method", "S256"],
  ] as Pairs)
    u.searchParams.append(k, v);
  if (plan.scope) u.searchParams.append("scope", plan.scope);
  for (const v of plan.resourcesList) u.searchParams.append("resource", v);
  return u.href;
}
function requireTransport(address: string, p: Private) {
  if (new URL(address).protocol === "http:" && !p.allowHttp)
    throw new Problem(
      "HTTP exposes OAuth credentials. Enable HTTP for development in Personal credentials to continue.",
    );
}
async function exchange(
  ctx: Context,
  p: Private,
  address: string,
  params: Pairs,
  action: "token" | "device" | "revoke" | "refresh",
) {
  const { plan } = ctx;
  requireTransport(address, p);
  const body = new URLSearchParams(params);
  const headers: Pairs = [
    ["Content-Type", "application/x-www-form-urlencoded"],
    ["Accept", "application/json"],
  ];
  if (action === "token" || action === "refresh")
    headers.push(...plan.tokenHeaders);
  if (plan.auth !== "none" && !p.secret)
    throw new Problem("Set your private client secret first.");
  if (plan.auth === "client_secret_basic")
    headers.push([
      "Authorization",
      "Basic " +
        Buffer.from(
          formEncode(plan.client) + ":" + formEncode(p.secret),
        ).toString("base64"),
    ]);
  else {
    body.set("client_id", plan.client);
    if (plan.auth === "client_secret_post") body.set("client_secret", p.secret);
  }
  if (action !== "revoke") {
    if (
      plan.scope &&
      (action === "device" || params[0]?.[1] === "client_credentials")
    )
      body.set("scope", plan.scope);
    for (const v of plan.resourcesList) body.append("resource", v);
    for (const [k, v] of action === "device"
      ? plan.deviceParams
      : action === "refresh"
        ? plan.refreshParams
        : plan.tokenParams)
      body.append(k, v);
  }
  const result = await execute(
    { address, method: "POST", headers, body: body.toString() },
    30,
    ctx.signal,
    undefined,
    p.verify,
    false,
  );
  if (action === "revoke" && result.status === 200) return {};
  let data: Record<string, unknown> | null;
  try {
    data = JSON.parse(result.body) as Record<string, unknown> | null;
  } catch {
    throw new Problem(
      "OAuth endpoint returned HTTP " +
        String(result.status) +
        " without valid JSON.",
      422,
    );
  }
  if (
    !data ||
    typeof data !== "object" ||
    (result.status !== 200 && !data.error)
  )
    throw new Problem(
      "OAuth endpoint returned HTTP " +
        String(result.status) +
        ". Check the endpoint and credentials.",
      422,
    );
  if (
    data.error &&
    !(
      params[0]?.[1] === "urn:ietf:params:oauth:grant-type:device_code" &&
      ["authorization_pending", "slow_down"].includes(
        typeof data.error === "string" ? data.error : "",
      )
    )
  )
    throw providerError(data.error);
  return data;
}
function issued(
  data: Record<string, unknown>,
  scope: string,
  acquired: number,
  old = "",
): Grant {
  const ttl = data.expires_in === undefined ? null : Number(data.expires_in);
  if (
    data.error ||
    !isText(data.access_token, 32768) ||
    !/^[-a-zA-Z0-9._~+/]+=*$/.test(data.access_token) ||
    typeof data.token_type !== "string" ||
    data.token_type.toLowerCase() !== "bearer" ||
    (ttl !== null &&
      (!(
        typeof data.expires_in === "number" ||
        (typeof data.expires_in === "string" && /^\d+$/.test(data.expires_in))
      ) ||
        !Number.isSafeInteger(ttl) ||
        ttl < 0 ||
        ttl > 2147483647)) ||
    (data.refresh_token !== undefined &&
      (!isText(data.refresh_token, 65536) || !data.refresh_token))
  )
    throw new Problem("Invalid OAuth bearer token response.", 422);
  return {
    access: data.access_token,
    refresh: typeof data.refresh_token === "string" ? data.refresh_token : old,
    scope: isText(data.scope) ? data.scope : scope,
    acquired,
    expires: ttl === null ? null : acquired + ttl * 1000,
  };
}
export function mask(response: Result, values: string[]) {
  for (const secret of values)
    if (secret) {
      const replacement = secret.length < 10 ? "*" : "[redacted]";
      if (response.statusText)
        response.statusText = response.statusText.replaceAll(
          secret,
          replacement,
        );
      if (response.url)
        response.url = response.url.replaceAll(secret, replacement);
      response.body = response.body.replaceAll(secret, replacement);
      response.headers = response.headers.map(([k, v]) => [
        k.replaceAll(secret, replacement),
        v.replaceAll(secret, replacement),
      ]);
    }
  return response;
}

export function oauthService(app: FastifyInstance, pool: Pool, master: Buffer) {
  const pending = new Map<string, Attempt>();
  const locks = new Map<string, Promise<void>>();
  const sweep = setInterval(() => {
    for (const [id, a] of pending)
      if (a.expires <= Date.now()) pending.delete(id);
  }, 10000).unref();
  app.addHook("onClose", (_app, done) => {
    clearInterval(sweep);
    pending.clear();
    done();
  });
  app.get("/oauth/callback/:provider", async (req, reply) => {
    const url = new URL(req.raw.url ?? "/", "http://localhost");
    const q = url.searchParams;
    const a = [...pending.values()].find((a) => a.state === q.get("state"));
    const cookie = "tgam_flow_" + (a?.id ?? "");
    const fail = () =>
      reply.code(400).send(callbackMessages[a?.language ?? "en-US"].expired);
    reply
      .header("Referrer-Policy", "no-referrer")
      .header(
        "Content-Security-Policy",
        "default-src 'none'; frame-ancestors 'none'",
      )
      .type("text/plain");
    if (
      !a ||
      a.expires <= Date.now() ||
      a.code ||
      a.error ||
      a.device ||
      !a.callback.endsWith("/api" + url.pathname) ||
      !req.headers.cookie
        ?.split(";")
        .some((v) => v.trim() === cookie + "=" + a.cookie)
    )
      return fail();
    if (
      ["state", "code", "error", "iss"].some((k) => q.getAll(k).length > 1) ||
      q.has("code") === q.has("error") ||
      ((a.issuer || q.has("iss")) && q.get("iss") !== a.issuer)
    ) {
      a.error = "invalid_request";
      return fail();
    }
    const code = q.get("code");
    if (code && code.length <= 8192) a.code = code;
    else a.error = q.get("error") || "invalid_request";
    return reply.send(callbackMessages[a.language].received);
  });
  async function locked<T>(
    ctx: Context,
    run: (key: string, p: Private, save: () => Promise<void>) => Promise<T>,
  ) {
    const { w, user, plan } = ctx;
    const args = [w, user, plan.id, plan.environment];
    const key = JSON.stringify(["tgam-oauth-v1", ...args]);
    const previous = locks.get(key);
    let unlock!: () => void;
    const current = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    locks.set(key, current);
    try {
      await previous;
      ctx.signal.throwIfAborted();
      const sealed = (
        await pool.query<{ sealed: Buffer }>(
          "SELECT sealed FROM oauth_private WHERE workspace_id=$1 AND user_id=$2 AND configuration=$3 AND environment IS NOT DISTINCT FROM $4",
          args,
        )
      ).rows[0]?.sealed;
      let p: Private = {
        stamp: "",
        auto: false,
        verify: true,
        allowHttp: false,
        secret: "",
      };
      if (sealed) {
        const cipher = createDecipheriv(
          "aes-256-gcm",
          master,
          sealed.subarray(0, 12),
        );
        cipher.setAAD(Buffer.from(key));
        cipher.setAuthTag(sealed.subarray(-16));
        p = JSON.parse(
          Buffer.concat([
            cipher.update(sealed.subarray(12, -16)),
            cipher.final(),
          ]).toString(),
        ) as Private;
      }
      async function save() {
        if (!(await ctx.valid()))
          throw new Problem("Authorization context changed. Start again.", 409);
        const nonce = randomBytes(12),
          cipher = createCipheriv("aes-256-gcm", master, nonce);
        cipher.setAAD(Buffer.from(key));
        const blob = Buffer.concat([
          nonce,
          cipher.update(JSON.stringify(p)),
          cipher.final(),
          cipher.getAuthTag(),
        ]);
        await pool.query(
          "INSERT INTO oauth_private VALUES ($1,$2,$3,$4,$5) ON CONFLICT (workspace_id,user_id,configuration,environment) DO UPDATE SET sealed=excluded.sealed",
          [...args, blob],
        );
      }
      return await run(key, p, save);
    } finally {
      unlock();
      if (locks.get(key) === current) locks.delete(key);
    }
  }
  async function renew(ctx: Context, p: Private, save: () => Promise<void>) {
    const g = p.grant;
    const { plan } = ctx;
    if (!g || g.uncertain || (!g.refresh && plan.grant !== grants[1]))
      throw new Problem("Get a new OAuth token to continue.");
    const at = Date.now();
    // A lost response may have consumed a rotating refresh token. Do not reuse it.
    if (g.refresh) {
      g.uncertain = true;
      await save();
    }
    try {
      const data = await exchange(
        ctx,
        p,
        plan.token,
        g.refresh
          ? [
              ["grant_type", "refresh_token"],
              ["refresh_token", g.refresh],
            ]
          : [["grant_type", "client_credentials"]],
        g.refresh ? "refresh" : "token",
      );
      p.grant = issued(data, g.scope, at, g.refresh);
    } catch (error) {
      if (
        error instanceof Problem &&
        error.message.startsWith("OAuth provider: ") &&
        !error.message.includes("invalid_grant")
      ) {
        g.uncertain = false;
        await save();
      }
      throw error;
    }
    await save();
  }
  async function action(
    ctx: Context,
    input: OAuthCommand,
    reply: FastifyReply,
  ) {
    const { plan, session } = ctx;
    return locked(ctx, async (key, p, save) => {
      const stamp = fingerprint(plan);
      const changed = !!p.stamp && p.stamp !== stamp;
      function status(): OAuthStatus {
        const changed = !!p.stamp && p.stamp !== stamp;
        const g = p.stamp === stamp ? p.grant : undefined;
        return {
          stamp,
          changed,
          hasSecret: p.stamp === stamp && !!p.secret,
          auto: !changed && p.auto,
          verify: changed || p.verify,
          allowHttp: !changed && p.allowHttp,
          token: plan.token,
          authorization: plan.authorization,
          device: plan.device,
          revoke: plan.revoke,
          client: plan.client,
          callback: plan.callback,
          ...(g
            ? {
                uncertain: !!g.uncertain,
                acquired: g.acquired,
                expires: g.expires,
                scope: g.scope,
                refreshable:
                  !g.uncertain && (!!g.refresh || plan.grant === grants[1]),
              }
            : {}),
        };
      }
      if (input.op === "status") return status();
      const a = pending.get(input.attempt ?? "");
      const owned = a && a.key === key && a.session === session;
      if (input.op === "cancel") {
        if (owned) pending.delete(a.id);
        return status();
      }
      if (input.stamp !== stamp)
        throw new Problem(
          "OAuth configuration changed. Reload and review.",
          409,
        );
      if (input.op === "remove") {
        for (const [id, b] of pending) if (b.key === key) pending.delete(id);
        delete p.grant;
        await save();
        return status();
      }
      if (input.op === "settings") {
        if (input.secret !== undefined && !isText(input.secret, 65536))
          throw new Problem("Invalid secret.");
        if (
          changed ||
          input.secret !== undefined ||
          (typeof input.verify === "boolean" && p.verify !== input.verify) ||
          (typeof input.allowHttp === "boolean" &&
            p.allowHttp !== input.allowHttp)
        )
          delete p.grant;
        if (changed) {
          p.secret = "";
          p.verify = true;
          p.allowHttp = false;
          p.auto = false;
        }
        if (input.secret !== undefined) p.secret = input.secret;
        if (typeof input.auto === "boolean") p.auto = input.auto;
        if (typeof input.verify === "boolean") p.verify = input.verify;
        if (typeof input.allowHttp === "boolean") p.allowHttp = input.allowHttp;
        p.stamp = stamp;
        for (const [id, b] of pending) if (b.key === key) pending.delete(id);
        await save();
        return status();
      }
      if (changed)
        throw new Problem(
          "Review Personal credentials for the changed OAuth configuration.",
        );
      p.stamp = stamp;
      if (input.op === "reveal" && p.grant)
        return { ...status(), access: p.grant.access };
      if (input.op === "revoke" && p.grant && plan.revoke) {
        const g = p.grant;
        await exchange(
          ctx,
          p,
          plan.revoke,
          [
            ["token", g.refresh || g.access],
            ["token_type_hint", g.refresh ? "refresh_token" : "access_token"],
          ],
          "revoke",
        );
        delete p.grant;
        await save();
        return status();
      }
      if (input.op === "refresh") {
        await renew(ctx, p, save);
        return status();
      }
      const now = Date.now();
      if (input.op === "get") {
        if (plan.auth !== "none" && !p.secret)
          throw new Problem("Set your private client secret first.");
        requireTransport(plan.token, p);
        if (plan.grant === grants[1]) {
          p.grant = issued(
            await exchange(
              ctx,
              p,
              plan.token,
              [["grant_type", "client_credentials"]],
              "token",
            ),
            plan.scope,
            now,
          );
          await save();
          return status();
        }
        if (
          pending.size >= 256 ||
          [...pending.values()].some(
            (b) => b.key === key && b.expires > now && b.session === session,
          )
        )
          throw new Problem(
            "Authorization already in progress. Cancel it or wait for expiry.",
          );
        for (const [id, other] of pending)
          if (other.key === key) {
            const active = await pool.query(
              "SELECT 1 FROM sessions WHERE id=$1 AND expires_at>now()",
              [other.session],
            );
            if (active.rowCount && other.expires > now)
              throw new Problem(
                "Authorization already in progress. Cancel it or wait for expiry.",
              );
            pending.delete(id);
          }
        const b: Attempt = {
          language: callbackLanguage(input.language),
          id: random(),
          key,
          session,
          stamp,
          expires: now + 300000,
          state: random(),
          cookie: random(),
          verifier: random(),
          callback: plan.callback,
          issuer: plan.issuer,
          interval: 0,
          next: 0,
        };
        if (plan.grant === grants[0]) {
          requireTransport(plan.authorization, p);
          reply.header(
            "Set-Cookie",
            "tgam_flow_" +
              b.id +
              "=" +
              b.cookie +
              "; HttpOnly; SameSite=Lax; Max-Age=300; Path=" +
              new URL(plan.callback).pathname +
              (plan.callback.startsWith("https:") ? "; Secure" : ""),
          );
          pending.set(b.id, b);
          return { ...status(), attempt: b.id, url: authorize(plan, b) };
        }
        const d = await exchange(ctx, p, plan.device, [], "device");
        if (
          !isText(d.device_code) ||
          !d.device_code ||
          !isText(d.user_code, 128) ||
          !d.user_code ||
          !isText(d.verification_uri) ||
          !/^https?:\/\//.test(d.verification_uri) ||
          !URL.canParse(d.verification_uri) ||
          !Number.isSafeInteger(d.expires_in) ||
          !Number.isSafeInteger(d.interval ?? 5)
        )
          throw new Problem("Invalid device authorization response.");
        const verification = new URL(d.verification_uri);
        if (
          verification.username ||
          verification.password ||
          verification.hash ||
          Number(d.expires_in) <= 0 ||
          Number(d.interval ?? 5) < 1
        )
          throw new Problem("Invalid device verification URL or timeout.");
        requireTransport(d.verification_uri, p);
        b.device = d.device_code;
        b.expires = now + Math.min(3600, Number(d.expires_in)) * 1000;
        b.interval = Math.max(1, Number(d.interval ?? 5)) * 1000;
        b.next = now + b.interval;
        pending.set(b.id, b);
        return {
          ...status(),
          attempt: b.id,
          url: d.verification_uri,
          code: d.user_code,
          expires: b.expires,
        };
      }
      if (
        input.op !== "poll" ||
        !owned ||
        a.stamp !== stamp ||
        now >= a.expires
      )
        throw new Problem("Authorization expired or cancelled.");
      if (a.error) {
        pending.delete(a.id);
        throw providerError(a.error);
      }
      if ((!a.code && !a.device) || a.next > now)
        return { ...status(), attempt: a.id };
      pending.delete(a.id);
      const data = await exchange(
        ctx,
        p,
        plan.token,
        a.device
          ? [
              ["grant_type", "urn:ietf:params:oauth:grant-type:device_code"],
              ["device_code", a.device],
            ]
          : [
              ["grant_type", "authorization_code"],
              ["code", a.code ?? ""],
              ["redirect_uri", a.callback],
              ["code_verifier", a.verifier],
            ],
        "token",
      );
      if (a.device && data.error) {
        if (data.error === "slow_down") a.interval += 5000;
        a.next = Date.now() + a.interval;
        pending.set(a.id, a);
        return { ...status(), attempt: a.id };
      }
      p.grant = issued(data, plan.scope, now);
      await save();
      return status();
    });
  }
  async function send(
    ctx: Context,
    req: Prepared,
    familiar: string[],
    verify: boolean,
    confirmed?: string,
    deliberateOverride = false,
  ) {
    return locked(ctx, async (_, p, save) => {
      if (!p.grant || p.stamp !== fingerprint(ctx.plan))
        throw new Problem(
          "Get an OAuth token in Authorization before sending.",
        );
      const u = URL.parse(req.address);
      if (!u) throw new Problem("Invalid target URL.");
      const reasons = [];
      if (familiar.length && !familiar.includes(u.origin))
        reasons.push("Unfamiliar destination");
      if (
        u.protocol === "http:" ||
        (!verify && !(deliberateOverride && familiar.includes(u.origin)))
      )
        reasons.push("Unverified connection");
      const g = p.grant;
      if (g.expires !== null) {
        const remaining = g.expires - Date.now();
        if (remaining <= 0 && !p.auto) reasons.push("Expired token");
      }
      const stamp = fingerprint([u.origin, reasons, p.stamp, p.auto]);
      if (reasons.length && confirmed !== stamp)
        return {
          confirm:
            reasons.join(" · ") + " — send OAuth token to " + u.origin + "?",
          stamp,
        };
      if (
        p.auto &&
        g.expires !== null &&
        g.expires - Date.now() <= Math.min(60000, (g.expires - g.acquired) / 10)
      )
        await renew(ctx, p, save);
      if (!(await ctx.valid()))
        throw new Problem("Authorization context changed.", 409);
      const access = p.grant.access;
      req.headers.push(["Authorization", "Bearer " + access]);
      return { values: [access, p.grant.refresh, p.secret] };
    });
  }
  return {
    action,
    send,
    logout: (session: string) => {
      for (const [id, a] of pending)
        if (a.session === session) pending.delete(id);
    },
  };
}
