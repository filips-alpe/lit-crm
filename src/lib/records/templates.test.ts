import { describe, expect, it } from 'vitest';
import {
  buildTemplate,
  parseTemplateSnapshot,
  serializeTemplateSnapshot,
  templateLabel,
  templatePrefill,
} from './templates';

const layout = {
  fields: [
    { id: 'a', label: 'Title', kind: 'text', writeTo: 'title' },
    { id: 'b', label: 'Date', kind: 'date', writeTo: 'date' },
    { id: 'c', label: 'Sum', kind: 'number', writeTo: 'sum' },
    { id: 'd', label: 'Author', kind: 'user', writeTo: 'creatorId' },
    { id: 'e', label: 'Assignee', kind: 'user', writeTo: 'assigneeId' },
  ],
} as never;

describe('templateLabel', () => {
  it('trims, and refuses empty or too long', () => {
    expect(templateLabel('  Weekly  ')).toBe('Weekly');
    expect(templateLabel('   ')).toBeNull();
    expect(templateLabel(null)).toBeNull();
    expect(templateLabel('x'.repeat(81))).toBeNull();
  });
});

describe('buildTemplate', () => {
  const built = buildTemplate(
    't1',
    layout,
    {
      title: 'Hi',
      date: new Date('2026-01-02T00:00:00Z'),
      sum: 12.5,
      creatorId: 'u1',
      assigneeId: 'u2',
      status: 'ACTIVE',
      id: 'r1',
    },
    ['p1', 'p1', 'p2'],
  );
  it('keeps layout fields as JSON, amounts apart, projects de-duplicated', () => {
    expect(built.snapshot).toEqual({
      typeId: 't1',
      fields: { title: 'Hi', date: '2026-01-02T00:00:00.000Z', assigneeId: 'u2' },
      projectIds: ['p1', 'p2'],
    });
    expect(built.amounts).toEqual({ sum: 12.5 });
  });
  it('never carries id, creator, status or amounts in the snapshot', () => {
    const text = serializeTemplateSnapshot(built.snapshot);
    for (const bad of ['r1', 'u1', 'ACTIVE', '12.5', 'sum']) expect(text).not.toContain(bad);
  });
});

describe('parseTemplateSnapshot', () => {
  it('round-trips and rejects garbage', () => {
    const s = { typeId: 't', fields: { title: 'x' }, projectIds: ['p'] };
    expect(parseTemplateSnapshot(serializeTemplateSnapshot(s))).toEqual(s);
    expect(parseTemplateSnapshot('nope')).toBeNull();
    expect(parseTemplateSnapshot('{"fields":{}}')).toBeNull();
    expect(parseTemplateSnapshot(null)).toBeNull();
  });
});

describe('templatePrefill', () => {
  const snapshot = {
    typeId: 't1',
    fields: { title: 'Hi', gone: 'old', creatorId: 'u1' },
    projectIds: ['p1', 'p2'],
  };
  it('drops fields the layout lost, unreadable projects and fills amounts', () => {
    expect(templatePrefill(snapshot, { sum: 3 }, layout, new Set(['p2']))).toEqual({
      values: { title: 'Hi', sum: 3 },
      projectIds: ['p2'],
    });
  });
  it('prefills no amount when it is masked (null)', () => {
    expect(templatePrefill(snapshot, { sum: null }, layout, new Set()).values).toEqual({
      title: 'Hi',
    });
  });
});
