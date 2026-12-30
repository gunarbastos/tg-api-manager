-- Only the current record has an external identity. Deleting it forgets it.
ALTER TABLE rest_items ADD COLUMN external_id text;
UPDATE rest_items i SET external_id = CASE
 WHEN l.source <> 'external' AND btrim(l.uid) <> '' THEN 'tgam-' || l.uid
 WHEN l.uid LIKE 'rq:_%' THEN 'requestly-' || substr(l.uid,4)
 WHEN l.uid LIKE 'postman:env:_%' THEN 'postman-' || substr(l.uid,13)
 WHEN l.uid LIKE 'pm:_%' THEN 'postman-' || regexp_replace(l.uid,'^.*:', '')
 WHEN i.kind='request' AND l.uid LIKE 'api:%#_%' THEN 'openapi-' || substr(l.uid,strpos(l.uid,'#')+1)
 END FROM import_links l WHERE i.workspace_id=l.workspace_id AND i.id=l.id;
UPDATE rest_items SET external_id='tgam-'||id
 WHERE external_id IS NULL OR btrim(external_id) IN ('postman-', 'requestly-', 'openapi-');
ALTER TABLE rest_items ALTER COLUMN external_id SET NOT NULL;
CREATE FUNCTION tgam_local_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.external_id := coalesce(NEW.external_id,'tgam-'||NEW.id);
 RETURN NEW;
END $$;
CREATE TRIGGER local_identity BEFORE INSERT ON rest_items
 FOR EACH ROW EXECUTE FUNCTION tgam_local_identity();
DROP TABLE import_links;

-- Keep the reference text previously shown in the editor, never event copies.
CREATE FUNCTION pg_temp.clean_import_json(v jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE k text; child jsonb;
BEGIN
 IF jsonb_typeof(v)='array' THEN
   RETURN coalesce((SELECT jsonb_agg(pg_temp.clean_import_json(e) ORDER BY n)
     FROM jsonb_array_elements(v) WITH ORDINALITY AS a(e,n)),'[]');
 END IF;
 IF jsonb_typeof(v)<>'object' THEN RETURN v; END IF;
 IF v ? 'operation' AND v ? 'schemas' AND v ? 'port' THEN v:=v-'baseline'; END IF;
 IF v ? 'key' AND v ? 'value' AND v ? 'enabled' THEN v:=v-'vaultSource'-'valueType'; END IF;
 IF v ? 'book' THEN
   v:=v #- '{book,media}';
   IF jsonb_typeof(v#>'{book,foreign}')='object' THEN
     FOR k IN SELECT jsonb_object_keys(v#>'{book,foreign}') LOOP
       v:=v #- ARRAY['book','foreign',k,'converted'] #- ARRAY['book','foreign',k,'events'];
     END LOOP;
   END IF;
 END IF;
 FOR k,child IN SELECT * FROM jsonb_each(v) WHERE jsonb_typeof(value) IN ('array','object') LOOP
    v:=jsonb_set(v,ARRAY[k],pg_temp.clean_import_json(child));
 END LOOP;
 RETURN v;
END $$;
UPDATE rest_items SET settings=pg_temp.clean_import_json(settings),soap=soap #- '{contract,baseline}',
 params=pg_temp.clean_import_json(params),path_values=pg_temp.clean_import_json(path_values),
 form=pg_temp.clean_import_json(form);
DROP FUNCTION pg_temp.clean_import_json(jsonb);
