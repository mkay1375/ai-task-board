import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBoard } from '../src/board/board.mjs';
import { reconcileAutoResolve, reconcileClosedPull } from '../src/board/auto-resolve.mjs';
import { boardEntries } from '../public/board-model.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'board-auto-resolve-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const instance = { id: 'test', name: 'Test', enabled: true, viaHost: true };
  const instances = { all: () => [instance], publicList: () => [instance],
    get: id => id === 'test' ? instance : undefined, link: () => null };
  let activity = {};
  let hold;
  const host = async () => {
    const captured = activity;
    if (hold) await hold.promise;
    return [{ thread: { id: 'chat', name: 'Quick question', cwd: '/widget',
      createdAt: Math.floor(now / 1000) - 1000, updatedAt: Math.floor(now / 1000) },
    activity: { userMessageCount: 1, ...captured }, attachments: [], messages: [] }];
  };
  const file = join(directory, 'tasks.json');
  const create = () => createBoard(file, 14, instances, host);
  const board = await create();
  return { board, file, create, instances,
    task: (current = board) => current.snapshot().tasks[0],
    advance: ms => { now += ms; },
    hold: value => { hold = value; },
    answer: (duration = 48000, id = 'turn-1', age = 0) => {
      activity = { status: 'Last turn completed', turn: { id, startedAt: now - age - duration, completedAt: now - age } };
    },
    activity: value => { activity = value; },
  };
}

test('per-task overrides persist, follow Settings by default, and reset to the current default', async t => {
  const f = await fixture(t);
  f.activity({ status: 'Codex running' });
  await f.board.refreshLocal();
  assert.equal(f.task().autoResolveOverride, null);
  assert.equal(f.task().autoResolveEnabled, true);
  await f.board.setTaskAutoResolve('test-chat', false);
  await f.board.saveAutoResolve({ enabled: false, delaySeconds: 30 });
  await f.board.setTaskAutoResolve('test-chat', true);
  const restored = await f.create();
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolveOverride, true);
  assert.equal(f.task(restored).autoResolveEnabled, true);
  f.answer();
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.state, 'pending', 'An On override works when the default is Off');
  await restored.setTaskAutoResolve('test-chat', null);
  assert.equal(f.task(restored).autoResolveOverride, null);
  assert.equal(f.task(restored).autoResolveEnabled, false);
  assert.equal(f.task(restored).autoResolve.state, 'cancelled');
  await restored.saveAutoResolve({ enabled: true, delaySeconds: 30 });
  assert.equal(f.task(restored).autoResolveEnabled, true);
});

test('a task override cancels countdowns immediately and survives an in-flight read and restart', async t => {
  const f = await fixture(t);
  f.answer();
  await f.board.refreshLocal();
  const release = Promise.withResolvers();
  f.hold(release);
  const sync = f.board.refreshLocal();
  await f.board.setTaskAutoResolve('test-chat', false);
  assert.equal(f.task().autoResolve.state, 'cancelled');
  release.resolve();
  await sync;
  f.hold(null);
  const restored = await f.create();
  f.advance(31000);
  f.answer(40000, 'next-answer');
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolveEnabled, false);
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
  assert.notEqual(f.task(restored).autoResolve.state, 'pending');
  await restored.setTaskAutoResolve('test-chat', true);
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.state, 'pending');
});

test('changing the default preserves an On override and all other eligibility limits', async t => {
  const f = await fixture(t);
  f.answer();
  await f.board.refreshLocal();
  await f.board.setTaskAutoResolve('test-chat', true);
  await f.board.saveAutoResolve({ enabled: false, delaySeconds: 30 });
  assert.equal(f.task().autoResolve.state, 'pending');
  f.advance(30000);
  await f.board.refreshLocal();
  assert.equal(f.task().autoResolve.state, 'resolved');
  const task = { autoResolveOverride: true, codexStatus: 'Last turn completed', userMessageCount: 4,
    turn: { id: 'too-many-messages', startedAt: Date.now() - 1000, completedAt: Date.now() } };
  reconcileAutoResolve(task, undefined, Date.now(), { enabled: false, delaySeconds: 30, maxUserMessages: 3 });
  assert.equal(task.autoResolve.state, 'skipped');
});

test('invalid overrides and missing tasks leave stored task preferences unchanged', async t => {
  const f = await fixture(t);
  f.activity({ status: 'Codex running' });
  await f.board.refreshLocal();
  for (const value of [undefined, 'true', 1, {}, []]) assert.equal(await f.board.setTaskAutoResolve('test-chat', value), false);
  assert.equal(await f.board.setTaskAutoResolve('missing', true), false);
  assert.equal(f.task().autoResolveOverride, null);
});

for (const pullState of ['closed', 'merged']) {
  test(`per-task overrides govern ${pullState} PR countdowns and preserve the PR rule`, async t => {
    const f = await fixture(t);
    const settings = { enabled: true, delaySeconds: 30, resolvePulls: true };
    const off = { pullState, autoResolveOverride: false };
    reconcileClosedPull(off, { pullState: 'open' }, Date.now(), settings);
    assert.equal(off.reopened, true);
    assert.equal(off.autoResolve, undefined);
    const on = { pullState, autoResolveOverride: true };
    reconcileClosedPull(on, { pullState: 'open' }, Date.now(), { ...settings, enabled: false });
    assert.equal(on.autoResolve.state, 'pending');
    const excluded = { pullState, autoResolveOverride: true };
    reconcileClosedPull(excluded, { pullState: 'open' }, Date.now(), { ...settings, resolvePulls: false });
    assert.equal(excluded.autoResolve, undefined);
    await writeFile(f.file, JSON.stringify([{ ...on, id: 'test-chat', threadId: 'chat', instanceId: 'test', updatedAt: Date.now() / 1000 }]));
    const restored = await f.create();
    await restored.setTaskAutoResolve('test-chat', false);
    assert.equal(f.task(restored).autoResolve.state, 'cancelled');
    assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
  });
}

test('short completed turns resolve after a full 30 seconds, persist, and reopen without rearming', async t => {
  const f = await fixture(t);
  f.answer(119000);
  await f.board.refreshLocal();
  assert.equal(f.task().autoResolve.state, 'pending');
  const deadline = f.task().autoResolve.deadline;
  f.advance(29999);
  await f.board.refreshLocal();
  assert.equal(boardEntries(f.board.snapshot())[0].lane, 'open');
  assert.equal(f.task().autoResolve.deadline, deadline);
  f.advance(1);
  await f.board.refreshLocal();
  assert.equal(boardEntries(f.board.snapshot())[0].lane, 'resolved');
  assert.equal(boardEntries(f.board.snapshot())[0].status.label, 'Auto-resolved');
  const restored = await f.create();
  await restored.refreshLocal();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'resolved');
  f.advance(3600000);
  await restored.refreshLocal();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'resolved', 'A later metadata timestamp must not reopen an auto-resolved turn');
  await restored.markDone('test-chat', false);
  await restored.refreshLocal();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
  assert.equal(f.task(restored).autoResolve.state, 'cancelled');
});

test('cancellation survives reloads, same-turn syncs, and an in-flight local read', async t => {
  const f = await fixture(t);
  f.answer();
  await f.board.refreshLocal();
  const release = Promise.withResolvers();
  f.hold(release);
  const sync = f.board.refreshLocal();
  assert.equal(await f.board.cancelAutoResolve('test-chat', 'turn-1'), true);
  release.resolve();
  await sync;
  f.hold(null);
  f.advance(31000);
  await f.board.refreshLocal();
  assert.equal(f.task().autoResolve.state, 'cancelled');
  assert.equal(JSON.parse(await readFile(f.file))[0].autoResolve.state, 'cancelled');
  const restored = await f.create();
  await restored.refreshLocal();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
});

test('new activity cancels a countdown; stale cancellation cannot cancel the next answer', async t => {
  const f = await fixture(t);
  f.answer();
  await f.board.refreshLocal();
  f.activity({ status: 'Codex running' });
  await f.board.refreshLocal();
  f.advance(31000);
  await f.board.refreshLocal();
  assert.equal(boardEntries(f.board.snapshot())[0].lane, 'open');
  assert.equal(f.task().autoResolve.state, 'cancelled');
  f.answer(45000, 'turn-2');
  await f.board.refreshLocal();
  assert.equal(f.task().autoResolve.state, 'pending');
  assert.equal(await f.board.cancelAutoResolve('test-chat', 'turn-1'), false);
  f.advance(30000);
  await f.board.refreshLocal();
  assert.equal(boardEntries(f.board.snapshot())[0].lane, 'resolved');
  f.activity({ status: 'Codex running' });
  await f.board.refreshLocal();
  assert.equal(boardEntries(f.board.snapshot())[0].lane, 'open');
});

test('exactly two minutes, older history, missing timing, and unsuccessful turns never auto-resolve', async t => {
  const f = await fixture(t);
  for (const [duration, age] of [[120000, 0], [192000, 0], [48000, 3600000], [-1, 0]]) {
    f.answer(duration, `${duration}-${age}`, age);
    await f.board.refreshLocal();
    assert.equal(f.task().autoResolve.state, 'skipped');
  }
  for (const status of ['Last turn failed', 'Last turn interrupted', 'Waiting for approval', 'Waiting for input', 'Last turn completed']) {
    f.activity({ status });
    await f.board.refreshLocal();
    f.advance(31000);
    await f.board.refreshLocal();
    assert.equal(boardEntries(f.board.snapshot())[0].lane, 'open');
  }
});

test('pending deadlines survive restart and complete without a browser', async t => {
  const f = await fixture(t);
  f.answer();
  await f.board.refreshLocal();
  const deadline = f.task().autoResolve.deadline;
  f.advance(4000);
  const restored = await f.create();
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.deadline, deadline);
  f.advance(26000);
  await restored.refreshLocal();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'resolved');
  // Cancel arriving at expiry still keeps this answer in Open.
  assert.equal(await restored.cancelAutoResolve('test-chat', 'turn-1'), true);
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
});

test('manual completion during a lifecycle read takes priority over an automatic countdown', async t => {
  const f = await fixture(t);
  f.answer();
  await f.board.refreshLocal();
  const release = Promise.withResolvers();
  f.hold(release);
  f.advance(30000);
  const sync = f.board.refreshLocal();
  await f.board.markDone('test-chat', true);
  release.resolve();
  await sync;
  assert.equal(f.task().manualDone, true);
  assert.equal(f.task().autoResolve.state, 'cancelled');
  assert.equal(boardEntries(f.board.snapshot())[0].status.label, 'Marked resolved');
});

test('millisecond duration preserves the strict threshold when source timestamps round to seconds', async t => {
  const f = await fixture(t);
  const completedAt = Date.now();
  f.activity({ status: 'Last turn completed', turn: { id: 'precise',
    startedAt: completedAt - 120000, completedAt, durationMs: 119999 } });
  await f.board.refreshLocal();
  assert.equal(f.task().autoResolve.state, 'pending');
  f.activity({ status: 'Last turn completed', turn: { id: 'boundary',
    startedAt: completedAt - 120000, completedAt, durationMs: 120000 } });
  await f.board.refreshLocal();
  assert.equal(f.task().autoResolve.state, 'skipped');
  await f.board.markDone('test-chat', true);
  await f.board.markDone('test-chat', false);
  assert.equal(f.task().autoResolve.state, 'skipped', 'Reopening an ineligible answer must not claim a countdown was cancelled');
});

test('Later persists, cancels countdowns, and remains deferred through new turns', async t => {
  const f = await fixture(t);
  f.answer();
  await f.board.refreshLocal();
  const release = Promise.withResolvers();
  f.hold(release);
  const sync = f.board.refreshLocal();
  assert.equal(await f.board.markLater('test-chat', true), true);
  release.resolve();
  await sync;
  f.hold(null);
  f.advance(31000);
  await f.board.refreshLocal();
  assert.equal(boardEntries(f.board.snapshot())[0].lane, 'later');
  assert.equal(f.task().autoResolve.state, 'cancelled');
  const restored = await f.create();
  f.answer(48000, 'turn-2');
  await restored.refreshLocal();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'later');
  assert.notEqual(f.task(restored).autoResolve.state, 'pending');
  assert.equal(await restored.markLater('missing', true), false);
  assert.equal(await restored.markLater('test-chat', 'yes'), false);
  await restored.markLater('test-chat', false);
  await restored.refreshLocal();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
  await restored.markLater('test-chat', true);
  await restored.markDone('test-chat', true);
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'resolved');
  assert.equal(f.task(restored).later, false);
});

test('configured countdown persists and applies to new turns without resetting existing deadlines', async t => {
  const f = await fixture(t);
  assert.deepEqual(f.board.snapshot().autoResolve, { enabled: true, delaySeconds: 30, shortTaskSeconds: 120, maxUserMessages: 3, resolvePulls: true });
  assert.equal(await f.board.saveAutoResolve({ enabled: true, delaySeconds: 45 }), true);
  f.answer();
  await f.board.refreshLocal();
  const deadline = f.task().autoResolve.deadline;
  assert.equal(deadline - Date.now(), 45000);
  assert.equal(f.task().autoResolve.delayMs, 45000);
  await f.board.saveAutoResolve({ enabled: true, delaySeconds: 5, shortTaskSeconds: 120, maxUserMessages: 3, resolvePulls: true });
  const restored = await f.create();
  assert.deepEqual(restored.snapshot().autoResolve, { enabled: true, delaySeconds: 5, shortTaskSeconds: 120, maxUserMessages: 3, resolvePulls: true });
  f.advance(10000);
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.state, 'pending');
  assert.equal(f.task(restored).autoResolve.deadline, deadline);
  f.advance(35000);
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.state, 'resolved');
  f.answer(48000, 'next');
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.deadline - Date.now(), 5000);
});

test('disabling cancels pending countdowns during an in-flight read and persists across restart', async t => {
  const f = await fixture(t);
  f.answer();
  await f.board.refreshLocal();
  const release = Promise.withResolvers();
  f.hold(release);
  const sync = f.board.refreshLocal();
  await f.board.saveAutoResolve({ enabled: false, delaySeconds: 25, shortTaskSeconds: 120, maxUserMessages: 3, resolvePulls: true });
  assert.equal(f.task().autoResolve.state, 'cancelled');
  release.resolve();
  await sync;
  f.hold(null);
  const restored = await f.create();
  assert.deepEqual(restored.snapshot().autoResolve, { enabled: false, delaySeconds: 25, shortTaskSeconds: 120, maxUserMessages: 3, resolvePulls: true });
  f.advance(60000);
  await restored.refreshLocal();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
  f.answer(48000, 'disabled-turn');
  await restored.refreshLocal();
  assert.notEqual(f.task(restored).autoResolve.state, 'pending');
  await restored.saveAutoResolve({ enabled: true, delaySeconds: 25 });
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.state, 'pending');
  assert.equal(f.task(restored).autoResolve.deadline - Date.now(), 25000);
});

test('invalid settings do not change persisted preferences', async t => {
  const f = await fixture(t);
  await f.board.saveAutoResolve({ enabled: false, delaySeconds: 15, shortTaskSeconds: 120, maxUserMessages: 3, resolvePulls: true });
  for (const value of [null, {}, { enabled: 'yes', delaySeconds: 10 },
    ...[0, -1, 1.5, 3601, '10', null].map(delaySeconds => ({ enabled: true, delaySeconds }))]) {
    assert.equal(await f.board.saveAutoResolve(value), false);
  }
  assert.deepEqual((await f.create()).snapshot().autoResolve, { enabled: false, delaySeconds: 15, shortTaskSeconds: 120, maxUserMessages: 3, resolvePulls: true });
});

test('short-task limit persists and applies strictly to new turns', async t => {
  const f = await fixture(t);
  await f.board.saveAutoResolve({ enabled: true, delaySeconds: 30, shortTaskSeconds: 60 });
  const restored = await f.create();
  assert.equal(restored.snapshot().autoResolve.shortTaskSeconds, 60);
  f.answer(60000);
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.state, 'skipped');
  f.answer(59999, 'shorter');
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.state, 'pending');
  for (const shortTaskSeconds of [0, -1, 1.5, 86401, '60', null]) {
    assert.equal(await restored.saveAutoResolve({ enabled: true, delaySeconds: 30, shortTaskSeconds }), false);
  }
});

test('session message limit includes the boundary and protects longer conversations', async t => {
  const f = await fixture(t);
  const completedAt = Date.now();
  for (const count of [3, 4, null]) {
    f.activity({ status: 'Last turn completed', userMessageCount: count,
      turn: { id: `count-${count}`, startedAt: completedAt - 1000, completedAt } });
    await f.board.refreshLocal();
    assert.equal(f.task().autoResolve.state, count === 3 ? 'pending' : 'skipped');
  }
  f.advance(60000);
  await f.board.refreshLocal();
  assert.equal(boardEntries(f.board.snapshot())[0].lane, 'open');
});

test('configured message limit persists and omitted fields preserve it', async t => {
  const f = await fixture(t);
  await f.board.saveAutoResolve({ enabled: true, delaySeconds: 30, maxUserMessages: 5 });
  await f.board.saveAutoResolve({ enabled: true, delaySeconds: 20 });
  const restored = await f.create();
  assert.equal(restored.snapshot().autoResolve.maxUserMessages, 5);
  const completedAt = Date.now();
  f.activity({ status: 'Last turn completed', userMessageCount: 5,
    turn: { id: 'five', startedAt: completedAt - 1000, completedAt } });
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.state, 'pending');
  f.advance(20000);
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.state, 'resolved');
  for (const maxUserMessages of [-1, 1.5, 1000001, '3', null]) {
    assert.equal(await restored.saveAutoResolve({ enabled: true, delaySeconds: 30, maxUserMessages }), false);
  }
  assert.equal((await f.create()).snapshot().autoResolve.maxUserMessages, 5);
});

test('lowering the message limit cancels pending answers during an in-flight read', async t => {
  const f = await fixture(t);
  f.answer();
  await f.board.refreshLocal();
  const release = Promise.withResolvers();
  f.hold(release);
  f.advance(30000);
  const sync = f.board.refreshLocal();
  await f.board.saveAutoResolve({ enabled: true, delaySeconds: 30, maxUserMessages: 0 });
  assert.equal(f.task().autoResolve.state, 'cancelled');
  release.resolve();
  await sync;
  f.hold(null);
  const restored = await f.create();
  await restored.refreshLocal();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
});

test('older settings migrate to the default message limit', async t => {
  const f = await fixture(t);
  await writeFile(join(f.file, '..', 'settings.json'), JSON.stringify({
    autoResolve: { enabled: true, delaySeconds: 12, shortTaskSeconds: 90 },
  }));
  const restored = await f.create();
  assert.deepEqual(restored.snapshot().autoResolve,
    { enabled: true, delaySeconds: 12, shortTaskSeconds: 90, maxUserMessages: 3, resolvePulls: true });
});

test('a refreshed count over the limit cancels an existing same-turn deadline', async t => {
  const f = await fixture(t);
  const completedAt = Date.now();
  const activity = { status: 'Last turn completed', userMessageCount: 3,
    turn: { id: 'same', startedAt: completedAt - 1000, completedAt } };
  f.activity(activity);
  await f.board.refreshLocal();
  assert.equal(f.task().autoResolve.state, 'pending');
  f.activity({ ...activity, userMessageCount: 4 });
  f.advance(30000);
  await f.board.refreshLocal();
  assert.equal(f.task().autoResolve.state, 'cancelled');
  assert.equal(boardEntries(f.board.snapshot())[0].lane, 'open');
});


test('PR preference persists, validates booleans, and preserves omitted values', async t => {
  const f = await fixture(t);
  await f.board.saveAutoResolve({ enabled: true, delaySeconds: 30, resolvePulls: false });
  const restored = await f.create();
  assert.equal(restored.snapshot().autoResolve.resolvePulls, false);
  await restored.saveAutoResolve({ enabled: true, delaySeconds: 20 });
  assert.equal(restored.snapshot().autoResolve.resolvePulls, false);
  for (const resolvePulls of [null, 0, 'false', {}]) {
    assert.equal(await restored.saveAutoResolve({ enabled: true, delaySeconds: 30, resolvePulls }), false);
  }
});

for (const pullState of ['closed', 'merged']) {
  test(`${pullState} PRs finish their countdown independently of chat duration and message count`, async t => {
    const f = await fixture(t);
    await writeFile(f.file, JSON.stringify([{ id: 'test-chat', threadId: 'chat', instanceId: 'test',
      updatedAt: Date.now() / 1000, pullState, autoResolve: {
        reason: pullState === 'merged' ? 'merge' : 'close', turnId: 'pr-1',
        state: 'pending', deadline: Date.now() + 30000, delayMs: 30000,
      } }]));
    const restored = await f.create();
    f.activity({ status: 'Last turn completed', userMessageCount: 100 });
    f.advance(30000);
    await restored.refreshLocal();
    assert.equal(f.task(restored).autoResolve.state, 'resolved');
    assert.equal(boardEntries(restored.snapshot())[0].lane, 'resolved');
  });

  test(`disabled PR resolution keeps a ${pullState} PR open through quick-answer sync and restart`, async t => {
    const f = await fixture(t);
    await f.board.saveAutoResolve({ enabled: true, delaySeconds: 1, resolvePulls: false });
    await writeFile(f.file, JSON.stringify([{ id: 'test-chat', threadId: 'chat', instanceId: 'test',
      updatedAt: Date.now() / 1000, pullState }]));
    const restored = await f.create();
    f.answer();
    await restored.refreshLocal();
    f.advance(2000);
    await restored.refreshLocal();
    assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
    await restored.markDone('test-chat', true);
    assert.equal(boardEntries(restored.snapshot())[0].lane, 'resolved');
  });
}


test('new activity cancels a closed-PR countdown before its deadline', async t => {
  const f = await fixture(t);
  f.activity({ status: 'Last turn completed' });
  await f.board.refreshLocal();
  const saved = JSON.parse(await readFile(f.file));
  saved[0].pullState = 'closed';
  saved[0].autoResolve = { reason: 'close', turnId: 'closure', state: 'pending', deadline: Date.now() + 30000 };
  await writeFile(f.file, JSON.stringify(saved));
  const restored = await f.create();
  f.activity({ status: 'Codex running' });
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.state, 'cancelled');
  f.advance(30001);
  await restored.refreshLocal();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
});

test('a stale cancellation cannot cancel a later closure of the same PR', async t => {
  const f = await fixture(t);
  const task = { id: 'test-chat', threadId: 'chat', instanceId: 'test', pullState: 'closed',
    pull: { number: 1 }, updatedAt: Date.now() / 1000 };
  const settings = { enabled: true, resolvePulls: true, delaySeconds: 30 };
  reconcileClosedPull(task, { pullState: 'open' }, Date.now(), settings);
  const oldTurnId = task.autoResolve.turnId;
  reconcileClosedPull(task, { pullState: 'open' }, Date.now(), settings);
  assert.notEqual(task.autoResolve.turnId, oldTurnId);
  await writeFile(f.file, JSON.stringify([task]));
  const restored = await f.create();
  assert.equal(await restored.cancelAutoResolve('test-chat', oldTurnId), false);
  assert.equal(f.task(restored).autoResolve.state, 'pending');
});


for (const status of ['Codex running', 'Waiting for input', 'Waiting for approval']) {
  test(`PR countdown cannot resolve a chat already ${status}`, async t => {
    const f = await fixture(t);
    f.activity({ status });
    await f.board.refreshLocal();
    const saved = JSON.parse(await readFile(f.file));
    saved[0].pullState = 'closed';
    reconcileClosedPull(saved[0], { pullState: 'open' }, Date.now(), f.board.snapshot().autoResolve);
    await writeFile(f.file, JSON.stringify(saved));
    const restored = await f.create();
    f.advance(30001);
    await restored.refreshLocal();
    assert.equal(f.task(restored).autoResolve.state, 'cancelled');
    assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
  });
}

test('PR merged while disabled stays open when resolution is re-enabled', async t => {
  const f = await fixture(t);
  await f.board.saveAutoResolve({ enabled: true, delaySeconds: 30, resolvePulls: false });
  const task = { id: 'test-chat', threadId: 'chat', instanceId: 'test', pullState: 'merged',
    updatedAt: Date.now() / 1000 };
  reconcileClosedPull(task, { pullState: 'open' }, Date.now(), f.board.snapshot().autoResolve);
  await writeFile(f.file, JSON.stringify([task]));
  const restored = await f.create();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
  await restored.saveAutoResolve({ enabled: true, delaySeconds: 30, resolvePulls: true });
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
  assert.equal(boardEntries((await f.create()).snapshot())[0].lane, 'open');
});


test('cancelling a PR closure keeps its old answer open but permits a new quick answer', async t => {
  const f = await fixture(t);
  f.answer(1000, 'old-answer');
  await f.board.refreshLocal();
  const saved = JSON.parse(await readFile(f.file));
  saved[0].pullState = 'closed';
  reconcileClosedPull(saved[0], { pullState: 'open' }, Date.now(), f.board.snapshot().autoResolve);
  await writeFile(f.file, JSON.stringify(saved));
  const restored = await f.create();
  await restored.cancelAutoResolve('test-chat', saved[0].autoResolve.turnId);
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.state, 'cancelled');
  f.answer(1000, 'new-answer');
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.state, 'pending');
  assert.equal(f.task(restored).autoResolve.turnId, 'new-answer');
  f.advance(30000);
  await restored.refreshLocal();
  assert.equal(boardEntries(restored.snapshot())[0].lane, 'resolved');
});


for (const state of ['pending', 'resolved']) {
  test(`reopening a PR cancels its ${state} closure state without reliable turn timing`, async t => {
    const f = await fixture(t);
    const task = { id: 'test-chat', threadId: 'chat', instanceId: 'test', pullState: 'open',
      updatedAt: Date.now() / 1000, autoResolve: { reason: 'close', turnId: 'closure', sourceTurnId: null,
        state, deadline: Date.now() - 1 } };
    reconcileClosedPull(task, { pullState: 'closed' }, Date.now(), f.board.snapshot().autoResolve);
    assert.equal(task.autoResolve.state, 'cancelled');
    await writeFile(f.file, JSON.stringify([task]));
    const restored = await f.create();
    f.activity({ status: 'Last turn completed', userMessageCount: 100 });
    await restored.refreshLocal();
    assert.equal(boardEntries(restored.snapshot())[0].lane, 'open');
    await restored.markDone('test-chat', true);
    assert.equal(boardEntries(restored.snapshot())[0].lane, 'resolved');
  });
}
