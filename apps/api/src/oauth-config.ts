import { available } from "../../../common/api/environments.js";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import {
  blankOAuth,
  clientMethods,
  extras,
  grants,
  type OAuth,
  type Plan,
} from "../../../common/api/oauth.js";
import {
  lineage,
  type Entry,
  type Field,
  type Item,
} from "../../../common/api/rest.js";
import { effective } from "../../../common/api/prepare.js";
import {
  conflict,
  entries,
  isText,
  Problem,
  unavailable,
  uuid,
  validRows,
  validate,
} from "./library.js";

const managed =
  /^(grant_type|response_type|response_mode|redirect_uri|state|code|code_challenge(_method)?|code_verifier|client(_id|_secret|_assertion(_type)?)|token(_type_hint)?|refresh_token|access_token|scope|resource|device_code|request(_uri)?|iss)$/i;
const blockedHeader =
  /^(authorization|cookie|proxy-.*|host|connection|content-.*|transfer-encoding|x-tgam-.*|expect|upgrade|accept-encoding|te|trailer|keep-alive)$/i;
export async function configure(
  db: PoolClient,
  w: string,
  c: OAuth | null,
  remove = false,
  importId?: string,
) {
  if (
    !c ||
    !Number.isInteger(c.revision) ||
    c.revision < 0 ||
    !isText(c.id, 36) ||
    (remove && !c.id) ||
    !(c.id === "" ? c.revision === 0 : uuid.test(c.id))
  )
    throw new Problem("Invalid OAuth revision.");
  if (remove) {
    if (
      (
        await db.query(
          "SELECT 1 FROM rest_items WHERE workspace_id=$1 AND settings->'auth'->>'mode'='OAuth 2.0' AND settings->'auth'->>'key'=$2",
          [w, c.id],
        )
      ).rowCount
    )
      throw new Problem(
        "Remove existing references before deleting this configuration.",
      );
    if (
      !(
        await db.query(
          "DELETE FROM oauth_configurations WHERE workspace_id=$1 AND id=$2 AND revision=$3",
          [w, c.id, c.revision],
        )
      ).rowCount
    )
      conflict();
    return;
  }
  const defaults = blankOAuth();
  if (
    !isText(c.name, 150) ||
    !c.name.trim() ||
    !grants.includes(c.grant) ||
    !Number.isInteger(c.port) ||
    c.port < 0 ||
    c.port > 65535 ||
    Object.keys(c).some((k) => !Object.hasOwn(defaults, k)) ||
    Object.entries(defaults).some(
      ([k, v]) => typeof v === "string" && !isText(c[k as keyof OAuth]),
    ) ||
    ([c.web, c.desktop] as (OAuth["web"] | null)[]).some(
      (r) =>
        !r ||
        !isText(r.client) ||
        !clientMethods.includes(r.auth) ||
        Object.keys(r).some((k) => !["client", "auth"].includes(k)) ||
        (c.grant === grants[1] && r.auth === "none"),
    )
  )
    throw new Problem(
      "Check the configuration name, client authentication and callback port.",
    );
  for (const k of extras) {
    const rows = c[k];
    if (
      !validRows(rows) ||
      rows.length > 50 ||
      rows.some(
        (r) =>
          !r.key ||
          !/^[\w.!#$%&'*+^|~-]+$/.test(r.key) ||
          (k === "tokenHeaders" ? blockedHeader : managed).test(r.key) ||
          Object.keys(r).some(
            (x) => !["key", "value", "description", "enabled"].includes(x),
          ),
      )
    )
      throw new Problem(
        "Check additional parameter names. Managed fields cannot be overridden.",
      );
  }
  const { id, name, revision, ...definition } = c;
  const params = [w, name.trim(), definition];
  const result = id
    ? await db.query<{ id: string }>(
        "UPDATE oauth_configurations SET name=$2,definition=$3,revision=revision+1 WHERE workspace_id=$1 AND id=$4 AND revision=$5 RETURNING id",
        [...params, id, revision],
      )
    : await db.query<{ id: string }>(
        "INSERT INTO oauth_configurations(workspace_id,name,definition,id) VALUES ($1,$2,$3,coalesce($4,gen_random_uuid())) RETURNING id",
        [...params, importId],
      );
  if (!result.rows[0]) conflict();
  return result.rows[0];
}
function endpoint(raw: string) {
  const url = URL.parse(raw);
  if (
    !url ||
    !/^https?:\/\//i.test(raw) ||
    /[\r\n\\]/.test(raw) ||
    url.port === "0" ||
    url.username ||
    url.password ||
    raw.includes("#") ||
    raw.length > 8192 ||
    [...url.searchParams.keys()].some((k) => managed.test(k))
  )
    throw new Problem("Check OAuth endpoints and managed parameters.");
  return url;
}
export function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
export async function resolveOAuth(
  db: PoolClient,
  w: string,
  item: Item,
  environment: string | null,
  native: boolean,
  base: URL,
  tree?: Entry[],
) {
  validate(item, true);
  tree ??= await entries(db, w);
  if (
    !["collection", "folder", "request"].includes(item.kind) ||
    (item.id && !tree.some((e) => e.id === item.id && e.kind === item.kind))
  )
    unavailable();
  const env = tree.find(
    (e) => e.kind === "environment" && e.id === environment,
  );
  if (
    (environment !== null && !env) ||
    (item.parent &&
      !tree.some(
        (e) =>
          e.id === item.parent && ["folder", "collection"].includes(e.kind),
      ))
  )
    unavailable();
  const parents = lineage(tree, item.parent);
  const chain = [...parents, item];
  if (env && !available(env, chain)) unavailable();
  const auth = effective(chain).auth?.config;
  if (auth?.mode !== "OAuth 2.0" || !auth.key)
    throw new Problem("Select an OAuth configuration.");
  const c = (
    await db.query<{ definition: OAuth }>(
      "SELECT definition FROM oauth_configurations WHERE workspace_id=$1 AND id=$2",
      [w, auth.key],
    )
  ).rows[0]?.definition;
  if (!c) unavailable();
  // Never expand a private request override into browser URLs or provider metadata.
  const values = new Map<string, string>();
  for (const source of [
    tree.find((e) => e.kind === "workspace"),
    ...chain,
    env,
  ])
    for (const f of source?.settings.variables ?? [])
      if (f.enabled) values.set(f.key, f.value);
  let budget = 131072;
  function sub(s: string) {
    const result = s.replace(/\{\{([^{}]+)\}\}/g, (_, key: string) => {
      const v = values.get(key.trim());
      if (v === undefined)
        throw new Problem("Missing shared OAuth variable: " + key.trim());
      budget -= v.length;
      if (budget < 0) throw new Problem("OAuth configuration too large.");
      return v;
    });
    budget -= s.length;
    if (budget < 0) throw new Problem("OAuth configuration too large.");
    return result;
  }
  const { auth: method, client } = native ? c.desktop : c.web;
  const pairs = (rows: Field[]) =>
    rows
      .filter((r) => r.enabled)
      .map((r): [string, string] => [r.key, sub(r.value)]);
  const plan: Plan = {
    id: auth.key,
    environment,
    grant: c.grant,
    auth: method,
    client: sub(client),
    port: native ? c.port : 0,
    authorization:
      c.grant === grants[0]
        ? sub(
            native && c.desktopAuthorization
              ? c.desktopAuthorization
              : c.authorization,
          )
        : "",
    device: c.grant === grants[2] ? sub(c.device) : "",
    token: sub(c.token),
    revoke: sub(c.revoke),
    scope: sub(c.scope),
    issuer: sub(c.issuer),
    resourcesList: sub(c.resources).split(/\s+/).filter(Boolean),
    authorizationParams: pairs(c.authorizationParams),
    tokenParams: pairs(c.tokenParams),
    deviceParams: pairs(c.deviceParams),
    refreshParams: pairs(c.refreshParams),
    tokenHeaders: pairs(c.tokenHeaders),
    callback: "",
  };
  if (!plan.client.trim())
    throw new Problem("Enter the OAuth client ID for this execution location.");
  endpoint(plan.token);
  if (c.grant === grants[0]) {
    endpoint(plan.authorization);
    const path =
      "/oauth/callback/" +
      fingerprint([plan.issuer, plan.authorization, plan.token]).slice(0, 32);
    plan.callback = native
      ? path
      : base.origin + base.pathname.replace(/\/$/, "") + "/api" + path;
  }
  if (c.grant === grants[2]) endpoint(plan.device);
  if (plan.issuer && endpoint(plan.issuer).search)
    throw new Problem("Invalid issuer URL.");
  if (plan.revoke) endpoint(plan.revoke);
  if (plan.resourcesList.some((s) => !URL.canParse(s) || s.includes("#")))
    throw new Problem("Enter absolute resource URIs without fragments.");
  const familiar =
    parents.findLast((p) => p.settings.familiar !== undefined)?.settings
      .familiar ?? [];
  return {
    plan,
    familiar: familiar
      .filter((v) => v.trim())
      .map((v) => endpoint(sub(v.trim())).origin),
  };
}
