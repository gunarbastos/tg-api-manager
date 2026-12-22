ALTER TABLE workspaces
  ADD COLUMN icon text NOT NULL DEFAULT 'box',
  ADD COLUMN color text;

-- Preserve the former badge color. The web client summed the first UTF-16
-- code unit of each Unicode code point, including the high surrogate for
-- supplementary characters, then reduced that sum modulo five.
UPDATE workspaces w SET color = (
  SELECT (ARRAY['#84adff','#60d4c3','#ffba7c','#baa2ff','#ff99bb'])[
    1 + sum(CASE WHEN cp > 65535 THEN 55296 + (cp - 65536) / 1024 ELSE cp END) % 5
  ]
  FROM (SELECT ascii(ch) AS cp FROM string_to_table(w.name, NULL) AS chars(ch)) points
);

ALTER TABLE workspaces
  ALTER COLUMN color SET NOT NULL,
  ADD CONSTRAINT workspace_color CHECK (color ~ '^#[0-9a-f]{6}$'),
  ADD CONSTRAINT workspace_icon CHECK (icon IN (
    'box', 'folder', 'server', 'database', 'cloud', 'terminal',
    'globe', 'code', 'layers', 'bolt', 'branch', 'flask'
  ));
