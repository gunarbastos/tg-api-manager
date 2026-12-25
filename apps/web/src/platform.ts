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
  user = path === "/auth/login" ? "" : platform.user,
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
