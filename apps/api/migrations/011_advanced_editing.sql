-- A missing preference on older requests means send the literal source.
ALTER TABLE rest_items ADD COLUMN strip_comments boolean;
ALTER TABLE users ADD COLUMN editor_preferences jsonb NOT NULL DEFAULT '{}'::jsonb;
