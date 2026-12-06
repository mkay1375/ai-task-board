import assert from 'node:assert/strict';
import test from 'node:test';
import { setupCardDrag } from '../public/card-drag.js';

function fixture(source = 'open') {
  const listeners = new Map(), classes = new Set(), attributes = new Map();
  const moves = [], messages = [], active = [], ghosts = [];
  const events = name => ({ addEventListener(type, handler) { listeners.set(`${name}:${type}`, handler); } });
  const classList = () => {
    const values = new Set();
    return { add: value => values.add(value), remove: value => values.delete(value), contains: value => values.has(value) };
  };
  const lanes = ['open', 'later', 'resolved'].map(id => ({ id: `lane-${id}`, classList: classList(), scrollIntoView() {} }));
  const card = { classList: classList(), closest: () => lanes.find(lane => lane.id === `lane-${source}`),
    getBoundingClientRect: () => ({ width: 300 }),
    cloneNode: () => ({ classList: classList(), style: {}, offsetWidth: 300, setAttribute() {}, removeAttribute() {},
      querySelectorAll: () => [], remove() { this.removed = true; } }) };
  const handle = { dataset: { dragTask: 'chat:demo' }, closest: () => card, focus() {},
    setAttribute: (name, value) => attributes.set(name, value),
    setPointerCapture() {}, hasPointerCapture: () => true, releasePointerCapture() {} };
  const document = { ...events('document'), elementFromPoint: () => hit,
    body: { append: ghost => ghosts.push(ghost) } };
  const root = { ...events('root'), ownerDocument: document, querySelectorAll: () => lanes,
    classList: { add: value => classes.add(value), remove: value => classes.delete(value) },
    getBoundingClientRect: () => ({ left: 0, right: 1000 }), scrollBy() {} };
  const viewport = { ...events('viewport'), innerWidth: 1200, innerHeight: 800, scrollBy() {},
    requestAnimationFrame: () => 1, cancelAnimationFrame() {} };
  let entry = { task: { id: 'demo', title: 'Review demo layout' }, kind: 'chat', lane: source };
  let allowed = true, hit;
  const controller = setupCardDrag(root, {
    getEntry: key => key === 'chat:demo' ? entry : undefined, canDrag: () => allowed,
    move: (entry, destination) => moves.push([entry.lane, destination]),
    announce: message => messages.push(message), onActiveChange: value => active.push(value),
  }, viewport);
  function emit(type, options = {}, scope = 'root') {
    const event = { target: { closest: () => handle }, pointerId: 1, button: 0, clientX: 100, clientY: 100,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...options };
    listeners.get(`${scope}:${type}`)(event);
    return event;
  }
  return { controller, emit, moves, messages, active, ghosts, attributes, handle, card, classes, lanes,
    hit: id => { hit = id ? { closest: () => lanes.find(lane => lane.id === `lane-${id}`) } : null; },
    setEntry: value => { entry = value; }, allow: value => { allowed = value; },
    key: key => emit('keydown', { key }, 'document') };
}

test('mouse and touch moves require deliberate travel, use a preview, and drop into a collapsed lane', () => {
  for (const pointerType of ['mouse', 'touch']) {
    const f = fixture();
    f.lanes[1].classList.add('column-collapsed');
    f.emit('pointerdown', { pointerType });
    f.emit('pointermove', { clientX: 102 });
    assert.equal(f.ghosts.length, 0);
    f.hit('later');
    f.emit('pointermove', { clientX: 180 });
    assert.equal(f.ghosts[0].inert, true);
    assert.equal(f.lanes[1].classList.contains('card-drop-target'), true);
    assert.equal(f.attributes.get('aria-pressed'), 'true');
    f.emit('pointerup', { clientX: 180 });
    assert.deepEqual(f.moves, [['open', 'later']]);
    assert.deepEqual(f.active, [true, false]);
    assert.equal(f.ghosts[0].removed, true);
    assert.equal(f.classes.size, 0);
    assert.equal(f.lanes[1].classList.contains('card-drop-target'), false);
    assert.equal(f.controller.active, false);
  }
});

test('a short click, same-lane drop, hidden lane, and outside drop never move a task', () => {
  for (const destination of ['open', 'later', null, 'click']) {
    const f = fixture();
    if (destination === 'later') f.lanes[1].hidden = true;
    f.hit(destination);
    f.emit('pointerdown');
    if (destination !== 'click') f.emit('pointermove', { clientX: 200 });
    f.emit('pointerup', { clientX: 200 });
    assert.deepEqual(f.moves, []);
    assert.equal(f.emit('click').defaultPrevented, true);
  }
});

test('Escape, pointer cancellation, lost capture, blur, and Tab clean up without saving', () => {
  for (const cancel of ['Escape', 'Tab', 'pointercancel', 'lostpointercapture', 'blur']) {
    const f = fixture();
    f.emit('pointerdown'); f.hit('resolved'); f.emit('pointermove', { clientX: 200 });
    if (['Escape', 'Tab'].includes(cancel)) f.key(cancel);
    else f.emit(cancel, {}, cancel === 'blur' ? 'viewport' : 'root');
    assert.equal(f.controller.active, false);
    assert.deepEqual(f.moves, []);
    assert.equal(f.ghosts[0].removed, true);
  }
});

test('keyboard moves reach every other lane and announce pickup and destination', () => {
  for (const source of ['open', 'later', 'resolved']) {
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      const f = fixture(source);
      f.key('Enter'); f.key(key); f.key(' ');
      assert.equal(f.moves.length, 1);
      assert.notEqual(f.moves[0][1], source);
      assert.match(f.messages[0], /Picked up Review demo layout/);
      assert.match(f.messages[1], /Press Enter to drop/);
    }
  }
});

test('only the active pointer can move, and pickup rejects pending tasks, edits, and non-chat entries', () => {
  const f = fixture();
  f.emit('pointerdown'); f.hit('later');
  f.emit('pointermove', { pointerId: 2, clientX: 200 });
  f.emit('pointerup', { pointerId: 2 });
  assert.equal(f.ghosts.length, 0);
  assert.equal(f.controller.active, true);
  f.key('Escape');
  for (const invalid of ['disabled', 'unavailable', 'todo', 'missing', 'secondary']) {
    const g = fixture();
    if (invalid === 'disabled') g.handle.disabled = true;
    if (invalid === 'unavailable') g.allow(false);
    if (invalid === 'todo') g.setEntry({ kind: 'todo' });
    if (invalid === 'missing') g.setEntry(undefined);
    g.emit('pointerdown', invalid === 'secondary' ? { button: 2 } : {});
    assert.equal(g.controller.active, false);
  }
});

test('drop rechecks live state after background updates and ignores stale or duplicate moves', () => {
  for (const update of ['removed', 'pending', 'moved']) {
    const f = fixture();
    f.emit('pointerdown'); f.hit('later'); f.emit('pointermove', { clientX: 200 });
    if (update === 'removed') f.setEntry(undefined);
    if (update === 'pending') f.allow(false);
    if (update === 'moved') f.setEntry({ kind: 'chat', task: { id: 'demo' }, lane: 'later' });
    f.emit('pointerup', { clientX: 200 });
    assert.deepEqual(f.moves, []);
    assert.equal(f.controller.active, false);
  }
});
