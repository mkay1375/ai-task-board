import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { seedTasks } from './helpers/board-storage.mjs';
import { createBoard } from '../src/board/board.mjs';
import { parsePullUrl } from '../src/integrations/github.mjs';
import { boardEntries } from '../public/board-model.js';

const pullUrl = 'https://github.com/acme/widget/pull/1';
function row(name = 'Original', status = 'Codex running', linked = true) {
  return { thread: { id: 'chat', name, cwd: '/widget', createdAt: Math.floor(Date.now() / 1000) - 60,
    updatedAt: Math.floor(Date.now() / 1000) }, activity: { status },
  attachments: linked ? [{ payload: { url: pullUrl } }] : [], messages: [] };
}
async function fixture(t, host, ids = ['test']) {
  const directory = await mkdtemp(join(tmpdir(), 'board-sync-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const entries = ids.map(id => ({ id, name: id, enabled: true, viaHost: true }));
  const instances = { all: () => entries, publicList: () => entries,
    get: id => entries.find(instance => instance.id === id), link: () => null };
  return { board: await createBoard(join(directory, 'tasks.json'), 14, instances, host), directory };
}
async function mockGithub(t, directory, handler) {
  const previous = process.env.AI_BOARD_GITHUB_TOKEN_FILE;
  const token = join(directory, 'token');
  await writeFile(token, 'test-token');
  process.env.AI_BOARD_GITHUB_TOKEN_FILE = token;
  t.after(() => {
    if (previous === undefined) delete process.env.AI_BOARD_GITHUB_TOKEN_FILE;
    else process.env.AI_BOARD_GITHUB_TOKEN_FILE = previous;
  });
  t.mock.method(globalThis, 'fetch', handler);
}

test('a board with all profiles paused still completes its initial sync', async t => {
  const { board } = await fixture(t, () => assert.fail('Paused profiles must not be queried'), []);
  await board.refresh();
  assert.ok(Number.isFinite(Date.parse(board.snapshot().lastSync)));
  assert.equal(board.snapshot().refreshing, false);
  assert.deepEqual(board.snapshot().tasks, []);
  assert.deepEqual(board.snapshot().sources, { codex: null, github: null });
});

test('publishes local updates while GitHub is blocked and preserves them when it finishes', { timeout: 5000 }, async t => {
  let current = row();
  const { board, directory } = await fixture(t, async () => [current]);
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  await mockGithub(t, directory, () => { started.resolve(); return response.promise; });
  const full = board.refresh();
  try {
    await started.promise;
    assert.equal(board.snapshot().tasks[0].codexStatus, 'Codex running');
    assert.equal(board.snapshot().refreshing, false);
    assert.equal(board.snapshot().githubRefreshing, true);
    current = row('New title', 'Last turn completed');
    await board.refreshLocal();
    assert.equal(board.snapshot().tasks[0].title, 'New title');
    assert.equal(board.snapshot().tasks[0].codexStatus, 'Last turn completed');
  } finally {
    response.resolve(new Response(JSON.stringify({ state: 'open', title: 'The PR' })));
    await full;
  }
  const task = board.snapshot().tasks[0];
  assert.equal(task.title, 'New title');
  assert.equal(task.codexStatus, 'Last turn completed');
  assert.equal(task.pullState, 'open');
});

test('a late GitHub result cannot replace a manual PR link or Resolved state', { timeout: 5000 }, async t => {
  const { board, directory } = await fixture(t, async () => [row()]);
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  await mockGithub(t, directory, url => {
    if (String(url).endsWith('/pulls/1')) { started.resolve(); return response.promise; }
    return Promise.resolve(new Response(JSON.stringify({ state: 'open', title: 'Manual PR' })));
  });
  await board.refreshLocal();
  const github = board.refreshGithub();
  try {
    await started.promise;
    await board.link('test-chat', parsePullUrl('https://github.com/acme/widget/pull/2'));
    await board.markDone('test-chat', true);
  } finally {
    response.resolve(new Response(JSON.stringify({ state: 'closed', merged_at: new Date().toISOString() })));
    await github;
  }
  assert.equal(board.snapshot().tasks[0].pull.number, 2);
  assert.equal(board.snapshot().tasks[0].pullState, 'open');
  assert.equal(board.snapshot().tasks[0].manualDone, true);
});

test('a change during a local read queues another read', { timeout: 5000 }, async t => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let calls = 0;
  const { board } = await fixture(t, async () => {
    if (++calls === 1) { entered.resolve(); await release.promise; return [row('Old', undefined, false)]; }
    return [row('Latest', undefined, false)];
  });
  const first = board.refreshLocal();
  await entered.promise;
  const second = board.refreshLocal();
  release.resolve();
  await Promise.all([first, second]);
  assert.equal(calls, 2);
  assert.equal(board.snapshot().tasks[0].title, 'Latest');
});

test('resumed manually completed chats return to Open and stay there after the turn finishes', async t => {
  let current = row('Original', 'Last turn completed', false);
  const { board } = await fixture(t, async () => [current]);
  await board.refreshLocal();
  await board.markDone('test-chat', true);
  await board.refreshLocal();
  assert.equal(boardEntries(board.snapshot())[0].lane, 'resolved');

  // A new turn can start within the same timestamp second.
  current = { ...current, activity: { status: 'Codex running' } };
  await board.refreshLocal();
  assert.equal(board.snapshot().tasks[0].manualDone, false);
  assert.equal(boardEntries(board.snapshot())[0].lane, 'open');
  current = { ...current, activity: { status: 'Last turn completed' } };
  await board.refreshLocal();
  assert.equal(boardEntries(board.snapshot())[0].lane, 'open');
  await board.markDone('test-chat', true);
  await board.refreshLocal();
  assert.equal(boardEntries(board.snapshot())[0].lane, 'resolved');
});

test('merged tasks can be reopened manually or by activity missed between syncs', async t => {
  let current = row('Original', 'Last turn completed');
  const completedAt = Date.now() - 180000;
  current.activity.turn = { id: 'first', startedAt: completedAt - 180000, completedAt };
  const host = async () => [current];
  const { board, directory } = await fixture(t, host);
  await mockGithub(t, directory, async () => new Response(JSON.stringify({ state: 'closed', merged_at: new Date().toISOString() })));
  await board.refresh();
  assert.equal(boardEntries(board.snapshot())[0].lane, 'open');
  assert.equal(board.snapshot().tasks[0].autoResolve.reason, 'merge');
  const deadline = board.snapshot().tasks[0].autoResolve.deadline;
  t.mock.method(Date, 'now', () => deadline);
  await board.refreshLocal();
  assert.equal(boardEntries(board.snapshot())[0].lane, 'resolved');
  await board.markDone('test-chat', false);
  await board.refresh();
  assert.equal(boardEntries(board.snapshot())[0].lane, 'open');
  await board.markDone('test-chat', true);
  current = { ...current, thread: { ...current.thread, updatedAt: current.thread.updatedAt + 1 } };
  await board.refresh();
  assert.equal(boardEntries(board.snapshot())[0].lane, 'resolved');
  current = { ...current, activity: { status: 'Last turn completed',
    turn: { id: 'second', startedAt: completedAt + 1, completedAt: completedAt + 180001 } } };
  await board.refresh();
  assert.equal(boardEntries(board.snapshot())[0].lane, 'open');
  assert.equal(board.snapshot().tasks[0].pullState, 'merged');
  const instances = { all: () => [{ id: 'test', enabled: true, viaHost: true }],
    publicList: () => [], get: () => ({ enabled: true }), link: () => null };
  const restored = await createBoard(join(directory, 'tasks.json'), 14, instances, host);
  await restored.refresh();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
  await restored.markDone('test-chat', true);
  await restored.refresh();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'resolved');
});

test('metadata updates preserve manual resolution across syncs and restart', async t => {
  let current = row('Original', 'Last turn completed', false);
  const host = async () => [current];
  const { board, directory } = await fixture(t, host);
  await board.refreshLocal();
  await board.markDone('test-chat', true);
  current = { ...current, thread: { ...current.thread, name: 'Updated title',
    updatedAt: current.thread.updatedAt + 3600, gitInfo: { branch: 'new-branch' } } };
  await board.refreshLocal();
  assert.equal(boardEntries(board.snapshot())[0].lane, 'resolved');
  assert.equal(board.snapshot().tasks[0].title, 'Updated title');
  const instances = { all: () => [{ id: 'test', enabled: true, viaHost: true }],
    publicList: () => [], get: () => ({ enabled: true }), link: () => null };
  const restored = await createBoard(join(directory, 'tasks.json'), 14, instances, host);
  current.thread.updatedAt += 3600;
  await restored.refreshLocal();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'resolved');
});

test('marking an active turn resolved survives status changes within that turn', async t => {
  let current = row('Original', 'Codex running', false);
  const { board } = await fixture(t, async () => [current]);
  await board.refreshLocal();
  await board.markDone('test-chat', true);
  for (const status of ['Waiting for approval', 'Waiting for input', 'Codex running', 'Last turn completed']) {
    current = { ...current, activity: { status } };
    await board.refreshLocal();
    assert.equal(boardEntries(board.snapshot())[0].lane, 'resolved');
  }
  current = { ...current, activity: { status: 'Codex running' } };
  await board.refreshLocal();
  assert.equal(boardEntries(board.snapshot())[0].lane, 'open');
});

test('a manual completion during a local read wins over automatic reopening', async t => {
  let current = row('Original', 'Last turn completed', false);
  let blocked = false;
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { board } = await fixture(t, async () => {
    if (blocked) { entered.resolve(); await release.promise; }
    return [current];
  });
  await board.refreshLocal();
  await board.markDone('test-chat', true);
  current = { ...current, activity: { status: 'Codex running' } };
  blocked = true;
  const sync = board.refreshLocal();
  await entered.promise;
  await board.markDone('test-chat', true);
  release.resolve();
  await sync;
  await board.refreshLocal();
  assert.equal(boardEntries(board.snapshot())[0].lane, 'resolved');
});

test('a stalled profile does not block subsequent updates from a healthy profile', { timeout: 5000 }, async t => {
  const release = Promise.withResolvers();
  let name = 'First';
  const { board } = await fixture(t, async (_method, { instanceId }) => {
    if (instanceId === 'slow') await release.promise;
    return [row(name, undefined, false)];
  }, ['fast', 'slow']);
  function published(title) {
    return new Promise(resolve => {
      const stop = board.subscribe(() => {
        if (board.snapshot().tasks.some(task => task.id === 'fast-chat' && task.title === title)) {
          stop(); resolve();
        }
      });
    });
  }
  const firstPublication = published('First');
  const first = board.refreshLocal();
  let second;
  try {
    await firstPublication;
    // Let the healthy profile's in-flight operation finish before the next change.
    await new Promise(resolve => setImmediate(resolve));
    name = 'Second';
    const secondPublication = published('Second');
    second = board.refreshLocal();
    await secondPublication;
  } finally {
    release.resolve();
    await Promise.all([first, second]);
  }
});

test('renamed chats keep their board title across concurrent sync and restart', async t => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let block = false;
  const host = async () => {
    if (block) { entered.resolve(); await release.promise; }
    return [row('Codex title', undefined, false)];
  };
  const { board, directory } = await fixture(t, host);
  await board.refreshLocal();
  block = true;
  const syncing = board.refreshLocal();
  await entered.promise;
  try {
    assert.equal(await board.rename('test-chat', '  New board title  '), true);
  } finally { release.resolve(); await syncing; }
  assert.equal(board.snapshot().tasks[0].title, 'New board title');
  for (const title of ['', '   ', null, 'x'.repeat(241)]) {
    assert.equal(await board.rename('test-chat', title), false);
  }
  assert.equal(await board.rename('missing', 'Title'), false);
  const entries = [{ id: 'test', enabled: true, viaHost: true }];
  const instances = { all: () => entries, publicList: () => entries,
    get: id => entries.find(entry => entry.id === id), link: () => null };
  const restarted = await createBoard(join(directory, 'tasks.json'), 14, instances, host);
  await restarted.refreshLocal();
  assert.equal(restarted.snapshot().tasks[0].title, 'New board title');
  entries[0].enabled = false;
  assert.equal(await restarted.rename('test-chat', 'Paused'), false);
});

test('saved Later tasks remain in the snapshot beyond the loaded history range', async t => {
  const { directory } = await fixture(t, async () => []);
  const old = Math.floor(Date.now() / 1000) - 30 * 86400;
  const instance = { id: 'test', enabled: true };
  const instances = { all: () => [instance], publicList: () => [instance],
    get: id => id === 'test' ? instance : undefined, link: () => null };
  const file = join(directory, 'tasks.json');
  seedTasks(file, [
    { id: 'test-later', instanceId: 'test', threadId: 'later', later: true, updatedAt: old },
    { id: 'test-open', instanceId: 'test', threadId: 'open', updatedAt: old },
  ]);
  const restored = await createBoard(file, 14, instances, undefined, { todayFirst: true });
  assert.deepEqual(restored.snapshot().tasks.map(task => task.id), ['test-later']);
});

test('status-change times ignore metadata, persist across restart, and track lane changes', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let current = row('Original', 'Codex running', false);
  const host = async () => [current];
  const { board, directory } = await fixture(t, host);
  const task = () => board.snapshot().tasks[0];
  await board.refreshLocal();
  assert.equal(task().statusChangedAt, undefined, 'Discovery retains the creation-time fallback');
  now += 1000;
  current.activity = { status: 'Waiting for input' };
  await board.refreshLocal();
  const waitingAt = now / 1000;
  assert.equal(task().statusChangedAt, waitingAt);
  now += 1000;
  current.thread = { ...current.thread, name: 'Updated title', updatedAt: now / 1000 };
  await board.refreshLocal();
  await board.rename('test-chat', 'Custom title');
  assert.equal(task().statusChangedAt, waitingAt);

  const instances = { all: () => [{ id: 'test', enabled: true, viaHost: true }],
    publicList: () => [], get: () => ({ enabled: true }), link: () => null };
  const restored = await createBoard(join(directory, 'tasks.json'), 14, instances, host);
  await restored.refreshLocal();
  assert.equal(restored.snapshot().tasks[0].statusChangedAt, waitingAt);
  for (const action of [() => board.markLater('test-chat', true),
    () => board.markLater('test-chat', false), () => board.markDone('test-chat', true),
    () => board.markDone('test-chat', false)]) {
    now += 1000;
    await action();
    assert.equal(task().statusChangedAt, now / 1000);
  }
  const reopenedAt = task().statusChangedAt;
  now += 1000;
  await board.markDone('test-chat', false);
  await board.refreshLocal();
  assert.equal(task().statusChangedAt, reopenedAt, 'Repeated actions and unchanged syncs keep their timestamp');
});

test('PR transitions and automatic resolution update the status-change time', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let current = row('Original', 'Codex running');
  const { board, directory } = await fixture(t, async () => [current]);
  let pull = { state: 'open', title: 'The PR' };
  await mockGithub(t, directory, async () => new Response(JSON.stringify(pull)));
  const task = () => board.snapshot().tasks[0];
  await board.refreshLocal();
  now += 1000;
  await board.refreshGithub();
  assert.equal(task().statusChangedAt, now / 1000);
  const openAt = task().statusChangedAt;
  now += 1000;
  pull.title = 'Renamed PR';
  await board.refreshGithub();
  assert.equal(task().statusChangedAt, openAt);

  current.activity = { status: 'Last turn completed', userMessageCount: 1, turn: { id: 'short',
    startedAt: now - 10000, completedAt: now, durationMs: 10000 } };
  await board.refreshLocal();
  assert.equal(task().statusChangedAt, now / 1000);
  assert.equal(task().autoResolve.state, 'pending');
  now += 31000;
  await board.refreshLocal();
  assert.equal(task().autoResolve.state, 'resolved');
  assert.equal(task().statusChangedAt, now / 1000);
  now += 1000;
  pull = { ...pull, state: 'closed', merged_at: new Date(now).toISOString() };
  await board.refreshGithub();
  assert.equal(task().pullState, 'merged');
  assert.equal(task().statusChangedAt, now / 1000);
});

test('merged-PR countdown survives sync and restart; cancellation keeps it open', async t => {
  const current = row('Merge countdown', 'Last turn completed');
  current.activity.userMessageCount = 10;
  const host = async () => [current];
  const { board, directory } = await fixture(t, host);
  await mockGithub(t, directory, async () => new Response(JSON.stringify({ state: 'closed', merged_at: new Date().toISOString() })));
  await board.refresh();
  await board.saveAutoResolve({ enabled: true, delaySeconds: 30, maxUserMessages: 0 });
  const auto = board.snapshot().tasks[0].autoResolve;
  assert.equal(auto.state, 'pending');
  assert.equal(auto.reason, 'merge');
  assert.equal(auto.delayMs, 30000);
  await board.refresh();
  assert.equal(board.snapshot().tasks[0].autoResolve.deadline, auto.deadline);
  const instances = { all: () => [{ id: 'test', enabled: true, viaHost: true }],
    publicList: () => [], get: () => ({ enabled: true }), link: () => null };
  const restored = await createBoard(join(directory, 'tasks.json'), 14, instances, host);
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
  assert.equal(await restored.cancelAutoResolve('test-chat', auto.turnId), true);
  t.mock.method(Date, 'now', () => auto.deadline + 1);
  await restored.refresh();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
  assert.equal(restored.snapshot().tasks[0].autoResolve.state, 'cancelled');
});

test('board notes survive synchronization and restart without changing lifecycle', async t => {
  const { board, directory } = await fixture(t, async () => [row('Original', 'Codex running', false)]);
  await board.refreshLocal();
  const task = board.snapshot().tasks[0];
  assert.equal(await board.setNote(task.id, '  Review keyboard behavior  '), true);
  await board.refreshLocal();
  assert.equal(board.snapshot().tasks[0].note, 'Review keyboard behavior');
  assert.equal(board.snapshot().tasks[0].statusChangedAt, task.statusChangedAt);
  assert.equal(await board.setNote('missing', 'note'), false);
  assert.equal(await board.setNote(task.id, 'x'.repeat(4001)), false);
  const entries = [{ id: 'test', name: 'test', enabled: true, viaHost: true }];
  const instances = { all: () => entries, publicList: () => entries, get: id => entries.find(i => i.id === id), link: () => null };
  const restored = await createBoard(join(directory, 'tasks.json'), 14, instances, async () => []);
  assert.equal(restored.snapshot().tasks[0].note, 'Review keyboard behavior');
  assert.equal(await restored.setNote(task.id, ''), true);
  assert.equal(restored.snapshot().tasks[0].note, '');
});
