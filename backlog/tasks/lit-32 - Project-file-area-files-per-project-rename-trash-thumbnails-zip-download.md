---
id: LIT-32
title: 'Project file area: files per project, rename, trash, thumbnails, zip download'
status: To Do
assignee: []
created_date: '2026-11-20 15:53'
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
- [ ] #1 Project page Files tab: grid and list views of all attachments of the project's records plus project-level files, with record and type shown for each file and a link to the record
- [ ] #2 Upload to the project (multi-file), rename, move to trash and restore from trash (soft delete) and purge, each requiring the right level on the project/record (RLS)
- [ ] #3 Thumbnails for images; bulk select and download as a zip (streamed, size-capped)
- [ ] #4 Visibility follows records: a file whose record the viewer cannot read is not listed
- [ ] #5 History shows file add/rename/trash for project-level files
- [ ] #6 Server tests under runAs, e2e for upload, rename, trash/restore, zip
<!-- AC:END -->
