import assert from 'node:assert/strict';
import test from 'node:test';
import { bindOpenInCodex } from '../public/open-codex.js';

const url = 'ai-task-board://business/threads/c23740a2-7241-4b04-99b0-e074555a0000';
function link() {
  return {
    setAttribute(name, value) { this[name] = value; },
    removeAttribute(name) { delete this[name]; },
  };
}
function click(values = {}) {
  return { button: 0, preventDefault() { this.defaultPrevented = true; }, ...values };
}

test('a normal click immediately requests Codex without navigating, and deduplicates clicks across links', async t => {
  const response = Promise.withResolvers();
  const fetch = t.mock.method(globalThis, 'fetch', () => response.promise);
  const first = link();
  const second = link();
  bindOpenInCodex(first, url, assert.fail);
  bindOpenInCodex(second, url, assert.fail);
  const event = click();
  const opening = first.onclick(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(first['aria-busy'], 'true');
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments), [['/api/open-codex', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }),
  }]]);
  const repeated = click();
  await second.onclick(repeated);
  assert.equal(repeated.defaultPrevented, true);
  assert.equal(fetch.mock.callCount(), 1);
  response.resolve({ ok: true });
  await opening;
  assert.equal(first['aria-busy'], undefined);
  await second.onclick(click());
  assert.equal(fetch.mock.callCount(), 2);
});

test('modified clicks retain the launcher link and unavailable links do not launch anything', async t => {
  t.mock.method(globalThis, 'fetch', assert.fail);
  const anchor = link();
  bindOpenInCodex(anchor, url, assert.fail);
  assert.equal(anchor.hidden, false);
  assert.equal(new URLSearchParams(anchor.href.split('#')[1]).get('chat'), url);
  for (const modifiers of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
    const event = click(modifiers);
    await anchor.onclick(event);
    assert.equal(event.defaultPrevented, undefined);
  }
  await anchor.onclick(click({ defaultPrevented: true }));
  bindOpenInCodex(anchor, null, assert.fail);
  assert.equal(anchor.hidden, true);
  assert.equal(anchor.href, undefined);
  await anchor.onclick(click());
});

test('connector and network errors are shown, and failed opens can be retried', async t => {
  const responses = [
    async () => ({ ok: false, json: async () => ({ error: 'The local Codex connector did not respond.' }) }),
    async () => { throw new Error('Failed to fetch'); },
    async () => ({ ok: true }),
  ];
  const fetch = t.mock.method(globalThis, 'fetch', () => responses.shift()());
  const anchor = link();
  const errors = [];
  bindOpenInCodex(anchor, url, message => errors.push(message));
  for (let attempt = 0; attempt < 3; attempt++) {
    const event = click();
    await anchor.onclick(event);
    assert.equal(event.defaultPrevented, true);
    assert.equal(anchor['aria-busy'], undefined);
  }
  assert.equal(fetch.mock.callCount(), 3);
  assert.deepEqual(errors, ['The local Codex connector did not respond.', 'Failed to fetch']);
});
