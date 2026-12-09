import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { boardEntries } from '../public/board-model.js';

const source = readFileSync(new URL('../public/board.js', import.meta.url), 'utf8');
const movement = source.slice(source.indexOf('function beginTaskMove('), source.indexOf('async function actTodo('));
function fixture(lane) {
  const task = { id: 'demo', title: 'Improve search', later: lane === 'later', manualDone: lane === 'resolved' };
  const requests = [], messages = [], errors = [], pendingDone = new Map(), taskMoveErrors = new Map();
  const announcer = {};
  let undo, reject, hold;
  const context = vm.createContext({ pendingDone, taskMoveErrors, $: () => announcer, entries: () => boardEntries({ tasks: [task] }),
    renderTasks() {}, renderDetail() {}, detailDialog: { open: false }, load: async () => {},
    laneNames: { open: 'Open', later: 'On Hold', resolved: 'Resolved' }, post: body => body,
    showError: (_id, error) => errors.push(error), toast: (message, action) => { messages.push(message); undo = action; },
    request: async (path, body) => {
      requests.push([path, body]);
      if (hold) await hold;
      if (reject) throw new Error('Save failed');
      task.later = body.later === true;
      task.manualDone = body.done === true;
    },
  });
  vm.runInContext(movement, context);
  return { task, requests, messages, errors, pendingDone, taskMoveErrors, announcer, move: lane => context.moveTask(task, lane),
    undo: () => undo(), fail: (value = true) => { reject = value; }, hold: promise => { hold = promise; } };
}

test('all six lane transitions save with one request and Undo restores the original lane', async () => {
  for (const source of ['open', 'later', 'resolved']) {
    for (const target of ['open', 'later', 'resolved'].filter(lane => lane !== source)) {
      const f = fixture(source);
      await f.move(target);
      assert.equal(boardEntries({ tasks: [f.task] })[0].lane, target);
      assert.equal(f.requests.length, 1);
      assert.equal(f.requests[0][0], `/api/tasks/demo/${target === 'later' ? 'later' : 'done'}`);
      await f.undo();
      assert.equal(boardEntries({ tasks: [f.task] })[0].lane, source);
      assert.equal(f.requests.length, 2);
      assert.equal(f.pendingDone.size, 0);
    }
  }
});

test('failed saves retain the original lane, report the error, and allow retry', async () => {
  const f = fixture('resolved'); f.fail();
  await f.move('later');
  assert.equal(boardEntries({ tasks: [f.task] })[0].lane, 'resolved');
  assert.equal(f.messages.at(-1), 'Save failed');
  assert.equal(f.errors.at(-1), 'Save failed');
  assert.equal(f.pendingDone.size, 0);
  assert.equal(f.taskMoveErrors.get('demo').lane, 'later');
  f.fail(false);
  await f.move('later');
  assert.equal(f.taskMoveErrors.size, 0);
  assert.equal(boardEntries({ tasks: [f.task] })[0].lane, 'later');
});

test('same-lane drops and overlapping requests never save twice', async () => {
  const f = fixture('open');
  await f.move('open');
  assert.equal(f.requests.length, 0);
  let release;
  f.hold(new Promise(resolve => { release = resolve; }));
  const moving = f.move('later');
  await f.move('resolved');
  assert.equal(f.requests.length, 1);
  assert.equal(f.pendingDone.has('demo'), true);
  assert.equal(f.pendingDone.get('demo').lane, 'later');
  assert.equal(typeof f.pendingDone.get('demo').startedAt, 'number');
  assert.match(f.announcer.textContent, /Card actions are temporarily disabled/);
  release(); await moving;
  assert.equal(f.pendingDone.size, 0);
});
