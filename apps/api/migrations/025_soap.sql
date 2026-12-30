ALTER TABLE rest_items
  ADD COLUMN soap jsonb,
  DROP CONSTRAINT rest_items_mode_check,
  ADD CONSTRAINT rest_items_mode_check CHECK (mode IN ('None','JSON','GraphQL','Text','XML','SOAP','Form','Multipart','Binary')),
  ADD CONSTRAINT rest_items_soap_check CHECK (mode <> 'SOAP' OR soap IS NOT NULL);
