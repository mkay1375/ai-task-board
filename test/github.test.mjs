import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readPull } from '../src/integrations/github.mjs';

test('retries a transient GitHub error and preserves permission errors', async t => {
  const root = await mkdtemp(join(tmpdir(), 'board-github-'));
  const credential = join(root, 'test-token');
  const previous = process.env.AI_BOARD_GITHUB_TOKEN_FILE;
  await writeFile(credential, 'fixture');
  process.env.AI_BOARD_GITHUB_TOKEN_FILE = credential;
  t.after(async () => {
    if (previous === undefined) delete process.env.AI_BOARD_GITHUB_TOKEN_FILE;
    else process.env.AI_BOARD_GITHUB_TOKEN_FILE = previous;
    await rm(root, { force: true, recursive: true });
  });

  const replies = [
    new Response(null, { status: 503, headers: { 'Retry-After': '0' } }),
    Response.json({ state: 'open' }),
    new Response(null, { status: 403 }),
  ];
  const fetch = t.mock.method(globalThis, 'fetch', async () => replies.shift());
  const pull = { host: 'github.com', owner: 'demo', name: 'board', number: 1 };
  assert.deepEqual(await readPull(pull), { state: 'open' });
  assert.equal(fetch.mock.callCount(), 2);
  await assert.rejects(readPull(pull), { message: 'GitHub API returned HTTP 403.' });
  assert.equal(fetch.mock.callCount(), 3);
});
