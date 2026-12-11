---
id: decision-2
title: >-
  ownerId is a plain field; files use their own permissions (supersedes
  decision-1 owner rule)
date: '2026-12-11 07:24'
status: accepted
---
## Context

decision-1 (LIT-25) made `lit_record."ownerId"` an access rule: a record with an owner was visible to that user alone (RESTRICTIVE `owner_only` policies, no admin bypass), with a hand-off action, owner-only history and links, and an admin redact limited by ownership. LIT-31 made a file record follow its parent: a file was readable/writable exactly when its parent was.

A Franklin oracle seed took 27 min (0 mismatches): about 10 min in single-row mention/link inserts whose RLS checks build whole id sets, 11.8 min in the owner step, 7.5 min in history. The owner found 30 min unacceptable, and reconsidered both rules.

## Decision

Owner decisions, 2026-12-10:

- Revert of decision-1's owner rule, in the owner's words: "ownerId does not mean any kind of ownership, it's just a field." `ownerId` stays as a nullable user column (Prisma relation `"Owner"`) with its data and its `GRANT SELECT`; the itcrm `IDPerson` -> `ownerId` import mapping (LIT-35) stays, as a plain value.
- Removed: the `owner_only` policies (record, project links, mentions, history, amounts, gateway), the owner arm and the "owned record leaves every other arm" exclusion in `lit_record_ids`, `lit_record_owned_by_others()`, `lit_record_hand_off` and the hand-off UI and action, the owner-only redact (`lit_history_redact` is plain admin again), the import dry run's owner-only counts, and the oracle's owner modelling and doors.
- Files use their own permissions (replaces the LIT-31 parent rule): a file's access comes from the normal record arms applied to the file itself: admin, its creator/assignee, grants by type/person/record/project, and the projects it is linked to. Access to the parent record gives nothing on its files (owner confirmed). Attaching a file to a record, or moving it off one, needs WRITE on that record.
- Kept: hidden files are admin-only, the gateway never sees a file, no file attached to a file, no record changes into or out of the `file` type, deleting a record deletes its files. A file's rows in the parent's history are shown to a reader of both the parent and the file.
- Still stands from decision-1: no custom-field storage, the `footNote` column, the required-project layout option.

Migrations (applied migrations are never edited): `20261211090000_owner_revert_sets`, `20261211100000_file_own_permissions`, `20261211110000_owner_revert_functions`.

## Consequences

- Every record with `ownerId` set (staging/prod Franklin data, itcrm imports) becomes visible to everyone who could otherwise read it once the migrations run. The owner confirms before they are applied to any non-local database.
- A user who reads a record may no longer see all its files; record and project file lists show only the files the viewer can read.
- Still open (owner): (A) a point-check function `lit_record_can(id, mode)` for insert policies and history, or (B) trimming the oracle, for the remaining slowness; whether the record form shows `ownerId` as an editable person field.
