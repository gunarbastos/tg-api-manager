import type { User, AuthResponse } from "./workspaces.js";
export interface Provider {
  key: string;
  label: string;
  icon: string;
  background: string;
  foreground: string;
}
export interface ProviderConfig extends Provider {
  github: boolean;
  registration: boolean;
  client: string;
  issuer: string;
  enabled: boolean;
  callback: string;
}
export interface Account extends User {
  email: string | null;
  verified: boolean;
  temporary: boolean;
  temporaryUntil: string | null;
  awaitingEmail: boolean;
  awaitingApproval: boolean;
  created: string | null;
  lastLogin: string | null;
  providers: string[];
  owned: string[];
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
export const serviceDefaults = {
  hours: 24,
  remember: true,
  rememberHours: 720,
  logging: "errors",
  managed: false,
  rotate: 10,
  days: 7,
  total: 100,
};
export type ServicePolicy = typeof serviceDefaults;
export const registrationDefaults = {
  signup: false,
  approval: false,
  requireEmail: false,
  verify: false,
  verificationHours: 24,
  temporaryHours: 0,
  notify: false,
  trustProvider: true,
  domains: "",
  discovery: true,
};
export type Registration = typeof registrationDefaults;
export const smtpDefaults = {
  host: "",
  port: 587,
  encryption: "STARTTLS",
  username: "",
  sender: "",
  name: "TG API Manager",
};
export type MailConfig = typeof smtpDefaults;
export interface AdministrationChanges {
  policy?: ServicePolicy;
  registration?: Registration;
  smtp?: (MailConfig & { password: string }) | null;
  providers?: (
    (ProviderConfig & { secret: string }) | { key: string; remove: true }
  )[];
}
export interface RegistrationOptions {
  signup: boolean;
  requireEmail: boolean;
  recovery: boolean;
}
export interface ManagedWorkspace {
  id: string;
  name: string;
  owner: string;
  created: string | null;
  members: number;
}
export interface Directory {
  registration: Registration;
  smtp: MailConfig | null;
  workspaces: ManagedWorkspace[];
  policy: ServicePolicy;
  users: Account[];
  providers: ProviderConfig[];
  base: string;
}
export interface Members {
  candidates?: (User & { email: string | null; active: boolean })[];
  members: (User & { role: import("./workspaces.js").WorkspaceRole })[];
  role: import("./workspaces.js").WorkspaceRole;
  permissions: import("./workspaces.js").Permissions;
}
export type Enrollment = { pending: "email" | "approval" | "ready" };
export type ProviderSignup = {
  enroll: string;
  username: string;
  displayName: string;
  email: string;
  requireEmail: boolean;
};
export type SignIn =
  | AuthResponse
  | { challenge: string }
  | { change: string }
  | Enrollment
  | ProviderSignup;
export interface OidcStart {
  url: string;
  receipt: string;
}
export interface CodeResult {
  code: string;
  url: string;
}
export const desktopProtocol = 2;
