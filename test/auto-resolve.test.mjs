import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBoard } from '../src/board/board.mjs';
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
    activity: captured, attachments: [], messages: [] }];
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
  f.advance(12000);
  const restored = await f.create();
  await restored.refreshLocal();
  assert.equal(f.task(restored).autoResolve.deadline, deadline);
  f.advance(18000);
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
