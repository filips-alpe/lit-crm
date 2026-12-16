---
id: LIT-42
title: 'Customer invite link: login-less first visit, then password protection'
status: To Do
assignee: []
created_date: '2026-12-16 09:29'
updated_date: '2026-12-16 14:36'
labels:
  - customer-starter
  - ow-deliver
dependencies: []
priority: high
ordinal: 42000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A new customer must see their app live from one shared link, with no login step, and then be prompted to protect the account. Today login is username-only, so anyone reaching the login screen can sign in as any user, including the admin. No customer link can go out until that is closed.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A link carrying a long random token signs the visitor in as the customer user, who is not an admin
- [ ] #2 With customer mode on, username-only login is unavailable, including for the admin
- [ ] #3 An unprotected account shows a persistent notice saying anyone with the link can see and use it, with a way to set a password
- [ ] #4 After a password is set the link no longer signs in and later visits require the password
- [ ] #5 An admin can reset the link and password if someone else claimed the account
- [ ] #6 Tests cover each of these and that the default non-customer behaviour is unchanged
<!-- AC:END -->
