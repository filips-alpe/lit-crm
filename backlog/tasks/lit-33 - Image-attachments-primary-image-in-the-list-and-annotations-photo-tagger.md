---
id: LIT-33
title: 'Image attachments: primary image in the list and annotations (photo tagger)'
status: To Do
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
- [ ] #1 A record's primary image appears as a thumbnail in list rows, cards and the best page when the type's layout has a file field; pinning another image changes it
- [ ] #2 A lightbox opens the full image; users with WRITE can add, move, edit and delete annotations (rectangle as fractions of width/height + message); readers see them read-only
- [ ] #3 Annotations (x, y, width, height, message, author, createdAt) are part of the `file` field value from LIT-31 (or, if concurrent editing needs it, linked records of an `annotation` type); no new table; RLS and history follow the record; coordinates validated to 0..1
- [ ] #4 Keyboard and screen-reader access: annotations are listed as text beside the image, and can be added without a pointer
- [ ] #5 Component tests for the overlay, server tests under runAs, e2e: add and delete an annotation
<!-- AC:END -->
