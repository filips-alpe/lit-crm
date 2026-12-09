-- LIT-25 (slim, owner decision 2026-12-09): a record with "ownerId" set is visible to its owner
-- STRICTLY ALONE: not admins, not the creator, assignee or grantees, not the gateway. Its
-- history and its project links and mentions are hidden from everyone else just the same. The
-- owner reads and writes it fully (edit, deactivate, restore, purge), whatever else applies.
--
-- 1. lit_record_ids: every arm (admin included) drops records owned by someone else, and a new
--    arm adds the caller's own records in every mode. Everything built on it (policies, the
--    amounts view, the history door, the amount guard) follows.
-- 2. RESTRICTIVE policies on lit_record for lit_app (every command) and lit_gateway (SELECT,
--    "ownerId" IS NULL: the gateway never sees an owned record, not even for its owner). The
--    restrictive UPDATE policy checks only the OLD row (WITH CHECK true): the hand-off below
--    must write a row its writer can no longer see.
-- 3. RESTRICTIVE policies on lit_project_record and lit_record_mention (lit_app): no row that
--    touches a record owned by someone else, admin included. The gateway's existing
--    restrictive policies already require both ends to be visible to it.
-- 4. The amounts view drops records owned by someone else (its admin arm read the table).
-- 5. The history door shows nothing of a record owned by someone else (also after purge: the
--    last known owner counts), and never a row from a period the record was owned by someone
--    else, admin included.
-- 6. Hand-off: lit_record_hand_off(record, new owner). Anyone who may write a record may set
--    its owner to any user; a plain UPDATE cannot do that when the writer loses sight of the
--    row (the new row must pass the SELECT policies), so this narrow definer does it.
-- Not changed on purpose: lit_project_link_count (purge blocking counts every link, owned
-- records included; it returns a count only), lit_guard_record_insert (an id with history
-- stays taken).

-- ===== 1 =====
CREATE OR REPLACE FUNCTION lit_record_ids(mode text) RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET jit = off
AS $$
  WITH me AS (
    SELECT lit_current_user_id() AS id WHERE mode IN ('read', 'write', 'amounts')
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
    SELECT r.id FROM public.lit_record r WHERE (SELECT lit_current_user_is_admin() AND EXISTS (SELECT 1 FROM me))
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
  -- an owned record belongs to its owner alone: drop it from every other arm
  SELECT b.id FROM base b
  WHERE NOT EXISTS (SELECT 1 FROM public.lit_record o WHERE o.id = b.id AND o."ownerId" IS NOT NULL)
  UNION
  -- the owner: every mode, hidden or not (nobody else could see it)
  SELECT r.id FROM public.lit_record r, me WHERE r."ownerId" = me.id
$$;

-- Records owned by someone other than the acting user (all owned records when nobody acts).
-- Used by the restrictive link and mention policies, which cannot read lit_record themselves
-- (a sub-select there is filtered by the record policies, so a hidden owned row would look
-- absent and its links would pass).
CREATE FUNCTION lit_record_owned_by_others() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public SET jit = off
AS $$
  SELECT r.id FROM public.lit_record r
  WHERE r."ownerId" IS NOT NULL AND r."ownerId" IS DISTINCT FROM public.lit_current_user_id()
$$;
REVOKE ALL ON FUNCTION lit_record_owned_by_others() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lit_record_owned_by_others() TO lit_app;

-- ===== 2 =====
CREATE POLICY owner_only_select ON lit_record AS RESTRICTIVE FOR SELECT TO lit_app
  USING ("ownerId" IS NULL OR "ownerId" = (SELECT lit_current_user_id()));
CREATE POLICY owner_only_insert ON lit_record AS RESTRICTIVE FOR INSERT TO lit_app
  WITH CHECK ("ownerId" IS NULL OR "ownerId" = (SELECT lit_current_user_id()));
CREATE POLICY owner_only_update ON lit_record AS RESTRICTIVE FOR UPDATE TO lit_app
  USING ("ownerId" IS NULL OR "ownerId" = (SELECT lit_current_user_id()))
  WITH CHECK (true);
CREATE POLICY owner_only_delete ON lit_record AS RESTRICTIVE FOR DELETE TO lit_app
  USING ("ownerId" IS NULL OR "ownerId" = (SELECT lit_current_user_id()));
-- rls_update's WITH CHECK refuses a non-admin's write to a hidden row. Nobody but the owner can
-- see an owned record, hidden or not, so the owner keeps full write on it (the new row must
-- stay theirs: a plain UPDATE cannot hand it off, see 6).
CREATE POLICY owner_update ON lit_record AS PERMISSIVE FOR UPDATE TO lit_app
  USING ("ownerId" = (SELECT lit_current_user_id()))
  WITH CHECK ("ownerId" = (SELECT lit_current_user_id()));
CREATE POLICY gateway_unowned ON lit_record AS RESTRICTIVE FOR SELECT TO lit_gateway
  USING ("ownerId" IS NULL);

-- ===== 3 =====
CREATE POLICY owner_only ON lit_project_record AS RESTRICTIVE FOR ALL TO lit_app
  USING ("recordId" NOT IN (SELECT lit_record_owned_by_others()))
  WITH CHECK ("recordId" NOT IN (SELECT lit_record_owned_by_others()));
CREATE POLICY owner_only ON lit_record_mention AS RESTRICTIVE FOR ALL TO lit_app
  USING ("sourceId" NOT IN (SELECT lit_record_owned_by_others())
         AND "entityId" NOT IN (SELECT lit_record_owned_by_others()))
  WITH CHECK ("sourceId" NOT IN (SELECT lit_record_owned_by_others())
              AND "entityId" NOT IN (SELECT lit_record_owned_by_others()));

-- ===== 4 ===== (same columns as before; only the WHERE gains the owner rule)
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
  -- owned: the owner alone, and never through the gateway
  AND (r."ownerId" IS NULL
       OR (current_setting('role') = 'lit_app' AND r."ownerId" = lit_current_user_id()));

-- ===== 5 =====
-- Who owned the record when history row row_id was written: the latest earlier record row, else
-- the first later update or delete (its own data when it left ownerId alone; '?' when it changed
-- it, the earlier value being unknown: treated as someone else's), else the record now.
CREATE FUNCTION lit_history_owner_at(record_id text, row_id bigint) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH prev AS (
    SELECT h.data ->> 'ownerId' AS o FROM public.lit_history h
    WHERE h."tableName" = 'lit_record' AND h."entityId" = record_id
      AND h.action <> 'REDACT' AND h.id < row_id
    ORDER BY h.id DESC LIMIT 1
  ),
  nxt AS (
    SELECT CASE WHEN COALESCE('ownerId' = ANY(h.changed), false) THEN '?'
                ELSE h.data ->> 'ownerId' END AS o
    FROM public.lit_history h
    WHERE h."tableName" = 'lit_record' AND h."entityId" = record_id
      AND h.action IN ('UPDATE', 'DELETE') AND h.id > row_id
    ORDER BY h.id LIMIT 1
  )
  SELECT CASE WHEN EXISTS (SELECT 1 FROM prev) THEN (SELECT o FROM prev)
              WHEN EXISTS (SELECT 1 FROM nxt) THEN (SELECT o FROM nxt)
              ELSE (SELECT r."ownerId" FROM public.lit_record r WHERE r.id = record_id) END
$$;
REVOKE ALL ON FUNCTION lit_history_owner_at(text, bigint) FROM PUBLIC;

CREATE OR REPLACE FUNCTION lit_record_history(record_id text, before_id bigint DEFAULT NULL, max_rows int DEFAULT 50)
RETURNS TABLE (id bigint, "createdAt" timestamptz, "tableName" text, action "HistoryAction",
               data jsonb, changed text[], "actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp SET jit = off AS $$
  WITH ok AS (
    SELECT public.lit_current_user_is_admin() AS adm,
           public.lit_current_user_id() AS me,
           record_id IN (SELECT public.lit_record_ids('read')) AS can_read,
           record_id IN (SELECT public.lit_record_ids('amounts')) AS amounts,
           -- the owner now, or (purged) the last known owner
           CASE WHEN EXISTS (SELECT 1 FROM public.lit_record r WHERE r.id = record_id)
                THEN (SELECT r."ownerId" FROM public.lit_record r WHERE r.id = record_id)
                ELSE (SELECT h.data ->> 'ownerId' FROM public.lit_history h
                      WHERE h."tableName" = 'lit_record' AND h."entityId" = record_id
                        AND h.action <> 'REDACT'
                      ORDER BY h.id DESC LIMIT 1) END AS owner
  ),
  cols AS (
    SELECT t AS tbl, public.lit_history_columns(t, ok.amounts) AS allowed
    FROM ok, unnest(ARRAY['lit_record', 'lit_project_record']) t
  )
  SELECT p.id, p."createdAt", p."tableName", p.action, p.d, p.c, p."actorId"
  FROM (
    SELECT h.id, h."createdAt", h."tableName", h.action, h."actorId",
           CASE WHEN ok.adm THEN h.data
                ELSE (SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
                      FROM jsonb_each(h.data) e WHERE e.key = ANY(cols.allowed)) END AS d,
           CASE WHEN ok.adm OR h.changed IS NULL THEN h.changed
                ELSE ARRAY(SELECT k FROM unnest(h.changed) k WHERE k = ANY(cols.allowed)) END AS c
    FROM public.lit_history h
    JOIN ok ON true
    JOIN cols ON cols.tbl = h."tableName"
    WHERE h."entityId" = record_id
      AND ok.me IS NOT NULL
      AND (ok.adm OR ok.can_read)
      -- owned by someone else: nothing at all, admin included
      AND (ok.owner IS NULL OR ok.owner = ok.me)
      -- a period the record was owned by someone else is theirs alone, admin included
      AND (h."tableName" <> 'lit_record'
           OR h.data ->> 'ownerId' IS NULL OR h.data ->> 'ownerId' = ok.me)
      AND (h."tableName" <> 'lit_project_record'
           OR COALESCE(public.lit_history_owner_at(h."entityId", h.id), ok.me) = ok.me)
      AND (before_id IS NULL OR h.id < before_id)
      AND (ok.adm OR h.action <> 'REDACT')
      -- the hidden period: rows where the record is hidden (data) or was hidden or un-hidden
      -- (changed) are the admin's alone, so nobody learns what was done while it was hidden
      AND (ok.adm OR h."tableName" <> 'lit_record'
           OR NOT (COALESCE((h.data ->> 'hidden')::boolean, false)
                   OR COALESCE('hidden' = ANY(h.changed), false)))
      AND (ok.adm OR h."tableName" <> 'lit_project_record'
           OR (h.data ->> 'projectId' IN (SELECT public.lit_project_ids('read'))
               -- a link written while the record was hidden is part of the hidden period
               AND NOT public.lit_history_hidden_at(h."entityId", h.id)))
  ) p
  -- an update whose visible part did not change (e.g. only a masked amount) is not shown:
  -- it would reveal that, when and by whom a hidden value changed
  WHERE p.action <> 'UPDATE' OR cardinality(p.c) > 0
  ORDER BY p.id DESC
  LIMIT LEAST(GREATEST(COALESCE(max_rows, 50), 1), 200)
$$;

-- ===== 6 =====
-- Set the owner of one record the acting user may write (admin, creator, assignee, WRITE
-- grantee, or the owner; never a record owned by someone else). Any user may be named; NULL
-- clears it. The change is captured in history like any app write (the actor is the session
-- user) and moves "updatedAt", so an editor holding the old version gets a conflict.
CREATE FUNCTION lit_record_hand_off(record_id text, new_owner text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.lit_current_user_id() IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.lit_record_ids('write') x WHERE x = record_id) THEN
    RAISE EXCEPTION 'record % is not writable', record_id USING ERRCODE = '42501';
  END IF;
  UPDATE public.lit_record
     SET "ownerId" = new_owner, "updatedAt" = date_trunc('milliseconds', clock_timestamp())
   WHERE id = record_id AND "ownerId" IS DISTINCT FROM new_owner;
END $$;
REVOKE ALL ON FUNCTION lit_record_hand_off(text, text) FROM PUBLIC, lit_gateway;
GRANT EXECUTE ON FUNCTION lit_record_hand_off(text, text) TO lit_app;
