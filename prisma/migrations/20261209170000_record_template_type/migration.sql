-- LIT-29 (owner decision 2026-12-09): record templates are records of a built-in
-- `record-template` system type, not a per-record flag and not a new status.
--   label    -> title (required; labels need not be unique)
--   snapshot -> text, JSON { typeId, fields, projectIds }: the non-amount layout field values
--               and project links of the target type. The amounts the target layout writes
--               are kept in the template record's own sum / hours / total columns, so the
--               amount door masks them as for any record.
-- Visibility needs no change: a template is an ordinary record (private to its creator,
-- shared by grants, LIT-25 owner rule unchanged) and, being `system`, stays out of the
-- default list, search, totals and dashboard.
-- Replaces lit_seed_system_types() with both built-in types; idempotent.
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
  )
  ON CONFLICT ("code") DO NOTHING;
$$;
REVOKE ALL ON FUNCTION lit_seed_system_types() FROM PUBLIC;

SELECT lit_seed_system_types();
