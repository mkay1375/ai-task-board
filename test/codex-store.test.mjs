import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openCodexStore } from '../src/integrations/codex-store.mjs';

test('reads new Codex chats and PR links written to the live SQLite WAL', async () => {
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
    assert.deepEqual(await Array.fromAsync(store.finalMessages('chat-1')), [url]);
    assert.deepEqual(store.activity({ id: 'chat-1' }), { status: 'Last turn completed', reply: 'reply', userMessageCount: 1 });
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
    state.exec("ALTER TABLE threads ADD COLUMN attached_thread_parent_id TEXT; UPDATE threads SET attached_thread_parent_id = 'parent' WHERE id = 'chat-1'");
    store = openCodexStore(directory);
    assert.equal([...store.threads(40)][0].attachedThreadParentId, 'parent');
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
    assert.deepEqual(store.activity(thread).turn, { id: 'new', startedAt: 200000 });
    // Force the start event into a different backwards-read chunk.
    appendFileSync(rollout, JSON.stringify({ type: 'other', text: 'x'.repeat(70000) }) + '\n');
    appendFileSync(rollout, event('task_complete', 248123, { turn_id: 'new', last_agent_message: 'Done.' }));
    assert.deepEqual(store.activity(thread).turn, { id: 'new', startedAt: 200000, completedAt: 248123 });
    assert.deepEqual(store.activity(thread).turn, { id: 'new', startedAt: 200000, completedAt: 248123 });
    appendFileSync(rollout, event('task_started', 300000, { turn_id: 'next' }));
    appendFileSync(rollout, event('turn_aborted', 301000));
    assert.equal(store.activity(thread).status, 'Last turn interrupted');
    assert.equal(store.activity(thread).turn, undefined);
    appendFileSync(rollout, event('task_started', 350000, { turn_id: 'resumed' }));
    assert.deepEqual(store.activity(thread).turn, { id: 'resumed', startedAt: 350000 });
    appendFileSync(rollout, event('task_started', 400000, { turn_id: 'empty' }));
    appendFileSync(rollout, event('task_complete', 410000, { turn_id: 'empty' }));
    assert.equal(store.activity(thread).turn, undefined, 'Completion without a final answer cannot qualify');
  } finally {
    store?.close();
    history.close(); state.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('tracks unanswered questions in active rollouts without treating async acknowledgement as an answer', () => {
  const directory = mkdtempSync(join(tmpdir(), 'task-board-questions-'));
  const state = new DatabaseSync(join(directory, 'state_5.sqlite'));
  let store;
  try {
    state.exec(`CREATE TABLE threads (id, cwd, name, preview, first_user_message, title, created_at INTEGER,
      updated_at INTEGER, git_branch, git_origin_url, archived, source, thread_source, rollout_path);
      CREATE TABLE thread_attachments (thread_id, attachment_type, identity_key, payload);`);
    const rollout = join(directory, 'chat.jsonl');
    const thread = { id: 'chat', rolloutPath: rollout };
    const event = (type, payload) => JSON.stringify({ type, payload }) + '\n';
    const append = (type, payload) => appendFileSync(rollout, event(type, payload));
    const running = { status: 'Last recorded turn is in progress', reply: null, userMessageCount: 0 };
    const waiting = { status: 'Waiting for input', reply: 'question', userMessageCount: 0 };
    writeFileSync(rollout, event('event_msg', { type: 'task_started' }));
    store = openCodexStore(directory, { live: true });
    assert.deepEqual(store.activity(thread), running);

    append('response_item', { type: 'function_call', name: 'request_user_input_async', call_id: 'async-1',
      arguments: JSON.stringify({ questions: [{ title: 'Which branch?' }] }) });
    append('response_item', { type: 'function_call_output', call_id: 'async-1', output: '{"accepted":true}' });
    // Keep detecting the question while Codex continues working, even across read chunks.
    append('response_item', { type: 'function_call', name: 'exec', call_id: 'work', arguments: '{}' });
    append('response_item', { type: 'function_call_output', call_id: 'work', output: 'x'.repeat(70000) });
    assert.deepEqual(store.activity(thread), waiting);
    assert.deepEqual(store.activity(thread), waiting, 'cached status includes the unanswered question');
    append('event_msg', { type: 'task_complete', last_agent_message: 'Please choose a branch.' });
    assert.deepEqual(store.activity(thread), waiting, 'a pending async question still needs attention after completion');
    for (const [text, expected] of [
      ['I used the default branch and finished the build.', 'Last turn completed'],
      ['Which branch should I use?', 'Waiting for input'],
      ['', 'Waiting for input'],
    ]) {
      append('event_msg', { type: 'task_started' });
      append('response_item', { type: 'function_call', name: 'request_user_input_async', call_id: 'prompt' });
      append('response_item', { type: 'function_call_output', call_id: 'prompt', output: '{"accepted":true}' });
      assert.deepEqual(store.activity(thread), waiting);
      append('event_msg', { type: 'task_complete', last_agent_message: text });
      assert.equal(store.activity(thread).status, expected);
    }
    append('event_msg', { type: 'task_started' });
    append('response_item', { type: 'function_call', name: 'request_user_input_async', call_id: 'fallback' });
    append('response_item', { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ text: 'Build finished.' }] });
    append('event_msg', { type: 'task_complete' });
    assert.equal(store.activity(thread).status, 'Last turn completed');

    append('event_msg', { type: 'task_started' });
    assert.deepEqual(store.activity(thread), running, 'old questions do not leak into a new turn');

    append('response_item', { type: 'function_call', name: 'request_user_input', call_id: 'sync-1' });
    assert.deepEqual(store.activity(thread), waiting);
    append('response_item', { type: 'function_call_output', call_id: 'sync-1', output: '{"answers":{}}' });
    assert.deepEqual(store.activity(thread), running);
    append('response_item', { type: 'function_call', name: 'request_user_input_async', call_id: 'async-2' });
    assert.deepEqual(store.activity(thread), waiting);
    append('event_msg', { type: 'user_message', message: 'Use the default branch.' });
    running.userMessageCount = 1;
    waiting.userMessageCount = 1;
    assert.deepEqual(store.activity(thread), running);
    append('response_item', { type: 'function_call', name: 'functions.request_user_input_async', call_id: 'async-3' });
    assert.deepEqual(store.activity(thread), waiting, 'a follow-up question after a reply needs attention again');
    append('response_item', { type: 'message', role: 'user', content: [] });
    assert.deepEqual(store.activity(thread), running);
    append('response_item', { type: 'function_call', name: 'request_user_input_async', call_id: 'async-4' });
    append('event_msg', { type: 'turn_aborted' });
    assert.deepEqual(store.activity(thread), { status: 'Last turn interrupted', reply: null, userMessageCount: 1 });
  } finally {
    store?.close();
    state.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('counts full session user messages, appended records, and rewritten rollouts without counting copies', () => {
  const directory = mkdtempSync(join(tmpdir(), 'task-board-counts-'));
  const state = new DatabaseSync(join(directory, 'state_5.sqlite'));
  let store;
  try {
    state.exec(`CREATE TABLE threads (id, cwd, name, preview, first_user_message, title, created_at INTEGER,
      updated_at INTEGER, git_branch, git_origin_url, archived, source, thread_source, rollout_path);
      CREATE TABLE thread_attachments (thread_id, attachment_type, identity_key, payload);`);
    const rollout = join(directory, 'chat.jsonl');
    const thread = { id: 'chat', rolloutPath: rollout };
    const user = JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'Next request' } }) + '\n';
    const copy = JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user' } }) + '\n';
    writeFileSync(rollout, (user + copy).repeat(3));
    store = openCodexStore(directory, { live: true });
    assert.equal(store.activity(thread).userMessageCount, 3);
    assert.equal(store.activity(thread).userMessageCount, 3);
    appendFileSync(rollout, user.slice(0, -1));
    assert.equal(store.activity(thread).userMessageCount, 3, 'partial lines wait for completion');
    appendFileSync(rollout, '\n');
    assert.equal(store.activity(thread).userMessageCount, 4);
    writeFileSync(rollout, user);
    assert.equal(store.activity(thread).userMessageCount, 1, 'truncated files are recounted');
    assert.equal(store.activity({ id: 'unavailable' }).userMessageCount, null);
  } finally {
    store?.close();
    state.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('recovers creation evidence from tool wrappers and long rollouts with missing history replies', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'task-board-pull-evidence-'));
  const state = new DatabaseSync(join(directory, 'state_5.sqlite'));
  const history = new DatabaseSync(join(directory, 'thread_history_1.sqlite'));
  let store;
  try {
    state.exec(`CREATE TABLE threads (id, cwd, name, preview, first_user_message, title, created_at INTEGER,
      updated_at INTEGER, git_branch, git_origin_url, archived, source, thread_source, rollout_path);
      CREATE TABLE thread_attachments (thread_id, attachment_type, identity_key, payload);`);
    history.exec(`CREATE TABLE thread_turns (thread_id, status, rollout_ordinal, final_agent_item_id);
      CREATE TABLE thread_items (thread_id, item_id, item_json, rollout_ordinal, item_type);
      INSERT INTO thread_turns VALUES ('chat', 'completed', 1, NULL);`);
    const path = join(directory, 'chat.jsonl');
    const url = 'https://github.com/acme/widget/pull/42';
    const record = payload => JSON.stringify({ type: 'response_item', payload }) + '\n';
    writeFileSync(path, record({ type: 'custom_tool_call', name: 'exec', call_id: 'create',
      input: 'const result = await tools.exec_command({cmd:"gh pr create --fill"}); text(result);' }) +
      record({ type: 'custom_tool_call_output', call_id: 'create', output: JSON.stringify({ exit_code: 0, output: url }) }) +
      JSON.stringify({ type: 'unrelated', text: 'x'.repeat(70000) }) + '\n' +
      record({ type: 'message', role: 'assistant', phase: 'final_answer', content: [{ text: `Created ${url}` }] }));
    state.prepare('INSERT INTO threads (id, rollout_path) VALUES (?, ?)').run('chat', path);
    store = openCodexStore(directory, { live: true });
    assert.deepEqual(await store.createdPulls('chat'), [{ host: 'github.com', owner: 'acme', name: 'widget', number: 42 }]);
    assert.deepEqual(await Array.fromAsync(store.finalMessages('chat')), [`Created ${url}`]);
    assert.deepEqual(await store.createdPulls('unknown'), []);
    assert.deepEqual(await Array.fromAsync(store.finalMessages('unknown')), []);
  } finally {
    store?.close();
    history.close(); state.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
