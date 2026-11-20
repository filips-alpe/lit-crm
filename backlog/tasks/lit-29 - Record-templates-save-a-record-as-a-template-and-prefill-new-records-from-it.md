---
id: LIT-29
title: 'Record templates: save a record as a template and prefill new records from it'
status: To Do
assignee: []
created_date: '2026-11-20 15:53'
labels:
  - itcrm
  - records
  - templates
milestone: m-2
dependencies:
  - LIT-23
references:
  - ~/projects/itcrm/classes/Data.class.php (getTplAsOpt
  - GetTpl
  - Save Tpl flag)
  - ~/projects/itcrm/js/main.js (GetTpl)
priority: medium
type: feature
ordinal: 25000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm marks rows with Status=10 as templates (validation is skipped on save via `Tpl=1`), lists them in a dropdown labelled by BookNote, and `Data/GetTpl` pre-fills the form from the chosen one. lit-crm has no template notion, and `RecordStatus` only has ACTIVE/INACTIVE.

Make templates a capability of a type: a template is a record of that type that never shows in normal lists, reports or dashboards and whose required-field validation is relaxed. Choose the representation (new status value vs a `isTemplate` flag) with the RLS in mind: the gateway only sees ACTIVE, the exact oracle and `lit_record_history` must still hold, and the status enum change needs a migration.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A record can be saved as a template (relaxed validation: required fields may be empty) and templates are excluded from the default list, search, totals, exports and dashboards; a 'templates' filter shows them
- [ ] #2 New-record form has a 'from template' picker filtered by the chosen type; picking one pre-fills the layout fields and project links (not id, creator, createdAt)
- [ ] #3 Template label is a layout field or a name; two templates can share a label
- [ ] #4 Templates respect RLS like records (the creator/grants decide who sees and uses them)
- [ ] #5 The representation is documented, the oracle passes, and the gateway cannot see templates
- [ ] #6 Server tests, component test for the picker, e2e: save as template, create from it
<!-- AC:END -->
