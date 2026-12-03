import assert from 'node:assert/strict';
import test from 'node:test';
import { openChat, openTerminal } from '../src/connector/desktop-link.mjs';
import { loadInstances } from '../src/integrations/instances.mjs';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('Terminal opens the exact worktree directory as an argument without shell evaluation', async t => {
  const root = await mkdtemp(join(tmpdir(), 'board-terminal-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'worktrees', 'My Project + تحقیق #? & $(touch nope) `pwd`');
  await mkdir(cwd, { recursive: true });
  const instances = { get: id => ({ enabled: id === 'enabled' }) };
  const calls = [];
  assert.deepEqual(await openTerminal(instances, { instanceId: 'enabled', cwd }, async (...args) => calls.push(args)),
    { requested: true });
  assert.deepEqual(calls, [['/usr/bin/open', ['-b', 'com.apple.Terminal', cwd], { timeout: 5000 }]]);
  await assert.rejects(openTerminal(instances, { instanceId: 'disabled', cwd }, assert.fail), /Enable this Codex instance/);
  const file = join(root, 'file');
  await writeFile(file, '');
  for (const invalid of ['', undefined, 'relative/path', '/tmp/invalid\0path', join(root, 'deleted-worktree'), file]) {
    await assert.rejects(openTerminal(instances, { instanceId: 'enabled', cwd: invalid }, assert.fail), /no longer exists/);
  }
  await assert.rejects(openTerminal(instances, { instanceId: 'enabled', cwd }, async () => { throw new Error('failed'); }),
    /macOS could not open Terminal/);
});

test('opening a running chat only launches its desktop link', async () => {
  const url = 'ai-task-board://business/threads/c23740a2-7241-4b04-99b0-e074555a0000';
  const instances = {
    get: id => id === 'business' ? { enabled: true } : null,
    link: () => url,
  };
  const calls = [];
  assert.deepEqual(await openChat(instances, url, async (...args) => calls.push(args)), { requested: true });
  assert.deepEqual(calls, [['/usr/bin/open', [url], { timeout: 5000 }]]);
  await assert.rejects(openChat(instances, `${url}?interrupt=true`, () => assert.fail('Invalid link launched')),
    /no available Codex desktop link/);
});

test('project links preserve instance and encoded folders and reject unsupported launch parameters', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'board-project-links-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const customId = 'c23740a2-7241-4b04-99b0-e074555a0000';
  const file = join(dir, 'instances.json');
  await writeFile(file, JSON.stringify({
    [customId]: { custom: true, name: 'Custom', enabled: true, home: '/tmp/codex', profile: '/tmp/profile' },
    disabled: { custom: true, name: 'Disabled', enabled: false, home: '/tmp/disabled', profile: '/tmp/profile' },
    headless: { custom: true, name: 'Headless', enabled: true, home: '/tmp/headless' },
  }));
  const instances = await loadInstances(file);
  const folder = '/Users/example/My Project + تحقیق/#?&';
  const urls = [
    instances.projectLink(customId, folder),
    instances.projectLink(instances.legacyId, folder),
  ];
  for (const url of urls) {
    assert.equal(new URL(url).searchParams.get('path'), folder);
    const calls = [];
    await openChat(instances, url, async (...args) => calls.push(args));
    assert.deepEqual(calls, [['/usr/bin/open', [url], { timeout: 5000 }]]);
    for (const bad of [`${url}&prompt=run`, `${url}#ignored`, url.replace('new?', 'new/?')]) {
      await assert.rejects(openChat(instances, bad, assert.fail), /no available Codex desktop link/);
    }
  }
  assert.ok(urls[0].startsWith(`ai-task-board://${customId}/new?path=`));
  for (const id of ['disabled', 'headless', 'missing']) assert.equal(instances.projectLink(id, folder), null);
  for (const path of ['', 'relative/path', '/tmp/invalid\0path', undefined]) {
    assert.equal(instances.projectLink(customId, path), null);
  }
});
