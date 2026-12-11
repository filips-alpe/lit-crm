-- Fix: lit_capture_project_file_history runs as a BEFORE DELETE trigger on project files
-- (lit_project_file_history_delete). Its "no acting user" early exit returned NULL, which in a
-- BEFORE row trigger cancels the delete: an owner-path delete (seeds, scripts, the importer,
-- the oracle) of a project file silently left the row in place. A delete now always goes
-- ahead (RETURN OLD); without an actor it is still not captured. The AFTER triggers that share
-- the function ignore the return value.

CREATE OR REPLACE FUNCTION lit_capture_project_file_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor text := public.lit_current_user_id();
  r public.lit_record;
  ch text[];
  op text := TG_OP;
BEGIN
  IF actor IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NULL;
  END IF;
  IF TG_TABLE_NAME = 'lit_project_record' THEN
    SELECT * INTO r FROM public.lit_record x WHERE x.id = NEW."recordId";
    IF r.id IS NULL OR r."typeId" <> 'lit-type-file' OR r."recordId" IS NOT NULL THEN
      RETURN NULL;
    END IF;
    INSERT INTO public.lit_history ("tableName", "entityId", action, data, changed, "actorId")
    VALUES ('lit_project_file', NEW."projectId", 'INSERT',
            jsonb_build_object('fileId', r.id, 'name', r.title, 'status', r.status,
                               'hidden', r.hidden),
            NULL, actor);
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    ch := array_remove(ARRAY[
            CASE WHEN OLD.title IS DISTINCT FROM NEW.title THEN 'name' END,
            CASE WHEN OLD.status IS DISTINCT FROM NEW.status THEN 'status' END], NULL);
    IF cardinality(ch) = 0 THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO public.lit_history ("tableName", "entityId", action, data, changed, "actorId")
  SELECT 'lit_project_file', pr."projectId", op::"HistoryAction",
         jsonb_build_object('fileId', r.id, 'name', r.title, 'status', r.status,
                            'hidden', r.hidden),
         ch, actor
  FROM public.lit_project_record pr WHERE pr."recordId" = r.id;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NULL;
END $$;
