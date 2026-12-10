import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { watchCodexHomes } from '../src/sync/local-changes.mjs';
import { fileVersion, watchFile } from '../src/sync/watch-file.mjs';
import { boardEntries } from '../public/board-model.js';

const project = fileURLToPath(new URL('../', import.meta.url));
function persisted(directory, table, key) {
  const database = new DatabaseSync(join(directory, 'board.sqlite'), { readOnly: true });
  try {
    const row = table === 'settings'
      ? database.prepare('SELECT payload FROM settings WHERE key = ?').get(key)
      : database.prepare('SELECT payload FROM tasks LIMIT 1').get();
    return JSON.parse(row.payload);
  } finally { database.close(); }
}
function storeFixture() {
  const root = mkdtempSync(join(tmpdir(), 'board-transport-'));
  const home = join(root, 'codex');
  mkdirSync(home);
  const rollout = join(home, 'sessions', '2026', '01', '01', 'chat.jsonl');
  mkdirSync(dirname(rollout), { recursive: true });
  const event = type => JSON.stringify({ type: 'event_msg', payload: { type } }) + '\n';
  writeFileSync(rollout, event('task_started'));
  const state = new DatabaseSync(join(home, 'state_5.sqlite'));
  const history = new DatabaseSync(join(home, 'thread_history_1.sqlite'));
  state.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE threads (id, cwd, name, preview, first_user_message, title, created_at INTEGER,
      updated_at INTEGER, git_branch, git_origin_url, archived, source, thread_source, rollout_path);
    CREATE TABLE thread_attachments (thread_id, attachment_type, identity_key, payload);`);
  state.prepare(`INSERT INTO threads (id, name, cwd, created_at, updated_at, archived, source, thread_source, rollout_path)
    VALUES ('chat', 'Original', '/widget', ?, ?, 0, 'cli', 'user', ?)`)
    .run(Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000), rollout);
  history.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE thread_turns (thread_id, status, rollout_ordinal, final_agent_item_id);
    CREATE TABLE thread_items (thread_id, item_id, item_json, rollout_ordinal, item_type);
    INSERT INTO thread_turns VALUES ('chat', 'inProgress', 1, NULL);`);
  return { root, home, state, rollout, event,
    close() { history.close(); state.close(); rmSync(root, { recursive: true, force: true }); } };
}
async function until(predicate, description) {
  const expires = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() >= expires) throw new Error(`Timed out: ${description}`);
    await delay(10);
  }
}

test('polling detects rollout lifecycle changes when native watchers are unavailable', { timeout: 5000 }, async () => {
  const fixture = storeFixture();
  let changes = 0;
  const observer = watchCodexHomes(() => changes++, { pollMs: 20, debounceMs: 5,
    nativeWatch: () => { throw new Error('No native notifications'); } });
  try {
    observer.update([fixture.home]);
    appendFileSync(fixture.rollout, fixture.event('task_complete'));
    await until(() => changes > 0, 'rollout change without a database update');
    observer.update([]);
    const previous = changes;
    appendFileSync(fixture.rollout, fixture.event('task_started'));
    await delay(60);
    assert.equal(changes, previous);
  } finally { observer.close(); fixture.close(); }
});

test('file polling detects repeated atomic replacements without native notifications', { timeout: 5000 }, async () => {
  const fixture = storeFixture();
  const file = join(fixture.root, 'changes.json');
  let changes = 0;
  const stop = watchFile(file, () => changes++, { pollMs: 10,
    nativeWatch: () => { throw new Error('No native notifications'); } });
  try {
    writeFileSync(`${file}.tmp`, JSON.stringify({ version: 1 }));
    renameSync(`${file}.tmp`, file);
    await until(() => changes === 1, 'first notification');
    writeFileSync(`${file}.tmp`, JSON.stringify({ version: 2 }));
    renameSync(`${file}.tmp`, file);
    await until(() => changes === 2, 'atomic replacement');
  } finally { stop(); fixture.close(); }
});

for (const connector of [false, true]) {
  test(`pushes SQLite and rollout changes over SSE ${connector ? 'through the Mac connector' : 'in direct mode'}`,
    { timeout: 20000 }, async t => {
      const fixture = storeFixture();
      const children = [];
      let reader;
      let logs = '';
      try {
        const probe = createServer();
        probe.listen(0, '127.0.0.1');
        await once(probe, 'listening');
        const port = probe.address().port;
        await new Promise(resolve => probe.close(resolve));
        const stateDir = join(fixture.root, 'board');
        const bin = join(fixture.root, 'bin');
        mkdirSync(stateDir);
        mkdirSync(bin);
        // A slow remote PR check must not hold up local events.
        const flag = join(fixture.root, 'github-started');
        writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
require('node:fs').writeFileSync(${JSON.stringify(flag)}, '');
const parent = process.ppid;
setInterval(() => { if (process.ppid !== parent) process.exit(0); }, 100).unref();
setTimeout(() => console.log(JSON.stringify({ state: 'open', title: 'PR' })), 30000);
`, { mode: 0o700 });
        fixture.state.prepare('INSERT INTO thread_attachments VALUES (?, ?, ?, ?)').run('chat', 'pull_request', 'PR',
          JSON.stringify({ url: 'https://github.com/acme/widget/pull/1' }));
        const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, AI_BOARD_STATE: join(stateDir, 'tasks.json'),
          AI_BOARD_PORT: String(port), AI_BOARD_LISTEN_HOST: '127.0.0.1', AI_BOARD_CODEX_HOME: fixture.home };
        for (const key of ['AI_BOARD_GITHUB_TOKEN_FILE', 'AI_BOARD_CODEX_SOCKET', 'AI_BOARD_CODEX_STORE',
          'AI_BOARD_CODEX_PERSONAL_STORE', 'CODEX_HOME']) delete env[key];
        if (connector) Object.assign(env, { AI_BOARD_CODEX_STORE: fixture.home,
          AI_BOARD_BUSINESS_HOST_HOME: fixture.home });
        function start(file, args = []) {
          const child = spawn(process.execPath, [join(project, file), ...args], { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'] });
          children.push(child);
          child.stdout.on('data', chunk => { logs += chunk; });
          child.stderr.on('data', chunk => { logs += chunk; });
        }
        start('src/server.mjs');
        if (connector) start('src/connector/host.mjs', [join(stateDir, 'connector')]);
        await until(() => logs.includes('AI Task Board is running'), `server startup: ${logs}`);
        const response = await fetch(`http://127.0.0.1:${port}/api/events`, { signal: AbortSignal.timeout(15000) });
        assert.match(response.headers.get('content-type'), /text\/event-stream/);
        reader = response.body.getReader();
        let buffered = '';
        async function next(predicate) {
          while (true) {
            let end;
            while ((end = buffered.indexOf('\n\n')) !== -1) {
              const frame = buffered.slice(0, end);
              buffered = buffered.slice(end + 2);
              const data = frame.split('\n').find(line => line.startsWith('data: '));
              if (!data) continue;
              const board = JSON.parse(data.slice(6));
              if (predicate(board)) return board;
            }
            const chunk = await reader.read();
            if (chunk.done) throw new Error(`SSE disconnected: ${logs}`);
            buffered += new TextDecoder().decode(chunk.value);
          }
        }
        await next(board => board.tasks.length === 1);
        // Wait until the deliberately slow GitHub command has actually started.
        await until(() => fileVersion(flag), 'GitHub request');
        const latencies = [];
        for (let index = 0; index < 8; index++) {
          const name = `Update ${index}`;
          const completed = index % 2 === 0;
          const started = performance.now();
          fixture.state.prepare('UPDATE threads SET name = ? WHERE id = ?').run(name, 'chat');
          appendFileSync(fixture.rollout, fixture.event(completed ? 'task_complete' : 'task_started'));
          const board = await next(board => board.tasks[0]?.title === name && board.tasks[0]?.codexStatus ===
            (completed ? 'Last turn completed' : 'Last recorded turn is in progress'));
          latencies.push(Math.round(performance.now() - started));
          assert.equal(board.githubRefreshing, true);
          if (completed) {
            const resolved = await fetch(`http://127.0.0.1:${port}/api/tasks/${board.tasks[0].id}/done`, {
              method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
              body: JSON.stringify({ done: true }),
            });
            assert.equal(resolved.status, 200);
            assert.equal(boardEntries(await resolved.json())[0].lane, 'resolved');
            // Finish any read that overlapped the manual action before starting
            // the next turn. Such a read deliberately preserves manual choices.
            await next(snapshot => !snapshot.refreshing && snapshot.tasks[0]?.manualDone === true);
          } else {
            assert.equal(boardEntries(board)[0].lane, 'open');
            assert.equal(board.tasks[0].manualDone, false);
            assert.equal(board.tasks[0].reopened, true);
          }
        }
        t.diagnostic(`Local write → SSE delivery (ms): ${latencies.join(', ')}; max ${Math.max(...latencies)}`);
        appendFileSync(fixture.rollout, [
          { type: 'response_item', payload: { type: 'function_call', name: 'request_user_input_async', call_id: 'question' } },
          { type: 'response_item', payload: { type: 'function_call_output', call_id: 'question', output: '{"accepted":true}' } },
        ].map(event => JSON.stringify(event) + '\n').join(''));
        const waiting = await next(board => board.tasks[0]?.codexStatus === 'Waiting for input');
        assert.equal(boardEntries(waiting)[0].status.attention, true);
        appendFileSync(fixture.rollout, fixture.event('user_message'));
        await next(board => board.tasks[0]?.codexStatus === 'Last recorded turn is in progress');
        const baseUrl = `http://127.0.0.1:${port}`;
        for (const entry of ['/', '/chats/demo-chat']) {
          const response = await fetch(`${baseUrl}${entry}`);
          assert.equal(response.status, 200, entry);
          assert.match(response.headers.get('content-type'), /^text\/html\b/);
          const html = await response.text();
          assert.match(html, /id="root"/);
          const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"?]+)"/g)].map(match => match[1]);
          assert.ok(assets.some(asset => asset.endsWith('.js')), 'the built React entry is referenced');
          for (const asset of assets) {
            const bundled = await fetch(`${baseUrl}${asset}`);
            assert.equal(bundled.status, 200, asset);
            assert.match(bundled.headers.get('content-type'), asset.endsWith('.css') ? /^text\/css\b/ : /^text\/javascript\b/, asset);
            assert.equal(bundled.headers.get('x-content-type-options'), 'nosniff');
            assert.ok((await bundled.arrayBuffer()).byteLength > 0);
          }
        }
        for (const asset of ['/board.css', '/favicon.svg', '/selection-check.svg', '/open-codex']) {
          assert.equal((await fetch(`${baseUrl}${asset}`)).status, 200, asset);
        }
        const modules = ['/launch-codex.js'];
        const fetched = new Set();
        while (modules.length) {
          const asset = modules.shift();
          if (fetched.has(asset)) continue;
          fetched.add(asset);
          const response = await fetch(`${baseUrl}${asset}`);
          assert.equal(response.status, 200, asset);
          assert.match(response.headers.get('content-type'), /^text\/javascript\b/, asset);
          const source = await response.text();
          for (const [, dependency] of source.matchAll(/^\s*import\s+(?:[^'";]+\s+from\s+)?['"]([^'"]+)['"]/gm)) {
            if (dependency.startsWith('.') || dependency.startsWith('/')) {
              modules.push(new URL(dependency, `${baseUrl}${asset}`).pathname);
            }
          }
        }
        assert.ok(fetched.has('/open-codex.js'), 'the independent desktop launcher dependencies are served');
        const settingsUrl = `http://127.0.0.1:${port}/api/settings`;
        const settingsRequest = value => ({ method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
          body: JSON.stringify({ autoResolve: value }) });
        const unauthorized = settingsRequest({ enabled: false, delaySeconds: 45 });
        delete unauthorized.headers.Origin;
        assert.equal((await fetch(settingsUrl, unauthorized)).status, 403);
        assert.equal((await fetch(settingsUrl, settingsRequest({ enabled: true, delaySeconds: 0 }))).status, 400);
        const settings = { enabled: false, delaySeconds: 45, shortTaskSeconds: 90, maxUserMessages: 5, resolvePulls: false };
        const saved = await fetch(settingsUrl, settingsRequest(settings));
        assert.equal(saved.status, 200);
        assert.deepEqual((await saved.json()).autoResolve, settings);
        await next(board => board.autoResolve?.enabled === false && board.autoResolve.delaySeconds === 45);
        assert.deepEqual(persisted(stateDir, 'settings', 'settings').autoResolve, settings);
        const taskId = (await (await fetch(`http://127.0.0.1:${port}/api/board`)).json()).tasks[0].id;
        const preferenceUrl = `http://127.0.0.1:${port}/api/tasks/${taskId}/auto-resolve`;
        const preferenceRequest = enabled => ({ method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
          body: JSON.stringify({ enabled }) });
        const foreignPreference = preferenceRequest(true);
        delete foreignPreference.headers.Origin;
        assert.equal((await fetch(preferenceUrl, foreignPreference)).status, 403);
        for (const value of [undefined, 'true', 1, {}]) {
          assert.equal((await fetch(preferenceUrl, preferenceRequest(value))).status, 400);
        }
        const override = await fetch(preferenceUrl, preferenceRequest(true));
        assert.equal(override.status, 200);
        assert.equal((await override.json()).tasks[0].autoResolveEnabled, true);
        await next(board => board.tasks[0]?.autoResolveOverride === true);
        assert.equal(persisted(stateDir, 'tasks').autoResolveOverride, true);
        const inherited = await fetch(preferenceUrl, preferenceRequest(null));
        assert.equal(inherited.status, 200);
        const inheritedTask = (await inherited.json()).tasks[0];
        assert.equal(inheritedTask.autoResolveOverride, null);
        assert.equal(inheritedTask.autoResolveEnabled, false);
        assert.equal((await fetch(`http://127.0.0.1:${port}/api/tasks/not-found/auto-resolve`, preferenceRequest(false))).status, 404);
        // A reconnect starts with the latest snapshot rather than replaying stale data.
        await reader.cancel();
        const reconnected = await fetch(`http://127.0.0.1:${port}/api/events`, { signal: AbortSignal.timeout(3000) });
        reader = reconnected.body.getReader();
        buffered = '';
        const latest = await next(board => board.tasks[0]?.title === 'Update 7');
        assert.equal(latest.tasks[0].codexStatus, 'Last recorded turn is in progress');
      } finally {
        await reader?.cancel().catch(() => {});
        await Promise.all(children.map(async child => {
          if (child.exitCode !== null || child.signalCode !== null) return;
          const exited = once(child, 'exit');
          child.kill('SIGTERM');
          await exited;
        }));
        fixture.close();
      }
    });
}
