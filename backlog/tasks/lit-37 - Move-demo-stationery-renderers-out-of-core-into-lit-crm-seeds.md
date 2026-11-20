---
id: LIT-37
title: Move demo stationery renderers out of core into lit-crm-seeds
status: To Do
assignee: []
created_date: '2026-11-20 16:32'
labels:
  - core
  - extension
dependencies: []
priority: medium
ordinal: 33000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Core src/lib/renderers still ships Franklin-demo renderers (letter-one..five, postcard, airmail, correspondence, publication, and their Caveat/Playfair styling). Owner decision 2026-11-20: demo-dataset presentation code does not belong in the core repo. Move it into the lit-crm-seeds extension (which already registers Franklin renderers via extension/renderers/index.ts), keep only generic renderers and _shared shells in core, and drop the @fontsource caveat/playfair deps from core if nothing in core uses them after the move.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Core src/lib/renderers holds only dataset-agnostic renderers
- [ ] #2 Moved renderers live in lit-crm-seeds/extension and are registered by it; the Franklin demo looks unchanged with the extension installed
- [ ] #3 Core has no font-hand/font-display usage and no Caveat/Playfair dependency unless a generic renderer needs it
- [ ] #4 Core and extension test suites pass; renderer registry tests updated
<!-- AC:END -->
