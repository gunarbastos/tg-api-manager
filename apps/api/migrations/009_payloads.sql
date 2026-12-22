ALTER TABLE rest_items
  DROP CONSTRAINT rest_items_mode_check,
  ADD CONSTRAINT rest_items_mode_check CHECK (mode IN ('None','JSON','Text','XML','Form','Multipart','Binary')),
  ADD COLUMN payload jsonb;
