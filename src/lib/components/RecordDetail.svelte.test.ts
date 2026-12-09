import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { defaults } from 'sveltekit-superforms';
import { zod4 } from 'sveltekit-superforms/adapters';
import RecordDetail from './RecordDetail.svelte';
import RecordDetailFlipHarness from './RecordDetailFlipHarness.svelte';
import {
  buildLayoutSchema,
  recordFormId,
  valuesFromRecord,
  type FormLayout,
} from '$lib/forms/layout';
import type { RendererDetailThread } from '$lib/render/props';
import type { RecordFormAccess } from '$lib/forms/recordOptions';

const letterLayout: FormLayout = {
  fields: [
    { id: 'title', label: 'Subject', kind: 'text', writeTo: 'title' },
    { id: 'text', label: 'Body', kind: 'text', writeTo: 'text' },
    { id: 'from', label: 'From', kind: 'text', writeTo: 'from' },
    { id: 'to', label: 'To', kind: 'text', writeTo: 'to' },
    { id: 'fromGeo', label: 'From coords', kind: 'location', writeTo: 'fromGeo' },
    { id: 'toGeo', label: 'To coords', kind: 'location', writeTo: 'toGeo' },
  ],
};

// A layout whose recipient/sender are People (creatorId/assigneeId) rather
// than plain text — e.g. the seeded `toUser` letters.
const letterWithPeopleLayout: FormLayout = {
  fields: [
    ...letterLayout.fields,
    { id: 'fromUser', label: 'From (person)', kind: 'user', writeTo: 'creatorId' },
    { id: 'toUser', label: 'To (person)', kind: 'user', writeTo: 'assigneeId' },
  ],
};

const plainLayout: FormLayout = {
  fields: [{ id: 'note', label: 'Note', kind: 'text', writeTo: 'note' }],
};

const SOLO: RendererDetailThread = { prevId: null, nextId: null, position: 1, total: 1 };

function build(
  layout: FormLayout,
  rendererId: string | null,
  record: Record<string, unknown>,
  thread: RendererDetailThread = SOLO,
) {
  const full = {
    id: 'r1',
    createdAt: '2026-01-01T00:00:00Z',
    status: 'ACTIVE',
    creator: null,
    ...record,
  };
  return {
    record: full,
    type: { id: 't1', code: 'LTR', color: '#334155', iconSeed: null, rendererId, layout },
    form: defaults(valuesFromRecord(layout, full), zod4(buildLayoutSchema(layout)), {
      id: recordFormId(full.id),
    }),
    layout,
    thread,
  };
}

describe('RecordDetail', () => {
  it('renders the bespoke letter detail with a route map for a correspondence type', async () => {
    render(
      RecordDetail,
      build(letterLayout, 'correspondence', {
        title: 'Treaty',
        text: 'Dear friend',
        from: 'A',
        to: 'B',
        fromGeo: '51.5,-0.1',
        toGeo: '42.36,-71.06',
      }),
    );
    // Body is editable, so its value lives in an input — assert the label + map.
    await expect.element(page.getByText('Subject')).toBeInTheDocument();
    // The route map renders an inline SVG.
    expect(document.querySelector('svg')).not.toBeNull();
  });

  it('plots other located letters on the map as clickable paths', async () => {
    render(RecordDetail, {
      ...build(letterLayout, 'correspondence', {
        title: 'Treaty',
        text: 'Dear friend',
        from: 'A',
        to: 'B',
        fromGeo: '51.5,-0.1',
        toGeo: '42.36,-71.06',
      }),
      letters: [
        {
          id: 'r1',
          from: 'A',
          to: 'B',
          fromGeo: '51.5,-0.1',
          toGeo: '42.36,-71.06',
          title: 'Treaty',
        },
        {
          id: 'other',
          from: 'C',
          to: 'A',
          fromGeo: '48.85,2.35',
          toGeo: '51.5,-0.1',
          title: 'Reply',
        },
      ],
    });
    await expect
      .element(page.getByText('+1 more on the map — click a path to open.'))
      .toBeInTheDocument();
    const link = document.querySelector('a[aria-label="Open letter: C → A"]');
    expect(link?.getAttribute('href')).toBe('/data/other');
  });

  it('omits the map when the letter has no coordinates', async () => {
    render(
      RecordDetail,
      build(letterLayout, 'correspondence', { title: 'No route', text: 'x', from: 'A', to: 'B' }),
    );
    await expect
      .element(page.getByText('No route — add coordinates below to draw the map.'))
      .toBeInTheDocument();
  });

  it('hides the thread bar for a single-letter correspondence', async () => {
    render(
      RecordDetail,
      build(letterLayout, 'correspondence', { title: 'Solo', text: 'x', from: 'A', to: 'B' }),
    );
    await expect.element(page.getByText('Subject')).toBeInTheDocument();
    await expect.element(page.getByText('1 of 1')).not.toBeInTheDocument();
  });

  it('shows the thread bar with position and links when no onNavigate (page mode)', async () => {
    render(
      RecordDetail,
      build(
        letterLayout,
        'correspondence',
        { title: 'Mid', text: 'x', from: 'A', to: 'B' },
        {
          prevId: 'older',
          nextId: null,
          position: 2,
          total: 3,
        },
      ),
    );
    await expect.element(page.getByText('2 of 3')).toBeInTheDocument();
    await expect
      .element(page.getByRole('link', { name: '← Previous' }))
      .toHaveAttribute('href', '/data/older');
    // No nextId → inert text, not a link.
    await expect.element(page.getByRole('link', { name: 'Next →' })).not.toBeInTheDocument();
  });

  it('renders thread controls as buttons that call onNavigate in modal mode', async () => {
    const onNavigate = vi.fn();
    render(RecordDetail, {
      ...build(
        letterLayout,
        'correspondence',
        { title: 'Mid', text: 'x', from: 'A', to: 'B' },
        {
          prevId: 'older',
          nextId: 'newer',
          position: 2,
          total: 3,
        },
      ),
      onNavigate,
    });
    await page.getByRole('button', { name: '← Previous' }).click();
    expect(onNavigate).toHaveBeenCalledWith('older');
  });

  it('falls back to the generic field detail (no thread bar, no map) without a renderer', async () => {
    render(RecordDetail, build(plainLayout, null, { note: 'plain note' }));
    await expect.element(page.getByText('Note')).toBeInTheDocument();
    expect(document.querySelector('svg')).toBeNull();
  });

  it('renders the From/To person fields when the layout places creatorId/assigneeId', async () => {
    render(RecordDetail, {
      ...build(letterWithPeopleLayout, 'correspondence', {
        title: 'Treaty',
        text: 'Dear friend',
        from: 'A',
        to: 'B',
        creatorId: 'u1',
        assigneeId: 'u2',
      }),
      options: {
        users: [
          {
            id: 'u1',
            name: 'Benjamin Franklin',
            username: 'bfranklin',
            color: '#000',
            avatarSeed: null,
          },
          { id: 'u2', name: 'David Hume', username: 'dhume', color: '#111', avatarSeed: null },
        ],
        records: [],
        projects: [],
      },
    });
    await expect.element(page.getByText('From (person)')).toBeInTheDocument();
    await expect.element(page.getByText('To (person)')).toBeInTheDocument();
    // Pickers show the selected person from the shipped labels (no full user list needed).
    const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('[role=combobox]'));
    expect(inputs.map((i) => i.value)).toEqual(['Benjamin Franklin', 'David Hume']);
  });

  it('shows the new record labels and values after flipping between two records', async () => {
    const user = (id: string, name: string) => ({
      id,
      name,
      username: id,
      color: '#000',
      avatarSeed: null,
    });
    const base = {
      text: 'Dear friend',
      from: 'A',
      to: 'B',
      creatorId: 'u1',
    };
    const first = {
      ...build(letterWithPeopleLayout, 'correspondence', {
        ...base,
        id: 'r1',
        title: 'First letter',
        assigneeId: 'u2',
      }),
      options: {
        users: [user('u1', 'Ada Lovelace'), user('u2', 'Bob Hume')],
        records: [],
        projects: [],
      },
    };
    const second = {
      ...build(letterWithPeopleLayout, 'correspondence', {
        ...base,
        id: 'r2',
        title: 'Second letter',
        assigneeId: 'u3',
      }),
      options: {
        users: [user('u1', 'Ada Lovelace'), user('u3', 'Cy Newton')],
        records: [],
        projects: [],
      },
    };
    render(RecordDetailFlipHarness, { first, second });
    const combos = () =>
      Array.from(document.querySelectorAll<HTMLInputElement>('[role=combobox]')).map(
        (i) => i.value,
      );
    const texts = () =>
      Array.from(
        document.querySelectorAll<HTMLInputElement>('input[type=text], input:not([type])'),
      ).map((i) => i.value);
    expect(combos()).toEqual(['Ada Lovelace', 'Bob Hume']);
    expect(texts()).toContain('First letter');
    await page.getByRole('button', { name: 'flip' }).click();
    await vi.waitFor(() => expect(combos()).toEqual(['Ada Lovelace', 'Cy Newton']));
    expect(texts()).toContain('Second letter');
    expect(texts()).not.toContain('First letter');
  });

  describe('viewer access (row-level security reflected in the form)', () => {
    const moneyLayout: FormLayout = {
      fields: [
        { id: 'title', label: 'Title', kind: 'text', writeTo: 'title' },
        { id: 'sum', label: 'Amount', kind: 'number', writeTo: 'sum' },
      ],
    };
    const base = (access: RecordFormAccess, record: Record<string, unknown> = {}) => {
      const props = build(moneyLayout, null, { title: 'Inv', ...record });
      return {
        ...props,
        options: { users: [], records: [], projects: [], access },
      };
    };

    it('shows a masked amount as "Hidden" (not an empty input) and posts no field for it', async () => {
      render(
        RecordDetail,
        base(
          { readOnly: false, lockCreator: true, maskedColumns: ['sum', 'hours', 'total'] },
          { amountsMasked: true, canWrite: true },
        ),
      );
      await expect.element(page.getByText('Hidden')).toBeInTheDocument();
      expect(document.querySelector('[data-masked="sum"]')).not.toBeNull();
      expect(document.querySelector('input[type=number]')).toBeNull();
    });

    it('an unmasked empty amount is an editable input, not "Hidden"', async () => {
      render(
        RecordDetail,
        base({ readOnly: false, lockCreator: true, maskedColumns: [] }, { canWrite: true }),
      );
      expect(document.querySelector('[data-masked]')).toBeNull();
      expect(document.querySelector('input[type=number]')).not.toBeNull();
    });

    it('a reader sees the record read-only: disabled inputs, no Save, no delete', async () => {
      render(
        RecordDetail,
        base({ readOnly: true, lockCreator: true, maskedColumns: [] }, { canWrite: false }),
      );
      await expect
        .element(page.getByText('You can view this record but not change it.'))
        .toBeInTheDocument();
      expect(document.querySelector('button[type=submit]')).toBeNull();
      expect(
        Array.from(document.querySelectorAll<HTMLInputElement>('input')).every((i) =>
          i.matches(':disabled'),
        ),
      ).toBe(true);
    });

    it('the letter detail follows the same state: masked amount, read-only raw editor', async () => {
      const layout: FormLayout = {
        fields: [
          { id: 'title', label: 'Subject', kind: 'text', writeTo: 'title' },
          { id: 'text', label: 'Body', kind: 'text', writeTo: 'text' },
          { id: 'sum', label: 'Fee', kind: 'number', writeTo: 'sum' },
        ],
      };
      const props = build(layout, 'correspondence', {
        title: 'Treaty',
        text: 'Dear friend',
        amountsMasked: true,
        canWrite: false,
      });
      render(RecordDetail, {
        ...props,
        options: {
          users: [],
          records: [],
          projects: [],
          access: { readOnly: true, lockCreator: true, maskedColumns: ['sum'] },
        },
      });
      expect(document.querySelector('[data-masked="sum"]')).not.toBeNull();
      expect(document.querySelector('input[type=number]')).toBeNull();
      const editable = Array.from(
        document.querySelectorAll<HTMLElement>('input, textarea, button[type=submit]'),
      ).filter((el) => !el.matches(':disabled'));
      expect(editable).toEqual([]);
      expect(document.querySelector('textarea')?.matches(':disabled')).toBe(true);
    });

    it('a writer gets Save and Delete', async () => {
      render(
        RecordDetail,
        base({ readOnly: false, lockCreator: true, maskedColumns: [] }, { canWrite: true }),
      );
      await expect
        .element(page.getByRole('button', { name: 'Save', exact: true }))
        .toBeInTheDocument();
      await expect.element(page.getByRole('button', { name: 'Delete record' })).toBeInTheDocument();
      expect(document.querySelector('[data-testid="record-deleted-banner"]')).toBeNull();
    });
  });

  describe('a deleted (INACTIVE) record (LIT-23)', () => {
    const layout: FormLayout = {
      fields: [{ id: 'title', label: 'Title', kind: 'text', writeTo: 'title' }],
    };
    const deleted = (canWrite: boolean) => ({
      ...build(layout, null, { title: 'Gone', status: 'INACTIVE', canWrite }),
      options: {
        users: [],
        records: [],
        projects: [],
        access: { readOnly: !canWrite, lockCreator: true, maskedColumns: [] },
      },
    });
    const actionOf = (name: string) =>
      document.querySelector<HTMLFormElement>(`form[action$="?/${name}"]`);

    it('says so and offers Restore and Purge to a writer, with no Delete', async () => {
      render(RecordDetail, deleted(true));
      await expect.element(page.getByText('This record is deleted.')).toBeInTheDocument();
      await expect.element(page.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
      await expect.element(page.getByRole('button', { name: 'Purge' })).toBeInTheDocument();
      expect(actionOf('restore')?.getAttribute('action')).toBe('/data/r1?/restore');
      expect(actionOf('delete')).toBeNull();
      expect(page.getByRole('button', { name: 'Delete record' }).query()).toBeNull();
    });

    it('asks in the page before purging, and Cancel backs out', async () => {
      const confirmSpy = vi.spyOn(window, 'confirm');
      render(RecordDetail, deleted(true));
      expect(actionOf('purge')).toBeNull();

      await page.getByRole('button', { name: 'Purge' }).click();
      await expect
        .element(page.getByText('Purge this record permanently? This cannot be undone.'))
        .toBeInTheDocument();
      expect(actionOf('purge')?.getAttribute('action')).toBe('/data/r1?/purge');
      await expect.element(page.getByRole('button', { name: 'Yes, purge' })).toBeInTheDocument();
      expect(actionOf('restore')).toBeNull();

      await page.getByRole('button', { name: 'Cancel' }).click();
      expect(actionOf('purge')).toBeNull();
      await expect.element(page.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
      expect(confirmSpy).not.toHaveBeenCalled();
      confirmSpy.mockRestore();
    });

    it('a reader sees the deleted notice but no Restore or Purge', async () => {
      render(RecordDetail, deleted(false));
      await expect.element(page.getByText('This record is deleted.')).toBeInTheDocument();
      expect(actionOf('restore')).toBeNull();
      expect(page.getByRole('button', { name: 'Purge' }).query()).toBeNull();
    });
  });

  it('Delete on an active record posts the delete action without a browser dialog', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    const layout: FormLayout = {
      fields: [{ id: 'title', label: 'Title', kind: 'text', writeTo: 'title' }],
    };
    render(RecordDetail, {
      ...build(layout, null, { title: 'Here', canWrite: true }),
      options: {
        users: [],
        records: [],
        projects: [],
        access: { readOnly: false, lockCreator: true, maskedColumns: [] },
      },
    });
    const form = document.querySelector<HTMLFormElement>('form[action$="?/delete"]');
    expect(form?.getAttribute('action')).toBe('/data/r1?/delete');
    // Stop the real navigation; the point is that no confirm() blocks the submit.
    form?.addEventListener('submit', (e) => e.preventDefault());
    await page.getByRole('button', { name: 'Delete record' }).click();
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});
