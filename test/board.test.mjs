import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readTasks } from './helpers/board-storage.mjs';
import { loadInstances } from '../src/integrations/instances.mjs';
import { createBoard } from '../src/board/board.mjs';
import { boardEntries } from '../public/board-model.js';
import { parsePullUrl } from '../src/integrations/github.mjs';

test('discovers chats and controls automatic resolution for closed and merged PRs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'task-board-test-'));
  const bin = join(root, 'bin');
  const flag = join(root, 'merged');
  const store = join(root, 'state', 'tasks.json');
  const previous = process.env.PATH;
  const previousHome = process.env.AI_BOARD_CODEX_HOME;
  const repo = 'https://github.com/acme/widget';
  await mkdir(bin);
  try {
    await writeFile(join(bin, 'codex'), `#!/usr/bin/env node
const { createInterface } = require('node:readline');
const now = ${Math.floor(Date.now() / 1000)};
const common = { cwd: '/widget', updatedAt: now, createdAt: now - 60, status: { type: 'notLoaded' } };
const data = [
  { ...common, id: 'attachment', gitInfo: { originUrl: '${repo}', branch: 'main' } },
  { ...common, id: 'branch', gitInfo: { originUrl: '${repo}', branch: 'feat/board' } },
  { ...common, id: 'chat', gitInfo: { originUrl: '${repo}', branch: 'main' } },
  { ...common, id: 'ambiguous', gitInfo: { originUrl: '${repo}', branch: 'main' } },
  { ...common, id: 'untied' },
  { ...common, id: 'attached', attachedThreadParentId: 'untied' },
];
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  if (!id) return;
  let result = {};
  if (method === 'thread/list') result = { data };
  if (method === 'thread/attachment/list') result = {
    data: params.threadId === 'attachment' ? [{ payload: { url: '${repo}/pull/3' } }] : [],
  };
  if (method === 'thread/turns/list') {
    const links = { chat: '${repo}/pull/5', ambiguous: '${repo}/pull/6 ${repo}/pull/7' };
    result = { data: [{ status: 'completed', items: [
      { type: 'agentMessage', phase: 'final_answer', text: links[params.threadId] || '' },
    ] }] };
  }
  console.log(JSON.stringify({ id, result }));
});
`, { mode: 0o700 });
    await writeFile(join(bin, 'gh'), `#!/usr/bin/env node
const { existsSync } = require('node:fs');
const path = process.argv[7];
const now = new Date().toISOString();
let result;
if (path === 'repos/acme/widget') result = { default_branch: 'main' };
if (path.startsWith('repos/acme/widget/pulls?')) result = [[
  { number: 4, state: 'open', head: { ref: 'feat/board', repo: { full_name: 'acme/widget' } } },
]];
if (path.endsWith('/pulls/3')) result = existsSync(${JSON.stringify(flag)})
  ? { state: 'closed', merged_at: now, closed_at: now } : { state: 'open', merged_at: null };
if (path.endsWith('/pulls/4')) result = { state: 'closed', closed_at: now, merged_at: null };
if (path.endsWith('/pulls/5')) result = { state: 'open' };
if (path.endsWith('/pulls/6')) result = { state: 'closed', closed_at: now, merged_at: now };
if (!result) process.exit(1);
console.log(JSON.stringify(result));
`, { mode: 0o700 });
    process.env.PATH = `${bin}:${previous}`;
    process.env.AI_BOARD_CODEX_HOME = root;
    await mkdir(join(root, 'state'));
    const settings = join(root, 'state', 'instances.json');
    const instances = await loadInstances(settings);
    const board = await createBoard(store, 14, instances);
    await board.refresh();
    const card = (id, current = board) => current.snapshot().tasks.find(task => task.id === `local-${id}`);
    assert.deepEqual(board.snapshot().sources, { codex: null, github: null });
    assert.equal(card('attached').attachedParentId, 'local-untied');
    assert.equal(card('attachment').pullState, 'open');
    assert.equal(card('attachment').repositoryUrl, repo);
    assert.equal(card('branch').pullState, 'closed');
    assert.equal(card('branch').linkSource, 'branch');
    assert.equal(card('chat').pull, null);
    assert.equal(card('chat').pullSuggestions[0].number, 5);
    assert.equal(card('ambiguous').pull, null);
    assert.equal(card('ambiguous').match, null);
    assert.equal(card('ambiguous').pullSuggestions.length, 2);
    await writeFile(flag, '');
    await board.refresh();
    assert.equal(card('attachment').pullState, 'merged');
    assert.equal(card('branch').pullState, 'closed');
    await board.link('local-untied', parsePullUrl(`${repo}/pull/6`));
    assert.equal(card('attachment').autoResolve.reason, 'merge');
    assert.equal(card('branch').autoResolve.reason, 'close');
    assert.equal(card('branch').autoResolve.state, 'pending');
    await board.saveAutoResolve({ ...board.snapshot().autoResolve, resolvePulls: false });
    assert.equal(card('attachment').autoResolve.state, 'cancelled');
    assert.equal(card('branch').autoResolve.state, 'cancelled');
    await board.refresh();
    assert.equal(boardEntries(board.snapshot()).find(entry => entry.task.id === 'local-attachment').lane, 'open');
    await board.link('local-untied', parsePullUrl(`${repo}/pull/6`));
    assert.notEqual(card('untied').autoResolve?.state, 'pending');
    await instances.save([{ id: 'local', name: 'Test instance', enabled: false }]);
    const persisted = await loadInstances(settings);
    assert.deepEqual(persisted.publicList(), [{ id: 'local', name: 'Test instance', enabled: false, home: root,
      profile: undefined, socket: undefined, custom: false }]);
    assert.equal(board.snapshot().tasks.length, 0);
    await persisted.save([{ id: 'local', name: 'Test instance', enabled: true }]);
    const restarted = await createBoard(store, 14, persisted);
    await restarted.markDone('local-branch', true);
    await restarted.refresh();
    assert.equal(card('branch', restarted).manualDone, true);
    const reloaded = await createBoard(store, 14, persisted);
    assert.equal(card('branch', reloaded).manualDone, true);
    await reloaded.markDone('local-branch', false);
    assert.equal(card('branch', reloaded).manualDone, false);
    assert.equal(card('chat', restarted).openUrl, 'codex://threads/chat');
    assert.equal(card('untied', restarted).pullState, 'merged');
    assert.equal(card('untied', restarted).linkSource, 'manual');
    assert.equal(card('chat', restarted).pull, null);
    assert.equal(card('chat', restarted).pullSuggestions[0].url, `${repo}/pull/5`);
    await restarted.link('local-chat', parsePullUrl(`${repo}/pull/5`));
    assert.equal(card('chat', restarted).linkSource, 'manual');
  } finally {
    process.env.PATH = previous;
    if (previousHome === undefined) delete process.env.AI_BOARD_CODEX_HOME;
    else process.env.AI_BOARD_CODEX_HOME = previousHome;
    await rm(root, { recursive: true, force: true });
  }
});

test('migrates text-derived ownership without losing manual decisions or hidden tasks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-pr-migration-'));
  const store = join(root, 'tasks.json');
  const pull = parsePullUrl('https://github.com/acme/widget/pull/5');
  const now = Math.floor(Date.now() / 1000);
  const common = { instanceId: 'demo', updatedAt: now, createdAt: now - 60, pull,
    pullState: 'merged', mergedAt: new Date().toISOString(), pullTitle: 'Example change',
    codexStatus: 'Last turn completed' };
  const saved = [
    { ...common, id: 'legacy', threadId: 'legacy', linkSource: 'chat',
      autoResolve: { reason: 'merge', state: 'resolved', turnId: 'merge:old' } },
    { ...common, id: 'manual-done', threadId: 'manual-done', linkSource: 'chat', manualDone: true },
    { ...common, id: 'hidden', threadId: 'hidden', linkSource: 'chat', updatedAt: 1,
      autoResolve: { reason: 'close', state: 'pending', turnId: 'close:old' } },
    ...['manual', 'attachment', 'branch', 'creation'].map(source => ({ ...common,
      id: source, threadId: source, linkSource: source })),
  ];
  const instances = { legacyId: 'demo', all: () => [{ id: 'demo', enabled: true }],
    get: () => ({ enabled: true }), publicList: () => [], link: () => null };
  try {
    await writeFile(store, JSON.stringify(saved));
    const board = await createBoard(store, 14, instances);
    const card = id => board.snapshot().tasks.find(t => t.id === `demo-${id}`);
    assert.equal(card('legacy').pull, null);
    assert.equal(card('legacy').pullState, null);
    assert.equal(card('legacy').autoResolve.state, 'cancelled');
    assert.equal(card('legacy').reopened, true);
    assert.equal(card('legacy').pullSuggestions[0].number, 5);
    assert.equal(boardEntries(board.snapshot()).find(e => e.task.id === 'demo-legacy').lane, 'open');
    assert.equal(card('manual-done').manualDone, true);
    for (const source of ['manual', 'attachment', 'branch', 'creation']) {
      assert.equal(card(source).pull.number, 5);
      assert.equal(card(source).linkSource, source);
    }
    const persisted = readTasks(store);
    assert.equal(persisted.find(t => t.threadId === 'hidden').pull, null);
    assert.equal(persisted.find(t => t.threadId === 'hidden').autoResolve.state, 'cancelled');
    const restarted = await createBoard(store, 14, instances);
    assert.equal(restarted.snapshot().tasks.find(t => t.id === 'demo-legacy').pullSuggestions.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('only confirmed creation results establish ownership and shared branches stay unlinked', async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-pr-evidence-'));
  const now = Math.floor(Date.now() / 1000);
  const pull = parsePullUrl('https://github.com/acme/widget/pull/5');
  const previousPath = process.env.PATH;
  const calls = join(root, 'calls');
  await writeFile(join(root, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs');
const endpoint = process.argv[7];
fs.appendFileSync(${JSON.stringify(calls)}, endpoint + '\\n');
console.log(JSON.stringify(endpoint.endsWith('/pulls/5') ? { state: 'open' } : { default_branch: 'main' }));
`, { mode: 0o700 });
  process.env.PATH = `${root}:${previousPath}`;
  const instance = { id: 'demo', enabled: true, viaHost: true };
  const instances = { legacyId: 'demo', all: () => [instance], get: () => instance,
    publicList: () => [], link: () => null };
  const host = async () => ['creator', 'investigation', 'shared-a', 'shared-b'].map(id => ({
    thread: { id, cwd: '/workspace/demo-project', name: id, createdAt: now - 60, updatedAt: now,
      gitInfo: { originUrl: 'https://github.com/acme/widget', branch: id.startsWith('shared') ? 'feature/shared' : 'main' } },
    activity: { status: 'Last turn completed' }, attachments: [],
    createdPulls: id === 'creator' ? [pull] : [],
    messages: id === 'investigation' ? ['Investigated https://github.com/acme/widget/pull/5'] : [],
  }));
  try {
    const board = await createBoard(join(root, 'tasks.json'), 14, instances, host);
    await board.refreshLocal();
    const card = id => board.snapshot().tasks.find(t => t.id === `demo-${id}`);
    assert.equal(card('creator').pull?.number, 5);
    assert.equal(card('creator').linkSource, 'creation');
    assert.equal(card('investigation').pull, null);
    assert.equal(card('investigation').pullSuggestions[0].number, 5);
    // Shared feature branches are deliberately skipped before any GitHub request.
    await board.refreshGithub();
    assert.equal(card('shared-a').pull, null);
    assert.equal(card('shared-b').pull, null);
    assert.doesNotMatch(await readFile(calls, 'utf8'), /head=/);
  } finally {
    process.env.PATH = previousPath;
    await rm(root, { recursive: true, force: true });
  }
});

test('revalidates persisted suggestions when repository metadata arrives', async () => {
  const root = await mkdtemp(join(tmpdir(), 'board-pr-suggestion-repo-'));
  const now = Math.floor(Date.now() / 1000);
  const instance = { id: 'demo', enabled: true, viaHost: true };
  const instances = { legacyId: 'demo', all: () => [instance], get: () => instance,
    publicList: () => [], link: () => null };
  let originUrl;
  const host = async () => [{
    thread: { id: 'chat', cwd: '/workspace/demo-project', createdAt: now, updatedAt: now,
      gitInfo: { originUrl, branch: 'main' } },
    activity: { status: 'Last turn completed' }, attachments: [], createdPulls: [],
    messages: ['https://github.com/acme/widget/pull/5 https://github.com/other/unrelated/pull/9'],
  }];
  const store = join(root, 'tasks.json');
  try {
    const board = await createBoard(store, 14, instances, host);
    await board.refreshLocal();
    assert.equal(board.snapshot().tasks[0].pullSuggestions.length, 2);
    originUrl = 'https://github.com/acme/widget';
    // Restart proves that persisted references are filtered, not just new links.
    const restarted = await createBoard(store, 14, instances, host);
    await restarted.refreshLocal();
    assert.deepEqual(restarted.snapshot().tasks[0].pullSuggestions.map(pull => pull.repository), ['acme/widget']);
    assert.equal(readTasks(store)[0].pullSuggestions.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
