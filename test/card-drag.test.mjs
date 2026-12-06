import assert from 'node:assert/strict';
import test from 'node:test';
import { setupCardDrag } from '../public/card-drag.js';

function fixture() {
  const handlers = new Map(), timers = new Map(), moves = [], announcements = [], active = [], captures = new Set();
  let nextTimer = 0, frame, captureFailure = false;
  const listen = name => ({ addEventListener(type, handler) {
    const key = `${name}:${type}`;
    if (!handlers.has(key)) handlers.set(key, []);
    handlers.get(key).push(handler);
  } });
  const document = { ...listen('document'), createElement: tag => new Element(tag), elementFromPoint: () => hit };
  class Element {
    constructor(tag, classes = '', rect = { left: 100, top: 100, width: 300, height: 160 }) {
      this.tagName = tag.toUpperCase(); this.parentElement = null; this.children = []; this.dataset = {}; this.style = {};
      this.attributes = new Map(); this.values = new Set(classes.split(' ').filter(Boolean)); this.rect = rect;
      this.classList = { add: value => this.values.add(value), remove: value => this.values.delete(value), contains: value => this.values.has(value) };
    }
    set className(value) { this.values = new Set(value.split(' ')); }
    get className() { return [...this.values].join(' '); }
    get isConnected() { return Boolean(this.parentElement); }
    append(child) {
      if (child.parentElement) child.parentElement.children.splice(child.parentElement.children.indexOf(child), 1);
      child.parentElement = this; this.children.push(child);
    }
    before(child) { const parent = this.parentElement; child.parentElement = parent; parent.children.splice(parent.children.indexOf(this), 0, child); }
    replaceWith(child) {
      if (child.parentElement) child.parentElement.children.splice(child.parentElement.children.indexOf(child), 1);
      const parent = this.parentElement; parent.children.splice(parent.children.indexOf(this), 1, child); child.parentElement = parent; this.parentElement = null;
    }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    setAttribute(name, value) { this.attributes.set(name, value); if (name === 'style') this.style = {}; }
    removeAttribute(name) { this.attributes.delete(name); if (name === 'style') this.style = {}; }
    getBoundingClientRect() { return { ...this.rect, right: this.rect.left + this.rect.width,
      left: this.style.left ? parseFloat(this.style.left) : this.rect.left, top: this.style.top ? parseFloat(this.style.top) : this.rect.top }; }
    closest(selector) {
      let element = this;
      while (element) {
        if (selector.split(',').some(part => part.trim().toUpperCase() === element.tagName
          || part.trim() === '[contenteditable]' && element.attributes.has('contenteditable')
          || part.trim() === '[role="button"]' && element.attributes.get('role') === 'button'
          || part.trim() === '[role="link"]' && element.attributes.get('role') === 'link')) return element;
        if (selector === '.card-drag-handle' && element.values.has('card-drag-handle')) return element;
        if (selector === '.lane' && element.values.has('lane')) return element;
        if (selector === '.task-card[data-drag-task]' && element.values.has('task-card') && element.dataset.dragTask) return element;
        element = element.parentElement;
      }
      return null;
    }
    querySelector(selector) { return this.children.find(child => child.closest(selector) === child); }
    contains(element) { while (element) { if (element === this) return true; element = element.parentElement; } return false; }
    setPointerCapture(id) { if (captureFailure) throw new Error('Pointer is no longer active'); captures.add(id); }
    hasPointerCapture(id) { return captures.has(id); }
    releasePointerCapture(id) { captures.delete(id); }
    focus() { document.activeElement = this; }
    scrollIntoView() {}
    scrollBy() {}
    cloneNode() { throw new Error('The original card must move; copies are forbidden.'); }
  }
  document.body = new Element('body'); document.documentElement = new Element('html');
  const root = new Element('div', 'board', { left: 0, top: 0, width: 1000, height: 600 });
  root.ownerDocument = document; document.body.append(root);
  const lanes = ['open', 'later', 'resolved'].map((id, index) => {
    const lane = new Element('section', 'lane', { left: index * 350, top: 10, width: 330, height: 600 });
    lane.id = `lane-${id}`; root.append(lane); return lane;
  });
  root.querySelectorAll = () => lanes;
  const list = new Element('ul'); lanes[0].append(list);
  const card = new Element('li', 'task-card'); card.dataset.dragTask = 'chat:layout'; list.append(card);
  const handle = new Element('button', 'card-drag-handle'); card.append(handle);
  const gripIcon = new Element('svg'); handle.append(gripIcon);
  const title = new Element('button'), note = new Element('p'), footer = new Element('div'), action = new Element('button');
  const controls = {
    title, action, link: new Element('a'), input: new Element('input'), select: new Element('select'),
    textarea: new Element('textarea'), summary: new Element('summary'), editable: new Element('span'),
    roleButton: new Element('span'), roleLink: new Element('span'), disabled: new Element('button'), icon: new Element('svg'),
  };
  controls.editable.setAttribute('contenteditable', 'true');
  controls.roleButton.setAttribute('role', 'button'); controls.roleLink.setAttribute('role', 'link');
  controls.disabled.setAttribute('disabled', '');
  for (const element of [note, footer, ...Object.values(controls)]) card.append(element);
  action.append(controls.icon);
  let hit = note, allowed = true, available = true;
  const task = { id: 'layout', title: 'Review the dashboard layout', lane: 'open' };
  const viewport = { ...listen('viewport'), innerWidth: 1200, innerHeight: 800, scrollBy() {},
    setTimeout: fn => { timers.set(++nextTimer, fn); return nextTimer; }, clearTimeout: id => timers.delete(id),
    requestAnimationFrame: fn => { frame = fn; return 1; }, cancelAnimationFrame: () => { frame = undefined; },
    getComputedStyle: () => ({ marginBottom: '12px' }) };
  const controller = setupCardDrag(root, {
    getEntry: () => available && ({ task, kind: 'chat', lane: task.lane }), canDrag: () => allowed,
    move: (entry, lane) => moves.push([entry.lane, lane]), announce: message => announcements.push(message),
    onActiveChange: value => active.push(value),
  }, viewport);
  function emit(type, options = {}, scope = 'document') {
    const event = { target: handle, button: 0, isPrimary: true, pointerId: 1, clientX: 130, clientY: 170, detail: 1,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, stopImmediatePropagation() { this.stopped = true; }, ...options };
    for (const handler of handlers.get(`${scope}:${type}`) || []) handler(event);
    return event;
  }
  return { document, root, card, handle, gripIcon, title, note, footer, action, controls, list, lanes, moves, active, controller, task, captures, emit, announcements,
    hold() { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } },
    failCapture() { captureFailure = true; },
    hit(lane) { hit = lane ? lanes.find(value => value.id === `lane-${lane}`) : null; },
    key: key => emit('keydown', { key, target: handle }), allow: value => { allowed = value; }, removeTask: () => { available = false; } };
}

test('holding the grip lifts the very same card, with only an empty source placeholder', () => {
  for (const region of ['handle', 'gripIcon']) {
    const f = fixture(); f.emit('pointerdown', { target: f[region] }); f.hold();
    assert.equal(f.controller.active, true);
    assert.equal(f.card.parentElement, f.document.body);
    assert.equal(f.document.body.children.filter(element => element === f.card).length, 1);
    assert.equal(f.list.children.length, 1);
    assert.equal(f.list.children[0].className, 'card-drag-placeholder');
    assert.equal(f.list.children[0].children.length, 0);
    assert.equal(f.list.children[0].style.height, '160px');
    assert.equal(f.captures.has(1), true);
    f.hit('later'); f.emit('pointermove', { clientX: 650, clientY: 210 });
    assert.equal(f.card.style.left, '622.4px'); assert.equal(f.card.style.top, '140px');
    f.emit('pointerup', { clientX: 650, clientY: 210 });
    assert.deepEqual(f.moves, [['open', 'later']]);
    assert.equal(f.card.parentElement, f.list);
    assert.equal(f.list.children[0], f.card);
    assert.equal(f.card.style.position, undefined);
    assert.equal(f.document.documentElement.classList.contains('whole-card-dragging'), false);
    assert.equal(f.emit('click', { target: f[region] }).defaultPrevented, true);
  }
});

test('short clicks preserve buttons; a drag gesture also grabs without waiting for the hold timer', () => {
  const f = fixture(); f.emit('pointerdown', { target: f.title }); f.emit('pointerup');
  assert.equal(f.controller.active, false); assert.deepEqual(f.active, []);
  assert.equal(f.emit('click', { target: f.title }).defaultPrevented, undefined);
  assert.equal(f.card.parentElement, f.list);
  f.emit('pointerdown'); f.hit('resolved'); f.emit('pointermove', { clientX: 800 });
  assert.equal(f.card.parentElement, f.document.body);
  f.emit('pointerup', { clientX: 800 }); assert.deepEqual(f.moves, [['open', 'resolved']]);
});

test('touch uses the same original card and accepts a collapsed lane', () => {
  const f = fixture(); f.lanes[1].classList.add('column-collapsed');
  f.emit('pointerdown', { pointerType: 'touch' }); f.hold();
  f.hit('later'); f.emit('pointermove', { pointerType: 'touch', clientX: 500 });
  assert.equal(f.lanes[1].classList.contains('card-drop-target'), true);
  f.emit('pointerup', { pointerType: 'touch', clientX: 500 });
  assert.deepEqual(f.moves, [['open', 'later']]);
});

test('Escape, blur, cancellation and lost capture restore the original card without saving', () => {
  for (const cancel of ['Escape', 'pointercancel', 'lostpointercapture', 'blur']) {
    const f = fixture(); f.emit('pointerdown'); f.hold(); f.hit('later'); f.emit('pointermove', { clientX: 500 });
    if (cancel === 'Escape') f.key(cancel);
    else {
      if (cancel === 'lostpointercapture') f.captures.clear();
      f.emit(cancel, {}, cancel === 'blur' ? 'viewport' : 'document');
    }
    assert.equal(f.card.parentElement, f.list); assert.equal(f.list.children.length, 1);
    assert.equal(f.card.classList.contains('card-is-dragging'), false);
    assert.equal(f.captures.size, 0); assert.deepEqual(f.moves, []);
    assert.equal(f.controller.active, false);
  }
});

test('same-lane, outside, hidden-lane and stale-task drops cancel', () => {
  for (const destination of ['open', null, 'hidden', 'stale']) {
    const f = fixture(); f.emit('pointerdown'); f.hold();
    if (destination === 'hidden') f.lanes[1].hidden = true;
    if (destination === 'stale') f.removeTask();
    f.hit(['hidden', 'stale'].includes(destination) ? 'later' : destination);
    f.emit('pointermove', { clientX: 500 }); f.emit('pointerup', { clientX: 500 });
    assert.deepEqual(f.moves, []); assert.equal(f.card.parentElement, f.list);
  }
});

test('handle keyboard pickup, arrow selection, dropping, Tab and Escape remain usable', () => {
  const f = fixture(); f.key('Enter');
  assert.equal(f.card.parentElement, f.document.body);
  f.key('ArrowRight'); assert.equal(f.lanes[1].classList.contains('card-drop-target'), true);
  f.key('Enter'); assert.deepEqual(f.moves, [['open', 'later']]); assert.equal(f.card.parentElement, f.list);
  for (const key of ['Escape', 'Tab']) {
    const g = fixture(); g.key(' '); g.key('ArrowRight'); g.key(key);
    assert.deepEqual(g.moves, []); assert.equal(g.card.parentElement, g.list);
  }
  const g = fixture();
  assert.equal(g.emit('keydown', { key: 'Enter', target: g.title }).defaultPrevented, undefined);
});

test('unrelated pointers cannot move the held card, and unavailable tasks cannot be picked up', () => {
  const f = fixture(); f.emit('pointerdown'); f.hold();
  f.emit('pointerdown', { pointerId: 2, isPrimary: false });
  assert.equal(f.controller.active, true);
  f.emit('pointermove', { pointerId: 2, clientX: 500 });
  assert.equal(f.card.style.left, '102.4px');
  f.emit('pointerup', { pointerId: 2 }); assert.equal(f.controller.active, true);
  f.key('Escape');
  const g = fixture(); g.allow(false); g.emit('pointerdown'); g.hold();
  assert.equal(g.controller.active, false); assert.equal(g.card.parentElement, g.list);
});

test('missed mouse release cancels on the next button-free move and allows another drag', () => {
  const f = fixture();
  f.emit('pointerdown'); f.hold(); f.hit('later'); f.emit('pointermove', { clientX: 500, buttons: 1 });
  f.emit('pointermove', { clientX: 520, buttons: 0, pointerType: 'mouse' });
  assert.equal(f.controller.active, false);
  assert.equal(f.card.parentElement, f.list);
  assert.equal(f.card.style.position, undefined);
  assert.equal(f.list.children.length, 1);
  assert.equal(f.lanes[1].classList.contains('card-drop-target'), false);
  assert.equal(f.root.classList.contains('card-dragging'), false);
  assert.equal(f.document.documentElement.classList.contains('whole-card-dragging'), false);
  assert.equal(f.captures.size, 0);
  assert.deepEqual(f.moves, []);
  f.emit('pointerdown'); f.hold(); f.emit('pointerup', { clientX: 520 });
  assert.deepEqual(f.moves, [['open', 'later']]);
});

test('a missed release before pickup disarms the hold timer without moving the card', () => {
  const f = fixture(); f.emit('pointerdown');
  f.emit('pointermove', { buttons: 0, pointerType: 'mouse' }); f.hold();
  assert.equal(f.controller.active, false);
  assert.equal(f.card.parentElement, f.list);
  assert.equal(f.list.children.length, 1);
  assert.deepEqual(f.active, []);
});

test('failed pointer capture restores the lifted card and clears drag state', () => {
  const f = fixture(); f.failCapture(); f.emit('pointerdown');
  assert.doesNotThrow(() => f.hold());
  assert.equal(f.controller.active, false);
  assert.equal(f.card.parentElement, f.list);
  assert.equal(f.card.style.position, undefined);
  assert.equal(f.card.classList.contains('card-is-dragging'), false);
  assert.equal(f.root.classList.contains('card-dragging'), false);
  assert.equal(f.document.documentElement.classList.contains('whole-card-dragging'), false);
  assert.equal(f.list.children.length, 1);
  assert.deepEqual(f.moves, []);
  assert.deepEqual(f.active, [true, false]);
});

test('touch capture transfer from a child does not cancel the lift', () => {
  const f = fixture(); f.emit('pointerdown', { pointerType: 'touch' }); f.hold();
  f.emit('lostpointercapture', { target: f.note, pointerType: 'touch' });
  assert.equal(f.controller.active, true);
  f.hit('later'); f.emit('pointermove', { clientX: 500, pointerType: 'touch', buttons: 1 });
  f.emit('pointerup', { clientX: 500, pointerType: 'touch', buttons: 0 });
  assert.deepEqual(f.moves, [['open', 'later']]);
  assert.equal(f.card.parentElement, f.list);
});

test('controls and their nested icons never start a drag or suppress their clicks', () => {
  for (const name of Object.keys(fixture().controls)) {
    const f = fixture();
    f.emit('pointerdown', { target: f.controls[name] }); f.hold();
    f.hit('later'); f.emit('pointermove', { target: f.controls[name], clientX: 500, buttons: 1 });
    f.emit('pointerup', { target: f.controls[name], clientX: 500 });
    assert.equal(f.controller.active, false, name);
    assert.equal(f.card.parentElement, f.list, name);
    assert.deepEqual(f.active, [], name);
    assert.deepEqual(f.moves, [], name);
    assert.equal(f.emit('click', { target: f.controls[name] }).defaultPrevented, undefined, name);
  }
});

test('card content cannot arm dragging or intercept keyboard activation', () => {
  for (const region of ['card', 'note', 'footer']) {
    const f = fixture();
    f.emit('pointerdown', { target: f[region] }); f.hold();
    f.emit('pointermove', { target: f[region], clientX: 500, buttons: 1 });
    assert.equal(f.controller.active, false);
    assert.equal(f.emit('keydown', { target: f[region], key: 'Enter' }).defaultPrevented, undefined);
    assert.deepEqual(f.moves, []);
  }
});
