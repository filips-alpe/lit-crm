import { expect, test, type Browser, type Page } from './fixtures';

// LIT-24: alice (the seeded admin) creates, edits, disables and restores users on /admin.
// Sign-in is the login picker only (no password), so "cannot sign in" is proven by a stale
// picker button that still posts the disabled username.

const pickerButton = (page: Page, username: string) =>
  page.locator(`button[name="username"][value="${username}"]`);

async function loginAs(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto('/login');
  await pickerButton(page, username).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('button', { name: 'Account menu' })).toContainText(username);
}

/** A second, independent browser session (its own cookies) on this worker's server. */
async function otherSession(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({ baseURL });
  return { context, page: await context.newPage() };
}

const userRow = (page: Page, username: string) => page.locator(`tr[data-username="${username}"]`);

async function createUser(page: Page, username: string, name: string, phone = '') {
  await page.goto('/admin');
  await page.locator('#new-username').fill(username);
  await page.locator('#new-name').fill(name);
  await page.locator('#new-phone').fill(phone);
  await page.getByRole('button', { name: 'Create user' }).click();
  await expect(page.getByRole('status')).toContainText('User created.');
}

async function saveRow(
  page: Page,
  username: string,
  edit: (row: ReturnType<typeof userRow>) => Promise<void>,
) {
  const row = userRow(page, username);
  await edit(row);
  await row.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toContainText('Saved.');
}

test.describe('user management on /admin', () => {
  test('create a user with a phone; a duplicate username in any case is a field error', async ({
    page,
  }) => {
    const username = `e2e-new-${Date.now()}`;
    await loginAs(page, 'alice');
    await createUser(page, username, 'New Person', '+371 2000 0000');

    const row = userRow(page, username);
    await expect(row).toContainText('New Person');
    await expect(row.locator('input[name="phone"]')).toHaveValue('+371 2000 0000');
    await expect(row).toHaveAttribute('data-status', 'ACTIVE');

    // the same name in another case is taken, shown on the username field, values kept
    await page.locator('#new-username').fill(username.toUpperCase());
    await page.locator('#new-name').fill('Second Person');
    await page.getByRole('button', { name: 'Create user' }).click();
    await expect(page.locator('#new-username-error')).toHaveText('This username is already taken');
    await expect(page.locator('#new-username')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#new-name')).toHaveValue('Second Person');
    await expect(page.locator('tr[data-username]', { hasText: 'Second Person' })).toHaveCount(0);

    // the new user is on the login picker
    await page.context().clearCookies();
    await page.goto('/login');
    await expect(pickerButton(page, username)).toBeVisible();
  });

  test('disable: gone from the picker, sign-in refused, open session ended; restore brings it back', async ({
    page,
    browser,
    baseURL,
  }) => {
    const username = `e2e-dis-${Date.now()}`;
    await loginAs(page, 'alice');
    await createUser(page, username, 'Soon Disabled');

    // the user signs in elsewhere, and a second tab keeps a picker loaded before the disable
    const signedIn = await otherSession(browser, baseURL);
    await loginAs(signedIn.page, username);
    const stale = await otherSession(browser, baseURL);
    await stale.page.goto('/login');
    await expect(pickerButton(stale.page, username)).toBeVisible();

    await page.goto('/admin');
    await saveRow(page, username, (row) =>
      row.locator('select[name="status"]').selectOption('INACTIVE'),
    );
    await expect(userRow(page, username)).toHaveAttribute('data-status', 'INACTIVE');
    await expect(userRow(page, username)).toContainText('Inactive');

    // the open session ends on its next request
    await signedIn.page.goto('/data');
    await expect(signedIn.page).toHaveURL(/\/login/);
    // gone from a fresh picker
    await expect(pickerButton(signedIn.page, username)).toHaveCount(0);
    // the stale picker's button still posts the username: refused, no session
    await pickerButton(stale.page, username).click();
    await expect(stale.page.getByText('User not found')).toBeVisible();
    await stale.page.goto('/');
    await expect(stale.page).toHaveURL(/\/login/);

    // restore: back on the picker, sign-in works again
    await page.goto('/admin');
    await saveRow(page, username, (row) =>
      row.locator('select[name="status"]').selectOption('ACTIVE'),
    );
    await expect(userRow(page, username)).toHaveAttribute('data-status', 'ACTIVE');
    await loginAs(signedIn.page, username);

    await signedIn.context.close();
    await stale.context.close();
  });

  test('rename: the open session survives and the new username signs in', async ({
    page,
    browser,
    baseURL,
  }) => {
    const before = `e2e-old-${Date.now()}`;
    const after = `e2e-renamed-${Date.now()}`;
    await loginAs(page, 'alice');
    await createUser(page, before, 'Renamed Person');

    const session = await otherSession(browser, baseURL);
    await loginAs(session.page, before);

    await page.goto('/admin');
    await saveRow(page, before, async (row) => {
      await row.locator('input[name="username"]').fill(after);
      await row.locator('input[name="phone"]').fill('+371 2999 9999');
    });
    await expect(userRow(page, before)).toHaveCount(0);
    await expect(userRow(page, after).locator('input[name="phone"]')).toHaveValue('+371 2999 9999');

    // the session references the user id, so it continues under the new name
    await session.page.goto('/');
    await expect(session.page).toHaveURL(/\/$/);
    await expect(session.page.getByRole('button', { name: 'Account menu' })).toContainText(after);

    // the picker lists the new username only, and it signs in
    await session.page.context().clearCookies();
    await session.page.goto('/login');
    await expect(pickerButton(session.page, before)).toHaveCount(0);
    await loginAs(session.page, after);

    await session.context.close();
  });
});
