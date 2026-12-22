-- Script sources and ancestor choices live in revisioned rest_items.settings.
-- Existing items and recovered drafts without a scripts key have empty hooks.
ALTER TABLE users ADD COLUMN script_timeout integer NOT NULL DEFAULT 5
  CHECK (script_timeout BETWEEN 1 AND 60);
