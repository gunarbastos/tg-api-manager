import type { User, AuthResponse } from "./workspaces.js";
export interface Provider {
  key: string;
  label: string;
  icon: string;
  background: string;
  foreground: string;
}
export interface ProviderConfig extends Provider {
  client: string;
  issuer: string;
  enabled: boolean;
  callback: string;
}
export interface Account extends User {
  administrator: boolean;
  enabled: boolean;
  activated: boolean;
  factor: boolean;
}
export interface Security {
  administrator: boolean;
  factor: boolean;
  remaining: number;
  linked: string[];
  providers: Provider[];
}
export interface Directory {
  users: Account[];
  providers: ProviderConfig[];
  base: string;
}
export interface Members {
  members: User[];
}
export type SignIn = AuthResponse | { challenge: string };
export interface OidcStart {
  url: string;
  receipt: string;
}
export interface CodeResult {
  code: string;
  url: string;
}
export const desktopProtocol = 2;
