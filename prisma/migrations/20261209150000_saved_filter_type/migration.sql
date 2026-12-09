-- LIT-21 (owner decision 2026-12-09): saved filters are records of a built-in
-- `saved-filter` type, created here (not on first use), and no new table.
--   lit_type.system: a type the application owns. Its records are not business records,
--   so the default /data list leaves them out (LIT-29 templates will reuse the flag).
-- Non-destructive: the column defaults to false on every existing type.
-- Visibility needs no change: a saved filter is an ordinary record, private to its
-- creator and shared through a normal grant; the LIT-25 owner rule applies unchanged.
-- lit_type is granted to lit_app / lit_gateway table-wide, so the new column is readable.

ALTER TABLE "lit_type" ADD COLUMN "system" BOOLEAN NOT NULL DEFAULT false;

-- The built-in types, in one place: this migration calls it, and the server tests call it
-- again after they TRUNCATE lit_type. Idempotent; a type whose code is already taken is
-- left alone. Owner-only: not granted to lit_app or lit_gateway.
--   saved-filter: name -> title, query (the serialised /data URL params) -> text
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
  )
  ON CONFLICT ("code") DO NOTHING;
$$;
REVOKE ALL ON FUNCTION lit_seed_system_types() FROM PUBLIC;

SELECT lit_seed_system_types();
