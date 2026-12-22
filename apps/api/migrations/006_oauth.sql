-- Stable session binding survives cookie rotation.
ALTER TABLE sessions ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;

CREATE TABLE oauth_configurations (
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (btrim(name) <> ''),
 revision integer NOT NULL DEFAULT 1,
 definition jsonb NOT NULL,
 PRIMARY KEY (workspace_id,id)
);
CREATE UNIQUE INDEX oauth_names ON oauth_configurations(workspace_id, lower(btrim(name)));

CREATE TABLE oauth_private (
 workspace_id uuid NOT NULL,
 user_id uuid NOT NULL,
 configuration uuid NOT NULL,
 environment uuid,
 sealed bytea NOT NULL,
 FOREIGN KEY(workspace_id,user_id) REFERENCES workspace_members ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,configuration) REFERENCES oauth_configurations ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,environment) REFERENCES rest_items(workspace_id,id) ON DELETE CASCADE,
 UNIQUE NULLS NOT DISTINCT(workspace_id,user_id,configuration,environment)
);
