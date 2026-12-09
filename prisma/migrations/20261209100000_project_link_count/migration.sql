-- LIT-20: purging a project is refused while any record is linked to it, including links the
-- acting user cannot see (a hidden record, or one they have no grant on). Row-level security
-- filters lit_project_record, so the app cannot count those itself. This narrow definer
-- function returns the number of links of ONE project, and only to someone who may edit that
-- project (admin, creator, assignee: lit_project_ids('write')); anyone else gets NULL. It
-- returns a count and nothing else: no record ids, titles or types.
CREATE OR REPLACE FUNCTION lit_project_link_count(pid text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE
    WHEN pid IN (SELECT public.lit_project_ids('write'))
    THEN (SELECT count(*)::integer FROM public.lit_project_record pr WHERE pr."projectId" = pid)
  END
$$;
REVOKE ALL ON FUNCTION lit_project_link_count(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lit_project_link_count(text) TO lit_app;
