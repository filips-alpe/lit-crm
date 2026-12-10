-- Owner decision 2026-12-10 (reverts LIT-25 / decision-1): "ownerId" is a plain data field and
-- gives no access of any kind. This migration (part 1) removes the owner rule from the record
-- sets and the row policies; the history door, redaction and hand-off follow in a later
-- migration. The file rules are left as they are here (a later migration gives files their own
-- permissions). The "ownerId" column, its FK, index and column grant stay.

-- ===== row policies =====
DROP POLICY owner_only_select ON lit_record;
DROP POLICY owner_only_insert ON lit_record;
DROP POLICY owner_only_update ON lit_record;
DROP POLICY owner_only_delete ON lit_record;
DROP POLICY owner_update ON lit_record;
DROP POLICY gateway_unowned ON lit_record;
DROP POLICY owner_only ON lit_project_record;
DROP POLICY owner_only ON lit_record_mention;

DROP FUNCTION lit_record_owned_by_others();

-- ===== the record sets: no owner arm, no owner exclusion (file arms unchanged) =====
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
  )
  -- every record but a file
  SELECT b.id FROM base b JOIN public.lit_record r ON r.id = b.id WHERE r."typeId" <> 'lit-type-file'
  UNION
  -- 1: a file with a parent follows the parent, in the same mode
  SELECT f.id FROM public.lit_record f JOIN base b ON b.id = f."recordId"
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

-- ===== the amounts view: no owner clause (file lines unchanged) =====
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
  AND (r."typeId" <> 'lit-type-file' OR current_setting('role') = 'lit_app');
