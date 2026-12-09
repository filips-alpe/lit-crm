import { describe, expect, it } from 'vitest';
import { DEFAULT_PROJECT_COLOR, parseProjectForm } from './projects';

function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

describe('parseProjectForm', () => {
  it('trims values and turns empty optional fields into null', () => {
    const r = parseProjectForm(
      form({ code: '  P-1 ', description: '  ', color: '#AABBCC', assigneeId: '' }),
    );
    expect(r).toMatchObject({
      ok: true,
      input: {
        code: 'P-1',
        description: null,
        color: '#AABBCC',
        assigneeId: null,
        creatorId: null,
      },
    });
  });

  it('keeps ids and description', () => {
    const r = parseProjectForm(
      form({
        code: 'P',
        description: 'Big job',
        color: '#000000',
        assigneeId: 'u2',
        creatorId: 'u3',
      }),
    );
    expect(r.ok && r.input).toMatchObject({
      description: 'Big job',
      assigneeId: 'u2',
      creatorId: 'u3',
    });
  });

  it('defaults a missing colour', () => {
    const r = parseProjectForm(form({ code: 'P' }));
    expect(r.ok && r.input.color).toBe(DEFAULT_PROJECT_COLOR);
  });

  it('reports a blank code and a bad colour on their fields, echoing what was typed', () => {
    const r = parseProjectForm(form({ code: '   ', color: 'red', description: 'd' }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(['code', 'color']);
    expect(r.values).toMatchObject({ code: '   ', color: 'red', description: 'd' });
  });
});
