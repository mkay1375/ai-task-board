import test from 'node:test';
import assert from 'node:assert/strict';
import { setupColumnCollapse } from '../public/column-collapse.js';

class Element {
  constructor(tag = 'div', className = '', id = '') {
    Object.assign(this, { tag, className, id, children: [], attributes: {}, handlers: {}, textContent: '', hidden: false });
    this.classList = { toggle: (name, enabled) => {
      const classes = new Set(this.className.split(' '));
      if (enabled) classes.add(name); else classes.delete(name);
      this.className = [...classes].join(' ');
    } };
  }
  append(...children) { for (const child of children) { child.parent?.remove(child); this.children.push(child); child.parent = this; } }
  remove(child) { this.children.splice(this.children.indexOf(child), 1); }
  before(child) { const i = this.parent.children.indexOf(this); this.parent.children.splice(i, 0, child); child.parent = this.parent; }
  replaceChild(next, old) { this.children[this.children.indexOf(old)] = next; next.parent = this; old.parent = null; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(type, handler) { this.handlers[type] = handler; }
  click() { this.handlers.click(); }
  scrollIntoView() {}
  querySelectorAll(selector) {
    return this.children.flatMap(child => [
      ...(selector.startsWith('.') ? child.className.split(' ').includes(selector.slice(1))
        : selector.startsWith('#') ? child.id === selector.slice(1)
        : selector === '[role="status"]' ? child.attributes.role === 'status'
        : child.tag === selector) ? [child] : [],
      ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
}
function fixture(t, saved = null, unavailable = false, persist) {
  const originalDocument = globalThis.document;
  const originalMedia = globalThis.matchMedia;
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
    if (originalMedia === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = originalMedia;
  });
  globalThis.matchMedia = () => ({ matches: false });
  const root = new Element();
  const controls = new Element();
  for (const id of ['focus-open', 'expand-columns']) controls.append(new Element('button', '', id));
  const width = new Element('button', '', 'column-width'); width.append(new Element('span')); controls.append(width);
  const status = new Element(); status.attributes.role = 'status'; controls.append(status);
  for (const [id, name] of [['open', 'Open'], ['later', 'On Hold'], ['resolved', 'Resolved']]) {
    const lane = new Element('section', 'lane', `lane-${id}`);
    const header = new Element('header', 'lane-header');
    const heading = new Element('div', 'lane-heading');
    const title = new Element('h2'); title.textContent = name;
    const count = new Element('span', 'lane-count'); count.textContent = '2';
    heading.append(title, count); header.append(heading); lane.append(header, new Element('ul', 'tasks')); root.append(lane);
  }
  globalThis.document = { createElement: tag => new Element(tag) };
  let undo;
  let notification;
  const controller = setupColumnCollapse(root, controls, (message, action) => { undo = action; notification = message; }, () => {
    if (unavailable) throw new Error('Storage disabled');
    return { getItem: () => saved, setItem: (key, value) => { saved = value; } };
  }, persist);
  return { root, controls, controller, saved: () => saved, notification: () => notification, undo: () => undo(),
    button: id => root.querySelector(`#lane-${id}`).querySelector('.column-toggle'),
    body: id => root.querySelector(`#lane-${id}-body`) };
}

test('column layout persists, restores, supports focus and undo, and retains hidden card nodes', t => {
  const f = fixture(t);
  assert.equal(f.body('later').hidden, true);
  const cards = f.body('later').children[0];
  f.button('later').click();
  assert.equal(f.body('later').hidden, false);
  assert.equal(f.body('later').children[0], cards);
  assert.deepEqual(JSON.parse(f.saved()), ['resolved']);
  f.undo();
  assert.equal(f.body('later').hidden, true);
  f.controls.querySelector('#expand-columns').click();
  assert.equal(f.body('resolved').hidden, false);
  f.controls.querySelector('#focus-open').click();
  assert.equal(f.body('open').hidden, false);
  assert.equal(f.button('resolved').attributes['aria-expanded'], 'false');
});

test('saved all-expanded preference and changing attention counts survive rendering and filtering', t => {
  const f = fixture(t, '[]');
  assert.equal(f.body('later').hidden, false);
  f.controller.update([{ lane: 'later', status: { attention: true } }]);
  const badge = f.root.querySelector('#lane-later').querySelector('.column-attention');
  assert.equal(badge.hidden, false);
  assert.match(f.button('later').attributes['aria-label'], /1 need attention/);
  f.button('later').click();
  f.controller.update([]);
  assert.equal(badge.hidden, true);
  assert.equal(f.body('later').hidden, true);
});

test('invalid storage and storage failures leave columns usable', t => {
  const f = fixture(t, '{invalid', true);
  f.controls.querySelector('#expand-columns').click();
  assert.equal(f.body('resolved').hidden, false);
  f.button('open').click();
  assert.equal(f.body('open').hidden, true);
});


test('shared layout overrides browser cache and ignores old snapshots', t => {
  const f = fixture(t, '[]', false, async () => ({ revision: 4 }));
  f.controller.receive({ revision: 3, collapsedColumns: ['open'] });
  assert.equal(f.body('open').hidden, true);
  assert.equal(f.body('later').hidden, false);
  f.controller.receive({ revision: 2, collapsedColumns: ['later'] });
  assert.equal(f.body('open').hidden, true);
});

test('rapid layout saves are ordered; pushed snapshots cannot undo pending choices', async t => {
  const requests = [];
  const release = Promise.withResolvers();
  const f = fixture(t, '[]', false, async columns => {
    requests.push(columns);
    if (requests.length === 1) await release.promise;
    return { revision: requests.length + 1, collapsedColumns: columns };
  });
  f.controller.receive({ revision: 1, collapsedColumns: [] });
  f.button('open').click();
  f.button('later').click();
  f.controller.receive({ revision: 2, collapsedColumns: ['open'] });
  assert.equal(f.body('later').hidden, true);
  release.resolve();
  await f.controller.whenSaved();
  assert.deepEqual(requests, [['open'], ['open', 'later']]);
  assert.equal(f.body('later').hidden, true);
  f.controller.receive({ revision: 4, collapsedColumns: [] });
  assert.equal(f.body('later').hidden, false);
});

test('initial layout migration and failed saves report their actual status', async t => {
  let fail = false;
  const f = fixture(t, '[]', false, async columns => {
    if (fail) throw new Error('Offline');
    return { revision: 1, collapsedColumns: columns };
  });
  f.controller.receive(null);
  await f.controller.whenSaved();
  fail = true;
  f.button('open').click();
  await f.controller.whenSaved();
  assert.match(f.notification(), /Could not save column layout/);
  fail = false;
  f.controls.querySelector('#expand-columns').click();
  await f.controller.whenSaved();
  assert.equal(f.body('open').hidden, false);
});


test('width choice is sent to the backend and restored from shared snapshots', async t => {
  const requests = [];
  const f = fixture(t, '[]', false, async (columns, widthMode) => {
    requests.push({ columns, widthMode });
    return { revision: requests.length + 1 };
  });
  f.controller.receive({ revision: 1, collapsedColumns: [], widthMode: 'limited' });
  const button = f.controls.querySelector('#column-width');
  assert.equal(button.attributes['aria-pressed'], 'true');
  assert.ok(f.root.className.includes('limited-width'));
  button.click();
  await f.controller.whenSaved();
  assert.equal(requests[0].widthMode, 'full');
  f.controller.receive({ revision: 3, collapsedColumns: ['later'], widthMode: 'limited' });
  assert.equal(button.attributes['aria-pressed'], 'true');
  f.button('open').click();
  await f.controller.whenSaved();
  assert.equal(requests[1].widthMode, 'limited');
});
