ALTER TABLE sessions ADD COLUMN paired_session uuid REFERENCES sessions(id) ON DELETE CASCADE;
CREATE INDEX sessions_paired ON sessions(paired_session) WHERE paired_session IS NOT NULL;
CREATE TABLE local_connections (
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  name text NOT NULL,
  profile jsonb NOT NULL,
  PRIMARY KEY(workspace_id,name)
);
