-- Ownership remains derived from workspaces.owner_id.
ALTER TABLE workspace_members ADD COLUMN role text NOT NULL DEFAULT 'member'
  CHECK (role IN ('manager','member','guest'));
ALTER TABLE workspaces ADD COLUMN secure_permissions jsonb NOT NULL DEFAULT '{}';
