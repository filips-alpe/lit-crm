import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import ProjectsPage from './+page.svelte';
import ProjectPage from './[id]/+page.svelte';

const person = { id: 'u1', name: 'Alice', username: 'alice' };

function row(over: Record<string, unknown> = {}) {
  return {
    id: 'p1',
    code: 'Alpha',
    description: 'First project',
    color: '#445566',
    status: 'ACTIVE',
    creator: person,
    assignee: null,
    recordCount: 2,
    createdAt: new Date('2026-01-05T12:00:00Z'),
    canWrite: true,
    ...over,
  };
}

function renderList(rows: unknown[]) {
  render(ProjectsPage, {
    data: { rows, filter: { code: '', description: '', sort: 'code' } },
  } as never);
}

describe('/projects list', () => {
  it('shows each project with its code, status and creator', async () => {
    renderList([row()]);
    const item = page.getByTestId('project-row');
    await expect.element(item).toHaveTextContent(/Alpha/);
    await expect.element(item).toHaveTextContent(/Alice/);
    await expect.element(item).toHaveTextContent(/First project/);
  });

  it('offers deactivate on active rows and restore on inactive ones', async () => {
    renderList([row(), row({ id: 'p2', code: 'Beta', status: 'INACTIVE' })]);
    await expect
      .element(page.getByRole('button', { name: 'Deactivate Alpha' }))
      .toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
  });

  it('hides the toggle on rows the user may not write', async () => {
    renderList([row({ canWrite: false })]);
    await expect
      .element(page.getByRole('button', { name: 'Deactivate Alpha' }))
      .not.toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    renderList([]);
    await expect.element(page.getByText('No projects match.')).toBeInTheDocument();
  });
});

function project(over: Record<string, unknown> = {}) {
  return {
    id: 'p1',
    code: 'Alpha',
    description: 'First project',
    color: '#445566',
    status: 'ACTIVE',
    creator: person,
    assignee: null,
    canWrite: true,
    ...over,
  };
}

function renderDetail(over: Record<string, unknown> = {}) {
  render(ProjectPage, {
    data: {
      project: project(over),
      values: {
        code: 'Alpha',
        description: 'First project',
        color: '#445566',
        assigneeId: '',
        creatorId: 'u1',
      },
      users: [person],
      user: { id: 'u1', isAdmin: false },
      history: { entries: [], nextBefore: null },
    },
  } as never);
}

describe('/projects/[id]', () => {
  it('shows a read-only view without the form when the user may not write', async () => {
    renderDetail({ canWrite: false });
    await expect.element(page.getByTestId('project-read-only')).toBeInTheDocument();
    expect(document.querySelector('input[name="code"]')).toBeNull();
  });

  it('shows the form and deactivate for a writable active project', async () => {
    renderDetail();
    expect(document.querySelector('input[name="code"]')).not.toBeNull();
    await expect.element(page.getByRole('button', { name: 'Deactivate' })).toBeInTheDocument();
    await expect
      .element(page.getByRole('button', { name: 'Delete permanently' }))
      .not.toBeInTheDocument();
  });

  it('purge asks in the page first and can be cancelled', async () => {
    renderDetail({ status: 'INACTIVE' });
    await page.getByRole('button', { name: 'Delete permanently' }).click();
    await expect.element(page.getByRole('group')).toHaveTextContent(/Alpha will be deleted/);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect.element(page.getByRole('group')).not.toBeInTheDocument();
  });
});
