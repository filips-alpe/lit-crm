import { z } from 'zod';

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'color');
const phone = z
  .string()
  .trim()
  .max(40, 'tooLong')
  .transform((v) => (v === '' ? null : v));
const name = z.string().trim().min(1, 'required').max(120, 'tooLong');

/** An admin's create/edit of a user (LIT-24). Error messages are codes; the route turns them
 *  into translated field errors. */
export const adminUserSchema = z.object({
  username: z.string().trim().min(1, 'required').max(64, 'tooLong').regex(/^\S+$/, 'spaces'),
  name,
  phone,
  color: hexColor,
  isAdmin: z.boolean(),
  status: z.enum(['ACTIVE', 'INACTIVE']),
});

/** A user's own name and phone in /settings (colour and avatar have their own schema). */
export const ownProfileSchema = z.object({ name, phone });

export type AdminUserField = keyof z.infer<typeof adminUserSchema>;
export type AdminUserErrorCode = 'required' | 'tooLong' | 'spaces' | 'color' | 'taken';
export type FieldErrorCodes<F extends string> = Partial<Record<F, AdminUserErrorCode>>;

const str = (data: FormData, key: string) => String(data.get(key) ?? '');

type Parsed<S extends z.ZodType, F extends string> =
  | { ok: true; data: z.infer<S> }
  | { ok: false; errors: FieldErrorCodes<F> };

function parse<S extends z.ZodType, F extends string>(schema: S, raw: unknown): Parsed<S, F> {
  const res = schema.safeParse(raw);
  if (res.success) return { ok: true, data: res.data };
  const errors: FieldErrorCodes<F> = {};
  for (const issue of res.error.issues) {
    const field = issue.path[0] as F;
    if (errors[field]) continue;
    const code = issue.message as AdminUserErrorCode;
    errors[field] = ['required', 'tooLong', 'spaces', 'color'].includes(code) ? code : 'required';
  }
  return { ok: false, errors };
}

/** Reads the admin user form: a checked `isAdmin` box is "on", status defaults to ACTIVE. */
export function readAdminUserForm(data: FormData) {
  return parse<typeof adminUserSchema, AdminUserField>(adminUserSchema, {
    username: str(data, 'username'),
    name: str(data, 'name'),
    phone: str(data, 'phone'),
    color: str(data, 'color'),
    isAdmin: data.get('isAdmin') === 'on',
    status: data.get('status') === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
  });
}

export function readOwnProfileForm(data: FormData) {
  return parse<typeof ownProfileSchema, 'name' | 'phone'>(ownProfileSchema, {
    name: str(data, 'name'),
    phone: str(data, 'phone'),
  });
}
