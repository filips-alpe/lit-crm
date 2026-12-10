-- Owner decision 2026-12-10 (second): a file has its own permissions. Its access comes from the
-- normal record arms applied to the file itself: admin, its creator/assignee (not hidden),
-- grants by type/person/record/project, and the projects it is linked to. Access to the parent
-- record grants nothing on its files. The normal row policies (rls_select/insert/update/delete)
-- then cover files, so the file-only restrictive policies and helpers go.
--
-- Kept: hidden files are admin-only (normal arms), the gateway never sees a file
-- (gateway_no_files + the amounts view line), no file on a file / no record under a file / no
-- change into or out of the file type (lit_guard_file_record, lit_record_file_not_self), deleting
-- a record deletes its files (lit_purge_record_files). New in the guard: attaching a file to a
-- parent (or moving it off one) needs write on that parent.

-- ===== the file-only row rule goes =====
DROP POLICY file_select ON lit_record;
DROP POLICY file_insert ON lit_record;
DROP POLICY file_update ON lit_record;
DROP POLICY file_delete ON lit_record;
DROP FUNCTION lit_project_file_ok(text, text, text);

DROP POLICY file_readable ON lit_record_mention;
DROP POLICY file_readable ON lit_project_record;
DROP FUNCTION lit_record_unreadable_files();

-- a file's "ownerId" is a plain field like any record's
ALTER TABLE lit_record DROP CONSTRAINT lit_record_file_unowned;

-- ===== the record sets: no file arms (files go through the normal arms) =====
CREATE OR REPLACE FUNCTION lit_record_ids(mode text) RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET jit = off
AS $$
  WITH me AS (
    SELECT lit_current_user_id() AS id WHERE mode IN ('read', 'write', 'amounts')
  ),
  adm AS (
    SELECT (lit_current_user_is_admin() AND EXISTS (SELECT 1 FROM me)) AS yes
  ),
  g AS (
    SELECT gr."personId", gr."projectId", gr."typeId", gr."recordId"
    FROM public.lit_grant gr, me
    WHERE me.id IS NOT NULL
      AND (gr."userId" = me.id
           OR gr."groupId" IN (SELECT m."groupId" FROM public.lit_group_member m WHERE m."userId" = me.id))
      AND CASE mode WHEN 'write' THEN gr.level = 'WRITE'
                    WHEN 'amounts' THEN NOT gr."hideAmounts"
                    ELSE true END
  )
  -- admin: everything, hidden included
  SELECT r.id FROM public.lit_record r WHERE (SELECT yes FROM adm)
  UNION
  -- implicit: creator / assignee
  SELECT r.id FROM public.lit_record r, me WHERE NOT r.hidden AND r."creatorId" = me.id
  UNION
  SELECT r.id FROM public.lit_record r, me WHERE NOT r.hidden AND r."assigneeId" = me.id
  UNION
  -- implicit: records of projects I created / am assigned to
  SELECT pr."recordId" FROM public.lit_project p, me, public.lit_project_record pr, public.lit_record r
  WHERE p."creatorId" = me.id AND pr."projectId" = p.id AND r.id = pr."recordId" AND NOT r.hidden
  UNION
  SELECT pr."recordId" FROM public.lit_project p, me, public.lit_project_record pr, public.lit_record r
  WHERE p."assigneeId" = me.id AND pr."projectId" = p.id AND r.id = pr."recordId" AND NOT r.hidden
  UNION
  -- grants: by type, by person (creator or assignee), by record, by project
  SELECT r.id FROM g JOIN public.lit_record r ON r."typeId" = g."typeId" WHERE NOT r.hidden
  UNION
  SELECT r.id FROM g JOIN public.lit_record r ON r."creatorId" = g."personId" WHERE NOT r.hidden
  UNION
  SELECT r.id FROM g JOIN public.lit_record r ON r."assigneeId" = g."personId" WHERE NOT r.hidden
  UNION
  SELECT r.id FROM g JOIN public.lit_record r ON r.id = g."recordId" WHERE NOT r.hidden
  UNION
  SELECT pr."recordId" FROM g JOIN public.lit_project_record pr ON pr."projectId" = g."projectId"
    JOIN public.lit_record r ON r.id = pr."recordId" WHERE NOT r.hidden
$$;

-- ===== the guard: shape rules, plus parent write to attach or move a file =====
-- Definer: the parent may be a row the writer cannot see. The parent-write check applies to the
-- app role only (owner connections such as the seed and the importer are trusted); it is a
-- trigger, not a WITH CHECK, so renaming a file needs no write on its parent.
CREATE OR REPLACE FUNCTION lit_guard_file_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD."typeId" = 'lit-type-file') <> (NEW."typeId" = 'lit-type-file') THEN
    RAISE EXCEPTION 'a record cannot change into or out of the file type' USING ERRCODE = '42501';
  END IF;
  IF NEW."typeId" = 'lit-type-file' AND NEW."recordId" IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.lit_record p
                 WHERE p.id = NEW."recordId" AND p."typeId" = 'lit-type-file') THEN
    RAISE EXCEPTION 'a file cannot be attached to a file' USING ERRCODE = '23514';
  END IF;
  IF NEW."typeId" <> 'lit-type-file' AND NEW."recordId" IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW."recordId" IS DISTINCT FROM OLD."recordId")
     AND EXISTS (SELECT 1 FROM public.lit_record p
                 WHERE p.id = NEW."recordId" AND p."typeId" = 'lit-type-file') THEN
    RAISE EXCEPTION 'a record cannot be linked under a file' USING ERRCODE = '23514';
  END IF;
  IF NEW."typeId" = 'lit-type-file'
     AND current_setting('role') = 'lit_app'
     AND NOT lit_current_user_is_admin() THEN
    IF NEW."recordId" IS NOT NULL
       AND (TG_OP = 'INSERT' OR NEW."recordId" IS DISTINCT FROM OLD."recordId")
       AND NEW."recordId" NOT IN (SELECT lit_record_ids('write')) THEN
      RAISE EXCEPTION 'attaching a file needs write on its parent' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' AND OLD."recordId" IS NOT NULL
       AND NEW."recordId" IS DISTINCT FROM OLD."recordId"
       AND OLD."recordId" NOT IN (SELECT lit_record_ids('write')) THEN
      RAISE EXCEPTION 'moving a file off its parent needs write on that parent' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION lit_guard_file_record() FROM PUBLIC;

-- ===== the amounts view: files follow the normal rules; the gateway never sees one =====
CREATE OR REPLACE VIEW lit_record_amount WITH (security_barrier = true) AS
SELECT r.id AS "recordId",
       CASE WHEN a.id IS NOT NULL THEN r."sum" END   AS "sum",
       CASE WHEN a.id IS NOT NULL THEN r."hours" END AS "hours",
       CASE WHEN a.id IS NOT NULL THEN r."total" END AS "total",
       (a.id IS NULL) AS "masked",
       (adm.v OR w.id IS NOT NULL) AS "canWrite"
FROM public.lit_record r
CROSS JOIN (SELECT lit_current_user_is_admin() AS v) adm
LEFT JOIN (SELECT x AS id FROM lit_record_ids('amounts') x) a ON a.id = r.id
LEFT JOIN (SELECT x AS id FROM lit_record_ids('write') x) w ON w.id = r.id
WHERE (adm.v OR r.id IN (SELECT lit_record_ids('read')))
  AND (r.status = 'ACTIVE' OR current_setting('role') = 'lit_app')
  AND (r."typeId" <> 'lit-type-file' OR current_setting('role') = 'lit_app');
