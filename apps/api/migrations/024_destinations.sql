CREATE TABLE destination_lists (
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  id uuid NOT NULL,
  name text NOT NULL,
  origins jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY (workspace_id,id),
  UNIQUE (workspace_id,name)
);
CREATE TABLE remembered_destinations (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  credential text NOT NULL,
  origin text NOT NULL,
  PRIMARY KEY (workspace_id,user_id,credential,origin),
  FOREIGN KEY (workspace_id,user_id) REFERENCES workspace_members ON DELETE CASCADE
);
