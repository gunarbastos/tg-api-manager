CREATE TABLE package_registries(
 workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE,
 scope text NOT NULL, url text NOT NULL, token bytea,
 UNIQUE NULLS NOT DISTINCT (workspace_id,scope)
);
