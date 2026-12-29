ALTER TABLE users
  ADD COLUMN created_at timestamptz,
  ADD COLUMN last_login timestamptz,
  ADD COLUMN email text,
  ADD COLUMN verified boolean NOT NULL DEFAULT false,
  ADD COLUMN awaiting_email boolean NOT NULL DEFAULT false,
  ADD COLUMN awaiting_approval boolean NOT NULL DEFAULT false,
  ADD COLUMN temporary boolean NOT NULL DEFAULT false,
  ADD COLUMN temporary_until timestamptz;
ALTER TABLE users ALTER COLUMN created_at SET DEFAULT now();
CREATE UNIQUE INDEX verified_email ON users(lower(email)) WHERE verified;
ALTER TABLE workspaces ADD COLUMN created_at timestamptz;
ALTER TABLE workspaces ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE providers ADD COLUMN github boolean NOT NULL DEFAULT false,
  ADD COLUMN registration boolean NOT NULL DEFAULT false;
ALTER TABLE service_policy ADD COLUMN registration jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN smtp jsonb, ADD COLUMN smtp_secret bytea;
CREATE TABLE email_confirmations (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  digest bytea UNIQUE NOT NULL,
  email text NOT NULL,
  expires_at timestamptz NOT NULL
);

-- Keep the original actor UUID for shared data and undo, even after account deletion.
CREATE TABLE attribution (id uuid PRIMARY KEY, former_username text);
INSERT INTO attribution(id) SELECT id FROM users;
CREATE FUNCTION track_author() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO attribution(id) VALUES (NEW.id);
    RETURN NEW;
  END IF;
  UPDATE attribution SET former_username=OLD.username WHERE id=OLD.id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER account_attribution AFTER INSERT OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION track_author();
ALTER TABLE rest_items DROP CONSTRAINT rest_items_creator_fkey,
  ADD FOREIGN KEY (creator) REFERENCES attribution;
ALTER TABLE import_log DROP CONSTRAINT import_log_actor_fkey,
  ADD FOREIGN KEY (actor) REFERENCES attribution;
ALTER TABLE mcp_changes DROP CONSTRAINT mcp_changes_actor_fkey,
  ADD FOREIGN KEY (actor) REFERENCES attribution;
