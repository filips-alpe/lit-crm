---
id: LIT-24
title: >-
  User management: create, edit name/username/phone, disable and restore users
  (itcrm Users)
status: To Do
assignee: []
created_date: '2026-11-20 15:52'
updated_date: '2026-11-20 15:54'
labels:
  - itcrm
  - users
milestone: m-2
dependencies: []
references:
  - ~/projects/itcrm/classes/Users.class.php
  - ~/projects/itcrm/e2e/tests/login.spec.ts
  - src/lib/server/repos/admin.ts
  - src/routes/(app)/admin/+page.server.ts
priority: medium
type: feature
ordinal: 20000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm's Users screen creates and edits users (login, colour, name, phone), disables them (status 0), soft-deletes and restores them, and shows login cards only for active ones. lit-crm's `/admin` can only toggle `isAdmin` and `status` of users that already exist (`updateUserAccess`), `/settings` lets a user change only their own colour and avatar, and the `User` model has no phone. Users are otherwise created by seed scripts.

Add admin-only user creation and editing. Keep login username-only (LIT-10 stays parked): no password fields. Respect the last-admin guard and the existing rule that only an admin changes username, status or isAdmin.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 An admin can create a user (username unique case-insensitively, name, colour, phone, isAdmin) with a field-level duplicate error
- [ ] #2 An admin can edit username, name, phone, colour and status; a user can edit their own name, phone, colour and avatar in /settings
- [ ] #3 User gets a nullable `phone` column (migration; lit_user has table-level grants and an admin-only insert policy, so no column grant is needed; the login picker functions lit_login_users/lit_resolve_user must not expose it)
- [ ] #4 Disabled users disappear from the login picker and can no longer sign in; restoring brings them back; the last active admin cannot be disabled (existing guard)
- [ ] #5 Renaming a username does not break sessions or history references (they use the user id)
- [ ] #6 Server tests (RLS: only an admin writes); e2e: create, duplicate, disable (cannot log in), restore
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Overlap: the unmerged branch origin/extension-contributions (backlog/tasks there, ids collide with main's LIT-7..LIT-16) holds one-paragraph itcrm-as-extension tickets; its LIT-11 (Types and Users screens) covers the same ground. If that branch is revived, renumber its tickets and fold them into this one. This ticket takes the 'type capability' route (core capability, no itcrm-specific extension).
<!-- SECTION:NOTES:END -->
