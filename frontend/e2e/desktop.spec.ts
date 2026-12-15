import { expect, test } from '@playwright/test';
import example from './contracts/note.json' with { type: 'json' };

test('desktop subscribes before reading, sends native edits and reloads on revision gaps', async ({
  page,
  request,
}) => {
  const snapshot = await (
    await request.post('http://127.0.0.1:4199/__fixture/reset')
  ).json();
  const calls: { name: string; input: unknown }[] = [];
  await page.exposeFunction('recordCommand', (name: string, input: unknown) =>
    calls.push({ name, input }),
  );
  await page.addInitScript((snapshot) => {
    let listener: ((arg: unknown) => void) | undefined;
    let revision = 1;
    const board = () => ({ ...snapshot, revision });
    Object.assign(window, {
      isTauri: true,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        transformCallback(callback: (arg: unknown) => void) {
          listener = callback;
          return 1;
        },
        async invoke(
          name: string,
          args: { input: { body: { note: string } } },
        ) {
          await (
            window as unknown as {
              recordCommand: (n: string, i: unknown) => Promise<void>;
            }
          ).recordCommand(name, args.input);
          switch (name) {
            case 'plugin:event|listen':
              return 1;
            case 'plugin:event|unlisten':
              return;
            case 'save_preferences':
              return {};
            case 'column_layout':
              return { columnLayout: snapshot.columnLayout };
            case 'board':
              return board();
            case 'note': {
              snapshot.tasks[0].note = args.input.body.note;
              revision += 2;
              listener?.({ payload: revision });
              return board();
            }
            default:
              throw new Error('Unexpected IPC command ' + name);
          }
        },
      },
    });
  }, snapshot);
  await page.goto('/');
  await expect(page.locator('#all-count')).toHaveText('5');
  expect(
    calls.findIndex((c) => c.name === 'plugin:event|listen'),
  ).toBeGreaterThanOrEqual(0);
  expect(calls.findIndex((c) => c.name === 'board')).toBeGreaterThan(
    calls.findIndex((c) => c.name === 'plugin:event|listen'),
  );
  const card = page.locator(
    '.task-card[data-highlight-key="chat:demo-running"]',
  );
  await card
    .getByRole('button', { name: /^Edit note/ })
    .first()
    .click();
  await card
    .getByRole('textbox', { name: 'Task note', exact: true })
    .fill(example.body.note);
  await card.getByRole('button', { name: 'Save note', exact: true }).click();
  await expect(card.locator('.task-note')).toContainText(example.body.note);
  expect(calls.find((c) => c.name === 'note')?.input).toEqual(example);
  await expect
    .poll(() => calls.filter((c) => c.name === 'board').length)
    .toBeGreaterThan(1);
});

test('desktop saves native drafts and confirms retry and removal', async ({
  page,
  request,
}) => {
  const snapshot = await (
    await request.post('http://127.0.0.1:4199/__fixture/reset')
  ).json();
  await page.addInitScript((snapshot) => {
    let revision = 1;
    let attempt = 0;
    Object.assign(window, {
      isTauri: true,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        transformCallback() {
          return 1;
        },
        invoke(
          name: string,
          args: { input: { body: Record<string, unknown> } },
        ) {
          switch (name) {
            case 'plugin:event|listen':
              return 1;
            case 'plugin:event|unlisten':
              return;
            case 'board':
              return { ...snapshot, revision };
            case 'save_preferences':
              return {};
            case 'column_layout':
              return { columnLayout: snapshot.columnLayout };
            case 'models':
              return [
                {
                  model: 'demo',
                  displayName: 'Demo model',
                  supportedReasoningEfforts: [{ reasoningEffort: 'high' }],
                },
              ];
            case 'projects':
              return [
                { name: 'Demo project', path: '/workspace/demo-project' },
              ];
            case 'skills':
              return [
                { name: 'Code review', path: '/workspace/skills/review' },
              ];
            case 'create_todo': {
              const body = args.input.body;
              if (
                body.model !== 'demo' ||
                body.reasoningEffort !== 'high' ||
                body.cwd !== '/workspace/demo-project' ||
                String(body.skills) !== '/workspace/skills/review' ||
                body.send !== false
              )
                throw new Error('Invalid task');
              snapshot.todos = [{ ...body, id: 'example', status: 'draft' }];
              revision++;
              return { id: 'example' };
            }
            case 'todo_detail':
              return snapshot.todos[0];
            case 'send_todo':
              snapshot.todos[0].status =
                ++attempt === 1 ? 'uncertain' : 'draft';
              snapshot.todos[0].error =
                attempt === 2 ? 'Start the shared daemon.' : null;
              revision++;
              return snapshot;
            case 'remove_todo':
              snapshot.todos = [];
              revision++;
              return snapshot;
            default:
              throw new Error('Unexpected IPC command ' + name);
          }
        },
      },
    });
  }, snapshot);
  await page.goto('/');
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  await click('Add task');
  await page
    .getByRole('combobox', { name: 'Saved project' })
    .selectOption('/workspace/demo-project');
  await page
    .getByRole('textbox', { name: /Title/ })
    .fill('Review the keyboard shortcuts');
  await page
    .getByLabel('Prompt', { exact: true })
    .fill('Check keyboard navigation in the project switcher.');
  await page.getByRole('combobox', { name: 'Model' }).selectOption('demo');
  await page
    .getByRole('combobox', { name: 'Reasoning effort' })
    .selectOption('high');
  await click('Choose skills');
  await page.getByLabel('Code review').check();
  if (process.env.BOARD_CAPTURE_TODO)
    await page.screenshot({ path: process.env.BOARD_CAPTURE_TODO });
  await click('Save draft');
  await click('Review the keyboard shortcuts');
  await expect(page.locator('.todo-preview')).toContainText(
    'Check keyboard navigation',
  );
  await click('Send to Codex');
  await expect(page.getByText(/Delivery is uncertain/)).toBeVisible();
  await click('Retry');
  await click('I checked Codex. Send again');
  await expect(page.getByText('Start the shared daemon.')).toBeVisible();
  await click('Remove');
  await click('Confirm removal');
  await expect(page.getByText('No pending tasks.')).toBeVisible();
});
