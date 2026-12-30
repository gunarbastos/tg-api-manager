-- Earlier SOAP drafts used ordinary containers. Mark only branches whose
-- descendants are exclusively SOAP, leaving all existing REST data untouched.
WITH RECURSIVE descendants AS (
 SELECT workspace_id,parent,mode FROM rest_items WHERE kind='request'
 UNION ALL
 SELECT i.workspace_id,i.parent,d.mode FROM descendants d
 JOIN rest_items i ON i.workspace_id=d.workspace_id AND i.id=d.parent
), soap_only AS (
 SELECT workspace_id,parent FROM descendants WHERE parent IS NOT NULL
 GROUP BY workspace_id,parent HAVING bool_and(mode='SOAP')
)
UPDATE rest_items i SET settings=jsonb_set(i.settings,'{protocol}','"SOAP"')
 FROM soap_only s WHERE i.workspace_id=s.workspace_id AND i.id=s.parent;
