---
id: LIT-28
title: >-
  Schedulable types: reminder date range, assignee rule, overdue state and
  reminders strip
status: To Do
assignee: []
created_date: '2026-11-20 15:53'
updated_date: '2026-11-20 15:54'
labels:
  - itcrm
  - types
  - scheduling
milestone: m-2
dependencies: []
references:
  - ~/projects/itcrm/classes/Data.class.php (getReminder
  - Save
  - setRemindDate)
  - ~/projects/itcrm/classes/Task.class.php
  - prisma/schema.prisma (start
  - end
  - allDay
  - assigneeId)
priority: medium
type: feature
ordinal: 24000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm rows are also tasks: RemindDate / RemindDateEnd / allDay plus RemindTo. Rules in `Data::Save`: a reminder requires a RemindTo user; clearing the reminder clears RemindTo; a 00:00 time means all-day. The Data screen shows a strip with, per user, the earliest reminder (red when overdue) plus "All", clicking it filters the list; rows show a red or green reminder colour.

lit-crm already has the columns (`start`, `end`, `allDay`, `assigneeId`) but they have no behaviour. In itcrm every row is a task the moment RemindDate is set (nothing is gated by type). Make scheduling a type capability: a type whose layout writes to `start` (and optionally `end`, `allDay`, assignee) becomes schedulable and gets the validation and the reminder surfaces, instead of hard-coding it for every record.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Layout validation for schedulable types: if `start` is set an assignee is required; `end` must not precede `start`; a date with 00:00 time or an all-day toggle sets `allDay`; clearing `start` clears `end`/`allDay`; field-level errors, in en and lv
- [ ] #2 Record rows, cards and detail show an upcoming or overdue state for schedulable records (colour plus text, accessible), based on `start` relative to now in the viewer's time zone
- [ ] #3 A reminders strip or panel on /data (and on the fallback dashboard) lists per assignee the earliest pending reminder, overdue first, with 'All'; selecting one filters the list by assignee and scheduled
- [ ] #4 The strip counts only records the viewer may read (RLS) and only ACTIVE ones
- [ ] #5 Time zone handling is explicit: reminders are stored UTC and shown in the user's zone (itcrm assumed Europe/Riga)
- [ ] #6 Unit tests for the rules, server tests for the strip query under RLS, e2e for create, overdue, filter by assignee
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Overlap: the unmerged branch origin/extension-contributions (backlog/tasks there, ids collide with main's LIT-7..LIT-16) holds one-paragraph itcrm-as-extension tickets; its LIT-12 (Tasks) covers the same ground. If that branch is revived, renumber its tickets and fold them into this one. This ticket takes the 'type capability' route (core capability, no itcrm-specific extension).
<!-- SECTION:NOTES:END -->
