import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import test from 'node:test';
import { hostClient } from '../src/connector/bridge.mjs';
import { startConnectorApi } from './helpers/connector-api.mjs';
import { loadInstances } from '../src/integrations/instances.mjs';
import { loadTodos } from '../src/board/todos.mjs';
import { codexControlSocket } from '../src/integrations/codex.mjs';

test('reads a Todo prompt on demand without adding prompts or skills to board snapshots', async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-todo-detail-'));
  try {
    const todos = await loadTodos(join(root, 'todos.json'), { get: () => ({ enabled: true }) }, () => {}, () => {});
    const id = await todos.create({ title: 'Review', prompt: 'Review this project.', cwd: root, instanceId: 'local', skills: ['/skill/SKILL.md'] });
    assert.equal(todos.get(id).prompt, 'Review this project.');
    assert.equal(todos.list()[0].prompt, undefined);
    assert.equal(todos.list()[0].skills, undefined);
    todos.get(id).skills.push('/other/SKILL.md');
    assert.deepEqual(todos.get(id).skills, ['/skill/SKILL.md']);
    assert.equal(todos.get('missing'), null);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('persists additional profiles and dispatches a Todo with a native skill input', async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-todo-'));
  const directory = join(root, 'connector');
  const settings = join(root, 'instances.json');
  const file = join(root, 'todos.json');
  const server = createServer();
  const websocketServer = new WebSocketServer({ server });
  const skill = join(root, 'SKILL.md');
  let helper;
  let connectorApi;
  try {
    const threadId = 'c23740a2-7241-4b04-99b0-e074555a000';
    websocketServer.on('connection', (connection, request) => {
      assert.equal(request.url, '/rpc');
      connection.on('message', async data => {
        const { id, method, params } = JSON.parse(data);
        if (!id) return;
        let result = {};
        if (method === 'model/list') {
          result = params.cursor ? { data: [{ model: 'hidden-model', hidden: true }], nextCursor: null }
            : { data: [{ model: 'fixture-model', displayName: 'Fixture model', hidden: false,
                supportedReasoningEfforts: [{ reasoningEffort: 'high', description: 'Thorough' }],
                defaultReasoningEffort: 'high' }], nextCursor: 'models-2' };
        }
        if (method === 'project/list') {
          if (params.cursor) {
            assert.equal(params.cursor, 'page-2');
            result = { data: [{ name: 'No local root', roots: [] }, {
              name: 'Another project', roots: [{ path: join(root, 'another') }]
            }], nextCursor: null };
          } else {
            result = { data: [{ name: 'Review project', roots: [{ path: root }] }], nextCursor: 'page-2' };
          }
        }
        if (method === 'skills/list') result = { data: [{ skills: [
          { name: 'review', path: skill, enabled: true },
          { name: 'disabled', path: skill + '.disabled', enabled: false }
        ] }] };
        if (method === 'thread/start') {
          assert.equal(params.cwd, root);
          assert.equal(params.model, 'fixture-model');
          result = { thread: { id: threadId } };
        }
        if (method === 'turn/start') {
          assert.equal(params.threadId, threadId);
          assert.equal(params.model, 'fixture-model');
          assert.equal(params.effort, 'high');
          assert.deepEqual(params.input, [
            { type: 'text', text: 'Review the fixture', text_elements: [] },
            { type: 'skill', name: 'review', path: skill }
          ]);
        }
        if (method === 'thread/unsubscribe') {
          assert.equal(params.threadId, threadId);
          await writeFile(join(root, 'released'), threadId);
          result = { status: 'unsubscribed' };
        }
        connection.send(JSON.stringify({ id, result }));
        if (method === 'turn/start') connection.send(JSON.stringify({
          method: 'turn/completed', params: { threadId }
        }));
      });
    });
    server.listen(join(root, 'desktop.sock'));
    await once(server, 'listening');
    const instances = await loadInstances(settings);
    const defaults = instances.publicList();
    const added = ['One', 'Two', 'Three'].map(name => ({ name, home: root, enabled: true, profile: root,
      socket: join(root, 'desktop.sock') }));
    assert.equal(await instances.save([...defaults, ...added]), true);
    const reloaded = await loadInstances(settings);
    assert.equal(reloaded.publicList().length, defaults.length + 3);
    const instance = reloaded.publicList().find(item => item.name === 'Three');
    assert.match(reloaded.link(instance.id, 'example'), /^ai-task-board:/);

    connectorApi = await startConnectorApi(directory, reloaded);
    helper = spawn(process.execPath, [new URL('../src/connector/host.mjs', import.meta.url).pathname, directory, String(connectorApi.port)], {
      env: { ...process.env, AI_BOARD_CODEX_BIN: '/must-not-launch-a-private-server' },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    const request = hostClient(directory);
    assert.deepEqual(await request('projects', { instanceId: instance.id }), [
      { name: 'Review project', path: root },
      { name: 'Another project', path: join(root, 'another') },
    ]);
    const catalog = await request('skills', { instanceId: instance.id, cwd: root });
    assert.deepEqual(catalog, [{ name: 'review', path: skill }]);
    assert.deepEqual(await request('models', { instanceId: instance.id }), [{
      model: 'fixture-model', displayName: 'Fixture model',
      supportedReasoningEfforts: [{ reasoningEffort: 'high', description: 'Thorough' }],
      defaultReasoningEffort: 'high',
    }]);

    assert.equal(codexControlSocket(root, null), null);
    const noSocket = reloaded.publicList().find(item => item.name === 'One');
    await reloaded.save(reloaded.publicList().map(item => item.id === noSocket.id ? { ...item, socket: null } : item));
    await assert.rejects(request('send', { instanceId: noSocket.id, taskId: 'missing-socket', cwd: root,
      title: 'Review', prompt: 'Do not dispatch privately', skills: [] }), /no shared App Server connection/);

    const drafts = await loadTodos(file, reloaded, request, () => {});
    const id = await drafts.create({ title: 'Review', prompt: 'Review the fixture', cwd: root,
      instanceId: instance.id, skills: [skill], model: 'fixture-model', reasoningEffort: 'high' });
    let notify;
    const sent = new Promise(resolve => { notify = resolve; });
    const todos = await loadTodos(file, reloaded, request, notify);
    assert.equal(todos.get(id).model, 'fixture-model');
    assert.equal(todos.get(id).reasoningEffort, 'high');
    assert.equal(todos.list()[0].status, 'draft');
    assert.deepEqual(await Promise.all([todos.send(id), todos.send(id)]), [true, false]);
    await sent;
    assert.equal(todos.list()[0].status, 'sent');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(await readFile(join(root, 'released'), 'utf8'), todos.list()[0].threadId);
    assert.equal((await loadTodos(file, reloaded, request, () => {})).list()[0].threadId, todos.list()[0].threadId);
    assert.equal(await reloaded.save(defaults), true);
    assert.equal((await loadInstances(settings)).get(instance.id), undefined);
  } finally {
    if (helper && helper.exitCode === null && helper.signalCode === null) {
      helper.kill();
      await once(helper, 'close');
    }
    await connectorApi?.close();
    for (const connection of websocketServer.clients) connection.terminate();
    await new Promise(resolve => websocketServer.close(resolve));
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});


test('discovers the shared control socket for the selected Codex home', async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-socket-'));
  try {
    assert.equal(codexControlSocket(root, null), null);
    await mkdir(join(root, 'app-server-control'));
    const socket = join(root, 'app-server-control', 'app-server-control.sock');
    await writeFile(socket, '');
    assert.equal(codexControlSocket(root, null), socket);
    assert.equal(codexControlSocket(root, '/custom/desktop.sock'), '/custom/desktop.sock');
    assert.equal(codexControlSocket(join(root, 'other-profile'), null), null);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('renames saved Todos, persists the title, and dispatches it without changing the prompt', async t => {
  const root = await mkdtemp(join(tmpdir(), 'board-todo-rename-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'todos.json');
  const instances = { get: () => ({ enabled: true }) };
  const sent = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const host = async (operation, todo) => {
    assert.equal(operation, 'send');
    sent.resolve(todo);
    await finish.promise;
    return { threadId: 'renamed-chat' };
  };
  const todos = await loadTodos(file, instances, host, () => {});
  const id = await todos.create({ title: 'Original', prompt: 'Keep this prompt', cwd: root, instanceId: 'test', skills: [] });
  assert.equal(await todos.rename(id, '  Renamed task  '), true);
  for (const title of ['', '   ', null, 'x'.repeat(241)]) assert.equal(await todos.rename(id, title), false);
  assert.equal(await todos.rename('missing', 'Title'), false);
  const dispatched = Promise.withResolvers();
  const restarted = await loadTodos(file, instances, host, () => dispatched.resolve());
  assert.equal(restarted.get(id).title, 'Renamed task');
  assert.equal(restarted.get(id).prompt, 'Keep this prompt');
  await restarted.send(id);
  try {
    const request = await sent.promise;
    assert.equal(request.title, 'Renamed task');
    assert.equal(request.prompt, 'Keep this prompt');
    assert.equal(await restarted.rename(id, 'During dispatch'), false);
  } finally { finish.resolve(); await dispatched.promise; }
  assert.equal(restarted.get(id).title, 'Renamed task');
});

test('Todo notes persist and remain private during dispatch, including concurrent edits', async t => {
  const root = await mkdtemp(join(tmpdir(), 'board-notes-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'todos.json');
  const instances = { get: () => ({ enabled: true }) };
  const sent = Promise.withResolvers();
  let payload;
  const todos = await loadTodos(file, instances, async (_, value) => { payload = value; return sent.promise; }, () => {});
  const id = await todos.create({ title: 'Review', prompt: 'Review the code.', cwd: root, instanceId: 'local', skills: [] });
  assert.equal(await todos.setNote(id, 'A reminder'), true);
  const restored = await loadTodos(file, instances, () => {}, () => {});
  assert.equal(restored.list()[0].note, 'A reminder');
  assert.equal(await todos.setNote(id, 'x'.repeat(4001)), false);
  assert.equal(await todos.send(id), true);
  assert.equal(payload.note, undefined);
  await todos.setNote(id, 'Updated during dispatch');
  sent.resolve({ threadId: 'demo-chat' });
  for (let i = 0; i < 50 && todos.get(id).status === 'sending'; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(todos.get(id).note, 'Updated during dispatch');
  assert.equal(todos.get(id).status, 'sent');
});
