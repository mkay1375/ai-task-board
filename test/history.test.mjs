import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBoard } from '../src/board/board.mjs';

test('loads today first, expands by seven days, and preserves older saved tasks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-history-'));
  try {
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    const today = Math.floor(midnight.getTime() / 1000);
    const instance = { id: 'test', name: 'Test', enabled: true, viaHost: true };
    const instances = { all: () => [instance], publicList: () => [instance],
      get: () => instance, link: () => null };
    const file = join(root, 'tasks.json');
    await writeFile(file, JSON.stringify([{ id: 'old', threadId: 'old', instanceId: 'test',
      updatedAt: today - 86400, createdAt: today - 86400, manualDone: true }]));
    const cutoffs = [];
    const host = async (method, { since }) => {
      assert.equal(method, 'threads');
      cutoffs.push(since);
      return [{ id: 'new', updatedAt: today + 1 }, { id: 'old', updatedAt: today - 86400 }]
        .filter(thread => thread.updatedAt >= since)
        .map(thread => ({ thread: { ...thread, createdAt: thread.updatedAt },
          activity: {}, attachments: [], messages: [] }));
    };
    const board = await createBoard(file, 14, instances, host, { todayFirst: true });
    await board.refresh();
    assert.equal(cutoffs[0], today);
    assert.deepEqual(board.snapshot().tasks.map(task => task.threadId), [undefined]);
    assert.equal(board.snapshot().tasks.length, 1);
    await board.loadMore();
    const earlier = new Date(midnight);
    earlier.setDate(earlier.getDate() - 7);
    assert.equal(cutoffs[1], Math.floor(earlier.getTime() / 1000));
    assert.equal(board.snapshot().tasks.length, 2);
    assert.equal(board.snapshot().tasks.find(task => task.id === 'test-old').manualDone, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
