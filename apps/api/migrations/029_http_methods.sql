ALTER TABLE rest_items DROP CONSTRAINT rest_items_method_check,
 ADD CONSTRAINT rest_items_method_check CHECK (method ~ '^[!#$%&''*+.^_`|~0-9A-Za-z-]{1,128}$');
ALTER TABLE rest_items ADD COLUMN transport jsonb;
