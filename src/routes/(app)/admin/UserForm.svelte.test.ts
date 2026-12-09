import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import UserForm from './UserForm.svelte';

const values = {
  username: 'carol',
  name: 'Carol',
  phone: null,
  color: '#3366ff',
  isAdmin: true,
  status: 'INACTIVE',
};

describe('UserForm (LIT-24)', () => {
  it('the create form posts to ?/create with no id and no status', async () => {
    render(UserForm, {
      action: '?/create',
      key: 'new',
      values: { ...values, username: '', name: '', isAdmin: false, status: 'ACTIVE' },
      submitLabel: 'Create user',
    });
    await expect.element(page.getByRole('button', { name: 'Create user' })).toBeInTheDocument();
    const form = document.querySelector('form');
    expect(form?.getAttribute('action')).toBe('?/create');
    expect(document.querySelector('input[name="id"]')).toBeNull();
    expect(document.querySelector('select[name="status"]')).toBeNull();
    await expect.element(page.getByLabelText('Username')).toHaveValue('');
    await expect.element(page.getByLabelText('Phone')).toHaveAttribute('type', 'tel');
  });

  it('the edit form carries the id and shows every editable field', async () => {
    render(UserForm, { action: '?/save', key: 'u1', id: 'u1', values, submitLabel: 'Save' });
    expect(document.querySelector<HTMLInputElement>('input[name="id"]')?.value).toBe('u1');
    await expect.element(page.getByLabelText('Username')).toHaveValue('carol');
    await expect.element(page.getByLabelText('Name', { exact: true })).toHaveValue('Carol');
    await expect.element(page.getByLabelText('Phone')).toHaveValue('');
    await expect.element(page.getByLabelText('Color')).toHaveValue('#3366ff');
    await expect.element(page.getByRole('checkbox')).toBeChecked();
    await expect.element(page.getByLabelText('Status')).toHaveValue('INACTIVE');
  });

  it('shows a field error next to its field and marks it invalid', async () => {
    render(UserForm, {
      action: '?/create',
      key: 'new',
      values,
      errors: { username: 'This username is already taken' },
      submitLabel: 'Create user',
    });
    const username = page.getByLabelText('Username');
    await expect.element(username).toHaveAttribute('aria-invalid', 'true');
    await expect.element(username).toHaveAccessibleDescription('This username is already taken');
    await expect
      .element(page.getByLabelText('Name', { exact: true }))
      .not.toHaveAttribute('aria-invalid');
  });
});
