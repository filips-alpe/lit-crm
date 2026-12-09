---
id: LIT-21
title: 'Saved filters: name, period, date basis and criteria (itcrm Filters)'
status: Done
assignee: []
created_date: '2026-11-20 15:52'
updated_date: '2026-12-09 17:53'
labels:
  - itcrm
  - list
  - filters
milestone: m-2
dependencies:
  - LIT-19
references:
  - ~/projects/itcrm/classes/Filters.class.php
  - ~/projects/itcrm/templates/Filters/index.tpl
priority: medium
type: feature
ordinal: 17000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm lets users save a named filter (period preset, date basis AddDate/Date, person/operator/order/type id lists, text criteria, search) on the Filters screen, pick it on the Data list to narrow the date range and override sort, and soft delete/restore it. lit-crm has no saved views.

Implement them as records of a built-in `saved-filter` type, not a new table: the type's layout has a name field and a query field holding the serialised list query (the same URL params from LIT-19, so it grows with the filters automatically). Visibility then comes for free from the existing model: a record is private to its creator and is shared with a group through a normal grant (reuse `Group`), where itcrm filters were global. Saved filters are excluded from the default data list (they are not business records), the same way templates are (LIT-29).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A built-in `saved-filter` type (name, query) seeded by migration or on first use; no new table; privacy and group sharing use the existing creator/grant rules, verified by a server test under runAs
- [x] #2 Save the current /data filters under a name; a picker on /data applies one (the URL stays the source of truth); rename, delete and restore work
- [x] #3 A /filters screen or panel lists saved filters with a readable summary of their criteria, with relation ids resolved to labels the user may read
- [x] #4 A saved filter whose project, user or type no longer exists or is unreadable degrades to an 'unknown' label instead of erroring
- [x] #5 Server tests including RLS; e2e: save, apply, edit, delete/restore, a second user cannot see a private filter
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Step 20 review (2026-12-09): open, recorded not fixed: admins can still edit or deactivate the built-in saved-filter type on /types (no guard for system types); doing so makes saving show 'Saved filters are unavailable'. A record id in a saved filter is shown as the raw id.
<!-- SECTION:NOTES:END -->
