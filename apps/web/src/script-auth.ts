import type { Client } from "./client";
import type { Item } from "../../../common/api/rest";
import type { OAuthStatus } from "../../../common/api/oauth";
export async function scriptAuthCall(
  c: Client,
  item: Item,
  environment: string | null,
  op: string,
  payload: unknown,
  signal: AbortSignal,
) {
  if (!payload || typeof payload !== "object")
    throw Error("Invalid credential operation.");
  if (op === "personalCrypto") {
    if (c.automation && !c.automation.overrides)
      throw Error("Personal overrides are disabled.");
    return c.call(
      "/script-key",
      { environment, parent: item.parent, payload },
      "POST",
      signal,
    );
  }
  if (c.automation && !c.automation.oauth) throw Error("OAuth is disabled.");
  if (
    op !== "oauth" ||
    !("id" in payload) ||
    !("op" in payload) ||
    !["status", "refresh"].includes(String(payload.op))
  )
    throw Error("Invalid OAuth operation.");
  const cfg = c.library.oauth?.find((x) => x.id === payload.id);
  if (!cfg) throw Error("Unknown OAuth configuration.");
  const context = {
    environment,
    item: {
      ...item,
      settings: {
        ...item.settings,
        auth: { mode: "OAuth 2.0", key: cfg.id, value: "", query: false },
      },
    },
  };
  let s = await c.call<OAuthStatus>(
    "/oauth",
    { ...context, op: "status" },
    "POST",
    signal,
  );
  if (payload.op === "refresh") {
    if (!s.refreshable) throw Error("This grant cannot be refreshed.");
    s = await c.call<OAuthStatus>(
      "/oauth",
      { ...context, op: "refresh", stamp: s.stamp },
      "POST",
      signal,
    );
  }
  return {
    mode: "OAuth 2.0",
    name: cfg.name,
    grant: s.grant,
    placement: cfg.placement,
    prefix: cfg.headerPrefix,
    available: s.acquired !== undefined || s.hasVariableToken === true,
    expires: s.expires ?? null,
    expired: s.expires != null && s.expires <= Date.now(),
    refreshable: !!s.refreshable,
    scope: s.scope,
    changed: s.changed,
    uncertain: s.uncertain,
  };
}
