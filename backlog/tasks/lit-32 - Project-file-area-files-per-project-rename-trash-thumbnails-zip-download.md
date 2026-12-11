---
id: LIT-32
title: 'Project file area: files per project, rename, trash, thumbnails, zip download'
status: Done
assignee: []
created_date: '2026-11-20 15:53'
updated_date: '2026-12-11 07:24'
labels:
  - itcrm
  - files
  - projects
milestone: m-2
dependencies:
  - LIT-31
  - LIT-20
references:
  - ~/projects/itcrm/faili/xml/filemgr.php
  - ~/projects/itcrm/faili/sysapi.php (_faili_create_order_directory_ex)
  - ~/projects/itcrm/faili/classes/cfilemanagerex.php
priority: low
type: feature
ordinal: 28000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm keeps one folder per Order (named by order code) holding all attachments of that order's rows, plus a browsable file manager: list/large/mega views, thumbnails, rename, delete (to a trash directory, `-atkritne`), delete-multi, mkdir, copy/cut/paste. lit-crm projects have no file area.

Provide the useful 90% on top of the attachments capability, without a folder tree: a Files tab on the project page that aggregates the attachments of all records linked to the project and lets members also upload project-level files, stored as records of a built-in `file` type linked to the project through the existing project link (`ProjectRecord`), so no new table or projectId column is needed.

Not ticketed, needs an owner decision: itcrm `faili/xml/sorter.php` (inbox scan that files documents by a date parsed from the file name); its inbox config points at a server share and its output files were deleted from the repo, so it looks unused.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Project page Files tab: grid and list views of all attachments of the project's records plus project-level files, with record and type shown for each file and a link to the record
- [x] #2 Upload to the project (multi-file), rename, move to trash and restore from trash (soft delete) and purge, each requiring the right level on the project/record (RLS)
- [x] #3 Thumbnails for images; bulk select and download as a zip (streamed, size-capped)
- [x] #4 Visibility follows records: a file whose record the viewer cannot read is not listed
- [x] #5 History shows file add/rename/trash for project-level files
- [x] #6 Server tests under runAs, e2e for upload, rename, trash/restore, zip
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Files tab on the project page (`?tab=files` opens it): list and grid views, project files plus read-only attachments of readable records (record link and type shown), multi-file upload, rename, trash/restore, purge with an in-page confirm, thumbnails, select and zip download. Deviations: no in-page rename/trash for attachments (they are managed on their record); zip cap 200 files / 500 MB (client check, server 413); controls shown for active projects, the server decides and refusals show in the page. Project file history rows (`lit_project_file`) are modelled in scripts/rls-oracle.ts.

Verified: svelte-check 0/0, eslint clean, unit 528, client 203 (ProjectFiles 9), server 559, e2e/project-files.e2e.ts passes, rls-oracle (generated data) 0 mismatches.

2026-12-10 owner decision: the LIT-25 owner rule is REVERTED. lit_record.ownerId is a plain data field with no access meaning (no owner-only visibility, no hand-off, no owner-gated redact). Queued as BATON.md Order steps 1-10; decision-1 will be superseded by decision-2 (step 9).

2026-12-10 owner decision: files use their OWN permissions like any record (normal arms in lit_record_ids: admin, creator/assignee, grants, linked projects). Supersedes the LIT-31 rule that a parented file is readable/writable exactly when its parent is. Assumption (owner may overturn before BATON step 3): parent access alone grants no file access. Queued as BATON.md steps 3, 7, 8, 9, 12.

2026-12-10 reversal (decision-2): project file lists and zips show only files the viewer can read by the file's own permissions (a project-linked reader sees a file; a reader of the parent record alone does not). ownerId gives no access.
<!-- SECTION:NOTES:END -->
