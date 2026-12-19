import type {
  ApiError,
  AuthResponse,
  SetupStatus,
  WorkspaceList,
  WorkspaceResponse,
} from "../../../common/api/index.js";

export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function errorMessage(error: unknown) {
  return error instanceof RequestError
    ? error.message
    : "Could not reach TGAM. Try again.";
}

export async function api<T>(
  path: string,
  body?: object,
  method: "POST" | "PATCH" = "POST",
): Promise<T> {
  const response = await fetch(
    "/api" + path,
    body
      ? {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  if (!response.ok) {
    const data = (await response.json()) as ApiError;
    throw new RequestError(response.status, data.error);
  }
  return response.status === 204
    ? (undefined as T)
    : ((await response.json()) as T);
}

export async function load() {
  const { required } = await api<SetupStatus>("/setup");
  if (required) return { view: "setup" } as const;
  try {
    const { user } = await api<AuthResponse>("/auth/me");
    const { workspaces } = await api<WorkspaceList>("/workspaces");
    let current;
    const path = window.location.pathname.replace(/\/requests\/[^/]+$/, "");
    if (/^\/workspaces\/[a-f0-9-]+$/i.test(path)) {
      try {
        current = (await api<WorkspaceResponse>(path)).workspace;
      } catch (error) {
        if (!(error instanceof RequestError && error.status === 404))
          throw error;
      }
    }
    return {
      view: "signedIn",
      user,
      workspaces,
      current,
      home: path === "/",
    } as const;
  } catch (error) {
    if (error instanceof RequestError && error.status === 401)
      return { view: "login" } as const;
    throw error;
  }
}
export type Page = Awaited<ReturnType<typeof load>>;

const channel = new BroadcastChannel("tgam-auth");
channel.onmessage = () => {
  window.dispatchEvent(new Event("tgam-reset"));
  window.location.reload();
};
export function authChanged() {
  channel.postMessage("changed");
  channel.close();
  window.location.reload();
}
