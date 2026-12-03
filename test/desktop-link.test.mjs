import assert from 'node:assert/strict';
import test from 'node:test';
import { openChat } from '../desktop-link.mjs';

test('opening a running chat only launches its desktop link', async () => {
  const url = 'ai-task-board://business/threads/c23740a2-7241-4b04-99b0-e074555a0000';
  const instances = {
    get: id => id === 'business' ? { enabled: true } : null,
    link: () => url,
  };
  const calls = [];
  assert.deepEqual(await openChat(instances, url, async (...args) => calls.push(args)), { requested: true });
  assert.deepEqual(calls, [['/usr/bin/open', [url], { timeout: 5000 }]]);
  await assert.rejects(openChat(instances, `${url}?interrupt=true`, () => assert.fail('Invalid link launched')),
    /no available Codex desktop link/);
});
