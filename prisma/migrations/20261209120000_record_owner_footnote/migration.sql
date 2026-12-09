-- LIT-25 (slim, owner decision 2026-12-09): two more record columns.
--   footNote: one more text column for text fields.
--   ownerId:  the record's owner. Owner-only visibility (RLS) arrives in the next migration;
--             this one only adds the column, its FK and index.
-- Non-destructive: both columns are nullable and start NULL on every existing row.
-- History needs no change: lit_capture_history stores the whole row, and the
-- lit_record_history door shows exactly the columns granted below (lit_history_columns).

ALTER TABLE "lit_record" ADD COLUMN "footNote" TEXT;
ALTER TABLE "lit_record" ADD COLUMN "ownerId" TEXT;

ALTER TABLE "lit_record" ADD CONSTRAINT "lit_record_ownerId_fkey"
  FOREIGN KEY ("ownerId") REFERENCES "lit_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The owner RLS policy filters by ownerId.
CREATE INDEX "lit_record_ownerId_idx" ON "lit_record"("ownerId");

-- README rule: every new lit_record column is granted column by column.
GRANT SELECT ("footNote", "ownerId") ON lit_record TO lit_app, lit_gateway;
