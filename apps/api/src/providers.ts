import { register, settings } from "./registration.js";
import {
  callbackMessages,
  callbackLanguage,
  type Language,
} from "../../../common/api/languages.js";
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import * as oidc from "openid-client";
import type { Pool, PoolClient } from "pg";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ProviderConfig, SignIn } from "../../../common/api/accounts.js";
import { deny, required, seal, unseal, token } from "./account-codes.js";
import { active } from "./accounts.js";
import { transaction } from "./database/transaction.js";
import { Problem } from "./library.js";
import { allowed } from "./execute.js";
import { desktop, loginLimiter, type sessions } from "./session.js";
type Body = Record<string, unknown>;
type Stored = ProviderConfig & { secret: Buffer; revision: string };
export async function saveProvider(db: PoolClient, b: Body, master: Buffer) {
  const key = required(b.key, 50);
  if (!/^[a-z0-9][a-z0-9-]{2,49}$/.test(key))
    throw new Problem(
      "Use a lowercase provider key (3–50 letters, digits or hyphens).",
    );
  if (b.remove === true) {
    await db.query("DELETE FROM providers WHERE key=$1", [key]);
    return { ok: true };
  }
  const github = b.github === true;
  const issuer = URL.parse(
    github ? "https://github.com" : required(b.issuer, 2048),
  );
  if (
    !issuer ||
    issuer.protocol !== "https:" ||
    issuer.username ||
    issuer.password ||
    issuer.search ||
    issuer.hash
  )
    throw new Problem("Use a valid HTTPS issuer.");
  const url = issuer.href.replace(/\/$/, ""),
    client = required(b.client);
  const {
    rows: [old],
  } = await db.query<Stored>("SELECT * FROM providers WHERE key=$1", [key]);
  if (
    old &&
    (old.github !== github || old.issuer !== url || old.client !== client)
  )
    throw new Problem("Create a new provider to change identity or client.");
  const secret = b.secret
    ? seal(master, "issuer:" + key, required(b.secret, 2048))
    : old?.secret;
  if (!secret) throw new Problem("Enter the client secret.");
  const icon = typeof b.icon === "string" ? b.icon : "";
  if (icon && !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(icon))
    throw new Problem("Choose a small PNG icon.");
  const color = (x: unknown) =>
    typeof x === "string" && /^#[a-f\d]{6}$/i.test(x) ? x : "";
  await db.query(
    `INSERT INTO providers(key,label,issuer,client,secret,enabled,icon,background,foreground,github,registration) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
 ON CONFLICT(key) DO UPDATE SET label=$2,secret=$5,enabled=$6,icon=$7,background=$8,foreground=$9,registration=$11,revision=gen_random_uuid()`,
    [
      key,
      required(b.label, 100),
      url,
      client,
      secret,
      b.enabled === true,
      icon,
      color(b.background),
      color(b.foreground),
      github,
      b.registration === true,
    ],
  );
  return { ok: true };
}
// Identity traffic has a distinct policy. Pin the verified address and never follow redirects.
const checked: oidc.CustomFetch = async (input, options) => {
  const u = new URL(input),
    host = u.hostname.replace(/^\[|\]$/g, "");
  if (u.protocol !== "https:" || u.username || u.password) deny();
  const addresses = await lookup(host, { all: true });
  const config = {
    public: true,
    privateTargets: (process.env.TGAM_OIDC_PRIVATE_TARGETS ?? "")
      .toLowerCase()
      .split(",")
      .map((s) => s.trim()),
  };
  if (
    !addresses[0] ||
    addresses.some(
      (a) => !allowed(a.address, u.hostname + ":" + (u.port || "443"), config),
    )
  )
    deny();
  const ip = addresses[0].address;
  const data = options.body
    ? Buffer.from(
        await new Response(
          options.body instanceof Uint8Array
            ? new Uint8Array(options.body)
            : options.body,
        ).arrayBuffer(),
      )
    : undefined;
  return new Promise((resolve, reject) => {
    const r = request(
      {
        hostname: ip,
        servername: host,
        port: u.port || 443,
        path: u.pathname + u.search,
        headers: {
          ...options.headers,
          host: u.host,
          "accept-encoding": "identity",
        },
        method: options.method,
        agent: false,
        signal: options.signal,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let length = 0;
        res.on("data", (part: Buffer) => {
          length += part.length;
          if (length > 1048576)
            res.destroy(new Error("Oversized OIDC response"));
          else chunks.push(part);
        });
        res.on("error", reject);
        res.on("end", () => {
          resolve(
            new Response(Buffer.concat(chunks), {
              status: res.statusCode ?? 500,
              headers: { "content-type": res.headers["content-type"] ?? "" },
            }),
          );
        });
      },
    );
    r.on("error", reject);
    r.end(data);
  });
};
type Attempt = {
  language: Language;
  provider: Stored;
  link: string;
  session: string;
  native: boolean;
  config: oidc.Configuration | null;
  profile?: {
    username: string;
    displayName: string;
    email: string;
    verified: boolean;
  };
  enroll?: string;
  expires: number;
  nonce: string;
  verifier: string;
  receipt: string;
  finish?: string;
  subject?: string;
  spent?: boolean;
};
function profile(claims: Record<string, unknown>) {
  const email = typeof claims.email === "string" ? claims.email : "";
  const username =
    typeof claims.preferred_username === "string"
      ? claims.preferred_username
      : (email.split("@")[0] ?? "");
  return {
    email,
    verified: claims.email_verified === true,
    username,
    displayName: typeof claims.name === "string" ? claims.name : username,
  };
}
async function githubAccount(
  a: Attempt,
  master: Buffer,
  redirect: string,
  code: string,
  requestProvider: oidc.CustomFetch,
) {
  const headers = { accept: "application/json", "user-agent": "TGAM" };
  const response = await requestProvider(
    "https://github.com/login/oauth/access_token",
    {
      method: "POST",
      headers: {
        ...headers,
        "content-type": "application/x-www-form-urlencoded",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
      body: new URLSearchParams({
        code,
        code_verifier: a.verifier,
        client_id: a.provider.client,
        client_secret: unseal(
          master,
          "issuer:" + a.provider.key,
          a.provider.secret,
        ),
        redirect_uri: redirect,
      }),
    },
  );
  if (!response.ok) deny();
  const access = required(((await response.json()) as Body).access_token, 2048);
  async function api(path: string) {
    const res = await requestProvider("https://api.github.com/user" + path, {
      method: "GET",
      body: null,
      headers: { ...headers, authorization: "Bearer " + access },
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) deny();
    return res.json() as Promise<unknown>;
  }
  const user = (await api("")) as Body;
  if (typeof user.id !== "number" || !Number.isSafeInteger(user.id)) deny();
  a.subject = String(user.id);
  if (a.provider.registration && !a.link) {
    const emails = (await api("/emails")) as Body[];
    const primary = emails.find(
      (e) => e.primary === true && e.verified === true,
    );
    a.profile = profile({
      preferred_username: user.login,
      name: user.name,
      email: primary?.email,
      email_verified: !!primary,
    });
  }
}
export function oidcRoutes(
  app: FastifyInstance,
  pool: Pool,
  base: string,
  master: Buffer,
  session: ReturnType<typeof sessions>,
  signIn: (
    db: PoolClient,
    user: Awaited<ReturnType<typeof active>>,
    req: FastifyRequest,
    reply: FastifyReply,
    remember: boolean,
  ) => Promise<SignIn>,
  requestProvider: oidc.CustomFetch = checked,
) {
  const attempts = new Map<string, Attempt>(),
    limit = loginLimiter();
  const callback = (key: string) =>
    base + "/api/auth/oidc/" + key + "/callback";
  app.post<{ Body: Body }>("/auth/start", async (req) => {
    const key = required(req.body.key);
    for (const [k, a] of attempts)
      if (a.expires < Date.now()) attempts.delete(k);
    if (attempts.size >= 100 || !limit.enter("start"))
      throw new Problem("Try again later.", 429);
    try {
      const link =
        req.body.link === true
          ? ((await session.current(req)) ?? deny()).id
          : "";
      const {
        rows: [p],
      } = await pool.query<Stored>(
        "SELECT * FROM providers WHERE key=$1 AND enabled",
        [key],
      );
      if (!p) deny();
      const config = p.github
        ? null
        : await oidc.discovery(
            new URL(p.issuer),
            p.client,
            unseal(master, "issuer:" + key, p.secret),
            undefined,
            {
              [oidc.customFetch]: requestProvider,
              execute: [oidc.enableNonRepudiationChecks],
              timeout: 12,
            },
          );
      const verifier = oidc.randomPKCECodeVerifier(),
        nonce = token(),
        state = token(),
        receipt = token();
      const signup = p.registration && !link;
      const params = {
        redirect_uri: callback(key),
        state,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: "S256",
      };
      const url = config
        ? oidc.buildAuthorizationUrl(config, {
            ...params,
            scope: signup ? "openid profile email" : "openid",
            nonce,
          })
        : new URL("https://github.com/login/oauth/authorize");
      if (!config)
        url.search = new URLSearchParams({
          ...params,
          client_id: p.client,
          scope: signup ? "user:email" : "",
        }).toString();
      if (url.protocol !== "https:") deny();
      attempts.set(state, {
        language: callbackLanguage(req.body.language),
        provider: p,
        link,
        session: link ? ((await session.binding(req)) ?? deny()) : "",
        native: desktop(req),
        expires: Date.now() + 300000,
        config,
        verifier,
        nonce,
        receipt,
      });
      return { url: url.href, receipt };
    } catch {
      throw new Problem(
        "Provider unavailable. Check issuer, certificate, network policy and credentials.",
        502,
      );
    } finally {
      limit.leave("start", true);
    }
  });
  app.get<{ Params: { key: string } }>(
    "/auth/oidc/:key/callback",
    async (req, reply) => {
      reply
        .header("Referrer-Policy", "no-referrer")
        .header("Content-Security-Policy", "default-src 'none'");
      const url = new URL(callback(req.params.key));
      url.search = new URL(req.url, "https://local.invalid").search;
      const state = url.searchParams.get("state") ?? "",
        a = attempts.get(state);
      if (
        !a ||
        a.spent ||
        a.expires < Date.now() ||
        a.provider.key !== req.params.key
      )
        deny();
      a.spent = true;
      try {
        if (!a.config)
          await githubAccount(
            a,
            master,
            callback(req.params.key),
            required(url.searchParams.get("code"), 2048),
            requestProvider,
          );
        else {
          const result = await oidc.authorizationCodeGrant(a.config, url, {
            expectedNonce: a.nonce,
            expectedState: state,
            pkceCodeVerifier: a.verifier,
            idTokenExpected: true,
          });
          const claims = result.claims();
          a.subject = required(claims?.sub);
          if (claims && a.provider.registration && !a.link) {
            const extra =
              !claims.email && a.config.serverMetadata().userinfo_endpoint
                ? await oidc.fetchUserInfo(
                    a.config,
                    result.access_token,
                    a.subject,
                  )
                : {};
            a.profile = profile({ ...claims, ...extra });
          }
        }
        a.finish = randomBytes(12).toString("base64url");
        return await reply
          .type("text/plain")
          .send(
            "TG API Manager • " +
              callbackMessages[a.language].code +
              "\n\n" +
              a.finish,
          );
      } catch {
        attempts.delete(state);
        throw new Problem("Provider response could not be verified.", 403);
      }
    },
  );
  app.post<{ Body: Body }>("/auth/finish", async (req, reply) => {
    const b = req.body,
      receipt = required(b.enroll ?? b.receipt);
    const match = [...attempts].find(
      ([, a]) => (a.enroll ?? a.receipt) === receipt,
    );
    if (!match) deny();
    const [state, a] = match;
    if (
      a.expires < Date.now() ||
      !a.subject ||
      !a.finish ||
      a.native !== desktop(req) ||
      (a.enroll ? b.enroll !== a.enroll : a.finish !== required(b.code).trim())
    )
      deny();
    const subject = a.subject;
    const registering = !!a.enroll;
    attempts.delete(state);
    try {
      return await transaction(pool, async (db) => {
        const key = a.provider.key;
        if (
          !(
            await db.query(
              "SELECT key FROM providers WHERE key=$1 AND enabled AND revision=$2 FOR SHARE",
              [key, a.provider.revision],
            )
          ).rowCount
        )
          deny();
        if (a.link) {
          if (
            (await session.binding(req, db)) !== a.session ||
            (await session.current(req, db))?.id !== a.link
          )
            deny();
          await db.query("INSERT INTO identities VALUES($1,$2,$3)", [
            key,
            a.subject,
            a.link,
          ]);
          return { linked: true };
        }
        const {
          rows: [identity],
        } = await db.query<{ user_id: string }>(
          "SELECT user_id FROM identities WHERE provider=$1 AND subject=$2",
          [key, a.subject],
        );
        if (identity && registering) deny();
        if (
          !identity &&
          a.provider.registration &&
          a.profile &&
          !b.resumeUser
        ) {
          if (!a.enroll) {
            const { registration: r } = await settings(db);
            a.enroll = token();
            attempts.set(state, a);
            reply.code(202);
            return {
              enroll: a.enroll,
              username: a.profile.username,
              displayName: a.profile.displayName,
              email: a.profile.email,
              requireEmail: r.requireEmail || !!r.domains,
            };
          }
          const enrollment = await register(db, b, master, base, {
            key,
            subject,
            email: a.profile.email,
            verified: a.profile.verified,
          });
          if (enrollment.pending !== "ready") {
            reply.code(202);
            return enrollment;
          }
          const {
            rows: [created],
          } = await db.query<{ user_id: string }>(
            "SELECT user_id FROM identities WHERE provider=$1 AND subject=$2",
            [key, subject],
          );
          return signIn(
            db,
            await active(db, created?.user_id ?? deny()),
            req,
            reply,
            b.remember === true,
          );
        }
        if (!identity)
          throw new Problem(
            "Sign in locally and link this identity in Account security first.",
            403,
          );
        if (b.resumeUser && b.resumeUser !== identity.user_id) deny();
        return signIn(
          db,
          await active(db, identity.user_id),
          req,
          reply,
          b.remember === true,
        );
      });
    } catch (error) {
      // Let the user correct a taken username or invalid field without repeating consent.
      if (
        registering &&
        a.expires > Date.now() &&
        ((error instanceof Problem && error.status === 400) ||
          (error instanceof Error && "code" in error && error.code === "23505"))
      )
        attempts.set(state, a);
      throw error;
    }
  });
}
