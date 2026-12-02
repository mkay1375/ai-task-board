import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openCodexStore } from '../codex-store.mjs';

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
      CREATE TABLE thread_items (thread_id, item_id, item_json);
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
    history.prepare('INSERT INTO thread_items VALUES (?, ?, ?)')
      .run('chat-1', 'reply', JSON.stringify({ type: 'agentMessage', text: url }));
    store = openCodexStore(directory);
    assert.deepEqual(store.attachments('chat-1'), [{ identityKey: url, payload: { url } }]);
    assert.deepEqual([...store.finalMessages('chat-1')], [url]);
    assert.equal(store.status({ id: 'chat-1' }), 'Last turn completed');
  } finally {
    store?.close();
    history.close();
    state.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
