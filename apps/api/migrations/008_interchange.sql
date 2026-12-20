ALTER TABLE rest_items ADD COLUMN path_values jsonb NOT NULL DEFAULT '[]';
-- Links outlive a local deletion so reimport can distinguish it from a new item.
CREATE TABLE import_links (
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
 id uuid NOT NULL, uid text NOT NULL, source text NOT NULL, base jsonb,
 PRIMARY KEY(workspace_id,id), UNIQUE(workspace_id,uid)
);
CREATE TABLE import_log (
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor uuid NOT NULL REFERENCES users, created timestamptz NOT NULL DEFAULT now(),
 label text NOT NULL, version integer NOT NULL, snapshot jsonb, undone boolean NOT NULL DEFAULT false
);
CREATE INDEX import_log_workspace ON import_log(workspace_id,created DESC);
