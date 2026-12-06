import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBoard } from '../src/board/board.mjs';

test('pending titles follow source metadata, persist, and yield to board-specific names', async t => {
  const root = await mkdtemp(join(tmpdir(), 'board-task-titles-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const instance = { id: 'demo', name: 'Demo Codex', enabled: true, viaHost: true };
  const instances = { all: () => [instance], publicList: () => [instance], get: () => instance, link: () => null };
  const now = Math.floor(Date.now() / 1000);
  const threads = [
    { id: 'missing' }, { id: 'blank', name: '  ', preview: '\n' },
    { id: 'named', name: '  Named task  ', preview: 'A preview' },
    { id: 'preview', name: ' ', preview: '  First request  ' },
    { id: 'literal', name: 'Untitled Codex chat' },
  ].map(thread => ({ ...thread, cwd: '/workspace/demo-project', createdAt: now, updatedAt: now }));
  const host = async () => threads.map(thread => ({ thread, activity: {}, attachments: [], messages: [] }));
  const file = join(root, 'tasks.json');
  const board = await createBoard(file, 14, instances, host);
  const task = (id, current = board) => current.snapshot().tasks.find(task => task.id === `demo-${id}`);
  await board.refreshLocal();
  assert.equal(task('missing').titlePending, true);
  assert.equal(task('blank').titlePending, true);
  assert.equal(task('named').titlePending, false);
  assert.equal(task('named').title, 'Named task');
  assert.equal(task('preview').titlePending, false);
  assert.equal(task('preview').title, 'First request');
  assert.equal(task('literal').titlePending, false);
  assert.equal(task('literal').title, 'Untitled Codex chat');
  const restored = await createBoard(file, 14, instances, host);
  assert.equal(task('missing', restored).titlePending, true);
  await board.rename('demo-blank', 'My task');
  assert.equal(task('blank').titlePending, false);
  assert.equal(task('blank').title, 'My task');
  threads[0].preview = 'A request arrived';
  await board.refreshLocal();
  assert.equal(task('missing').titlePending, false, 'local sync merges the pending flag as well as the title');
  assert.equal(task('missing').title, 'A request arrived');
  assert.equal(task('blank').titlePending, false, 'sync cannot hide a board-specific title');
  assert.equal(task('blank').title, 'My task');
  threads[0].name = 'Generated title';
  await board.refreshLocal();
  assert.equal(task('missing').title, 'Generated title');
  const renamed = await createBoard(file, 14, instances, host);
  assert.equal(task('blank', renamed).titlePending, false);
  assert.equal(task('blank', renamed).title, 'My task');
});
