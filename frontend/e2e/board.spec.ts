import { expect, test, type Page } from '@playwright/test';

const fixtureUrl = 'http://127.0.0.1:4199';
const taskCard = (page: Page, id: string) =>
  page.locator(`.task-card[data-highlight-key="chat:${id}"]`);

test.beforeEach(async ({ request }) => {
  await request.post(`${fixtureUrl}/__fixture/reset`);
});

async function openBoard(page: Page) {
  await page.goto('/');
  await expect(page.locator('#all-count')).toHaveText('5');
}

async function more(page: Page, id: string, action: string) {
  const card = taskCard(page, id);
  await card.getByRole('button', { name: /^More actions:/ }).click();
  await card
    .getByRole('menuitem', { name: new RegExp(`^${action}(?::|$)`) })
    .click();
}

test('preserves the board layout, list view, and search shortcut', async ({
  page,
}) => {
  await openBoard(page);
  await expect(page.locator('#lane-open .task-card')).toHaveCount(3);
  await expect(page.locator('#lane-later')).toHaveClass(/column-collapsed/);
  await expect(page.locator('#lane-resolved')).toHaveClass(/column-collapsed/);
  await page.keyboard.press('/');
  await expect(page.locator('#search')).toBeFocused();
  await page.locator('#search').fill('keyboard');
  await expect(page.locator('#lane-open .task-card')).toHaveCount(1);
  await page.locator('#search').fill('');
  await page.locator('#list-view-button').click();
  await expect(page.locator('#list-view')).toBeVisible();
  await expect(page.locator('#list-view .list-entry')).toHaveCount(5);
  await page.locator('#board-view-button').click();
  await expect(page.locator('#board')).toBeVisible();
});

test('persists status choices, handles no selection, and restores all statuses', async ({
  page,
}) => {
  await openBoard(page);
  await page.locator('#status-trigger').click();
  await page.locator('#all-statuses').uncheck();
  await expect(page.locator('#status-no-results')).toBeVisible();
  await page.locator('#status-running').check();
  await expect(page.locator('#status-result-count')).toHaveText('1 task shown');
  await page.locator('#done-status').click();
  await expect(page.locator('#status-trigger')).toBeFocused();
  await expect(page.locator('#lane-open .task-card')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('#lane-open .task-card')).toHaveCount(1);
  await expect(page.locator('#active-status-filters')).toBeVisible();
  await page.locator('#reset-statuses').click();
  await expect(page.locator('#lane-open .task-card')).toHaveCount(3);
});

test('keeps task menus and inline editing stable through pushed snapshots', async ({
  page,
  request,
}) => {
  await openBoard(page);
  const card = taskCard(page, 'demo-running');
  await card.getByRole('button', { name: /^More actions:/ }).click();
  await request.post(`${fixtureUrl}/__fixture/update`, {
    data: { task: { id: 'demo-running', note: 'Updated in the background.' } },
  });
  await expect(
    card.getByRole('menuitem', { name: /^Rename task(?::|$)/ }),
  ).toBeVisible();
  await card.getByRole('menuitem', { name: /^Rename task(?::|$)/ }).click();
  const title = card.getByRole('textbox', { name: 'Task title', exact: true });
  await title.fill('Preserve accessible shortcuts');
  await request.post(`${fixtureUrl}/__fixture/update`, {
    data: { board: { lastSync: Date.now() } },
  });
  await expect(title).toHaveValue('Preserve accessible shortcuts');
  await title.press('Enter');
  await expect(card.locator('h3')).toHaveText('Preserve accessible shortcuts');
  await more(page, 'demo-running', 'Edit note');
  const note = card.getByRole('textbox', { name: 'Task note', exact: true });
  await note.fill('Keep the same appearance.');
  await card.getByRole('button', { name: 'Save note', exact: true }).click();
  await expect(card.locator('.task-note')).toContainText(
    'Keep the same appearance.',
  );
});

test('opens task details, reads saved chat, and loads earlier messages', async ({
  page,
}) => {
  await openBoard(page);
  await more(page, 'demo-running', 'Open details');
  await expect(page.locator('#detail-dialog')).toBeVisible();
  await expect(page.locator('#detail-content')).toContainText(
    'Keep the current interface',
  );
  await page.locator('#chat-tab').click();
  await expect(page.locator('#detail-content strong')).toContainText(
    'keyboard navigation',
  );
  await expect(page.locator('#detail-content img')).toHaveCount(0);
  await expect(page.locator('#detail-content script')).toHaveCount(0);
  await expect(
    page.locator('#detail-content a', { hasText: 'Reference' }),
  ).toHaveAttribute('target', '_blank');
  await page.locator('#detail-older').click();
  await expect(page.locator('#detail-content')).toContainText(
    'An earlier saved request.',
  );
  await page
    .getByRole('button', { name: 'Close task details', exact: true })
    .click();
  await expect(page.locator('#detail-dialog')).not.toBeVisible();
  await expect(
    taskCard(page, 'demo-running').getByRole('button', {
      name: /^More actions:/,
    }),
  ).toBeFocused();
});

test('shows pending moves, rejects duplicate actions, and supports undo', async ({
  page,
  request,
}) => {
  await request.post(`${fixtureUrl}/__fixture/delay`, {
    data: { path: '/api/tasks/demo-running/done', ms: 900 },
  });
  await openBoard(page);
  const card = taskCard(page, 'demo-running');
  await card
    .getByRole('button', {
      name: 'Mark as resolved: Improve keyboard navigation',
      exact: true,
    })
    .click();
  await expect(card).toHaveAttribute('aria-busy', 'true');
  await expect(card).toContainText('Resolving');
  await expect(
    card.getByRole('button', { name: /^More actions:/ }),
  ).toBeDisabled();
  await expect(page.locator('#lane-resolved .task-card')).toHaveCount(2);
  await page.locator('#toast-action').click();
  await expect(page.locator('#lane-open .task-card')).toHaveCount(3);
  const state = await (
    await request.get(`${fixtureUrl}/__fixture/state`)
  ).json();
  expect(
    state.calls.filter(
      (call: { path: string }) => call.path === '/api/tasks/demo-running/done',
    ),
  ).toHaveLength(2);
});

test('keeps failed task moves in place and provides a working retry', async ({
  page,
  request,
}) => {
  await request.post(`${fixtureUrl}/__fixture/fail`, {
    data: {
      path: '/api/tasks/demo-running/done',
      error: 'Temporary fixture failure.',
    },
  });
  await openBoard(page);
  const card = taskCard(page, 'demo-running');
  await card
    .getByRole('button', {
      name: 'Mark as resolved: Improve keyboard navigation',
      exact: true,
    })
    .click();
  await expect(card.locator('.task-move-error')).toBeVisible();
  await expect(page.locator('#lane-open .task-card')).toHaveCount(3);
  await card.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.locator('#lane-resolved .task-card')).toHaveCount(2);
});

test('moves a task using the keyboard grip and restores focus', async ({
  page,
}) => {
  await openBoard(page);
  const handle = taskCard(page, 'demo-running').getByRole('button', {
    name: 'Move task: Improve keyboard navigation',
    exact: true,
  });
  await handle.focus();
  await handle.press('Enter');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.locator('#lane-later .task-card')).toHaveCount(2);
  await expect(page.locator('#lane-later .column-toggle')).toBeFocused();
});

test('persists column layout and width on the server', async ({ page }) => {
  await openBoard(page);
  await page.locator('#display-settings summary').click();
  await page.locator('#expand-columns').click();
  await expect(page.locator('.column-collapsed')).toHaveCount(0);
  await page.locator('#column-width').click();
  await expect(page.locator('#board')).toHaveClass(/limited-width/);
  await page.reload();
  await expect(page.locator('#all-count')).toHaveText('5');
  await expect(page.locator('.column-collapsed')).toHaveCount(0);
  await expect(page.locator('#board')).toHaveClass(/limited-width/);
});

test('saves board preferences only after saving settings', async ({
  page,
  request,
}) => {
  await openBoard(page);
  await page.locator('#settings').click();
  await page.locator('#appearance-section summary').click();
  await page.locator('#theme').selectOption('dark');
  await page.locator('#cancel-settings').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
  await page.locator('#settings').click();
  await page.locator('#card-click-details').check();
  if (!(await page.locator('#theme').isVisible()))
    await page.locator('#appearance-section summary').click();
  await page.locator('#theme').selectOption('dark');
  await page
    .getByRole('button', { name: 'Save settings', exact: true })
    .click();
  await expect(page.locator('#settings-dialog')).not.toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const state = await (
    await request.get(`${fixtureUrl}/__fixture/state`)
  ).json();
  expect(state.preferences).toMatchObject({
    'ai-board-theme': 'dark',
    'ai-board-card-click': 'details',
  });
  expect(
    await page.evaluate(() => ({
      theme: localStorage.getItem('ai-board-theme'),
      cardClick: localStorage.getItem('ai-board-card-click'),
    })),
  ).toEqual({ theme: null, cardClick: null });
  await taskCard(page, 'demo-running').locator('.task-title-open').click();
  await expect(page.locator('#detail-dialog')).toBeVisible();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('keeps failed settings edits available for retry', async ({
  page,
  request,
}) => {
  await request.post(`${fixtureUrl}/__fixture/fail`, {
    data: { path: '/api/settings', error: 'Settings could not be saved.' },
  });
  await openBoard(page);
  await page.locator('#settings').click();
  await page.locator('#auto-resolve-section summary').click();
  await page.locator('#auto-resolve-enabled').check();
  await page
    .getByRole('button', { name: 'Save settings', exact: true })
    .click();
  await expect(page.locator('#settings-error')).toContainText(
    'Settings could not be saved.',
  );
  await expect(page.locator('#auto-resolve-enabled')).toBeChecked();
  await page
    .getByRole('button', { name: 'Save settings', exact: true })
    .click();
  await expect(page.locator('#settings-dialog')).not.toBeVisible();
});

test('searches saved projects and opens the selected project in Codex', async ({
  page,
  request,
}) => {
  await openBoard(page);
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.locator('#project-finder')).toBeVisible();
  await expect(page.locator('#project-results [role="option"]')).toHaveCount(2);
  await page.locator('#project-query').fill('sample');
  await expect(page.locator('#project-results [role="option"]')).toHaveCount(1);
  await page.locator('#project-query').press('Enter');
  await expect
    .poll(async () => {
      const state = await (
        await request.get(`${fixtureUrl}/__fixture/state`)
      ).json();
      return state.calls.some(
        (call: { path: string; data: { url?: string } }) =>
          call.path === '/api/open-codex' &&
          call.data.url === 'codex://project/sample',
      );
    })
    .toBe(true);
});

test('keeps full transcript pagination and safe Markdown rendering', async ({
  page,
}) => {
  await page.goto('/chats/demo-running');
  await expect(page.locator('#chat-title')).toHaveText(
    'Improve keyboard navigation',
  );
  await expect(page.locator('#chat-messages .chat-message')).toHaveCount(2);
  await expect(
    page.locator('#chat-messages img, #chat-messages script'),
  ).toHaveCount(0);
  await page.locator('#older').click();
  await expect(page.locator('#chat-messages .chat-message')).toHaveCount(3);
  await expect(page.locator('#older')).not.toBeVisible();
});

test('keeps the mobile navigation accessible and the board usable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openBoard(page);
  await page.locator('#mobile-menu').click();
  await expect(page.locator('#rail')).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('#all-projects')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#mobile-menu')).toBeFocused();
  await expect(page.locator('#rail')).not.toHaveClass(/open/);
  await expect(taskCard(page, 'demo-running')).toBeVisible();
});

test('bulk completion respects visible filters and undo restores the original lane', async ({
  page,
}) => {
  await openBoard(page);
  await page.locator('#search').fill('settings');
  await page.locator('#bulk-done-open').click();
  await expect(page.locator('#lane-open .task-card')).toHaveCount(0);
  await page.locator('#toast-action').click();
  await expect(page.locator('#lane-open .task-card')).toHaveCount(1);
  await page.locator('#search').fill('');
  await expect(page.locator('#lane-open .task-card')).toHaveCount(3);
  await page.locator('#lane-later .column-toggle').click();
  await page.locator('#bulk-done-later').click();
  await expect(page.locator('#lane-later .task-card')).toHaveCount(0);
  await page.locator('#toast-action').click();
  await expect(page.locator('#lane-later .task-card')).toHaveCount(1);
  await expect(page.locator('#lane-open .task-card')).toHaveCount(3);
});

test('retains per-task auto-resolve overrides, reset, and countdown cancellation', async ({
  page,
  request,
}) => {
  await openBoard(page);
  const card = taskCard(page, 'demo-running');
  await card.locator('[data-auto-task]').click();
  await expect(card.locator('[data-auto-task]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await more(page, 'demo-running', 'Open details');
  await page.locator('#detail-body [data-auto-reset]').click();
  await page
    .getByRole('button', { name: 'Close task details', exact: true })
    .click();
  await expect(card.locator('[data-auto-task]')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await request.post(`${fixtureUrl}/__fixture/update`, {
    data: {
      task: {
        id: 'demo-running',
        codexStatus: 'Last turn completed',
        autoResolve: {
          state: 'pending',
          deadline: Date.now() + 30000,
          delayMs: 30000,
          turnId: 'auto-turn',
          reason: 'close',
        },
      },
    },
  });
  await expect(card.locator('.auto-resolve-panel')).toBeVisible();
  await card.getByRole('button', { name: /^Cancel auto-resolve:/ }).click();
  await expect(card.locator('.auto-resolve-panel')).toHaveCount(0);
  await expect(card).toBeVisible();
});

test('links a pull request and can return to automatic matching', async ({
  page,
}) => {
  await openBoard(page);
  await more(page, 'demo-running', 'Open details');
  await page.locator('#detail-link-pr').click();
  await page
    .locator('#pull-url')
    .fill('https://github.com/example/demo-project/pull/57');
  await page.getByRole('button', { name: 'Save PR link', exact: true }).click();
  await expect(page.locator('#link-dialog')).not.toBeVisible();
  await expect(page.locator('#detail-link-pr')).toContainText('#57');
  await page.locator('#detail-link-pr').click();
  await page.locator('#auto-link').click();
  await expect(page.locator('#detail-link-pr')).toContainText(
    'Link a pull request',
  );
});

test('cancels a lifted pointer drag without moving the task', async ({
  page,
  request,
}) => {
  await openBoard(page);
  const handle = taskCard(page, 'demo-running').locator('.card-drag-handle');
  await handle.scrollIntoViewIfNeeded();
  const bounds = await handle.boundingBox();
  if (!bounds) throw new Error('Missing drag handle');
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    bounds.x + bounds.width / 2 - 20,
    bounds.y + bounds.height / 2 - 20,
    { steps: 4 },
  );
  await expect(page.locator('.card-is-dragging')).toHaveCount(1);
  await request.post(`${fixtureUrl}/__fixture/update`, {
    data: { board: { lastSync: Date.now() } },
  });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.card-is-dragging')).toHaveCount(0);
  await expect(page.locator('#lane-open .task-card')).toHaveCount(3);
  const state = await (
    await request.get(`${fixtureUrl}/__fixture/state`)
  ).json();
  expect(
    state.calls.filter((call: { path: string }) =>
      /\/demo-running\/(done|later)$/.test(call.path),
    ),
  ).toHaveLength(0);
});

test('dispatches normal Codex clicks and retains the modified-click launcher', async ({
  page,
  context,
  request,
}) => {
  await openBoard(page);
  const link = taskCard(page, 'demo-running').locator('.task-title-open');
  await expect(link).toHaveAttribute('href', /\/open-codex#chat=/);
  await link.click();
  await expect
    .poll(async () => {
      const state = await (
        await request.get(`${fixtureUrl}/__fixture/state`)
      ).json();
      return state.calls.filter(
        (call: { path: string }) => call.path === '/api/open-codex',
      ).length;
    })
    .toBe(1);
  const popupPromise = context.waitForEvent('page');
  await link.click({ modifiers: ['ControlOrMeta'] });
  await popupPromise;
  await expect
    .poll(async () => {
      const state = await (
        await request.get(`${fixtureUrl}/__fixture/state`)
      ).json();
      return state.calls.filter(
        (call: { path: string }) => call.path === '/api/open-codex',
      ).length;
    })
    .toBe(2);
});

test('keeps an empty or filtered On Hold lane available', async ({ page }) => {
  await openBoard(page);
  await page.locator('#search').fill('keyboard');
  await expect(page.locator('#lane-later')).toBeVisible();
  await page.locator('#lane-later .column-toggle').click();
  await expect(page.locator('#lane-later .empty')).toContainText(
    'No matching tasks',
  );
  await expect(page.locator('#bulk-done-later')).not.toBeVisible();
});

test('keeps IME composition in an editor and returns focus on cancellation', async ({
  page,
}) => {
  await openBoard(page);
  await more(page, 'demo-running', 'Rename task');
  const card = taskCard(page, 'demo-running');
  const input = card.getByRole('textbox', { name: 'Task title', exact: true });
  await input.fill('Draft composed title');
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(input).toHaveValue('Draft composed title');
  await input.press('Escape');
  await expect(card.locator('h3')).toHaveText('Improve keyboard navigation');
  await expect(
    card.getByRole('button', { name: /^More actions:/ }),
  ).toBeFocused();
});

test('keeps mentioned PRs as suggestions until explicitly confirmed', async ({
  page,
  request,
}) => {
  await request.post(`${fixtureUrl}/__fixture/update`, {
    data: {
      task: {
        id: 'demo-running',
        pullSuggestions: [
          {
            repository: 'example/demo-project',
            number: 73,
            url: 'https://github.com/example/demo-project/pull/73',
          },
        ],
      },
    },
  });
  await openBoard(page);
  await more(page, 'demo-running', 'Open details');
  await expect(page.locator('.pull-suggestions')).toContainText(
    'These links are references.',
  );
  await page
    .getByRole('button', {
      name: 'Link example/demo-project PR #73 to this task',
      exact: true,
    })
    .click();
  await expect(page.locator('#pull-url')).toHaveValue(
    'https://github.com/example/demo-project/pull/73',
  );
  const state = await (
    await request.get(`${fixtureUrl}/__fixture/state`)
  ).json();
  expect(
    state.calls.some(
      (call: { path: string }) => call.path === '/api/tasks/demo-running/pull',
    ),
  ).toBe(false);
  await page.getByRole('button', { name: 'Save PR link', exact: true }).click();
  await expect(page.locator('#detail-link-pr')).toContainText('#73');
});

test('adds and removes a custom Codex instance through settings', async ({
  page,
}) => {
  await openBoard(page);
  await page.locator('#settings').click();
  await page.locator('#instances-section summary').click();
  await page.locator('#add-instance').click();
  const row = page.locator('.instance-row').last();
  await row.getByLabel('Display name', { exact: true }).fill('Secondary Codex');
  await row
    .getByLabel('Codex home', { exact: true })
    .fill('/workspace/demo-codex');
  await row
    .getByLabel('Desktop profile folder (optional)', { exact: true })
    .fill('/workspace/demo-profile');
  await page
    .getByRole('button', { name: 'Save settings', exact: true })
    .click();
  await expect(page.locator('#instance-filter option')).toHaveCount(3);
  await page.locator('#settings').click();
  if (!(await page.locator('#add-instance').isVisible()))
    await page.locator('#instances-section summary').click();
  await expect(page.locator('.instance-row')).toHaveCount(2);
  await page
    .locator('.instance-row')
    .last()
    .getByRole('button', { name: 'Remove instance', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Save settings', exact: true })
    .click();
  await expect(page.locator('#instance-filter option')).toHaveCount(2);
});

test('preserves task-menu keyboard navigation and Escape focus', async ({
  page,
}) => {
  await openBoard(page);
  const card = taskCard(page, 'demo-running');
  const trigger = card.getByRole('button', { name: /^More actions:/ });
  await trigger.focus();
  await trigger.press('ArrowUp');
  await expect(
    card.getByRole('menuitem', { name: /^Open Terminal:/ }),
  ).toBeFocused();
  await page.keyboard.press('Home');
  await expect(
    card.getByRole('menuitem', { name: /^Rename task:/ }),
  ).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(
    card.getByRole('menuitem', { name: /^Edit note:/ }),
  ).toBeFocused();
  await page.keyboard.press('End');
  await expect(
    card.getByRole('menuitem', { name: /^Open Terminal:/ }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

test('imports legacy browser preferences once without writing them and preserves canonical board preferences on reload', async ({
  page,
  request,
}) => {
  await request.post(`${fixtureUrl}/__fixture/update`, {
    data: { preferences: { 'ai-board-theme': 'light' } },
  });
  const legacy = {
    'ai-board-theme': 'dark',
    'ai-board-card-click': 'details',
    'unrelated-setting': 'keep-me',
  };
  await page.addInitScript((values) => {
    for (const [key, value] of Object.entries(values))
      localStorage.setItem(key, value);
  }, legacy);
  await openBoard(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  let state = await (await request.get(`${fixtureUrl}/__fixture/state`)).json();
  expect(state.preferences).toMatchObject({
    'ai-board-theme': 'light',
    'ai-board-card-click': 'details',
  });
  expect(state.preferences).not.toHaveProperty('unrelated-setting');
  await page.locator('#settings').click();
  await expect(page.locator('.settings-scope')).toHaveText(
    'Card click and appearance preferences are saved on this board.',
  );
  await page.locator('#card-click-codex').check();
  await page.locator('#appearance-section summary').click();
  await page.locator('#theme').selectOption('system');
  await page
    .getByRole('button', { name: 'Save settings', exact: true })
    .click();
  await expect(page.locator('#settings-dialog')).not.toBeVisible();
  state = await (await request.get(`${fixtureUrl}/__fixture/state`)).json();
  expect(state.preferences).toMatchObject({
    'ai-board-theme': 'system',
    'ai-board-card-click': 'codex',
  });
  expect(
    await page.evaluate(() => Object.fromEntries(Object.entries(localStorage))),
  ).toEqual(legacy);
  await page.reload();
  await expect(page.locator('#all-count')).toHaveText('5');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
  await expect(
    taskCard(page, 'demo-running').locator('a.task-title-open'),
  ).toHaveAttribute('href', /open-codex/);
  expect(
    await page.evaluate(() => Object.fromEntries(Object.entries(localStorage))),
  ).toEqual(legacy);
});

test('keeps failed durable preference selections editable and retries them before closing settings', async ({
  page,
  request,
}) => {
  await openBoard(page);
  await expect
    .poll(
      async () =>
        (await (await request.get(`${fixtureUrl}/__fixture/state`)).json())
          .preferences['ai-board-collapsed-columns'],
    )
    .toBe('["later","resolved"]');
  await request.post(`${fixtureUrl}/__fixture/fail`, {
    data: {
      path: '/api/preferences',
      error: 'Preference storage unavailable.',
      times: 2,
    },
  });
  await page.locator('#settings').click();
  await page.locator('#card-click-details').check();
  await page.locator('#appearance-section summary').click();
  await page.locator('#theme').selectOption('dark');
  await page
    .getByRole('button', { name: 'Save settings', exact: true })
    .click();
  await expect(page.locator('#settings-error')).toHaveText(
    'Could not save board preferences. Check the board connection and try Save again.',
  );
  await expect(page.locator('#settings-dialog')).toBeVisible();
  await expect(page.locator('#card-click-details')).toBeChecked();
  await expect(page.locator('#theme')).toHaveValue('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
  await page
    .getByRole('button', { name: 'Save settings', exact: true })
    .click();
  await expect(page.locator('#settings-dialog')).not.toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const state = await (
    await request.get(`${fixtureUrl}/__fixture/state`)
  ).json();
  expect(state.preferences).toMatchObject({
    'ai-board-theme': 'dark',
    'ai-board-card-click': 'details',
  });
  expect(
    await page.evaluate(() => localStorage.getItem('ai-board-theme')),
  ).toBeNull();
  await page.reload();
  await expect(page.locator('#all-count')).toHaveText('5');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(
    taskCard(page, 'demo-running').locator('button.task-title-open'),
  ).toBeVisible();
});

test('keeps task moves and linked pull requests directly in the card footer', async ({
  page,
}) => {
  await openBoard(page);
  const linked = taskCard(page, 'demo-complete');
  await expect(linked.locator('.card-footer > .pr-number')).toHaveAttribute(
    'href',
    'https://github.com/example/demo-project/pull/42',
  );
  await linked.getByRole('button', { name: /^More actions:/ }).click();
  await expect(linked.getByRole('menuitem', { name: /^Open PR/ })).toHaveCount(
    0,
  );
  await expect(
    linked.getByRole('menuitem', { name: /^Move to On Hold:/ }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  const card = taskCard(page, 'demo-running');
  await card.locator('.card-footer [data-later]').click();
  await expect(page.locator('#lane-later .task-card')).toHaveCount(2);
  await page.locator('#lane-later .column-toggle').click();
  await card.locator('.card-footer [data-later]').click();
  await expect(page.locator('#lane-open .task-card')).toHaveCount(3);
});

test('preserves running indicator nodes and pulse animation through title and note updates', async ({
  page,
  request,
}) => {
  await openBoard(page);
  type IndicatorFixture = {
    dot: Element;
    runtime: Element;
    fill: Element;
    animation: Animation | undefined;
  };
  const hasPulse = await page.evaluate(() => {
    const card = document.querySelector(
      '.task-card[data-highlight-key="chat:demo-running"]',
    )!;
    const dot = card.querySelector('.status-dot')!;
    const refs: IndicatorFixture = {
      dot,
      runtime: card.querySelector('.task-runtime')!,
      fill: card.querySelector('.task-runtime-fill')!,
      animation: dot.getAnimations()[0],
    };
    (
      window as typeof window & { runningIndicatorFixture?: IndicatorFixture }
    ).runningIndicatorFixture = refs;
    return Boolean(refs.animation);
  });
  expect(hasPulse).toBe(true);
  await request.post(`${fixtureUrl}/__fixture/update`, {
    data: {
      task: {
        id: 'demo-running',
        title: 'Updated synthetic running task',
        note: 'Updated synthetic task note.',
      },
    },
  });
  await expect(taskCard(page, 'demo-running').locator('h3')).toHaveText(
    'Updated synthetic running task',
  );
  await expect(
    taskCard(page, 'demo-running').locator('.task-note'),
  ).toContainText('Updated synthetic task note.');
  const unchanged = await page.evaluate(() => {
    const refs = (
      window as typeof window & { runningIndicatorFixture?: IndicatorFixture }
    ).runningIndicatorFixture!;
    const card = document.querySelector(
      '.task-card[data-highlight-key="chat:demo-running"]',
    )!;
    return (
      refs.dot === card.querySelector('.status-dot') &&
      refs.runtime === card.querySelector('.task-runtime') &&
      refs.fill === card.querySelector('.task-runtime-fill') &&
      refs.dot.isConnected &&
      refs.animation === refs.dot.getAnimations()[0]
    );
  });
  expect(unchanged).toBe(true);
});
