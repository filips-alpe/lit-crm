import { describe, expect, it } from 'vitest';
import type { Layout } from '$lib/schemas/types';
import { distinctTypes, tableColumns } from './tableColumns';

const field = (id: string, writeTo: string, label = id): Layout['fields'][number] => ({
  id,
  label,
  kind: 'text',
  writeTo,
});
const layout = (...fields: Layout['fields']): Layout => ({ fields });

describe('tableColumns', () => {
  it('gives a single type every column of its layout, in layout order', () => {
    const l = layout(field('a', 'title', 'Title'), field('b', 'note', 'Note'));
    expect(tableColumns([l])).toEqual([
      { writeTo: 'title', label: 'Title' },
      { writeTo: 'note', label: 'Note' },
    ]);
  });

  it('keeps only the columns every type writes to, labelled by the first type', () => {
    const a = layout(field('a', 'title', 'Subject'), field('b', 'note'), field('c', 'to'));
    const b = layout(field('x', 'to', 'Recipient'), field('y', 'title', 'Heading'));
    expect(tableColumns([a, b])).toEqual([
      { writeTo: 'title', label: 'Subject' },
      { writeTo: 'to', label: 'c' },
    ]);
  });

  it('has no columns for no types, or when a type has no usable layout', () => {
    expect(tableColumns([])).toEqual([]);
    expect(tableColumns([layout(field('a', 'title')), null])).toEqual([]);
    expect(tableColumns([null])).toEqual([]);
  });

  it('lists a column once even if the first layout repeats it', () => {
    expect(tableColumns([layout(field('a', 'note'), field('b', 'note'))])).toEqual([
      { writeTo: 'note', label: 'a' },
    ]);
  });
});

describe('distinctTypes', () => {
  it('returns each type once, in order of first appearance', () => {
    const t1 = { id: 't1' };
    const t2 = { id: 't2' };
    expect(distinctTypes([{ type: t2 }, { type: t1 }, { type: t2 }])).toEqual([t2, t1]);
  });
});
