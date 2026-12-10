import assert from 'node:assert/strict';
import test from 'node:test';
import { boardEntries, taskHighlight } from '../public/board-model.js';

const chat = (codexStatus, extra = {}) => boardEntries({ tasks: [{ id: 'a', codexStatus, ...extra }] })[0];

test('highlight new completions, including a new completed turn missed between syncs', () => {
  const running = chat('Codex running');
  const complete = chat('Last turn completed', { turn: { id: 'one' }, pullState: 'open' });
  assert.equal(taskHighlight(running, complete), 'complete');
  assert.equal(taskHighlight(complete, chat('Last turn completed', { turn: { id: 'two' } })), 'complete');
  assert.equal(taskHighlight(undefined, complete), null);
  assert.equal(taskHighlight(complete, { ...complete, task: { ...complete.task, updatedAt: 123 } }), null);
  assert.equal(taskHighlight(chat('Last turn completed'), complete), null);
  assert.equal(taskHighlight(running, chat('Last turn interrupted')), 'attention');
});

test('new attention takes priority over completion and stays quiet on repeated snapshots', () => {
  const running = chat('Codex running');
  const waiting = chat('Waiting for approval');
  assert.equal(taskHighlight(running, waiting), 'attention');
  assert.equal(taskHighlight(waiting, waiting), null);
  assert.equal(taskHighlight(undefined, waiting), null);
  assert.equal(taskHighlight(waiting, chat('Waiting for input')), 'attention');
  assert.equal(taskHighlight(waiting, running), null);
  assert.equal(taskHighlight(running, chat('Last turn completed', { githubError: 'Unavailable' })), 'attention');
  const draft = boardEntries({ todos: [{ id: 'todo', status: 'draft' }] })[0];
  const failed = boardEntries({ todos: [{ id: 'todo', status: 'draft', error: 'Could not send' }] })[0];
  assert.equal(taskHighlight(draft, failed), 'attention');
  assert.equal(taskHighlight(failed, failed), null);
});
