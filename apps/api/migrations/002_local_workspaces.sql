CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL CHECK (btrim(username) <> ''),
  display_name text NOT NULL CHECK (btrim(display_name) <> ''),
  password_hash text NOT NULL
);
CREATE UNIQUE INDEX users_username ON users (lower(username));

CREATE TABLE sessions (
  token_digest bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expiry ON sessions (expires_at);

CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  description text NOT NULL DEFAULT '',
  owner_id uuid NOT NULL REFERENCES users
);
CREATE UNIQUE INDEX workspace_owner_name ON workspaces (owner_id, lower(btrim(name)));

CREATE TABLE workspace_members (
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users,
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX workspace_members_user ON workspace_members (user_id);

-- Ownership is derived from this single membership, never duplicated as a role.
-- Defer the cycle until the workspace and its owner membership both exist.
ALTER TABLE workspaces ADD CONSTRAINT workspace_owner_is_member
  FOREIGN KEY (id, owner_id) REFERENCES workspace_members (workspace_id, user_id)
  DEFERRABLE INITIALLY DEFERRED;
