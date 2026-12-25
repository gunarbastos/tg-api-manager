CREATE TABLE swagger_dismissals (
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  root_id uuid NOT NULL,
  finding text NOT NULL,
  PRIMARY KEY (workspace_id, user_id, root_id, finding)
);
