import { z } from 'zod';
import * as m from '$lib/paraglide/messages.js';

/** The colour a new project starts with. */
export const DEFAULT_PROJECT_COLOR = '#3b82f6';

/** An empty select or text box means "no value". */
const optionalId = z
  .string()
  .trim()
  .transform((v) => v || null)
  .nullable();

export const projectSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, { error: () => m.spicy_merry_lemur_cure() }),
  description: z
    .string()
    .trim()
    .transform((v) => v || null)
    .nullable(),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, { error: () => m.novel_main_thrush_drop() }),
  assigneeId: optionalId,
  creatorId: optionalId,
});

export type ProjectFormInput = z.output<typeof projectSchema>;

/** What the form shows again after a refused save: the raw strings the user typed. */
export interface ProjectFormValues {
  code: string;
  description: string;
  color: string;
  assigneeId: string;
  creatorId: string;
}

export type ProjectFieldErrors = Partial<Record<keyof ProjectFormValues, string>>;

export type ParsedProjectForm =
  | { ok: true; input: ProjectFormInput; values: ProjectFormValues }
  | { ok: false; values: ProjectFormValues; errors: ProjectFieldErrors };

/** Read a project form post. `creatorId` is only read when the form offered it (admins). */
export function parseProjectForm(fd: FormData): ParsedProjectForm {
  const str = (k: keyof ProjectFormValues) => {
    const v = fd.get(k);
    return typeof v === 'string' ? v : '';
  };
  const values: ProjectFormValues = {
    code: str('code'),
    description: str('description'),
    color: str('color') || DEFAULT_PROJECT_COLOR,
    assigneeId: str('assigneeId'),
    creatorId: str('creatorId'),
  };
  const parsed = projectSchema.safeParse(values);
  if (parsed.success) return { ok: true, input: parsed.data, values };
  const errors: ProjectFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as keyof ProjectFormValues;
    errors[key] ??= issue.message;
  }
  return { ok: false, values, errors };
}
