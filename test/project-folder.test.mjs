import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { mainProjectFolder } from '../src/integrations/project-folder.mjs';
import { createBoard } from '../src/board/board.mjs';

const exec = promisify(execFile);

test('resolves the main checkout from linked worktrees and nested folders', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'board-project-folder-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const main = join(root, 'Main project ü');
  const linked = join(root, 'Worktree ü');
  await exec('git', ['init', main]);
  await exec('git', ['-C', main, '-c', 'user.name=Demo', '-c', 'user.email=demo@users.noreply.github.com',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'Initial fixture']);
  await exec('git', ['-C', main, 'worktree', 'add', '--detach', linked]);
  assert.equal(await mainProjectFolder(main), main);
  assert.equal(await mainProjectFolder(linked), main);
  assert.equal(await mainProjectFolder(join(main, '.git')), main);
  assert.equal(await mainProjectFolder(root), null);
  assert.equal(await mainProjectFolder(join(root, 'missing')), null);
  assert.equal(await mainProjectFolder(undefined), null);
});

test('host-supplied main folder persists without changing the chat working folder', async t => {
  const root = await mkdtemp(join(tmpdir(), 'board-project-host-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const instance = { id: 'demo', name: 'Demo', enabled: true, viaHost: true };
  const instances = { all: () => [instance], publicList: () => [instance], get: () => instance, link: () => null };
  const host = async () => [{
    thread: { id: 'linked', cwd: '/workspace/worktrees/feature', mainProjectFolder: '/workspace/demo-project',
      createdAt: Date.now() / 1000, updatedAt: Date.now() / 1000 },
    activity: {}, attachments: [], messages: [],
  }];
  const file = join(root, 'tasks.json');
  const board = await createBoard(file, 14, instances, host);
  await board.refreshLocal();
  const task = board.snapshot().tasks[0];
  assert.equal(task.mainProjectFolder, '/workspace/demo-project');
  assert.equal(task.projectFolder, '/workspace/worktrees/feature');
  assert.equal(task.project, 'demo-project');
  const restored = await createBoard(file, 14, instances, host);
  assert.equal(restored.snapshot().tasks[0].mainProjectFolder, '/workspace/demo-project');
});
