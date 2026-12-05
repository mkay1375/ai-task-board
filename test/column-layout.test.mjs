import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBoard } from '../src/board/board.mjs';

test('shared layout persists across server restarts, emits updates, and preserves auto-resolve settings', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'board-column-layout-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const instances = { publicList: () => [], all: () => [] };
  const create = () => createBoard(join(directory, 'tasks.json'), 14, instances, async () => []);
  const board = await create();
  assert.equal(board.snapshot().columnLayout, null);
  let updates = 0;
  board.subscribe(() => updates++);
  await Promise.all([board.saveColumnLayout(['open', 'open']), board.saveColumnLayout([])]);
  assert.equal(updates, 2);
  assert.deepEqual(board.snapshot().columnLayout, { collapsedColumns: [], revision: 2 });
  await board.saveAutoResolve({ enabled: false, delaySeconds: 30 });
  const restored = await create();
  assert.deepEqual(restored.snapshot().columnLayout, { collapsedColumns: [], revision: 2 });
  assert.equal(restored.snapshot().autoResolve.enabled, false);
  assert.equal((await stat(join(directory, 'column-layout.json'))).mode & 0o777, 0o600);
  for (const invalid of [null, {}, 'open', ['invalid'], [1]]) assert.equal(await restored.saveColumnLayout(invalid), false);
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'column-layout.json'), 'utf8')), { collapsedColumns: [], revision: 2 });
  await restored.saveColumnLayout(['later']);
  assert.deepEqual((await create()).snapshot().columnLayout, { collapsedColumns: ['later'], revision: 3 });
  const snapshot = restored.snapshot();
  snapshot.columnLayout.collapsedColumns.push('open');
  assert.deepEqual(restored.snapshot().columnLayout.collapsedColumns, ['later']);
});


test('column width persists across restarts and legacy clients preserve it', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'board-column-width-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const create = () => createBoard(join(directory, 'tasks.json'), 14, { publicList: () => [], all: () => [] }, async () => []);
  const board = await create();
  assert.equal(await board.saveColumnLayout(['later'], 'limited'), true);
  const restored = await create();
  assert.equal(restored.snapshot().columnLayout.widthMode, 'limited');
  await restored.saveColumnLayout([]);
  assert.equal((await create()).snapshot().columnLayout.widthMode, 'limited');
  assert.equal(await restored.saveColumnLayout([], 'invalid'), false);
  await restored.saveColumnLayout([], 'full');
  assert.equal((await create()).snapshot().columnLayout.widthMode, 'full');
});
