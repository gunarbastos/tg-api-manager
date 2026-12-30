UPDATE users
SET preferences = preferences || '{"format":"TGAM Native JSON"}'::jsonb
WHERE preferences->>'format' IN (
  'TGAM Native JSON 1.0',
  'TGAM Native JSON 1.1',
  'TGAM Native JSON 1.2'
);
