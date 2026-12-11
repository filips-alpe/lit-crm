---
id: LIT-31
title: 'Attachments: a file field kind with storage backend, upload, download and RLS'
status: Done
assignee: []
created_date: '2026-11-20 15:53'
updated_date: '2026-12-11 07:24'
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
- [x] #1 A `file` field kind (multiple files) is added to the registry, builder and layout schema; types opt in per layout
- [x] #2 File references live in the record's field storage (LIT-25), so RLS is the record's RLS: readable records show their files, WRITE is needed to add or remove, hidden or unreadable records leak nothing (404); the gateway role gets no blob access; the rls-oracle covers a record with files
- [x] #3 A storage interface with an S3-compatible/Vercel Blob backend and a local-disk backend chosen by env; keys are random, never user-supplied; documented in README and .env.example
- [x] #4 Upload several files at once with size and count limits and an allow-list of types; filenames are sanitised; image dimensions/thumbnail generated for images; failed uploads leave no orphans
- [x] #5 Download and thumbnail endpoints authorise per request and set safe headers (Content-Disposition, nosniff, no inline SVG/HTML)
- [x] #6 Adding or removing a file appears in the record history through the existing capture (the field value changes); purging a record removes its blobs
- [x] #7 Tests: storage unit tests, server tests under runAs (restricted user cannot fetch), e2e upload and download
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Overlap: the unmerged branch origin/extension-contributions (backlog/tasks there, ids collide with main's LIT-7..LIT-16) holds one-paragraph itcrm-as-extension tickets; its LIT-12 (file and picture attachments) covers the same ground. If that branch is revived, renumber its tickets and fold them into this one. This ticket takes the 'type capability' route (core capability, no itcrm-specific extension).

Depends on LIT-25: file references live in the record's custom-field storage.

Deviation (BATON owner decisions 2026-12-10, supersedes "custom-field storage" in the description and AC #2): files are records of a built-in system `file` type (`lit-type-file`), not field values. Migration `20261210090000_file_type_rls`: a file with a parent (`recordId`) is readable/writable/amount-readable exactly when the parent is (owner rule and grants included; the file's own creator, assignee, grants and links give nothing; a hidden file is admin-only); a project file (no parent) follows its linked projects (read: project readable; write: project linkable), and before its first link it is its creator's (and an admin's); the gateway never sees a file. A file has no owner (check), is never attached to a file and a record never changes into/out of the file type (trigger); deleting a record deletes its files first (trigger; blob cleanup is the repo's job). The amounts view and mention/link policies were tightened so the admin shortcut cannot reach a file of someone else's owned record. `scripts/rls-oracle.ts` plants parented and project files per seed and checks them.

UI (BATON step 14): the attachments panel `RecordFiles.svelte` renders in place of a `file` field (`FileInput`) on the record page and modal: list with thumbnails and download links, multi-file upload (limits pre-checked in the page, refusals shown in the page), trash/restore with the version guard, trashed files under a Trash disclosure; read-only viewers get links only; a new record asks to be saved first. Deviation on AC #6: the parent history entry comes from a dedicated trigger and the `lit_record_history` door (files are records, not a field value), not from a field-value change. Verified: component tests (7), `e2e/attachments.e2e.ts` (upload two, download, thumbnail, nosniff/attachment headers, bob gets 404 on file, thumb, list and delete).

2026-12-10 owner decision: the LIT-25 owner rule is REVERTED. lit_record.ownerId is a plain data field with no access meaning (no owner-only visibility, no hand-off, no owner-gated redact). Queued as BATON.md Order steps 1-10; decision-1 will be superseded by decision-2 (step 9).

2026-12-10 owner decision: files use their OWN permissions like any record (normal arms in lit_record_ids: admin, creator/assignee, grants, linked projects). Supersedes the LIT-31 rule that a parented file is readable/writable exactly when its parent is. Assumption (owner may overturn before BATON step 3): parent access alone grants no file access. Queued as BATON.md steps 3, 7, 8, 9, 12.

2026-12-10 reversal (decision-2): files no longer follow their parent. A file has its own permissions like any record (admin, creator/assignee, grants by type/person/record/project, linked projects); access to the parent gives nothing on its files. Attaching a file needs WRITE on the parent. Hidden files admin-only, gateway sees no file, no file on a file, no type change into/out of file, cascade delete kept. Migration 20261211100000_file_own_permissions; file history rows need read on the file itself.
<!-- SECTION:NOTES:END -->
