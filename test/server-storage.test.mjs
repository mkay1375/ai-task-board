import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const project = fileURLToPath(new URL('../', import.meta.url));
test('server migrates legacy state and persists preferences and settings through HTTP and restart', { timeout: 20000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'board-http-storage-'));
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const url = `http://127.0.0.1:${port}`;
  const legacyInstances = JSON.stringify({ local: { name: 'Synthetic', enabled: false } });
  await writeFile(join(directory, 'instances.json'), legacyInstances);
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('AI_BOARD_') || key === 'CODEX_HOME') delete env[key];
  Object.assign(env, { AI_BOARD_PORT: String(port), AI_BOARD_STATE: join(directory, 'custom.sqlite3'),
    AI_BOARD_CODEX_HOME: join(directory, 'synthetic-codex') });
  let child;
  let logs = '';
  const stop = async () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    await exited;
  };
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  async function start() {
    child = spawn(process.execPath, ['src/server.mjs'], { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'] });
    logs = '';
    child.stdout.on('data', data => { logs += data; });
    child.stderr.on('data', data => { logs += data; });
    const deadline = Date.now() + 5000;
    while (!logs.includes('AI Task Board is running')) {
      if (child.exitCode !== null || Date.now() > deadline) throw new Error(`Startup failed: ${logs}`);
      await delay(10);
    }
  }
  const post = (path, body, origin = url) => fetch(url + path, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
  await start();
  assert.deepEqual(await (await fetch(url + '/api/preferences')).json(), {});
  assert.equal((await post('/api/preferences', { changes: { 'ai-board-theme': 'dark' } }, 'https://example.com')).status, 403);
  assert.equal((await post('/api/preferences', { changes: { unknown: 'value' } })).status, 400);
  assert.equal((await post('/api/preferences', { legacy: { 'ai-board-theme': 'light', 'ai-board-sort': 'updated' } })).status, 200);
  assert.equal((await post('/api/preferences', { changes: { 'ai-board-theme': 'dark' } })).status, 200);
  assert.equal((await post('/api/column-layout', { collapsedColumns: ['resolved'], widthMode: 'limited' })).status, 200);
  assert.equal((await post('/api/settings', { autoResolve: { enabled: false, delaySeconds: 30 } })).status, 200);
  await stop();
  await start();
  const prefs = await (await fetch(url + '/api/preferences')).json();
  assert.equal(prefs['ai-board-theme'], 'dark');
  const state = await (await fetch(url + '/api/board')).json();
  assert.equal(state.columnLayout.widthMode, 'limited');
  assert.deepEqual(state.columnLayout.collapsedColumns, ['resolved']);
  assert.equal(state.autoResolve.enabled, false);
  assert.equal(state.instances[0].enabled, false);
  assert.equal((await post('/api/preferences', { changes: { 'ai-board-theme': null } })).status, 200);
  await post('/api/preferences', { legacy: { 'ai-board-theme': 'light' } });
  assert.equal((await (await fetch(url + '/api/preferences')).json())['ai-board-theme'], undefined);
  assert.ok((await readdir(directory)).includes('custom.sqlite3'));
  assert.ok(!(await readdir(directory)).includes('settings.json'));
  assert.ok(!(await readdir(directory)).includes('column-layout.json'));
  assert.equal((await fetch(url + '/preferences.js')).status, 200);
  await stop();
});
