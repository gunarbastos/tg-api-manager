CREATE TABLE tgam_metadata (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO tgam_metadata (key, value)
VALUES ('foundation_version', '0.0.1');
