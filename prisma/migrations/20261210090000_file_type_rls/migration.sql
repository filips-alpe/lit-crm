-- LIT-31 (owner decision 2026-12-10): files are records of a built-in system `file` type, not a
-- new table and not a new lit_record column. A file record:
--   recordId   -> the parent record (an attachment, LIT-31/33), or NULL for a project file (LIT-32)
--   title      -> the sanitised original filename
--   unit       -> the mime type
--   references -> 'storage:<key>' (a random key, never user-supplied)
--   text       -> JSON metadata { size, width?, height?, thumbKey?, primary?, annotations? }
--
-- Visibility (this migration):
-- 1. A file record WITH a parent is readable / writable / amount-readable exactly when its parent
--    is, in the same mode (owner rule and grants included: a file of a record owned by someone
--    else is hidden from everyone but that owner, admin included). Its own creator, assignee,
--    type grants, person grants, record grants and project links give nothing.
-- 2. A project file (no parent) linked to projects follows them: readable when one of its
--    projects is readable (lit_project_ids('read')), writable when the caller may use one of them
--    (lit_project_ids('link'), the right to put records into it). A project file with no link
--    yet (the moment between its INSERT and its link's INSERT) is its creator's alone (and an
--    admin's).
-- 3. A file record's own `hidden` flag only narrows (non-admins never see a hidden file).
-- 4. The gateway never sees a file record.
-- 5. Integrity (trigger + check): a file record has no owner (it follows its parent), its parent
--    is never itself a file, and a record never changes into or out of the file type.
-- 6. Deleting (purging) a record deletes its file records first (the self relation would
--    otherwise SET NULL and turn them into project files). Blob cleanup is the repo's job: it
--    reads the storage keys before the purge.
--
-- How: lit_record_ids applies 1-3 to file rows (so the policies, the amounts view, the history
-- door and the amount guard all follow), and RESTRICTIVE policies on lit_record apply the same
-- rule judged on the row itself: rls_select / rls_insert also let a record's creator or assignee
-- in inline, which must not reach a file record, and an INSERT ... RETURNING row is not in the
-- snapshot lit_record_ids reads.

-- ===== the type =====
CREATE OR REPLACE FUNCTION lit_seed_system_types() RETURNS void
LANGUAGE sql AS $$
  INSERT INTO "lit_type" ("id", "updatedAt", "code", "description", "layout", "color", "system")
  VALUES (
    'lit-type-saved-filter',
    now(),
    'saved-filter',
    'A saved /data filter (built in)',
    '{"fields":[{"id":"name","label":"Name","kind":"text","writeTo":"title","required":true},{"id":"query","label":"Query","kind":"text","writeTo":"text"}]}'::jsonb,
    '#64748b',
    true
  ), (
    'lit-type-record-template',
    now(),
    'record-template',
    'A record template (built in)',
    '{"fields":[{"id":"label","label":"Label","kind":"text","writeTo":"title","required":true},{"id":"snapshot","label":"Snapshot","kind":"text","writeTo":"text"}]}'::jsonb,
    '#0d9488',
    true
  ), (
    'lit-type-file',
    now(),
    'file',
    'A file: an attachment of a record, or a project file (built in)',
    '{"fields":[{"id":"name","label":"File name","kind":"text","writeTo":"title","required":true},{"id":"mime","label":"Type","kind":"text","writeTo":"unit"},{"id":"meta","label":"Metadata","kind":"text","writeTo":"text"}]}'::jsonb,
    '#78716c',
    true
  )
  ON CONFLICT ("code") DO NOTHING;
$$;
REVOKE ALL ON FUNCTION lit_seed_system_types() FROM PUBLIC;

SELECT lit_seed_system_types();

-- ===== 5: integrity =====
ALTER TABLE lit_record ADD CONSTRAINT lit_record_file_unowned
  CHECK ("typeId" <> 'lit-type-file' OR "ownerId" IS NULL);
ALTER TABLE lit_record ADD CONSTRAINT lit_record_file_not_self
  CHECK ("typeId" <> 'lit-type-file' OR "recordId" IS DISTINCT FROM id);

-- Definer: the parent may be a row the writer cannot see (the write is then refused by the
-- policies anyway; this only keeps the shape right for every role, the owner included).
CREATE FUNCTION lit_guard_file_record() RETURNS trigger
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
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION lit_guard_file_record() FROM PUBLIC;
CREATE TRIGGER lit_guard_file_record BEFORE INSERT OR UPDATE OF "typeId", "recordId" ON lit_record
  FOR EACH ROW EXECUTE FUNCTION lit_guard_file_record();

-- ===== 6: purge takes the files along =====
-- Definer: a non-admin may not see a hidden file of a record they may delete; it must go too.
CREATE FUNCTION lit_purge_record_files() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD."typeId" <> 'lit-type-file' THEN
    DELETE FROM public.lit_record f WHERE f."recordId" = OLD.id AND f."typeId" = 'lit-type-file';
  END IF;
  RETURN OLD;
END
$$;
REVOKE ALL ON FUNCTION lit_purge_record_files() FROM PUBLIC;
CREATE TRIGGER lit_purge_record_files BEFORE DELETE ON lit_record
  FOR EACH ROW EXECUTE FUNCTION lit_purge_record_files();

-- ===== 1-3: the record sets =====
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
  ),
  base AS (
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
  ),
  plain AS (
    -- an owned record belongs to its owner alone: drop it from every other arm
    SELECT b.id FROM base b
    WHERE NOT EXISTS (SELECT 1 FROM public.lit_record o WHERE o.id = b.id AND o."ownerId" IS NOT NULL)
    UNION
    -- the owner: every mode, hidden or not (nobody else could see it)
    SELECT r.id FROM public.lit_record r, me WHERE r."ownerId" = me.id
  )
  -- every record but a file, as before
  SELECT p.id FROM plain p JOIN public.lit_record r ON r.id = p.id WHERE r."typeId" <> 'lit-type-file'
  UNION
  -- 1: a file with a parent follows the parent, in the same mode
  SELECT f.id FROM public.lit_record f JOIN plain p ON p.id = f."recordId"
  WHERE f."typeId" = 'lit-type-file' AND (NOT f.hidden OR (SELECT yes FROM adm))
  UNION
  -- 2: a linked project file follows its projects
  SELECT f.id FROM public.lit_record f JOIN public.lit_project_record l ON l."recordId" = f.id
  WHERE f."typeId" = 'lit-type-file' AND f."recordId" IS NULL AND EXISTS (SELECT 1 FROM me)
    AND (NOT f.hidden OR (SELECT yes FROM adm))
    AND l."projectId" IN (SELECT lit_project_ids(CASE mode WHEN 'write' THEN 'link' ELSE 'read' END))
  UNION
  -- 2: an unlinked project file is its creator's (and an admin's)
  SELECT f.id FROM public.lit_record f, me
  WHERE f."typeId" = 'lit-type-file' AND f."recordId" IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.lit_project_record l WHERE l."recordId" = f.id)
    AND ((SELECT yes FROM adm) OR (f."creatorId" = me.id AND NOT f.hidden))
$$;

-- The project-file half of the row rule (2), for the policies below. Definer: the links of a
-- file are read unfiltered (a link the caller cannot see still makes the file a linked one).
CREATE FUNCTION lit_project_file_ok(file_id text, creator_id text, mode text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET jit = off
AS $$
  SELECT CASE
    WHEN lit_current_user_id() IS NULL OR mode NOT IN ('read', 'write', 'amounts') THEN false
    WHEN EXISTS (SELECT 1 FROM public.lit_project_record l WHERE l."recordId" = file_id) THEN
      EXISTS (SELECT 1 FROM public.lit_project_record l
              WHERE l."recordId" = file_id
                AND l."projectId" IN (SELECT lit_project_ids(CASE mode WHEN 'write' THEN 'link' ELSE 'read' END)))
    ELSE lit_current_user_is_admin() OR creator_id = lit_current_user_id()
  END
$$;
REVOKE ALL ON FUNCTION lit_project_file_ok(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lit_project_file_ok(text, text, text) TO lit_app;

-- ===== the row rule, as RESTRICTIVE policies (lit_app) =====
-- Non-file rows pass untouched. A file row passes when (admin or not hidden) and: its parent is
-- in the caller's set for the mode, or (no parent) the project-file rule holds.
CREATE POLICY file_select ON lit_record AS RESTRICTIVE FOR SELECT TO lit_app
  USING ("typeId" <> 'lit-type-file'
         OR (((SELECT lit_current_user_is_admin()) OR NOT hidden)
             AND CASE WHEN "recordId" IS NOT NULL THEN "recordId" IN (SELECT lit_record_ids('read'))
                      ELSE lit_project_file_ok(id, "creatorId", 'read') END));
CREATE POLICY file_insert ON lit_record AS RESTRICTIVE FOR INSERT TO lit_app
  WITH CHECK ("typeId" <> 'lit-type-file'
              OR (((SELECT lit_current_user_is_admin()) OR NOT hidden)
                  AND CASE WHEN "recordId" IS NOT NULL THEN "recordId" IN (SELECT lit_record_ids('write'))
                           ELSE lit_project_file_ok(id, "creatorId", 'write') END));
CREATE POLICY file_update ON lit_record AS RESTRICTIVE FOR UPDATE TO lit_app
  USING ("typeId" <> 'lit-type-file'
         OR (((SELECT lit_current_user_is_admin()) OR NOT hidden)
             AND CASE WHEN "recordId" IS NOT NULL THEN "recordId" IN (SELECT lit_record_ids('write'))
                      ELSE lit_project_file_ok(id, "creatorId", 'write') END))
  WITH CHECK ("typeId" <> 'lit-type-file'
              OR (((SELECT lit_current_user_is_admin()) OR NOT hidden)
                  AND CASE WHEN "recordId" IS NOT NULL THEN "recordId" IN (SELECT lit_record_ids('write'))
                           ELSE lit_project_file_ok(id, "creatorId", 'write') END));
CREATE POLICY file_delete ON lit_record AS RESTRICTIVE FOR DELETE TO lit_app
  USING ("typeId" <> 'lit-type-file'
         OR (((SELECT lit_current_user_is_admin()) OR NOT hidden)
             AND CASE WHEN "recordId" IS NOT NULL THEN "recordId" IN (SELECT lit_record_ids('write'))
                      ELSE lit_project_file_ok(id, "creatorId", 'write') END));

-- ===== 4: the gateway gets nothing =====
CREATE POLICY gateway_no_files ON lit_record AS RESTRICTIVE FOR SELECT TO lit_gateway
  USING ("typeId" <> 'lit-type-file');

-- ===== the amounts view: files follow the rule; the gateway never sees one =====
-- (the admin shortcut read every row: an admin must not reach a file of someone else's record)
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
WHERE ((adm.v AND r."typeId" <> 'lit-type-file') OR r.id IN (SELECT lit_record_ids('read')))
  AND (r.status = 'ACTIVE' OR current_setting('role') = 'lit_app')
  AND (r."typeId" <> 'lit-type-file' OR current_setting('role') = 'lit_app')
  -- owned: the owner alone, and never through the gateway
  AND (r."ownerId" IS NULL
       OR (current_setting('role') = 'lit_app' AND r."ownerId" = lit_current_user_id()));

-- ===== mentions: the admin shortcut must not reach a file the caller cannot read =====
-- File records the acting user cannot read (definer: the restrictive policy cannot read
-- lit_record itself without the record policies filtering it).
CREATE FUNCTION lit_record_unreadable_files() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET jit = off
AS $$
  SELECT f.id FROM public.lit_record f
  WHERE f."typeId" = 'lit-type-file'
    AND f.id NOT IN (SELECT lit_record_ids('read'))
$$;
REVOKE ALL ON FUNCTION lit_record_unreadable_files() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lit_record_unreadable_files() TO lit_app;
CREATE POLICY file_readable ON lit_record_mention AS RESTRICTIVE FOR ALL TO lit_app
  USING ("sourceId" NOT IN (SELECT lit_record_unreadable_files())
         AND "entityId" NOT IN (SELECT lit_record_unreadable_files()))
  WITH CHECK ("sourceId" NOT IN (SELECT lit_record_unreadable_files())
              AND "entityId" NOT IN (SELECT lit_record_unreadable_files()));
CREATE POLICY file_readable ON lit_project_record AS RESTRICTIVE FOR ALL TO lit_app
  USING ("recordId" NOT IN (SELECT lit_record_unreadable_files()))
  WITH CHECK ("recordId" NOT IN (SELECT lit_record_unreadable_files()));
