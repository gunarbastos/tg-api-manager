import { useState } from "react";
import {
  newItem,
  type SignedMode,
  type Result,
  type Item,
} from "../../../common/api/rest";
import type { Client } from "./client";
import { tr } from "./i18n";
import { Code } from "./edit/Code";
import { desktop, local, localExecution } from "./platform";

const defaults: Record<SignedMode, Record<string, unknown>> = {
  JWT: {
    algorithm: "HS256",
    key: "{{jwtKey}}",
    header: {},
    claims: {},
    timestamps: true,
    expiresIn: 3600,
    placement: "header",
    prefix: "Bearer",
  },
  "AWS Signature v4": {
    accessKey: "{{accessKey}}",
    secretKey: "{{secretKey}}",
    sessionToken: "",
    region: "us-east-1",
    service: "s3",
    placement: "header",
    timestamp: "",
    expires: 900,
    payloadHash: "",
  },
  Digest: {
    username: "{{username}}",
    password: "{{password}}",
    automatic: true,
    realm: "",
    nonce: "",
    algorithm: "SHA-256",
    qop: "",
    nc: "00000001",
    cnonce: "",
  },
  "OAuth 1.0a": {
    consumerKey: "{{consumerKey}}",
    consumerSecret: "{{consumerSecret}}",
    token: "",
    tokenSecret: "",
    signatureMethod: "HMAC-SHA1",
    placement: "header",
    realm: "",
    nonce: "",
    timestamp: "",
  },
  Hawk: {
    id: "{{hawkId}}",
    key: "{{hawkKey}}",
    algorithm: "sha256",
    payloadHash: true,
    nonce: "",
    timestamp: "",
    app: "",
    ext: "",
    dlg: "",
  },
  NTLM: {
    username: "{{username}}",
    password: "{{password}}",
    domain: "",
    workstation: "",
    version: 2,
  },
  Negotiate: {
    service: "HTTP",
    spn: "",
    kerberosOnly: false,
    ntlmFallback: false,
  },
  "Akamai EdgeGrid": {
    clientToken: "{{clientToken}}",
    clientSecret: "{{clientSecret}}",
    accessToken: "{{accessToken}}",
    headers: [],
    maxBody: 131072,
    timestamp: "",
    nonce: "",
  },
};
const choices: Partial<
  Record<SignedMode, Record<string, (string | boolean | number)[]>>
> = {
  JWT: {
    algorithm: [
      "HS256",
      "HS384",
      "HS512",
      "RS256",
      "RS384",
      "RS512",
      "PS256",
      "PS384",
      "PS512",
      "ES256",
      "ES384",
      "ES512",
      "EdDSA",
      "none",
    ],
    placement: ["header", "query"],
  },
  "AWS Signature v4": { placement: ["header", "query"] },
  Digest: {
    automatic: [true, false],
    algorithm: [
      "MD5",
      "MD5-sess",
      "SHA-256",
      "SHA-256-sess",
      "SHA-512-256",
      "SHA-512-256-sess",
    ],
    qop: ["", "auth", "auth-int"],
  },
  "OAuth 1.0a": {
    signatureMethod: [
      "HMAC-SHA1",
      "RSA-SHA1",
      "PLAINTEXT",
      "HMAC-SHA256",
      "HMAC-SHA512",
    ],
    placement: ["header", "query", "form"],
  },
  Hawk: { algorithm: ["sha1", "sha256"], payloadHash: [true, false] },
  NTLM: { version: [2, 1] },
  Negotiate: { kerberosOnly: [false, true], ntlmFallback: [false, true] },
};
const stringify = (v: unknown) => JSON.stringify(v, null, 2);
export const authDefaults = (mode: SignedMode) => stringify(defaults[mode]);
function parse(value: string) {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      return parsed as Record<string, unknown>;
  } catch {
    /* Keep editing incomplete JSON. */
  }
  return undefined;
}
export interface AuthContext {
  c: Client;
  item: Item;
}
export function SignedEditor({
  mode,
  value,
  set,
  context,
}: {
  mode: SignedMode;
  value: string;
  set: (s: string) => void;
  context: AuthContext | undefined;
}) {
  const fields = parse(value);
  return (
    <>
      <p className="note">
        {tr(
          "Use variable references for secrets. Literal values are saved with this item.",
        )}
      </p>
      {mode === "NTLM" &&
        context &&
        localExecution() &&
        navigator.userAgent.includes("Windows") && (
          <SessionChoice {...context} />
        )}
      {fields &&
        Object.entries(choices[mode] ?? {}).map(([key, list]) => (
          <label key={key}>
            {key}
            <select
              value={String(fields[key])}
              onChange={(e) => {
                const selected = list.find((v) => String(v) === e.target.value);
                const data = { ...fields, [key]: selected };
                if (
                  mode === "JWT" &&
                  key === "algorithm" &&
                  selected === "none"
                )
                  data.key = "";
                set(stringify(data));
              }}
            >
              {!list.some((v) => v === fields[key]) && (
                <option value={String(fields[key])}>
                  {stringify(fields[key])}
                </option>
              )}
              {list.map((v) => (
                <option key={String(v)} value={String(v)}>
                  {v === "" ? tr("Automatic") : String(v)}
                </option>
              ))}
            </select>
          </label>
        ))}
      <Code
        id={"authorization-" + mode}
        label={tr("Signing parameters")}
        lang="JSON"
        template
        value={value}
        set={set}
      />
      {mode === "OAuth 1.0a" && context && (
        <OAuthExchange
          key={value + (context.c.environmentFor(context.item) ?? "")}
          {...context}
          fields={fields}
        />
      )}
    </>
  );
}

interface Pair {
  token: string;
  tokenSecret: string;
}
function OAuthExchange({
  c,
  item,
  fields,
}: AuthContext & { fields: Record<string, unknown> | undefined }) {
  const [requestURL, request] = useState(""),
    [authorizeURL, authorize] = useState(""),
    [accessURL, access] = useState("");
  const [verifier, verify] = useState(""),
    [pending, busy] = useState(false);
  const [temporary, received] = useState<Pair>(),
    [issued, finish] = useState<Pair>();
  function exchange() {
    if (!fields || pending) return;
    const target = newItem(
      "request",
      item.kind === "request" ? item.parent : item.id || item.parent,
    );
    target.request.method = "POST";
    target.request.base = temporary ? accessURL : requestURL;
    const params = {
      ...fields,
      placement: "header",
      ...(temporary
        ? { ...temporary, verifier, callback: "" }
        : { token: "", tokenSecret: "", callback: "oob", verifier: "" }),
    };
    target.settings.auth = {
      mode: "OAuth 1.0a",
      key: "",
      query: false,
      value: JSON.stringify(params),
    };
    busy(true);
    c.run(async () => {
      try {
        const response = await c.call<Result>(
          "/execute",
          {
            item: target,
            environment: c.environmentFor(item),
            timeout: 30,
            verify: true,
          },
          "POST",
        );
        const data = new URLSearchParams(response.body);
        const token = data.get("oauth_token"),
          tokenSecret = data.get("oauth_token_secret");
        if (
          !(response.status >= 200 && response.status < 300) ||
          !token ||
          tokenSecret === null
        )
          throw Error(tr("The endpoint did not return OAuth credentials."));
        if (temporary) {
          finish({ token, tokenSecret });
          received(undefined);
          verify("");
        } else received({ token, tokenSecret });
      } finally {
        busy(false);
      }
    });
  }
  function open() {
    if (!temporary) return;
    c.run(async () => {
      const url = new URL(authorizeURL);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw Error(tr("Invalid authorization URL."));
      url.searchParams.set("oauth_token", temporary.token);
      if (desktop) await local("external", url.href);
      else window.open(url.href, "_blank", "noopener,noreferrer");
    });
  }
  return (
    <details>
      <summary>{tr("Obtain OAuth 1.0a credentials")}</summary>
      {!temporary && !issued && (
        <label>
          {tr("Temporary credentials URL")}
          <input
            value={requestURL}
            onChange={(e) => {
              request(e.target.value);
            }}
          />
        </label>
      )}
      {temporary && (
        <>
          <label>
            {tr("Authorization URL")}
            <input
              value={authorizeURL}
              onChange={(e) => {
                authorize(e.target.value);
              }}
            />
          </label>
          <button disabled={!authorizeURL} onClick={open}>
            {tr("Open authorization URL")}
          </button>
          <label>
            {tr("OAuth verifier")}
            <input
              value={verifier}
              onChange={(e) => {
                verify(e.target.value);
              }}
            />
          </label>
          <label>
            {tr("Access token URL")}
            <input
              value={accessURL}
              onChange={(e) => {
                access(e.target.value);
              }}
            />
          </label>
        </>
      )}
      {!issued ? (
        <button
          disabled={
            pending ||
            !fields ||
            !(temporary ? accessURL && verifier : requestURL)
          }
          onClick={exchange}
        >
          {temporary
            ? tr("Exchange verifier")
            : tr("Request temporary credentials")}
        </button>
      ) : (
        <>
          <p className="note">
            {tr(
              "Copy these credentials to personal variables before leaving this editor.",
            )}
          </p>
          <label>
            {tr("Access token")}
            <input
              type="password"
              readOnly
              value={issued.token}
              onClick={(e) => {
                e.currentTarget.select();
              }}
            />
          </label>
          <label>
            {tr("Token secret")}
            <input
              type="password"
              readOnly
              value={issued.tokenSecret}
              onClick={(e) => {
                e.currentTarget.select();
              }}
            />
          </label>
        </>
      )}
      {(temporary || issued) && (
        <button
          onClick={() => {
            received(undefined);
            finish(undefined);
            verify("");
          }}
          disabled={pending}
        >
          {tr("Clear")}
        </button>
      )}
    </details>
  );
}

function SessionChoice({ c, item }: AuthContext) {
  const environment = c.environmentFor(item);
  const key = "tgam.ntlm." + item.id;
  const entry = c.library.personal.find(
    (row) => row.environment === environment && row.key === key,
  );
  const [pending, busy] = useState(false);
  return (
    <label>
      <input
        type="checkbox"
        disabled={!item.id || pending}
        checked={!!entry}
        onChange={() => {
          busy(true);
          c.run(async () => {
            try {
              if (entry)
                await c.call(
                  "/personal/" + entry.id,
                  { revision: entry.revision },
                  "DELETE",
                );
              else
                await c.call(
                  "/personal",
                  { key, environment, value: "session", revision: 0 },
                  "POST",
                );
              await c.refresh();
            } finally {
              busy(false);
            }
          });
        }}
      />
      {tr("Current Windows session") + " · " + tr("Only me")}
      {!item.id && (
        <small>{tr("Save this item before setting an override.")}</small>
      )}
    </label>
  );
}
