import { prisma } from '$lib/prisma';
import { asForbidden, ForbiddenError } from '$lib/server/db/errors';
import type { UserOption } from '$lib/forms/recordOptions';

const userOptionSelect = {
  id: true,
  name: true,
  username: true,
  color: true,
  avatarSeed: true,
} as const;

/** Active users matching `q` (name or username, case-insensitive) for a `user`
 *  relation picker, ordered by name and capped at `limit`. */
export async function searchUserOptions(
  options: { q?: string; limit?: number } = {},
): Promise<UserOption[]> {
  const q = options.q?.trim();
  return prisma.user.findMany({
    where: {
      status: 'ACTIVE',
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { username: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: options.limit ?? 20,
    select: userOptionSelect,
  });
}

/** The users with exactly these ids (any status), so a form can label the
 *  values it already holds without shipping the whole user list. */
export async function resolveUserOptions(ids: string[]): Promise<UserOption[]> {
  if (ids.length === 0) return [];
  return prisma.user.findMany({
    where: { id: { in: ids } },
    orderBy: { name: 'asc' },
    select: userOptionSelect,
  });
}

export interface OwnProfileInput {
  name?: string;
  phone?: string | null;
  color?: string;
  avatarSeed?: string | null;
}

/** A user edits their own name, phone, colour and avatar. Username, status and isAdmin are
 *  not accepted here; lit_guard_user refuses them for a non-admin anyway. Fields left
 *  undefined are kept; a blank phone clears it. */
export async function updateOwnProfile(userId: string, input: OwnProfileInput) {
  const name = input.name?.trim();
  try {
    return await prisma.user.update({
      where: { id: userId },
      data: {
        ...(name ? { name } : {}),
        ...(input.phone !== undefined ? { phone: input.phone?.trim() || null } : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
        ...(input.avatarSeed !== undefined ? { avatarSeed: input.avatarSeed } : {}),
      },
      select: { id: true, name: true, phone: true, color: true, avatarSeed: true },
    });
  } catch (e) {
    if (asForbidden(e)) throw new ForbiddenError();
    throw e;
  }
}
