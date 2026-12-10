---
id: LIT-33
title: 'Image attachments: primary image in the list and annotations (photo tagger)'
status: Done
assignee: []
created_date: '2026-11-20 15:53'
labels:
  - itcrm
  - files
  - images
milestone: m-2
dependencies:
  - LIT-31
references:
  - ~/projects/itcrm/js/phototagger.jquery.js
  - ~/projects/itcrm/classes/Data.class.php (photoTagger
  - SavephotoTagger
  - DeletephotoTagger)
  - ~/projects/itcrm/faili/xml/rowimage.php
priority: low
type: feature
ordinal: 29000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm shows a row's single image (`<rowID>.jpg`) as a thumbnail link in the list and lets users tag it: `photo_tagger` rows hold a rectangle (x, y, width, height) and a message per image, drawn by a jQuery plugin. lit-crm has neither.

Build both on the attachments capability (LIT-31): the first image attachment (or a pinned one) is the record's primary image, shown as a thumbnail in rows/cards; a lightbox lets a writer draw labelled rectangles. Store rectangles as fractions of the image size so they survive resizing.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A record's primary image appears as a thumbnail in list rows, cards and the best page when the type's layout has a file field; pinning another image changes it
- [x] #2 A lightbox opens the full image; users with WRITE can add, move, edit and delete annotations (rectangle as fractions of width/height + message); readers see them read-only
- [x] #3 Annotations (x, y, width, height, message, author, createdAt) are part of the `file` field value from LIT-31 (or, if concurrent editing needs it, linked records of an `annotation` type); no new table; RLS and history follow the record; coordinates validated to 0..1
- [x] #4 Keyboard and screen-reader access: annotations are listed as text beside the image, and can be added without a pointer
- [x] #5 Component tests for the overlay, server tests under runAs, e2e: add and delete an annotation
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Deviation (BATON.md wins): annotations live in the image file record's `text` metadata (`annotations`, plus `primary`), not in the parent's field value; there is no new table. Their history is the file record's own history row (and the parent's attachment rows from LIT-31). Edits go through `updateRecord` on the file record with the version guard, so RLS gives WRITE-on-parent for free; readers get 403, unreadable files 404, bad coordinates or empty label 400, stale version 409, non-image 400.

Primary image: the pinned image, else the oldest active raster image; pinning unpins its siblings. Shown in list rows, cards, table view and on the best page when the layout has a file field. Annotator is an in-page lightbox (no confirm()); drag to draw/move, or the "Add annotation" keyboard form with % inputs; annotations are also listed as text.

Verified: svelte-check 0/0, eslint clean, unit 521, client 194 (ImageAnnotator 7, RecordFiles 10), server 537 (images.server.test.ts 7), e2e/images.e2e.ts passes.
<!-- SECTION:NOTES:END -->
