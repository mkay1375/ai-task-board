import assert from 'node:assert/strict';
import test from 'node:test';
import { createBoardFeed } from '../public/board-feed.js';

function stream() {
  let instance;
  class EventSource {
    constructor() { instance = this; }
    addEventListener(_name, listener) { this.board = data => listener({ data: JSON.stringify(data) }); }
    close() {}
  }
  return { EventSource, get current() { return instance; } };
}

test('a late HTTP response cannot overwrite a pushed board snapshot', async () => {
  const source = stream();
  const response = Promise.withResolvers();
  const received = [];
  const feed = createBoardFeed({ EventSource: source.EventSource, fetchBoard: () => response.promise,
    onBoard: board => received.push(board), onError: assert.fail });
  try {
    const load = feed.load();
    source.current.board({ version: 'new' });
    response.resolve({ version: 'old' });
    await load;
    assert.deepEqual(received, [{ version: 'new' }]);
  } finally { feed.close(); }
});

test('polling continues despite repeated EventSource reconnect errors', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const source = stream();
  let reads = 0;
  const feed = createBoardFeed({ EventSource: source.EventSource, fetchBoard: async () => ++reads,
    onBoard: () => {}, onError: assert.fail });
  try {
    source.current.onopen();
    source.current.onerror();
    for (let i = 0; i < 3; i++) {
      t.mock.timers.tick(1000);
      source.current.onerror();
    }
    await Promise.resolve();
    assert.equal(reads, 1);
    t.mock.timers.tick(3000);
    await Promise.resolve();
    assert.equal(reads, 2);
  } finally { feed.close(); }
});

test('polling works when EventSource is unavailable', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const received = [];
  const feed = createBoardFeed({ EventSource: null, fetchBoard: async () => received.length,
    onBoard: board => received.push(board), onError: assert.fail });
  try {
    await feed.load();
    t.mock.timers.tick(3000);
    await Promise.resolve();
    assert.deepEqual(received, [0, 1]);
  } finally { feed.close(); }
});
