import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import test from 'node:test';
import { hostClient } from '../bridge.mjs';
import { loadInstances } from '../instances.mjs';
import { loadTodos } from '../todos.mjs';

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
  const executable = join(root, 'mock-codex');
  const skill = join(root, 'SKILL.md');
  let helper;
  try {
    await writeFile(executable, `#!${process.execPath}
const readline = require('node:readline');
const assert = require('node:assert/strict');
const path = ${JSON.stringify(skill)};
const threadId = 'c23740a2-7241-4b04-99b0-e074555a000';
const requests = readline.createInterface({ input: process.stdin });
requests.on('line', line => {
  const { id, method, params } = JSON.parse(line);
  if (!id) return;
  let result = {};
  if (method === 'project/list') {
    if (params.cursor) {
      assert.equal(params.cursor, 'page-2');
      result = { data: [{ name: 'No local root', roots: [] }, {
        name: 'Another project', roots: [{ path: ${JSON.stringify(join(root, 'another'))} }]
      }], nextCursor: null };
    } else {
      result = { data: [{ name: 'Review project', roots: [{ path: ${JSON.stringify(root)} }] }], nextCursor: 'page-2' };
    }
  }
  if (method === 'skills/list') result = { data: [{ skills: [
    { name: 'review', path, enabled: true },
    { name: 'disabled', path: path + '.disabled', enabled: false }
  ] }] };
  if (method === 'thread/start') {
    assert.equal(params.cwd, ${JSON.stringify(root)});
    result = { thread: { id: threadId } };
  }
  if (method === 'turn/start') {
    assert.equal(params.threadId, threadId);
    assert.deepEqual(params.input, [
      { type: 'text', text: 'Review the fixture', text_elements: [] },
      { type: 'skill', name: 'review', path }
    ]);
  }
  if (method === 'thread/unsubscribe') {
    assert.equal(params.threadId, threadId);
    require('node:fs').writeFileSync(${JSON.stringify(join(root, 'released'))}, threadId);
    result = { status: 'unsubscribed' };
  }
  console.log(JSON.stringify({ id, result }));
  if (method === 'turn/start') console.log(JSON.stringify({
    method: 'turn/completed', params: { threadId }
  }));
});
`, { mode: 0o700 });
    const instances = await loadInstances(settings);
    const defaults = instances.publicList();
    const added = ['One', 'Two', 'Three'].map(name => ({ name, home: root, enabled: true, profile: root }));
    assert.equal(await instances.save([...defaults, ...added]), true);
    const reloaded = await loadInstances(settings);
    assert.equal(reloaded.publicList().length, defaults.length + 3);
    const instance = reloaded.publicList().find(item => item.name === 'Three');
    assert.match(reloaded.link(instance.id, 'example'), /^ai-task-board:/);

    helper = spawn(process.execPath, [new URL('../host.mjs', import.meta.url).pathname, directory], {
      env: { ...process.env, AI_BOARD_CODEX_BIN: executable },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    const request = hostClient(directory);
    assert.deepEqual(await request('projects', { instanceId: instance.id }), [
      { name: 'Review project', path: root },
      { name: 'Another project', path: join(root, 'another') },
    ]);
    const catalog = await request('skills', { instanceId: instance.id, cwd: root });
    assert.deepEqual(catalog, [{ name: 'review', path: skill }]);

    const drafts = await loadTodos(file, reloaded, request, () => {});
    const id = await drafts.create({ title: 'Review', prompt: 'Review the fixture', cwd: root,
      instanceId: instance.id, skills: [skill] });
    let notify;
    const sent = new Promise(resolve => { notify = resolve; });
    const todos = await loadTodos(file, reloaded, request, notify);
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
    await rm(root, { recursive: true, force: true });
  }
});
