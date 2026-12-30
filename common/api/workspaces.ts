export interface User {
  id: string;
  username: string;
  displayName: string;
}

export interface SetupStatus {
  required: boolean;
}

export interface LoginRequest {
  username: string;
  password: string;
  remember?: boolean;
  resumeUser?: string;
}

export interface SetupRequest extends LoginRequest {
  setupKey: string;
  displayName: string;
  confirmPassword: string;
}

export interface AuthResponse {
  user: User;
}

export const workspaceIcons = [
  "box",
  "folder",
  "server",
  "database",
  "cloud",
  "terminal",
  "globe",
  "code",
  "layers",
  "bolt",
  "branch",
  "flask",
] as const;
export type WorkspaceIcon = (typeof workspaceIcons)[number];
export const workspaceColorPattern = /^#[0-9a-f]{6}$/i;

export interface WorkspaceAppearance {
  icon: WorkspaceIcon;
  color: string;
}

export interface CreateWorkspaceRequest extends Partial<WorkspaceAppearance> {
  name: string;
  description?: string;
}

export type UpdateWorkspaceRequest = Partial<CreateWorkspaceRequest>;

export interface Workspace extends WorkspaceAppearance {
  id: string;
  name: string;
  description: string;
  owner: User;
  role: WorkspaceRole;
}

export interface WorkspaceList {
  workspaces: Workspace[];
}
export interface WorkspaceResponse {
  workspace: Workspace;
}
export interface ApiError {
  error: string;
}

export const assignedRoles = ["manager", "member", "guest"] as const;
export type AssignedRole = (typeof assignedRoles)[number];
export type WorkspaceRole = "owner" | AssignedRole;
export const operations = ["use", "reveal", "replace", "export"] as const;
export type Operation = (typeof operations)[number];
export type Permissions = Record<AssignedRole, Operation[]>;
export const defaultPermissions: Permissions = {
  manager: ["use", "reveal", "replace"],
  member: ["use", "reveal", "replace"],
  guest: [],
};
export function canAssign(actor: WorkspaceRole, role: WorkspaceRole) {
  return (
    role !== "owner" &&
    (actor === "owner" || (actor === "manager" && role !== "manager"))
  );
}
