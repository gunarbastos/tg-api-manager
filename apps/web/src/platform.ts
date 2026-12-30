import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Item, Result } from "../../../common/api/rest";

export const desktop = isTauri();
export const prefix = desktop
  ? ""
  : (
      (typeof document === "undefined"
        ? undefined
        : document.querySelector("base")?.getAttribute("href")) ??
      import.meta.env.BASE_URL
    ).replace(/\/$/, "");
export interface Profile {
  id: string;
  name: string;
  url: string;
}
export interface Profiles {
  applePasswords: boolean;
  selected: string;
  servers: Profile[];
  saved: string;
  secure: boolean;
  warning: string;
  choice: string;
  opened?: boolean;
}
export const platform = {
  applePasswords: false,
  version: "",
  server: "",
  name: "",
  user: "",
  warning: "",
  access: true,
  layout: null as string | null,
  locked: false,
};
export const defaults = {
  restore: true,
  recovery: true,
  preserve: false,
  history: true,
  entries: 1000,
  days: 30,
  mb: 500,
};
export const preferences = { ...defaults };
export interface HistoryEntry {
  responses?: import("../../../common/api/rest").ResponseIdentity[];
  skipped?: boolean;
  cancelled?: boolean;
  executionFailed?: boolean;
  scriptErrors?: import("../../../common/api/scripts").EventLine[];
  item: Item;
  environment: string | null;
  result: Result | null;
  failure: string;
  time: number;
}
export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function errorMessage(error: unknown) {
  return typeof error === "string"
    ? error
    : error instanceof RequestError
      ? error.message
      : "Could not reach TGAM. Try again.";
}
export function profiles(action = "list", data: object = {}) {
  return invoke<Profiles>("profiles", { action, data });
}
export function choosePassword() {
  return invoke<string | null>("profiles", {
    action: "choosePassword",
    data: { server: platform.server },
  });
}
export async function local<T = void>(
  action: string,
  value?: unknown,
  workspace = "",
  record = "",
) {
  if (
    !desktop ||
    (!platform.access &&
      action !== "retry-storage" &&
      !action.startsWith("bridge-"))
  )
    throw new RequestError(0, "Secure local storage unavailable.");
  return invoke<T>("local", {
    data: {
      action,
      value,
      workspace,
      record,
      user: platform.user,
      server: platform.server,
    },
  });
}
export async function call<T>(
  path: string,
  body?: object,
  verb = "POST",
  signal?: AbortSignal,
  // Desktop clears its account binding when the server revokes a session.
  // Authentication can resume before that binding exists again.
  user = path === "/auth/login" ||
  (desktop &&
    platform.locked &&
    (path.startsWith("/auth/") || path === "/session-policy"))
    ? ""
    : platform.user,
  automation?: { http: number },
): Promise<T> {
  const method = body ? verb : "GET";
  try {
    if (desktop) {
      const id = crypto.randomUUID();
      const abort = () => {
        void invoke("cancel", { id });
      };
      signal?.throwIfAborted();
      signal?.addEventListener("abort", abort, { once: true });
      try {
        const response = await invoke<{
          status: number;
          data: T;
          error: string;
          warning?: string;
        }>("call", {
          data: {
            path,
            body,
            method,
            id,
            server: platform.server,
            user,
            automation: !!automation,
            httpLimit: automation?.http,
          },
        });
        if (response.warning) {
          const lost = platform.access;
          platform.warning = response.warning;
          platform.access = false;
          if (lost) window.dispatchEvent(new Event("tgam-storage-lost"));
        }
        signal?.throwIfAborted();
        if (response.status >= 400)
          throw new RequestError(
            response.status,
            response.error || "TGAM request failed.",
          );
        return response.data;
      } finally {
        signal?.removeEventListener("abort", abort);
      }
    }
    if (paired && path === "/auth/logout") {
      void loopback(paired, "close", {}).catch(() => undefined);
      if (!sends) paired = undefined;
    }
    if (paired && /\/rest\/(execute|scripts|oauth|transfer)$/.test(path)) {
      const result = await connector<{
        status: number;
        data: T;
        error?: string;
      }>("call", { path, method, body }, signal);
      if (result.status >= 400)
        throw new RequestError(
          result.status,
          result.error ?? "Local execution failed.",
        );
      return result.data;
    }
    const res = await fetch(prefix + "/api" + path, {
      method,
      headers: {
        ...(user ? { "X-TGAM-User": user } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : null,
      signal: signal ?? null,
    });
    if (!res.ok)
      throw new RequestError(
        res.status,
        ((await res.json()) as { error: string }).error,
      );
    return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
  } catch (error) {
    if (
      error instanceof RequestError &&
      error.status === 401 &&
      platform.user &&
      path !== "/auth/login"
    ) {
      platform.locked = true;
      window.dispatchEvent(new Event("tgam-lock"));
    }
    throw error;
  }
}

// One explicit, in-memory pairing per browser tab. Losing the listener does
// not change the chosen host or replay a request through the web server.
interface Pairing {
  tab: string;
  port: number;
  user: string;
}
let paired: Pairing | undefined;
let sends = 0;
export function pinExecution() {
  sends++;
  return () => {
    sends--;
  };
}
export function localExecution() {
  return desktop || !!paired;
}
async function loopback<T>(
  link: Pairing,
  action: string,
  data: object,
  signal?: AbortSignal,
) {
  const response = await fetch("http://127.0.0.1:" + String(link.port) + "/", {
    method: "POST",
    headers: { "X-TGAM-Tab": link.tab, "Content-Type": "application/json" },
    mode: "cors",
    credentials: "omit",
    redirect: "error",
    signal: signal ?? null,
    keepalive: action === "close",
    body: JSON.stringify({
      id: crypto.randomUUID(),
      ...data,
      user: link.user,
      action,
    }),
  });
  if (!response.ok)
    throw new RequestError(response.status, "Local Connector unavailable.");
  const result = (await response.json()) as { data: T; error?: string };
  if (result.error) throw new RequestError(400, result.error);
  return result.data;
}
export async function connector<T>(
  action: string,
  data: object,
  signal?: AbortSignal,
) {
  if (!paired || paired.user !== platform.user)
    throw new RequestError(409, "Pair this tab with the Local Connector.");
  const link = paired;
  const id = crypto.randomUUID();
  const abort = () => {
    void loopback(link, "cancel", { id }).catch(() => undefined);
  };
  signal?.throwIfAborted();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    return await loopback<T>(link, action, { ...data, id }, signal);
  } catch (e) {
    if (signal?.aborted || e instanceof RequestError) throw e;
    throw new RequestError(
      0,
      "Local Connector unavailable. Reconnect this tab. The operation was not replayed.",
    );
  } finally {
    signal?.removeEventListener("abort", abort);
  }
}
export function disconnectConnector() {
  if (sends)
    throw new RequestError(
      409,
      "Finish or cancel current Sends before changing execution host.",
    );
  if (!paired) return;
  void loopback(paired, "close", {}).catch(() => undefined);
  paired = undefined;
  window.dispatchEvent(new Event("tgam-execution"));
}
export async function pairConnector() {
  if (desktop || sends)
    throw new RequestError(
      409,
      "Finish or cancel current Sends before changing execution host.",
    );
  const tab =
    crypto.randomUUID().replaceAll("-", "") +
    crypto.randomUUID().replaceAll("-", "");
  const port = 49152 + Math.floor(Math.random() * 16384);
  const site = location.origin + prefix;
  const link = { tab, port, user: platform.user };
  location.href =
    "tgam-connect://pair?" +
    new URLSearchParams({ tab, port: String(port), site }).toString();
  const deadline = Date.now() + 60000;
  let code: string | undefined;
  while (!code && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      code = await loopback<string>(
        link,
        "pair",
        {},
        AbortSignal.timeout(1500),
      );
    } catch (e) {
      if (e instanceof RequestError) throw e;
    }
  }
  if (!code || !/^\w{64}$/.test(code) || link.user !== platform.user || sends)
    throw new RequestError(
      409,
      "Local Connector unavailable. Install and start TGAM Desktop.",
    );
  await call("/connector/approve", { code });
  await loopback(link, "activate", {});
  disconnectConnector();
  paired = link;
  window.dispatchEvent(new Event("tgam-execution"));
}
if (typeof window !== "undefined")
  window.addEventListener("pagehide", () => {
    if (paired) void loopback(paired, "close", {}).catch(() => undefined);
  });
