import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openCodexStore } from '../src/integrations/codex-store.mjs';

test('reads new Codex chats and PR links written to the live SQLite WAL', () => {
  const directory = mkdtempSync(join(tmpdir(), 'task-board-codex-'));
  const state = new DatabaseSync(join(directory, 'state_5.sqlite'));
  const history = new DatabaseSync(join(directory, 'thread_history_1.sqlite'));
  let store;
  try {
    state.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA wal_autocheckpoint = 0;
      CREATE TABLE threads (id, cwd, name, preview, first_user_message, title, created_at INTEGER,
        updated_at INTEGER, git_branch, git_origin_url, archived, source, thread_source);
      CREATE TABLE thread_attachments (thread_id, attachment_type, identity_key, payload);
      INSERT INTO threads (id, updated_at, archived, source, thread_source) VALUES
        ('chat-1', 42, 0, 'vscode', 'user'), ('child', 42, 0, 'vscode', 'subagent');
    `);
    history.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE thread_turns (thread_id, status, rollout_ordinal, final_agent_item_id);
      CREATE TABLE thread_items (thread_id, item_id, item_json, rollout_ordinal, item_type);
    `);
    store = openCodexStore(directory);
    assert.deepEqual([...store.threads(40)].map(thread => thread.id), ['chat-1']);
    assert.deepEqual(store.attachments('chat-1'), []);
    store.close();
    store = null;

    const url = 'https://github.com/acme/widget/pull/42';
    state.prepare('INSERT INTO thread_attachments VALUES (?, ?, ?, ?)')
      .run('chat-1', 'pull_request', url, JSON.stringify({ url }));
    history.exec("INSERT INTO thread_turns VALUES ('chat-1', 'completed', 1, 'reply')");
    const insertItem = history.prepare('INSERT INTO thread_items VALUES (?, ?, ?, ?, ?)');
    insertItem.run('chat-1', 'prompt', JSON.stringify({
      type: 'userMessage', content: [{ type: 'text', text: 'Open the PR' }],
    }), 1, 'userMessage');
    insertItem.run('chat-1', 'reply', JSON.stringify({ type: 'agentMessage', text: url }), 2, 'agentMessage');
    store = openCodexStore(directory);
    assert.deepEqual(store.attachments('chat-1'), [{ identityKey: url, payload: { url } }]);
    assert.deepEqual([...store.finalMessages('chat-1')], [url]);
    assert.deepEqual(store.activity({ id: 'chat-1' }), { status: 'Last turn completed', reply: 'reply' });
    assert.deepEqual(store.conversation('chat-1', null), {
      messages: [{ role: 'You', text: 'Open the PR' }, { role: 'Codex', text: url }], nextCursor: null,
    });
    insertItem.run('chat-1', 'question', JSON.stringify({
      type: 'agentMessage', text: 'Please choose an option.', questions: [{ title: 'Which branch?' }],
    }), 3, 'agentMessage');
    history.exec("INSERT INTO thread_turns VALUES ('chat-1', 'completed', 2, 'question')");
    store.close();
    store = openCodexStore(directory);
    assert.equal(store.activity({ id: 'chat-1' }).reply, 'question');
    assert.match(store.conversation('chat-1', null).messages.at(-1).text, /Which branch\?/);
    store.close();
    state.exec('ALTER TABLE threads ADD COLUMN rollout_path TEXT');
    const rollout = join(directory, 'resumed.jsonl');
    state.prepare('UPDATE threads SET rollout_path = ? WHERE id = ?').run(rollout, 'chat-1');
    writeFileSync(rollout, JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } }) + '\n');
    store = openCodexStore(directory, { live: true });
    const resumed = [...store.threads(40)][0];
    assert.equal(store.activity(resumed).status, 'Last recorded turn is in progress');
    appendFileSync(rollout, JSON.stringify({ type: 'event_msg', payload: { type: 'turn_aborted' } }) + '\n');
    assert.equal(store.activity(resumed).status, 'Last turn interrupted');
    appendFileSync(rollout, JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } }) + '\n');
    assert.equal(store.activity(resumed).status, 'Last recorded turn is in progress');
    appendFileSync(rollout, JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete' } }) + '\n');
    assert.equal(store.activity(resumed).status, 'Last turn completed');
  } finally {
    store?.close();
    history.close();
    state.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('reads completed-turn timing and replaces stale history timing with the latest rollout lifecycle', () => {
  const directory = mkdtempSync(join(tmpdir(), 'task-board-timing-'));
  const state = new DatabaseSync(join(directory, 'state_5.sqlite'));
  const history = new DatabaseSync(join(directory, 'thread_history_1.sqlite'));
  let store;
  try {
    state.exec(`CREATE TABLE threads (id, cwd, name, preview, first_user_message, title, created_at INTEGER,
      updated_at INTEGER, git_branch, git_origin_url, archived, source, thread_source, rollout_path);
      CREATE TABLE thread_attachments (thread_id, attachment_type, identity_key, payload);`);
    history.exec(`CREATE TABLE thread_turns (thread_id, turn_id, status, rollout_ordinal, final_agent_item_id,
      started_at, completed_at, duration_ms);
      CREATE TABLE thread_items (thread_id, item_id, item_json, rollout_ordinal, item_type);
      INSERT INTO thread_turns VALUES ('chat', 'old', 'completed', 1, 'reply', 100, 148, 48000);`);
    history.prepare('INSERT INTO thread_items VALUES (?, ?, ?, ?, ?)').run('chat', 'reply',
      JSON.stringify({ type: 'agentMessage', phase: 'final_answer', text: 'All done.' }), 2, 'agentMessage');
    const rollout = join(directory, 'chat.jsonl');
    store = openCodexStore(directory);
    assert.deepEqual(store.activity({ id: 'chat' }).turn,
      { id: 'old', startedAt: 100000, completedAt: 148000, durationMs: 48000 });
    store.close();
    const event = (type, ms, payload = {}) => JSON.stringify({ type: 'event_msg', timestamp: new Date(ms).toISOString(), payload: { type, ...payload } }) + '\n';
    writeFileSync(rollout, event('task_started', 200000, { turn_id: 'new' }));
    store = openCodexStore(directory, { live: true });
    const thread = { id: 'chat', rolloutPath: rollout };
    assert.equal(store.activity(thread).status, 'Last recorded turn is in progress');
    assert.equal(store.activity(thread).turn, undefined);
    // Force the start event into a different backwards-read chunk.
    appendFileSync(rollout, JSON.stringify({ type: 'other', text: 'x'.repeat(70000) }) + '\n');
    appendFileSync(rollout, event('task_complete', 248123, { turn_id: 'new', last_agent_message: 'Done.' }));
    assert.deepEqual(store.activity(thread).turn, { id: 'new', startedAt: 200000, completedAt: 248123 });
    assert.deepEqual(store.activity(thread).turn, { id: 'new', startedAt: 200000, completedAt: 248123 });
    appendFileSync(rollout, event('task_started', 300000, { turn_id: 'next' }));
    appendFileSync(rollout, event('turn_aborted', 301000));
    assert.equal(store.activity(thread).status, 'Last turn interrupted');
    assert.equal(store.activity(thread).turn, undefined);
    appendFileSync(rollout, event('task_started', 400000, { turn_id: 'empty' }));
    appendFileSync(rollout, event('task_complete', 410000, { turn_id: 'empty' }));
    assert.equal(store.activity(thread).turn, undefined, 'Completion without a final answer cannot qualify');
  } finally {
    store?.close();
    history.close(); state.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
