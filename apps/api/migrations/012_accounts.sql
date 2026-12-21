-- Legacy operators must explicitly select their administrator. No guess based on UUID order.
ALTER TABLE users ADD COLUMN administrator boolean NOT NULL DEFAULT false,
  ADD COLUMN enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN activated boolean NOT NULL DEFAULT true,
  ADD COLUMN generation integer NOT NULL DEFAULT 0,
  ADD COLUMN factor bytea,
  ADD COLUMN last_step bigint NOT NULL DEFAULT -1;
CREATE TABLE account_codes (
  digest bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  purpose text NOT NULL CHECK(purpose IN ('activate','reset','recover','factor')),
  expires_at timestamptz
);
CREATE INDEX account_codes_user ON account_codes(user_id,purpose);
CREATE TABLE providers (
  key text PRIMARY KEY, label text NOT NULL, issuer text NOT NULL,
  client text NOT NULL, secret bytea NOT NULL, enabled boolean NOT NULL,
  icon text NOT NULL, background text NOT NULL, foreground text NOT NULL,
  revision uuid NOT NULL DEFAULT gen_random_uuid()
);
CREATE TABLE identities (
  provider text NOT NULL REFERENCES providers ON DELETE CASCADE,
  subject text NOT NULL, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  PRIMARY KEY(provider,subject), UNIQUE(user_id,provider)
);
