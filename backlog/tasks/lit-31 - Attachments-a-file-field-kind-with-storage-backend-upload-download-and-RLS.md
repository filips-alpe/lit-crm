---
id: LIT-31
title: 'Attachments: a file field kind with storage backend, upload, download and RLS'
status: To Do
assignee: []
created_date: '2026-11-20 15:53'
updated_date: '2026-11-20 15:56'
labels:
  - itcrm
  - files
  - storage
milestone: m-2
dependencies:
  - LIT-25
references:
  - ~/projects/itcrm/faili/xml/rowattach.php
  - ~/projects/itcrm/faili/xml/rowimage.php
  - ~/projects/itcrm/templates/Dialog/AddFiles.tpl
  - ~/projects/itcrm/faili/sysapi.php
priority: low
type: feature
ordinal: 27000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm attaches files to rows: `Dialog/AddFiles` uploads several files at once into a folder named after the row's order code (`faili/xml/rowattach.php`), a row can carry one image (`<root>/rindubildes/<rowID>.jpg`, shown as a link/thumbnail in the list), and a web file manager (`faili/`) browses the same tree. lit-crm stores no files at all and deploys to Vercel, which has no persistent disk.

Do not port `faili/` (a vendored 2005 CMS, hard-coded server paths, DB credentials in `faili/config/core.php`). Build a small attachments capability: a new `file` field kind in the registry so a type's layout says where files appear, with the field's value holding file references (storage key, filename, mime, size, uploader) stored in the record's own custom-field storage from LIT-25 (no Attachment table; visibility, WRITE checks and history then follow the record automatically), and a storage interface with two backends, S3-compatible/Vercel Blob for production and local disk for dev and e2e.

Authorisation is the hard part: downloads must follow record visibility. Stream through an app endpoint that loads the record with the scoped client, or issue short-lived signed URLs only after that check; never expose a public bucket URL.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A `file` field kind (multiple files) is added to the registry, builder and layout schema; types opt in per layout
- [ ] #2 File references live in the record's field storage (LIT-25), so RLS is the record's RLS: readable records show their files, WRITE is needed to add or remove, hidden or unreadable records leak nothing (404); the gateway role gets no blob access; the rls-oracle covers a record with files
- [ ] #3 A storage interface with an S3-compatible/Vercel Blob backend and a local-disk backend chosen by env; keys are random, never user-supplied; documented in README and .env.example
- [ ] #4 Upload several files at once with size and count limits and an allow-list of types; filenames are sanitised; image dimensions/thumbnail generated for images; failed uploads leave no orphans
- [ ] #5 Download and thumbnail endpoints authorise per request and set safe headers (Content-Disposition, nosniff, no inline SVG/HTML)
- [ ] #6 Adding or removing a file appears in the record history through the existing capture (the field value changes); purging a record removes its blobs
- [ ] #7 Tests: storage unit tests, server tests under runAs (restricted user cannot fetch), e2e upload and download
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Overlap: the unmerged branch origin/extension-contributions (backlog/tasks there, ids collide with main's LIT-7..LIT-16) holds one-paragraph itcrm-as-extension tickets; its LIT-12 (file and picture attachments) covers the same ground. If that branch is revived, renumber its tickets and fold them into this one. This ticket takes the 'type capability' route (core capability, no itcrm-specific extension).

Depends on LIT-25: file references live in the record's custom-field storage.
<!-- SECTION:NOTES:END -->
