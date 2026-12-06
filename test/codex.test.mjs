import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { WebSocketServer } from 'ws';
import { connectCodex, openThreadStore } from '../src/integrations/codex.mjs';

test('shares the daemon socket, handles RPC errors and notifications, and rejects pending work on disconnect', async t => {
  // macOS limits Unix socket paths to 104 bytes; its per-user tmpdir is too long.
  const root = await mkdtemp('/tmp/board-rpc-');
  await mkdir(join(root, 'app-server-control'));
  const server = createServer();
  const daemon = new WebSocketServer({ server });
  t.after(async () => {
    for (const connection of daemon.clients) connection.terminate();
    await new Promise(resolve => daemon.close(resolve));
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  daemon.on('connection', (connection, request) => {
    assert.equal(request.url, '/rpc');
    connection.on('message', data => {
      const { id, method, params } = JSON.parse(data);
      if (method === 'initialize') {
        assert.equal(params.capabilities.experimentalApi, true);
        connection.send(JSON.stringify({ id, result: {} }));
      }
      if (method === 'model/list') connection.send(JSON.stringify({ id, result: { data: ['shared-model'] } }));
      if (method === 'test/error') connection.send(JSON.stringify({ id, error: { code: -32001, message: 'Fixture error' } }));
      if (method === 'test/disconnect') connection.terminate();
    });
  });
  server.listen(join(root, 'app-server-control', 'app-server-control.sock'));
  await once(server, 'listening');
  const client = await connectCodex(root, null, true);
  t.after(() => client.close());
  assert.deepEqual(await client.call('model/list', {}), { data: ['shared-model'] });
  await assert.rejects(client.call('test/error', {}), { code: -32001, message: 'Fixture error' });

  const notifications = [];
  client.onNotification(message => notifications.push(message));
  const connection = [...daemon.clients][0];
  const notification = { method: 'turn/completed', params: { threadId: 'fixture' } };
  const reply = once(connection, 'message');
  connection.send(JSON.stringify(notification));
  connection.send(JSON.stringify({ id: 'approval', method: 'item/commandExecution/requestApproval', params: {} }));
  assert.deepEqual(JSON.parse((await reply)[0]), {
    id: 'approval', error: { code: -32601, message: 'Interactive requests must be handled in Codex.' },
  });
  await assert.rejects(client.call('test/disconnect', {}), /disconnected/);
  assert.deepEqual(notifications, [notification, null]);
  await assert.rejects(client.call('model/list', {}), /disconnected/);
});

test('reports an unavailable explicit shared socket without starting a private server', async () => {
  await assert.rejects(connectCodex('/unused', '/tmp/ai-board-nonexistent-daemon.sock'), /Could not connect to the shared Codex App Server/);
});

test('keeps stdio discovery working for a profile without a shared socket', async t => {
  const root = await mkdtemp(join(tmpdir(), 'board-stdio-'));
  const executable = join(root, 'mock-codex');
  const previous = process.env.AI_BOARD_CODEX_BIN;
  t.after(async () => {
    if (previous === undefined) delete process.env.AI_BOARD_CODEX_BIN;
    else process.env.AI_BOARD_CODEX_BIN = previous;
    await rm(root, { recursive: true, force: true });
  });
  await writeFile(executable, `#!${process.execPath}
const assert = require('node:assert/strict');
assert.deepEqual(process.argv.slice(2), ['app-server', '--stdio']);
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line);
  if (id) console.log(JSON.stringify({ id, result: method === 'model/list' ? { home: process.env.CODEX_HOME } : {} }));
});
`, { mode: 0o700 });
  process.env.AI_BOARD_CODEX_BIN = executable;
  const client = await connectCodex(root, null);
  try { assert.deepEqual(await client.call('model/list', {}), { home: root }); }
  finally { await client.close(); }
});


test('counts user messages across all App Server turn pages', async t => {
  const root = await mkdtemp(join(tmpdir(), 'board-turn-pages-'));
  const executable = join(root, 'mock-codex');
  const previous = process.env.AI_BOARD_CODEX_BIN;
  t.after(async () => {
    if (previous === undefined) delete process.env.AI_BOARD_CODEX_BIN;
    else process.env.AI_BOARD_CODEX_BIN = previous;
    await rm(root, { recursive: true, force: true });
  });
  await writeFile(executable, `#!${process.execPath}
const user = { type: 'userMessage', content: [{ type: 'text', text: 'Follow up' }] };
const latest = { id: 'latest', status: 'completed', startedAt: 100, completedAt: 101,
  items: [user, { type: 'agentMessage', phase: 'final_answer', text: 'Done.' }] };
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  if (!id) return;
  let result = {};
  if (method === 'thread/turns/list') {
    result = params.limit === 1 ? { data: [latest] } : params.cursor === 'older'
      ? { data: [{ turn: { items: [user, user, user] } }], nextCursor: null }
      : { data: [latest], nextCursor: 'older' };
  }
  console.log(JSON.stringify({ id, result }));
});
`, { mode: 0o700 });
  process.env.AI_BOARD_CODEX_BIN = executable;
  const store = await openThreadStore({ home: root });
  try {
    const activity = await store.activity({ id: 'chat' });
    assert.equal(activity.status, 'Last turn completed');
    assert.equal(activity.userMessageCount, 4);
    assert.deepEqual(activity.turn, { id: 'latest', startedAt: 100000, completedAt: 101000 });
  } finally {
    await store.close();
  }
});

test('reads active App Server turn timing and preserves running status when timing is unavailable', async t => {
  const root = await mkdtemp(join(tmpdir(), 'board-active-turn-'));
  const executable = join(root, 'mock-codex');
  const previous = process.env.AI_BOARD_CODEX_BIN;
  t.after(async () => {
    if (previous === undefined) delete process.env.AI_BOARD_CODEX_BIN;
    else process.env.AI_BOARD_CODEX_BIN = previous;
    await rm(root, { recursive: true, force: true });
  });
  await writeFile(executable, `#!${process.execPath}
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  if (!id) return;
  if (method === 'thread/turns/list' && params.threadId === 'error') {
    console.log(JSON.stringify({ id, error: { code: -32601, message: 'Unavailable' } }));
    return;
  }
  const turn = { id: 'current', status: params?.threadId === 'stale' ? 'completed' : 'inProgress', startedAt: 100 };
  console.log(JSON.stringify({ id, result: method === 'thread/turns/list' ? { data: [{ turn }] } : {} }));
});
`, { mode: 0o700 });
  process.env.AI_BOARD_CODEX_BIN = executable;
  const store = await openThreadStore({ home: root });
  try {
    const active = id => ({ id, status: { type: 'active' } });
    assert.deepEqual((await store.activity(active('chat'))).turn, { id: 'current', startedAt: 100000 });
    for (const id of ['error', 'stale']) {
      const activity = await store.activity(active(id));
      assert.equal(activity.status, 'Codex running');
      assert.equal(activity.turn, undefined);
    }
    const waiting = await store.activity({ id: 'chat', status: { type: 'active', activeFlags: ['waitingOnUserInput'] } });
    assert.equal(waiting.status, 'Waiting for input');
    assert.equal(waiting.turn, undefined);
  } finally {
    await store.close();
  }
});
