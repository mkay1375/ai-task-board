// Opt-in synthetic Docker integration check. Starts one disposable container,
// never opens the live board, and never shares an open database across OSes.
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { connectorHttpClient } from '../src/connector/http-client.mjs';
import { openHostCache } from '../src/connector/host-cache.mjs';

const run = promisify(execFile);
const script = fileURLToPath(import.meta.url);
const project = resolve(dirname(script), '..');

async function worker(port, role, directory) {
  const request = connectorHttpClient(port);
  const cache = openHostCache(directory);
  try {
    cache.update((await request('instances')).instances);
    console.log(JSON.stringify({ type: 'ready' }));
    await once(process.stdin, 'data');
    process.stdin.pause();
    const claims = [];
    while (true) {
      const { request: task } = await request('claim', {});
      if (!task) break;
      assert.equal(task.method, 'send');
      assert.equal(task.args.prompt, 'Synthetic Docker storage check');
      claims.push(task.id);
      await request('complete', { id: task.id, result: { value: { threadId: `${role}-${task.id}` } } });
      await delay(2);
    }
    await request('notify', {});
    console.log(JSON.stringify({ role, claims, cachedInstances: cache.all().length }));
  } finally { cache.close(); }
}

function child(command, args) {
  const process = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '';
  let errors = '';
  let markReady;
  const ready = new Promise(resolveReady => { markReady = resolveReady; });
  process.stdout.on('data', chunk => { output += chunk; if (output.includes('\"type\":\"ready\"')) markReady(); });
  process.stderr.on('data', chunk => { errors += chunk; });
  const done = new Promise((resolveChild, reject) => {
    process.on('error', reject);
    process.on('close', code => code === 0 ? resolveChild(output) : reject(new Error(`${command} exited ${code}: ${errors}`)));
  });
  done.catch(() => {});
  return { process, done, ready, logs: () => `${output}\n${errors}` };
}

async function check() {
  const directory = mkdtempSync('/private/tmp/ai-board-docker-http-');
  const image = process.env.AI_BOARD_DOCKER_TEST_IMAGE || 'node:24-bookworm-slim';
  const name = `ai-board-synthetic-${randomUUID()}`;
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolveProbe => probe.close(resolveProbe));
  const base = `http://127.0.0.1:${port}`;
  const children = [];
  let container;
  try {
    container = child('docker', ['run', '--rm', '--name', name, '--network', 'bridge', '--read-only',
      '--tmpfs', '/data:mode=0700', '--publish', `127.0.0.1:${port}:${port}`,
      '--mount', `type=bind,source=${project},target=/workspace,readonly`,
      '--workdir', '/workspace', '--env', `AI_BOARD_PORT=${port}`, '--env', 'AI_BOARD_LISTEN_HOST=0.0.0.0',
      '--env', 'AI_BOARD_STATE=/data/board.sqlite', '--env', 'AI_BOARD_CODEX_HOME=/data/codex',
      '--env', 'AI_BOARD_CODEX_BIN=/synthetic-no-codex', image, 'node', 'src/server.mjs']);
    const request = async (path, body) => {
      const response = await fetch(`${base}${path}`, { method: body === undefined ? 'GET' : 'POST',
        headers: { Origin: base, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(5000) });
      const value = await response.json();
      assert.ok(response.ok, `${path}: HTTP ${response.status}: ${JSON.stringify(value)}`);
      return value;
    };
    let ready = false;
    for (let tries = 0; tries < 200; tries++) {
      try { await request('/api/board'); ready = true; break; } catch { await delay(50); }
    }
    assert.ok(ready, `Synthetic container did not start: ${container.logs()}`);
    const instances = (await request('/api/connector/instances')).instances;
    const local = instances.find(instance => instance.id === 'local');
    assert.ok(local);
    await request('/api/instances', [...instances, { name: 'Synthetic custom profile', enabled: true,
      home: '/workspace/demo-codex', profile: '/workspace/demo-profile' }]);
    for (let index = 0; index < 100; index++) {
      await request('/api/todos', { title: `Synthetic task ${index}`, prompt: 'Synthetic Docker storage check',
        cwd: '/workspace/demo-project', instanceId: local.id, skills: [], send: true });
    }
    const host = child(process.execPath, [script, '--worker', String(port), 'host', join(directory, 'mac-cache')]);
    const remote = child('docker', ['exec', '-i', name, 'node', '/workspace/scripts/check-docker-storage.mjs',
      '--worker', String(port), 'container', '/data/container-cache']);
    children.push(host, remote);
    let barrierTimer;
    try {
      await Promise.race([Promise.all([host.ready, remote.ready]), new Promise((_, reject) => {
        barrierTimer = setTimeout(() => reject(new Error('HTTP workers did not become ready')), 15000);
      })]);
    } finally { clearTimeout(barrierTimer); }
    host.process.stdin.end('start\n');
    remote.process.stdin.end('start\n');
    const results = (await Promise.all([host.done, remote.done])).map(output => JSON.parse(output.trim().split('\n').at(-1)));
    const claims = results.flatMap(result => result.claims);
    assert.equal(claims.length, 100);
    assert.equal(new Set(claims).size, 100, 'exactly one claim per request across HTTP workers');
    for (const result of results) {
      assert.ok(result.claims.length > 0, `${result.role} must claim some requests`);
      assert.equal(result.cachedInstances, 2);
    }
    let board;
    for (let tries = 0; tries < 200; tries++) {
      board = await request('/api/board');
      if (board.todos.every(todo => todo.status === 'sent')) break;
      await delay(10);
    }
    assert.equal(board.todos.length, 100);
    assert.ok(board.todos.every(todo => todo.status === 'sent'));
    const sqlite = await run('docker', ['exec', name, 'node', '--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { DatabaseSync } from 'node:sqlite';
      const queue = new DatabaseSync('/data/connector/connector.sqlite', { readOnly: true });
      const board = new DatabaseSync('/data/board.sqlite', { readOnly: true });
      assert.equal(queue.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.equal(board.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.equal(queue.prepare('SELECT count(*) AS n FROM connector_requests').get().n, 0);
      assert.ok(queue.prepare("SELECT revision FROM connector_notifications WHERE name='codex'").get().revision);
      console.log(JSON.stringify({ node: process.version, integrity: 'ok', queued: 0 }));
      queue.close(); board.close();
    `]);
    const status = JSON.parse(sqlite.stdout.trim());
    assert.deepEqual(readdirSync(join(directory, 'mac-cache')), ['host.sqlite'], 'Mac only opens its own cache');
    const cache = openHostCache(join(directory, 'mac-cache'));
    try {
      const custom = cache.all().find(instance => instance.custom);
      assert.equal(custom.profile, '/workspace/demo-profile');
      assert.ok(cache.projectLink(custom.id, '/workspace/demo-project'));
    } finally { cache.close(); }
    console.log(`PASS Docker HTTP queue: 100 unique claims; host ${results[0].claims.length}, container ${results[1].claims.length}; all 100 replies persisted as sent`);
    console.log('PASS notifications, config/cache refresh, offline custom profile lookup; both server databases integrity_check=ok; queue empty');
    console.log(`Environment: ${process.platform} Node ${process.version}; Docker ${image} Node ${status.node}; server-only SQLite on container tmpfs, host-only SQLite cache; localhost published port`);
  } finally {
    for (const task of children) if (task.process.exitCode === null) task.process.kill('SIGTERM');
    await Promise.allSettled(children.map(task => task.done));
    if (container) {
      await run('docker', ['rm', '-f', name]).catch(() => {});
      await container.done.catch(() => {});
    }
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[2] === '--worker') await worker(process.argv[3], process.argv[4], process.argv[5]);
else await check();
