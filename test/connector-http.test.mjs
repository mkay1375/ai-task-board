import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { connectorResponseChunkCharacters, hostClient, openConnectorStore } from '../src/connector/bridge.mjs';
import { completeConnectorResponse, connectorHttpClient } from '../src/connector/http-client.mjs';
import { DatabaseSync } from 'node:sqlite';
import { openBoardStore } from '../src/storage/board-store.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'board-connector-http-'));
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const url = `http://127.0.0.1:${port}`;
  await writeFile(join(directory, 'instances.json'), JSON.stringify({ local: { name: 'Synthetic', enabled: false } }));
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('AI_BOARD_') || key === 'CODEX_HOME') delete env[key];
  Object.assign(env, { AI_BOARD_PORT: String(port), AI_BOARD_STATE: join(directory, 'board.sqlite'),
    AI_BOARD_CODEX_HOME: join(directory, 'synthetic-codex') });
  let child;
  let logs = '';
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    await exited;
  }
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
  const post = (path, body, origin = url, contentType = 'application/json') => fetch(url + path, { method: 'POST',
    headers: { 'Content-Type': contentType, Origin: origin }, body: JSON.stringify(body) });
  await start();
  return { directory, url, post, start, stop, env };
}

test('HTTP connector claims exactly once, completes results, and publishes configuration and notifications', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  const configuration = await (await fetch(f.url + '/api/connector/instances')).json();
  assert.equal(configuration.instances[0].name, 'Synthetic');
  assert.equal(configuration.instances[0].enabled, false);
  const responses = Array.from({ length: 6 }, (_, index) => f.post('/api/open-codex', { url: `codex://threads/synthetic-${index}` }));
  const claimed = [];
  const deadline = Date.now() + 5000;
  while (claimed.length < responses.length) {
    const batch = await Promise.all(Array.from({ length: 8 }, async () => {
      const response = await f.post('/api/connector/claim', {});
      assert.equal(response.status, 200);
      return (await response.json()).request;
    }));
    claimed.push(...batch.filter(Boolean));
    if (Date.now() > deadline) throw new Error('Queue did not receive the HTTP requests.');
    if (claimed.length < responses.length) await delay(5);
  }
  assert.equal(new Set(claimed.map(request => request.id)).size, 6);
  assert.equal((await (await f.post('/api/connector/claim', {})).json()).request, null);
  for (const request of claimed) {
    assert.equal(request.method, 'open');
    const response = await f.post('/api/connector/complete', { id: request.id, result: { value: { opened: request.args.url } } });
    assert.equal(response.status, 200);
  }
  const results = await Promise.all(responses.map(async response => (await response).json()));
  assert.deepEqual(results.map(result => result.opened).sort(), claimed.map(request => request.args.url).sort());
  // Retry acknowledgement is safe after the queue client has removed its row.
  assert.equal((await f.post('/api/connector/complete', { id: claimed[0].id, result: { value: null } })).status, 200);
  assert.deepEqual(await (await f.post('/api/connector/notify', {})).json(), { ok: true });
  assert.equal((await (await f.post('/api/connector/claim', {})).json()).request, null);
});

test('connector HTTP rejects malformed and cross-origin requests without consuming queue work', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  const queue = openConnectorStore(join(f.directory, 'connector'));
  t.after(() => queue.close());
  const id = randomUUID();
  queue.enqueue(id, 'open', { url: 'codex://threads/synthetic' }, Date.now() + 45000);
  for (const path of ['/api/connector/claim', '/api/connector/complete', '/api/connector/notify']) {
    assert.equal((await f.post(path, {}, 'https://example.com')).status, 403);
    assert.equal((await f.post(path, {}, f.url, 'text/plain')).status, 415);
  }
  for (const body of [null, [], { unexpected: true }]) {
    assert.equal((await f.post('/api/connector/claim', body)).status, 400);
    assert.equal((await f.post('/api/connector/notify', body)).status, 400);
  }
  for (const body of [null, {}, { id: 'invalid', result: { value: true } }, { id, result: {} },
    { id, result: { error: 1 } }, { id, result: { value: 1, error: 'both' } },
    { id, result: { unknown: true } }, { id, result: { value: true }, unexpected: true }]) {
    assert.equal((await f.post('/api/connector/complete', body)).status, 400);
  }
  const claimed = (await (await f.post('/api/connector/claim', {})).json()).request;
  assert.equal(claimed.id, id);
  const largeValue = 'x'.repeat(1024 * 1024);
  assert.equal((await f.post('/api/connector/complete', { id, result: { value: largeValue } })).status, 200);
  assert.deepEqual(queue.result(id), { value: largeValue });
  assert.equal((await f.post('/api/connector/complete', { id, result: { value: 'x'.repeat(32 * 1024 * 1024) } })).status, 413);
});

test('server restart discards pending and active dispatches and recovers interrupted Todos as uncertain', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  const queue = openConnectorStore(join(f.directory, 'connector'));
  const active = randomUUID();
  const expired = randomUUID();
  queue.enqueue(active, 'send', { taskId: 'synthetic-draft' }, Date.now() + 45000);
  queue.enqueue(expired, 'send', { taskId: 'expired-draft' }, Date.now() - 1);
  queue.close();
  assert.equal((await (await f.post('/api/connector/claim', {})).json()).request.id, active);
  await f.stop();
  const pending = randomUUID();
  const staleQueue = openConnectorStore(join(f.directory, 'connector'));
  staleQueue.enqueue(pending, 'send', { taskId: 'interrupted-draft' }, Date.now() + 45000);
  staleQueue.close();
  const store = openBoardStore(join(f.directory, 'board.sqlite'));
  const todo = { id: 'interrupted-draft', instanceId: 'local', title: 'Synthetic interrupted task',
    prompt: 'Synthetic prompt', cwd: '/workspace/demo-project', skills: [], status: 'sending' };
  store.transaction(() => store.replaceTodos(new Map(), new Map([[todo.id, todo]])));
  store.close();
  await f.start();
  assert.equal((await (await f.post('/api/connector/claim', {})).json()).request, null);
  const board = await (await fetch(f.url + '/api/board')).json();
  assert.equal(board.todos.find(saved => saved.id === todo.id).status, 'uncertain');
  const reopened = openConnectorStore(join(f.directory, 'connector'));
  assert.equal(reopened.claim(), null);
  assert.equal(reopened.result(active), null);
  reopened.close();
});

test('board HTTP snapshots preserve task notes and the first matching Todo note', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  await f.stop();
  // Use a synthetic mounted profile so background discovery waits on the fake
  // connector instead of launching Codex or reading a real profile.
  f.env.AI_BOARD_CODEX_PERSONAL_STORE = join(f.directory, 'synthetic-store');
  const store = openBoardStore(join(f.directory, 'board.sqlite'));
  const tasks = ['duplicates', 'empty', 'own', 'none', 'first-blank'].map(threadId => ({
    id: `personal-${threadId}`, threadId, instanceId: 'personal', updatedAt: Date.now() / 1000,
    ...(threadId === 'empty' ? { note: '' } : threadId === 'own' ? { note: 'Own note' } : {}),
  }));
  const todos = [
    { id: 'first', threadId: 'duplicates', note: 'First Todo note' },
    { id: 'second', threadId: 'duplicates', note: 'Later Todo note' },
    { id: 'empty-task', threadId: 'empty', note: 'Must not override an empty task note' },
    { id: 'own-task', threadId: 'own', note: 'Must not override a task note' },
    { id: 'blank-first', threadId: 'first-blank' },
    { id: 'blank-second', threadId: 'first-blank', note: 'Must not override the first blank Todo' },
  ].map(todo => ({ ...todo, instanceId: 'personal', status: 'sent' }));
  store.transaction(() => {
    store.replaceTasks(new Map(), new Map(tasks.map(task => [task.id, task])));
    store.replaceTodos(new Map(), new Map(todos.map(todo => [todo.id, todo])));
  });
  store.close();
  await f.start();
  const board = await (await fetch(f.url + '/api/board')).json();
  assert.deepEqual(Object.fromEntries(board.tasks.map(task => [task.id, task.note])), {
    'personal-duplicates': 'First Todo note', 'personal-empty': '', 'personal-own': 'Own note',
    'personal-none': '', 'personal-first-blank': '',
  });
});


test('bounded HTTP response chunks deliver histories above 32 MiB and preserve a split Unicode surrogate', { timeout: 30000 }, async t => {
  const f = await fixture(t);
  const directory = join(f.directory, 'connector');
  const request = connectorHttpClient(new URL(f.url).port);
  const response = hostClient(directory)('threads', { instanceId: 'local' });
  const queue = openConnectorStore(directory);
  t.after(() => queue.close());
  let claimed;
  for (let tries = 0; tries < 200; tries++) {
    claimed = (await request('claim', {})).request;
    if (claimed) break;
    await delay(5);
  }
  assert.ok(claimed);
  // The emoji's surrogate pair straddles the first JSON-text chunk boundary.
  const value = 'x'.repeat(connectorResponseChunkCharacters - 11) + '🌍' + 'ی'.repeat(17 * 1024 * 1024);
  assert.ok(Buffer.byteLength(JSON.stringify({ value })) > 32 * 1024 * 1024);
  await completeConnectorResponse(request, claimed.id, { value });
  assert.equal(await response, value);
  const database = new DatabaseSync(join(directory, 'connector.sqlite'), { readOnly: true });
  try {
    assert.equal(database.prepare('SELECT count(*) AS n FROM connector_response_parts').get().n, 0);
    assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally { database.close(); }
  // Completion acknowledgement retries remain harmless after caller cleanup.
  assert.deepEqual(await request('complete-part', { id: claimed.id, part: 0, data: 'ignored', final: true }), { ok: true });
});

test('chunk HTTP validation rejects malformed, conflicting and out-of-order parts without completing a request', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  const queue = openConnectorStore(join(f.directory, 'connector'));
  t.after(() => queue.close());
  const id = randomUUID();
  queue.enqueue(id, 'threads', {}, Date.now() + 45000);
  queue.claim();
  const valid = { id, part: 0, data: '{"value":', final: false };
  assert.equal((await f.post('/api/connector/complete-part', valid, 'https://example.com')).status, 403);
  for (const body of [null, {}, { ...valid, id: 'bad' }, { ...valid, part: -1 }, { ...valid, part: 0.5 },
    { ...valid, data: null }, { ...valid, final: 1 }, { ...valid, extra: true },
    { ...valid, data: 'x'.repeat(connectorResponseChunkCharacters + 1) }]) {
    assert.equal((await f.post('/api/connector/complete-part', body)).status, 400);
  }
  assert.equal((await f.post('/api/connector/complete-part', { ...valid, part: 1 })).status, 409);
  assert.equal((await f.post('/api/connector/complete-part', valid)).status, 200);
  assert.equal((await f.post('/api/connector/complete-part', valid)).status, 200);
  assert.equal((await f.post('/api/connector/complete-part', { ...valid, data: 'conflict' })).status, 409);
  assert.equal((await f.post('/api/connector/complete-part', { ...valid, part: 1, data: 'invalid}', final: true })).status, 400);
  assert.equal(queue.result(id), null);
  assert.equal((await f.post('/api/connector/complete-part', { ...valid, part: 1, data: '"ok"}', final: true })).status, 200);
  assert.deepEqual(queue.result(id), { value: 'ok' });
});
