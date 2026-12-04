import assert from 'node:assert/strict';
import test from 'node:test';
import { createSyncStatus } from '../public/sync-status.js';

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const states = [];
  const status = createSyncStatus(state => states.push(state), value => value);
  return { status, latest: () => states.at(-1), tick: ms => t.mock.timers.tick(ms) };
}

test('brief repeated background syncs stay quiet and update the timestamp', t => {
  const f = fixture(t);
  for (let i = 0; i < 5; i++) {
    f.status.update({ refreshing: true, lastSync: '4:11 AM' });
    f.tick(1000);
    assert.deepEqual(f.latest(), { busy: false, text: 'Synced at 4:11 AM' });
    f.status.update({ refreshing: false, lastSync: '4:12 AM' });
    f.tick(2000);
    assert.deepEqual(f.latest(), { busy: false, text: 'Synced at 4:12 AM' });
  }
});

test('continuous background sync shows activity after 1.5 seconds despite new snapshots', t => {
  const f = fixture(t);
  f.status.update({ refreshing: true });
  f.tick(1000);
  f.status.update({ refreshing: true });
  f.tick(499);
  assert.equal(f.latest().busy, false);
  f.tick(1);
  assert.deepEqual(f.latest(), { busy: true, text: 'Syncing…' });
  f.status.update({ refreshing: false, lastSync: '4:12 AM' });
  assert.equal(f.latest().busy, false);
});

test('manual refresh is immediate and errors cancel delayed activity', t => {
  const f = fixture(t);
  f.status.startManual();
  assert.deepEqual(f.latest(), { busy: true, text: 'Syncing…' });
  f.status.error('Could not start sync');
  assert.deepEqual(f.latest(), { busy: false, text: 'Could not start sync' });
  f.status.update({ refreshing: true });
  f.status.error('Board disconnected');
  f.tick(2000);
  assert.equal(f.latest().text, 'Board disconnected');
  f.status.update({ refreshing: true, sources: { codex: 'Unavailable' } });
  f.tick(2000);
  assert.deepEqual(f.latest(), { busy: false, text: 'Sync issue' });
  f.status.update({ refreshing: false, lastSync: '4:13 AM' });
  assert.equal(f.latest().text, 'Synced at 4:13 AM');
});
