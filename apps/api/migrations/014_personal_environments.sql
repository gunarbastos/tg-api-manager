-- Membership gates access, not retention. The workspace itself is a valid scope.
-- A null scope means unassigned and must never imply workspace-wide visibility.
CREATE TABLE personal_environments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  scope uuid,
  former_path text,
  name text NOT NULL CHECK (btrim(name) <> ''),
  sealed bytea NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  UNIQUE(workspace_id,id),
  FOREIGN KEY(workspace_id,scope) REFERENCES rest_items(workspace_id,id)
    DEFERRABLE INITIALLY DEFERRED,
  CHECK(scope IS NOT NULL OR former_path IS NOT NULL)
);
CREATE UNIQUE INDEX personal_environment_names ON personal_environments
  (workspace_id,user_id,scope,lower(btrim(name)));

-- Choices, overrides and OAuth grants keep a single environment reference.
-- Both kinds cascade through this key when the definition is actually deleted.
CREATE TABLE environment_targets (
  workspace_id uuid NOT NULL,
  id uuid PRIMARY KEY,
  shared_id uuid,
  personal_id uuid,
  UNIQUE(workspace_id,id),
  CHECK (num_nonnulls(shared_id,personal_id)=1 AND id=coalesce(shared_id,personal_id)),
  FOREIGN KEY(workspace_id,shared_id) REFERENCES rest_items(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,personal_id) REFERENCES personal_environments(workspace_id,id) ON DELETE CASCADE
);
INSERT INTO environment_targets(workspace_id,id,shared_id)
 SELECT workspace_id,id,id FROM rest_items WHERE kind='environment';
CREATE FUNCTION register_environment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='rest_items' THEN
    INSERT INTO environment_targets(workspace_id,id,shared_id) VALUES(NEW.workspace_id,NEW.id,NEW.id);
  ELSE
    INSERT INTO environment_targets(workspace_id,id,personal_id) VALUES(NEW.workspace_id,NEW.id,NEW.id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER shared_environment_target AFTER INSERT ON rest_items
 FOR EACH ROW WHEN (NEW.kind='environment') EXECUTE FUNCTION register_environment();
CREATE TRIGGER personal_environment_target AFTER INSERT ON personal_environments
 FOR EACH ROW EXECUTE FUNCTION register_environment();

ALTER TABLE personal_values DROP CONSTRAINT personal_values_workspace_id_environment_fkey,
 ADD FOREIGN KEY(workspace_id,environment) REFERENCES environment_targets(workspace_id,id) ON DELETE CASCADE;
ALTER TABLE oauth_private DROP CONSTRAINT oauth_private_workspace_id_environment_fkey,
 ADD FOREIGN KEY(workspace_id,environment) REFERENCES environment_targets(workspace_id,id) ON DELETE CASCADE;
ALTER TABLE environment_choices DROP CONSTRAINT environment_choices_workspace_id_environment_fkey,
 ADD FOREIGN KEY(workspace_id,environment) REFERENCES environment_targets(workspace_id,id)
 ON DELETE SET NULL (environment);
