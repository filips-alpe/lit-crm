---
id: LIT-25
title: >-
  Extensible record fields: custom fields per type, a person relation, required
  project
status: To Do
assignee: []
created_date: '2026-11-20 15:52'
labels:
  - itcrm
  - types
  - schema
milestone: m-2
dependencies: []
references:
  - ~/projects/itcrm/docker/schema.sql
  - ~/projects/itcrm/classes/Data.class.php
  - prisma/schema.prisma
  - src/lib/fields/registry.ts
  - src/lib/schemas/types.ts
  - src/lib/forms/layoutImpact.ts
priority: high
type: feature
ordinal: 21000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Foundation ticket: without it the itcrm record cannot be represented as a lit-crm type.

An itcrm record carries 8 free-text fields (IDDoc, TextOrder, TextType, PlaceTaken, PlaceDone, Note, BookNote, PriceNote), 3 amounts, 4 dates, 3 user references (operator, person IDPerson, reminder assignee RemindTo), exactly one required order and one required type. A lit-crm `Record` has a fixed pool of 7 string columns (note, title, description, text, unit, from, to; fromGeo/toGeo accept only "lat,lng"), and `layoutSchema` rejects any `writeTo` outside the field kind's own `columns` (`src/lib/fields/registry.ts`, `src/lib/schemas/types.ts`). So a type cannot have more than 7 distinct text fields, there is no third user relation (the `user` kind writes only creatorId/assigneeId), and a project link is optional and many-to-many (`projectIds`, `src/lib/forms/layout.ts`).

Make the field set a property of the type rather than of the table: a type can declare as many text/number/date/user fields as it needs. Options to evaluate and record in a backlog decision: (A) a `fields` JSONB column keyed by layout field id, with `writeTo` like `fields.<id>`, GIN-indexed for search; (B) more generic columns. Amounts (`sum`, `hours`, `total`) must stay real columns because masking works through `lit_record_amount`; custom number fields are not masked and the type editor must say so. A `personId` FK is the simplest way to get the third user relation with history refs and RLS; decide whether grants gain a scope for it (itcrm has none).

Every schema change must respect the README rules: `GRANT SELECT (col) ON lit_record TO lit_app, lit_gateway` for new columns, the history trigger and `lit_record_history` door, the rls-oracle, and the seeds extension (lit-crm-seeds) staying valid.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Decision recorded under backlog/decisions: custom-field storage (JSONB vs extra columns), the person relation and the amount-masking boundary, with the rejected options and why
- [ ] #2 A type layout can declare at least 20 text-like fields of the same kind without hitting the fixed column pool; the builder, `layoutSchema`, `buildLayoutSchema`, `valuesFromRecord`, `toSaveInput` and `formatFieldValue` all use the new storage
- [ ] #3 Records gain a second user relation (person) usable as a `user` field; it is shown in the list/card/detail, resolved in history (LIT-18 refs mechanism), and covered by RLS tests; the decision on grant scope for it is documented
- [ ] #4 A layout option marks the project link required (at least one project, optionally exactly one); the record form and server action enforce it with a field-level error
- [ ] #5 History captures custom-field and person changes and the history panel shows them with their layout labels; the rls-oracle (scripts/rls-oracle.ts) is extended and passes
- [ ] #6 Filters and search from LIT-19 can reach custom text fields (GIN or equivalent where JSONB is chosen)
- [ ] #7 The migration is non-destructive: existing types, the Franklin/Jefferson seeds and the extension renderers keep working; layoutImpact warns when a change would orphan stored data
- [ ] #8 Unit, server (RLS, no amount oracle) and Playwright tests; README 'How it works' updated
<!-- AC:END -->
