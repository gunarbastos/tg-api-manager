import { applyLanguages } from "./i18n";
import { account, accountValues } from "./account-preferences";
import { desktopProtocol } from "../../../common/api/accounts";
import { configure } from "./edit/options";
import {
  defaultSkin,
  validSkin,
  type SkinSelection,
} from "../../../common/api/skins";
import { restore } from "./session";
import {
  call,
  prefix,
  desktop,
  platform,
  profiles,
  preferences,
  local,
  RequestError,
  errorMessage,
} from "./platform";
export { RequestError, errorMessage } from "./platform";
export const api = call;
import type {
  AuthResponse,
  SetupStatus,
  WorkspaceList,
  WorkspaceResponse,
} from "../../../common/api/index.js";

export async function load() {
  if (desktop) {
    const config = await profiles();
    const profile = config.servers.find((s) => s.id === config.selected);
    if (!profile) return { view: "servers" } as const;
    platform.server = profile.id;
    platform.name = profile.name;
    platform.applePasswords = config.applePasswords;
    platform.warning = config.warning;
  }
  {
    const protocol = await api<{
      service: string;
      protocol: number;
      version: string;
    }>("/desktop");
    if (
      protocol.service !== "tgam-api" ||
      protocol.protocol !== desktopProtocol
    )
      throw new RequestError(
        0,
        protocol.protocol > desktopProtocol
          ? "Upgrade TGAM Desktop to connect to this server."
          : "Upgrade the TGAM server to connect this client.",
      );
    platform.version = protocol.version;
  }
  const { required } = await api<SetupStatus>("/setup");
  if (required) return { view: "setup" } as const;
  try {
    const { user } = await api<AuthResponse>("/auth/me");
    platform.user = user.id;
    await api("/auth/renew", {});
    const settings = await api<
      Partial<SkinSelection> & { editor?: unknown; preferences?: unknown }
    >("/settings");
    configure(settings.editor);
    Object.assign(account, accountValues(settings.preferences));
    applyLanguages(account);
    if (desktop) {
      try {
        Object.assign(preferences, await local<object>("preferences"));
        platform.layout = await local<string | null>("layout");
        const policy = await local<unknown>("policy-read").catch(() => null);
        if (policy)
          localStorage.setItem(
            "tgam.visualizer." + platform.server + "." + platform.user,
            JSON.stringify(policy),
          );
      } catch (err) {
        platform.access = false;
        platform.warning = errorMessage(err);
      }
    }
    const { workspaces } = await api<WorkspaceList>("/workspaces");
    const saved = await restore(workspaces).catch((err: unknown) => {
      platform.access = false;
      platform.warning = "Could not restore local data. " + errorMessage(err);
      return null;
    });
    let current;
    const path = window.location.pathname
      .slice(prefix.length)
      .replace(/\/requests\/[^/]+$/, "");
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
      skin: validSkin(settings.skin) ? settings.skin : defaultSkin,
      user,
      workspaces,
      saved,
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

const channel = desktop ? null : new BroadcastChannel("tgam-auth" + prefix);
if (channel)
  channel.onmessage = () => {
    if (platform.user) {
      platform.locked = true;
      window.dispatchEvent(new Event("tgam-lock"));
    } else window.location.reload();
  };
export function authChanged() {
  channel?.postMessage("changed");
  channel?.close();
  window.location.reload();
}
