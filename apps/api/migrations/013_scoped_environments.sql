-- Existing environments have a null parent and remain workspace-wide.
ALTER TABLE rest_items DROP CONSTRAINT rest_items_check,
  ADD CONSTRAINT rest_item_destination CHECK (
    kind = 'environment' OR (kind IN ('folder','request')) = (parent IS NOT NULL)
  );

-- A missing row permits inheritance. NULL explicitly selects No environment,
-- including when an active environment is deleted.
CREATE TABLE environment_choices (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  scope uuid NOT NULL,
  environment uuid,
  PRIMARY KEY (workspace_id,user_id,scope),
  FOREIGN KEY (workspace_id,user_id) REFERENCES workspace_members ON DELETE CASCADE,
  FOREIGN KEY (workspace_id,scope) REFERENCES rest_items(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id,environment) REFERENCES rest_items(workspace_id,id)
    ON DELETE SET NULL (environment)
);
