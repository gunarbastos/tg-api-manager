ALTER TABLE workspaces ADD COLUMN rest_version integer NOT NULL DEFAULT 0;

CREATE TABLE rest_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  parent uuid,
  kind text NOT NULL CHECK (kind IN ('collection','folder','request','workspace','environment')),
  name text NOT NULL CHECK (btrim(name) <> ''),
  description text NOT NULL DEFAULT '',
  creator uuid NOT NULL REFERENCES users,
  revision integer NOT NULL DEFAULT 1,
  position integer NOT NULL DEFAULT 0,
  settings jsonb NOT NULL DEFAULT '{"variables":[],"headers":[],"auth":{"mode":"Inherit","key":"","value":"","query":false}}',
  method text NOT NULL DEFAULT 'GET' CHECK (method IN ('GET','QUERY','POST','PUT','PATCH','DELETE','HEAD','OPTIONS')),
  base text NOT NULL DEFAULT '',
  fragment text NOT NULL DEFAULT '',
  params jsonb NOT NULL DEFAULT '[]',
  mode text NOT NULL DEFAULT 'None' CHECK (mode IN ('None','JSON','Text','XML','Form')),
  body text NOT NULL DEFAULT '',
  form jsonb NOT NULL DEFAULT '[]',
  UNIQUE(workspace_id,id),
  FOREIGN KEY(workspace_id,parent) REFERENCES rest_items(workspace_id,id) ON DELETE CASCADE,
  CHECK ((kind IN ('folder','request')) = (parent IS NOT NULL)),
  CHECK ((kind='workspace') = (workspace_id=id))
);
CREATE INDEX rest_children ON rest_items(workspace_id,parent,position);
CREATE UNIQUE INDEX rest_names ON rest_items(workspace_id,kind,coalesce(parent,workspace_id),lower(btrim(name))) WHERE kind <> 'request';
INSERT INTO rest_items (id,workspace_id,kind,name,creator)
  SELECT id,id,'workspace','Workspace variables',owner_id FROM workspaces;

CREATE TABLE personal_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  environment uuid,
  key text NOT NULL,
  sealed bytea NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  FOREIGN KEY(workspace_id,user_id) REFERENCES workspace_members ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,environment) REFERENCES rest_items(workspace_id,id) ON DELETE CASCADE,
  UNIQUE NULLS NOT DISTINCT(workspace_id,user_id,environment,key)
);
