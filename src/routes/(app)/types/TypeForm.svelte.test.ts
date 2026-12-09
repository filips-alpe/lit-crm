import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { defaults } from 'sveltekit-superforms';
import { zod4 } from 'sveltekit-superforms/adapters';
import TypeForm from './TypeForm.svelte';
import { typeSchema } from '$lib/schemas/types';
import * as m from '$lib/paraglide/messages.js';

function build() {
  return defaults(
    {
      id: '',
      code: 'GEO',
      layout: {
        fields: [{ id: 'g', label: 'Where', kind: 'location' as const, writeTo: 'fromGeo' }],
      },
    },
    zod4(typeSchema),
  );
}

describe('TypeForm invalid default', () => {
  it('blocks saving with a visible error while a default does not fit its kind', async () => {
    render(TypeForm, { form: build(), mode: 'create' });
    const save = page.getByRole('button', { name: /save|create/i });
    await expect.element(save).toBeEnabled();

    await page.getByTestId('field-default-g').fill('not coordinates');
    await expect.element(save).toBeDisabled();
    // Both the per-field error and the save-bar notice are shown.
    expect(document.querySelectorAll('[role=alert]').length).toBeGreaterThanOrEqual(2);

    await page.getByTestId('field-default-g').fill('51.5,-0.1');
    await expect.element(save).toBeEnabled();
  });
});

describe('TypeForm project rule', () => {
  it('offers optional, at least one and exactly one, starting at optional', async () => {
    const { component } = render(TypeForm, { form: build(), mode: 'create' });
    expect(component).toBeTruthy();
    const select = page.getByRole('combobox', { name: m.key_livid_lizard_embrace() });
    await expect.element(select).toHaveValue('optional');
    await select.selectOptions('exactlyOne');
    await expect.element(select).toHaveValue('exactlyOne');
    await select.selectOptions('optional');
    await expect.element(select).toHaveValue('optional');
  });

  it('shows the saved rule of an existing type', async () => {
    const form = defaults(
      {
        id: 't1',
        code: 'REQ',
        layout: {
          fields: [{ id: 'n', label: 'Note', kind: 'text' as const, writeTo: 'note' }],
          projects: 'required' as const,
        },
      },
      zod4(typeSchema),
    );
    render(TypeForm, { form, mode: 'edit' });
    await expect
      .element(page.getByRole('combobox', { name: m.key_livid_lizard_embrace() }))
      .toHaveValue('required');
  });
});
