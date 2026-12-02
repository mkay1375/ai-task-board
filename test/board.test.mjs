import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBoard } from '../board.mjs';
import { parsePullUrl } from '../github.mjs';

test('discovers chats and only moves a task to Done after a confirmed merge', async () => {
  const root = await mkdtemp(join(tmpdir(), 'task-board-test-'));
  const bin = join(root, 'bin');
  const flag = join(root, 'merged');
  const store = join(root, 'state', 'tasks.json');
  const previous = process.env.PATH;
  const repo = 'https://github.com/acme/widget';
  await mkdir(bin);
  try {
    await writeFile(join(bin, 'codex'), `#!/usr/bin/env node
const { createInterface } = require('node:readline');
const now = Math.floor(Date.now() / 1000);
const common = { cwd: '/widget', updatedAt: now, createdAt: now - 60, status: { type: 'notLoaded' } };
const data = [
  { ...common, id: 'attachment', gitInfo: { originUrl: '${repo}', branch: 'main' } },
  { ...common, id: 'branch', gitInfo: { originUrl: '${repo}', branch: 'feat/board' } },
  { ...common, id: 'chat', gitInfo: { originUrl: '${repo}', branch: 'main' } },
  { ...common, id: 'ambiguous', gitInfo: { originUrl: '${repo}', branch: 'main' } },
  { ...common, id: 'untied' },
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
    const board = await createBoard(store, 14);
    await board.refresh();
    const card = (id, current = board) => current.snapshot().tasks.find(task => task.id === id);
    assert.deepEqual(board.snapshot().sources, { codex: null, github: null });
    assert.equal(card('attachment').pullState, 'open');
    assert.equal(card('branch').pullState, 'closed');
    assert.equal(card('branch').linkSource, 'branch');
    assert.equal(card('chat').linkSource, 'chat');
    assert.equal(card('ambiguous').pull, null);
    assert.match(card('ambiguous').match, /Multiple/);
    await writeFile(flag, '');
    await board.refresh();
    assert.equal(card('attachment').pullState, 'merged');
    assert.equal(card('branch').pullState, 'closed');
    await board.link('untied', parsePullUrl(`${repo}/pull/6`));
    const restarted = await createBoard(store, 14);
    assert.equal(card('untied', restarted).pullState, 'merged');
    assert.equal(card('untied', restarted).linkSource, 'manual');
    assert.equal(card('chat', restarted).pull.url, `${repo}/pull/5`);
  } finally {
    process.env.PATH = previous;
    await rm(root, { recursive: true, force: true });
  }
});
