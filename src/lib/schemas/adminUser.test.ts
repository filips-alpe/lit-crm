import { describe, expect, it } from 'vitest';
import { readAdminUserForm, readOwnProfileForm } from './adminUser';

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};
const valid = { username: ' carol ', name: ' Carol ', phone: '', color: '#3366ff' };

describe('readAdminUserForm (LIT-24)', () => {
  it('trims, turns a blank phone into null, reads the checkbox and status', () => {
    const res = readAdminUserForm(form({ ...valid, isAdmin: 'on', status: 'INACTIVE' }));
    expect(res).toEqual({
      ok: true,
      data: {
        username: 'carol',
        name: 'Carol',
        phone: null,
        color: '#3366ff',
        isAdmin: true,
        status: 'INACTIVE',
      },
    });
  });

  it('defaults to a non-admin, active user', () => {
    const res = readAdminUserForm(form({ ...valid, phone: ' +371 2000 ' }));
    expect(res.ok && res.data).toMatchObject({
      isAdmin: false,
      status: 'ACTIVE',
      phone: '+371 2000',
    });
  });

  it('gives one error code per field', () => {
    const res = readAdminUserForm(
      form({ username: 'two words', name: ' ', phone: 'x'.repeat(41), color: 'red' }),
    );
    expect(res).toEqual({
      ok: false,
      errors: { username: 'spaces', name: 'required', phone: 'tooLong', color: 'color' },
    });
  });

  it('a missing username is required', () => {
    const res = readAdminUserForm(form({ ...valid, username: '' }));
    expect(res).toEqual({ ok: false, errors: { username: 'required' } });
  });
});

describe('readOwnProfileForm (LIT-24)', () => {
  it('reads name and phone', () => {
    expect(readOwnProfileForm(form({ name: ' Me ', phone: ' ' }))).toEqual({
      ok: true,
      data: { name: 'Me', phone: null },
    });
  });

  it('a blank name is required', () => {
    expect(readOwnProfileForm(form({ name: '', phone: '' }))).toEqual({
      ok: false,
      errors: { name: 'required' },
    });
  });
});
