ALTER TABLE sessions
  ADD COLUMN desktop boolean NOT NULL DEFAULT false,
  ADD COLUMN remembered boolean NOT NULL DEFAULT false,
  ADD COLUMN rotated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN previous_digest bytea UNIQUE;

ALTER TABLE users ADD COLUMN verify_tls boolean NOT NULL DEFAULT true;

CREATE TABLE personal_tls (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  item_id uuid NOT NULL,
  verify boolean NOT NULL,
  PRIMARY KEY (workspace_id, user_id, item_id),
  FOREIGN KEY(workspace_id,user_id) REFERENCES workspace_members ON DELETE CASCADE,
  FOREIGN KEY(workspace_id,item_id) REFERENCES rest_items(workspace_id,id) ON DELETE CASCADE
);
