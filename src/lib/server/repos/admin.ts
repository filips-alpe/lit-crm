import { prisma } from '$lib/prisma';
import { asForbidden, ForbiddenError } from '$lib/server/db/errors';
import type { GrantLevel, UserStatus } from '../../../../generated/prisma/enums';

/** Everything the admin screen reads and writes. All of it runs as the signed-in admin
 *  under row-level security: the database refuses every one of these writes for anyone
 *  else, so the route guard is a courtesy, not the protection. */

export class LastAdminError extends Error {
  constructor() {
    super('at least one active admin is required');
    this.name = 'LastAdminError';
  }
}
export class NotFoundError extends Error {
  constructor() {
    super('not found');
    this.name = 'NotFoundError';
  }
}
export class DuplicateNameError extends Error {
  constructor() {
    super('name taken');
    this.name = 'DuplicateNameError';
  }
}
/** Another user already has this username, compared case-insensitively. */
export class DuplicateUsernameError extends Error {
  constructor() {
    super('username taken');
    this.name = 'DuplicateUsernameError';
  }
}
export class InvalidGrantError extends Error {
  constructor() {
    super('invalid grant');
    this.name = 'InvalidGrantError';
  }
}

const code = (e: unknown): unknown => (e as { code?: unknown } | null)?.code;
const text = (e: unknown) =>
  JSON.stringify(e, Object.getOwnPropertyNames((e as object) ?? {})) + String(e);

/** Run a write, turning the database's refusals into typed errors. */
async function write<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof LastAdminError) throw e;
    // the database's own guard (lit_guard_last_admin): authoritative, race-free
    if (/last active admin/i.test(text(e))) throw new LastAdminError();
    if (code(e) === 'P2002') throw new DuplicateNameError();
    if (code(e) === 'P2003' || /23503|23514|check constraint/i.test(text(e)))
      throw new InvalidGrantError();
    if (code(e) === 'P2025') throw new NotFoundError();
    if (asForbidden(e)) throw new ForbiddenError();
    throw e;
  }
}

// ---------- users ----------

export function listAdminUsers() {
  return prisma.user.findMany({
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      username: true,
      name: true,
      color: true,
      phone: true,
      status: true,
      isAdmin: true,
    },
  });
}

export interface UserInput {
  username: string;
  name: string;
  color: string;
  phone?: string | null;
  isAdmin: boolean;
  status?: UserStatus;
}

const userSelect = {
  id: true,
  username: true,
  name: true,
  color: true,
  phone: true,
  status: true,
  isAdmin: true,
} as const;

const blankToNull = (v: string | null | undefined) => (v?.trim() ? v.trim() : null);

/** Refuse a username another user (any status) already has, ignoring case. The exact-case
 *  unique index stays the race-free backstop (P2002, mapped to the same error). */
async function assertUsernameFree(username: string, exceptId?: string) {
  const taken = await prisma.user.findFirst({
    where: {
      username: { equals: username, mode: 'insensitive' },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (taken) throw new DuplicateUsernameError();
}

async function writeUser<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await write(fn);
  } catch (e) {
    if (e instanceof DuplicateNameError) throw new DuplicateUsernameError();
    // the target exists (every active user reads lit_user), so a filtered-out update is a refusal
    if (e instanceof NotFoundError) throw new ForbiddenError();
    throw e;
  }
}

/** Refuse a change that would leave no active admin. The early check gives the message;
 *  the database trigger (lit_guard_last_admin) is the race-free enforcement. */
async function assertKeepsAnAdmin(
  target: { id: string; isAdmin: boolean; status: UserStatus },
  next: { isAdmin: boolean; status: UserStatus },
) {
  const losesAdmin =
    target.isAdmin && target.status === 'ACTIVE' && (!next.isAdmin || next.status !== 'ACTIVE');
  if (!losesAdmin) return;
  const others = await prisma.user.count({
    where: { id: { not: target.id }, isAdmin: true, status: 'ACTIVE' },
  });
  if (others === 0) throw new LastAdminError();
}

/** Admin only (the insert policy refuses anyone else, as ForbiddenError). */
export async function createUser(input: UserInput) {
  const username = input.username.trim();
  await assertUsernameFree(username);
  return writeUser(() =>
    prisma.user.create({
      data: {
        username,
        name: input.name.trim(),
        color: input.color,
        phone: blankToNull(input.phone),
        isAdmin: input.isAdmin,
        status: input.status ?? 'ACTIVE',
      },
      select: userSelect,
    }),
  );
}

/** Admin only: every field of a user, status (disable/restore) and isAdmin included.
 *  A non-admin is refused by the policy and lit_guard_user, as ForbiddenError. */
export async function updateUser(id: string, input: UserInput & { status: UserStatus }) {
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) throw new NotFoundError();
  const username = input.username.trim();
  await assertUsernameFree(username, id);
  await assertKeepsAnAdmin(target, input);
  return writeUser(() =>
    prisma.user.update({
      where: { id },
      data: {
        username,
        name: input.name.trim(),
        color: input.color,
        phone: blankToNull(input.phone),
        isAdmin: input.isAdmin,
        status: input.status,
      },
      select: userSelect,
    }),
  );
}

/** Set a user's admin flag and status. Refuses to leave the system without an active admin:
 *  the check here gives the message early, the database trigger is the race-free enforcement. */
export async function updateUserAccess(
  id: string,
  input: { isAdmin: boolean; status: UserStatus },
) {
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) throw new NotFoundError();
  await assertKeepsAnAdmin(target, input);
  return write(() =>
    prisma.user.update({
      where: { id },
      data: { isAdmin: input.isAdmin, status: input.status },
      select: { id: true, isAdmin: true, status: true },
    }),
  );
}

// ---------- groups and memberships ----------

export function listGroups() {
  return prisma.group.findMany({
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    include: {
      members: {
        orderBy: { createdAt: 'asc' },
        select: { userId: true, user: { select: { id: true, username: true, name: true } } },
      },
    },
  });
}

export const createGroup = (input: { name: string; description: string | null }) =>
  write(() => prisma.group.create({ data: input }));

export const updateGroup = (id: string, input: { name: string; description: string | null }) =>
  write(() => prisma.group.update({ where: { id }, data: input }));

export const deleteGroup = (id: string) => write(() => prisma.group.delete({ where: { id } }));

export const addMember = (groupId: string, userId: string) =>
  write(() =>
    prisma.groupMember.upsert({
      where: { groupId_userId: { groupId, userId } },
      create: { groupId, userId },
      update: {},
    }),
  );

export const removeMember = (groupId: string, userId: string) =>
  write(() => prisma.groupMember.delete({ where: { groupId_userId: { groupId, userId } } }));

// ---------- grants ----------

export type GrantTarget = { kind: 'user' | 'group'; id: string };
export type GrantScope = { kind: 'person' | 'project' | 'type' | 'record'; id: string };

export function listGrants() {
  return prisma.grant.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    include: {
      user: { select: { id: true, name: true, username: true } },
      group: { select: { id: true, name: true } },
      person: { select: { id: true, name: true, username: true } },
      project: { select: { id: true, code: true } },
      type: { select: { id: true, code: true } },
      record: { select: { id: true, title: true, note: true } },
    },
  });
}

export function createGrant(input: {
  target: GrantTarget;
  scope: GrantScope;
  level: GrantLevel;
  hideAmounts: boolean;
}) {
  if (!input.target.id || !input.scope.id) throw new InvalidGrantError();
  return write(() =>
    prisma.grant.create({
      data: {
        ...(input.target.kind === 'user'
          ? { userId: input.target.id }
          : { groupId: input.target.id }),
        ...(input.scope.kind === 'person' ? { personId: input.scope.id } : {}),
        ...(input.scope.kind === 'project' ? { projectId: input.scope.id } : {}),
        ...(input.scope.kind === 'type' ? { typeId: input.scope.id } : {}),
        ...(input.scope.kind === 'record' ? { recordId: input.scope.id } : {}),
        level: input.level,
        hideAmounts: input.hideAmounts,
      },
    }),
  );
}

export const updateGrant = (id: string, input: { level: GrantLevel; hideAmounts: boolean }) =>
  write(() => prisma.grant.update({ where: { id }, data: input }));

export const deleteGrant = (id: string) => write(() => prisma.grant.delete({ where: { id } }));

/** Choices for the grant form's pickers. */
export async function loadGrantChoices() {
  const [users, groups, projects, types] = await Promise.all([
    prisma.user.findMany({
      orderBy: { name: 'asc' },
      select: { id: true, name: true, username: true },
    }),
    prisma.group.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    prisma.project.findMany({ orderBy: { code: 'asc' }, select: { id: true, code: true } }),
    prisma.type.findMany({ orderBy: { code: 'asc' }, select: { id: true, code: true } }),
  ]);
  return { users, groups, projects, types };
}
