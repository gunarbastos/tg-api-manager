-- Desktop-reported provenance. Membership and identities still come from the session.
CREATE TABLE mcp_changes (
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  version integer NOT NULL,
  actor uuid NOT NULL REFERENCES users,
  operation text NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(workspace_id, version)
);
