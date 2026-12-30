-- A revision and its content index are published in one workspace transaction.
-- Previous revisions keep their immutable artifacts for rollback and active Sends.
CREATE TABLE script_package_revisions (
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  revision bigint GENERATED ALWAYS AS IDENTITY,
  manifest jsonb NOT NULL,
  lockfile jsonb NOT NULL,
  bundles jsonb NOT NULL,
  PRIMARY KEY (workspace_id, revision)
);
CREATE TABLE script_package_artifacts (
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  hash text NOT NULL,
  source text NOT NULL,
  PRIMARY KEY (workspace_id, hash)
);
