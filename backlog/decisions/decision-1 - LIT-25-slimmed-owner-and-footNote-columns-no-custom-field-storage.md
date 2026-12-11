---
id: decision-1
title: 'LIT-25 slimmed: owner and footNote columns, no custom-field storage'
date: '2026-12-09 15:03'
status: accepted
---
> Superseded in part by decision-2 (2026-12-10): `ownerId` is a plain field with no access meaning; the owner-only visibility, the hand-off and the owner consequences below no longer hold. The no-custom-field-storage, `footNote` and required-project parts stand.

## Context

LIT-25 originally asked for unlimited custom fields per type, to represent the itcrm record (8 free-text fields, 3 user references, a required order). Two storage options were on the table: (A) a `fields` JSONB column keyed by layout field id, GIN-indexed for search; (B) more generic columns on `lit_record`. It also asked for a third user relation (a person) and a required-project layout option.

## Decision

Owner decision, 2026-12-09:

- Rejected: (A) JSONB custom fields. It would bypass the column-level grants, the history column allow-list (`lit_history_columns`), the gateway's column grants and the registry's typed columns, and search/filters would need a second path. Rejected: (B) a pool of more generic columns. Types make do with the fixed record columns; a new kind of record is a new type, not new storage.
- `lit_record` gains exactly two columns: `footNote` (text, nullable, a text-kind column) and `ownerId` (FK to `User`, nullable, Prisma relation `"Owner"`, a user-kind column).
- A record with `ownerId` set is visible to its owner strictly alone: not admins, not the creator, not the assignee, not grantees, not the gateway. Its history and project links are equally hidden. Enforced by a RESTRICTIVE policy on `lit_record` for every command and both `lit_app` and `lit_gateway`, with no admin bypass.
- The owner has full write: edit, deactivate, restore, purge.
- Hand-off: anyone who can write a record may set `ownerId` to any user. After saving, the writer usually loses sight of the record; that is expected, not an error.
- No grant scope is added for the owner (itcrm has none either).
- Amounts stay in `sum`, `hours`, `total` and masking stays in `lit_record_amount`: no new number storage, so no unmasked amounts.
- The required-project layout option stays: `projects: 'optional' | 'required' | 'exactlyOne'`, default optional.
- LIT-21 saved filters follow the owner rule unchanged.

## Consequences

- A type cannot hold more than the fixed columns allow; itcrm's extra text fields must fold into existing columns or become separate types.
- Not even an admin can see, audit or recover an owned record; only its owner can. SECURITY DEFINER helpers must not leak owned records (project record counts exclude them for non-owners; purge blocking still counts them).
- Importing itcrm's IDPerson into `ownerId` (LIT-35) would hide those records from everyone but that person, so the owner must confirm that mapping.
- A hand-off write can produce a row the writer cannot read back; the write path must not depend on reading it back.
