ALTER TABLE users
  ADD COLUMN script_memory integer NOT NULL DEFAULT 54 CHECK (script_memory BETWEEN 8 AND 54),
  ADD COLUMN script_concurrency integer NOT NULL DEFAULT 3 CHECK (script_concurrency BETWEEN 1 AND 5);
ALTER TABLE rest_items
  DROP CONSTRAINT rest_items_mode_check,
  ADD CONSTRAINT rest_items_mode_check CHECK (mode IN ('None','JSON','GraphQL','Text','XML','Form','Multipart','Binary'));
CREATE TABLE script_snippets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  phase text NOT NULL CHECK (phase IN ('pre','post','both')),
  source text NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  UNIQUE NULLS NOT DISTINCT (workspace_id, owner_id, name)
);
