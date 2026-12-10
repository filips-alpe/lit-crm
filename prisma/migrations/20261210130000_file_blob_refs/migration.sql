-- LIT-31: the blobs a purge must clean up. Purging a record deletes its file records (the
-- lit_purge_record_files trigger, a definer), hidden ones included; the repo must read their
-- storage keys BEFORE the delete, and a non-admin cannot see a hidden file. This door returns
-- the `references` and `text` (metadata, which may name a thumbnail key) of the file records a
-- purge of `target` would remove: `target` itself when it is a file, and the files under it.
-- Only for a caller who may write `target` (the delete policy's set); anyone else gets nothing.
CREATE FUNCTION lit_record_file_blobs(target text)
RETURNS TABLE ("references" text[], "text" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET jit = off
AS $$
  SELECT f."references", f."text"
  FROM public.lit_record f
  WHERE f."typeId" = 'lit-type-file'
    AND (f.id = target OR f."recordId" = target)
    AND target IN (SELECT lit_record_ids('write'))
$$;
REVOKE ALL ON FUNCTION lit_record_file_blobs(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lit_record_file_blobs(text) TO lit_app;
