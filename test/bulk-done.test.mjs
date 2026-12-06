import assert from 'node:assert/strict';
import test from 'node:test';
import { columnTasks, runTaskBatch } from '../public/bulk-done.js';

test('bulk completion selects only chats in the visible target column', () => {
  const task = { id: 'open' };
  assert.deepEqual(columnTasks([
    { kind: 'chat', lane: 'open', task },
    { kind: 'todo', lane: 'open', task: { id: 'todo' } },
    { kind: 'chat', lane: 'later', task: { id: 'hold' } },
    { kind: 'chat', lane: 'resolved', task: { id: 'done' } },
  ], 'open'), [task]);
  assert.deepEqual(columnTasks([], 'later'), []);
});

test('a failed task does not stop the batch and only successes are offered for Undo', async () => {
  const tasks = [{ id: 'a', later: true }, { id: 'b' }, { id: 'c' }];
  const visited = [];
  const result = await runTaskBatch(tasks, async task => {
    visited.push(task.id);
    if (task.id === 'b') throw new Error('Unavailable');
  });
  assert.deepEqual(visited, ['a', 'b', 'c']);
  assert.deepEqual(result.succeeded, [tasks[0], tasks[2]]);
  assert.equal(result.succeeded[0].later, true);
  assert.equal(result.failed[0].error.message, 'Unavailable');
});
