import { toast } from "./feedback";
import { tr } from "./i18n";
import { desktop, local, localExecution, platform } from "./platform";
import {
  TargetJar,
  type CookiePolicy,
  type CookieUpdate,
} from "../../../common/api/target-cookies";
import type { Client } from "./client";
import type { SerializedCookie } from "tough-cookie";

type Preferences = CookiePolicy & { automatic: boolean };
type Stored = { persistent: boolean; rows: SerializedCookie[] };
// Desktop webviews are ephemeral. Keep persistent cookie values in the
// account vault, and hydrate only workspaces this window has opened.
const loaded = new Map<string, Promise<void>>();
const saved = new Map<string, Record<string, string>>();
const policyKey = (user: string) =>
  "tgam-cookie-policy-" + JSON.stringify([platform.server, user]);
const jarKey = (c: Client) =>
  JSON.stringify([platform.server, c.user, c.workspace]);
const warning = () => {
  toast(tr("Cookie storage unavailable."));
};
export async function restoreTargetCookies(c: Client) {
  const id = jarKey(c);
  let ready = loaded.get(id);
  if (!ready) {
    const personal = policyKey(c.user);
    ready = Promise.all([
      local<Record<string, string> | null>("cookies-read", null, c.workspace),
      local<string | null>("cookies-policy-read"),
    ])
      .then(([rows, policy]) => {
        saved.set(id, rows ?? {});
        if (policy) localStorage.setItem(personal, policy);
      })
      .catch(warning);
    loaded.set(id, ready);
  }
  return ready;
}
let pending = Promise.resolve();
function write(c: Client, action: string, data: string, workspace = "") {
  const server = platform.server;
  pending = pending
    .then(async () => {
      if (c.user === platform.user && server === platform.server)
        await local(action, JSON.parse(data) as unknown, workspace);
    })
    .catch(warning);
}
export function cookieScope(c: Client, environment: string | null) {
  const host = desktop
    ? "Desktop"
    : localExecution()
      ? "Local Connector"
      : "Server";
  const personal = policyKey(c.user);
  const id = jarKey(c);
  const key =
    "tgam-target-cookies-" +
    JSON.stringify([platform.server, c.user, c.workspace, environment, host]);
  function policy(): Preferences {
    const text = localStorage.getItem(personal);
    return text
      ? (JSON.parse(text) as Preferences)
      : { automatic: true, access: "current", domains: [] };
  }
  function read() {
    const previous =
      (desktop ? saved.get(id)?.[key] : localStorage.getItem(key)) ??
      sessionStorage.getItem(key);
    const state: Stored = previous
      ? (JSON.parse(previous) as Stored)
      : { persistent: false, rows: [] };
    return {
      jar: new TargetJar(state.rows, policy()),
      persistent: state.persistent,
    };
  }
  function save({ jar, persistent }: ReturnType<typeof read>) {
    const data = JSON.stringify({ persistent, rows: jar.serialize() });
    if (desktop) {
      const rows = saved.get(id);
      if (!rows && persistent) {
        warning();
        return;
      }
      if (rows && (persistent || Object.hasOwn(rows, key))) {
        if (persistent) rows[key] = data;
        else Reflect.deleteProperty(rows, key);
        write(c, "cookies-write", JSON.stringify(rows), c.workspace);
      }
      if (persistent) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, data);
      return;
    }
    (persistent ? localStorage : sessionStorage).setItem(key, data);
    (persistent ? sessionStorage : localStorage).removeItem(key);
  }
  return {
    host,
    policy,
    read,
    save,
    setPolicy(value: Preferences) {
      const data = JSON.stringify(value);
      localStorage.setItem(personal, data);
      if (desktop) write(c, "cookies-policy-write", JSON.stringify(data));
    },
    send(disabled?: boolean) {
      if (disabled || !policy().automatic) return {};
      const { jar } = read();
      return localExecution()
        ? { localCookies: jar.netscape() }
        : {
            cookieJar: jar.serialize(),
            cookieRules: {
              legacy: !!policy().legacy,
              insecure: !!policy().insecure,
            },
          };
    },
    capture(updates: CookieUpdate[]) {
      if (!updates.length) return;
      const current = read();
      for (const [url, line] of updates) current.jar.set(url, line, true);
      save(current);
    },
    call(domain: string, payload: unknown) {
      const current = read();
      const result = current.jar.call(policy(), domain, payload);
      if (
        payload &&
        typeof payload === "object" &&
        "op" in payload &&
        payload.op !== "list" &&
        payload.op !== "get"
      )
        save(current);
      return result;
    },
  };
}
