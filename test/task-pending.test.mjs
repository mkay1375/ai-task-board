import assert from 'node:assert/strict';
import test from 'node:test';
import { renderTaskPending, blockPendingTaskAction } from '../public/task-actions.js';

function fixture() {
  const document = { activeElement: null };
  document.createElement = tag => {
    const attributes = new Map();
    const element = {
      tagName: tag.toUpperCase(), ownerDocument: document, className: '', childNodes: [], parent: null,
      disabled: tag === 'a' ? undefined : false, textContent: '',
      getAttribute: name => attributes.get(name) ?? null,
      hasAttribute: name => attributes.has(name),
      setAttribute: (name, value) => attributes.set(name, String(value)),
      removeAttribute: name => attributes.delete(name),
      get tabIndex() { return Number(attributes.get('tabindex') ?? -1); },
      set tabIndex(value) { attributes.set('tabindex', String(value)); },
      matches(selector) {
        return selector.split(',').some(part => {
          part = part.trim();
          if (part === '[popover]') return this.hasAttribute('popover');
          if (part === '[tabindex]') return this.hasAttribute('tabindex');
          if (part === '[role="button"]') return this.getAttribute('role') === 'button';
          if (part === ':popover-open') return Boolean(this.popoverOpen);
          return part.startsWith('.') ? this.className.split(' ').includes(part.slice(1)) : this.tagName === part.toUpperCase();
        });
      },
      querySelectorAll(selector) {
        return this.childNodes.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
      },
      querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
      contains(node) { return node === this || this.childNodes.some(child => child.contains(node)); },
      append(...nodes) {
        for (const node of nodes) { node.remove(); node.parent = this; this.childNodes.push(node); }
      },
      replaceChildren(...nodes) { for (const node of [...this.childNodes]) node.remove(); this.append(...nodes); },
      remove() {
        if (this.parent) this.parent.childNodes.splice(this.parent.childNodes.indexOf(this), 1);
        this.parent = null;
      },
      focus() { document.activeElement = this; },
    };
    return element;
  };
  const root = document.createElement('li');
  root.className = 'task-card';
  const title = document.createElement('button'); title.textContent = 'Improve search';
  const status = document.createElement('span'); status.className = 'status complete'; status.setAttribute('title', 'Turn completed');
  const originalStatus = document.createElement('span'); originalStatus.textContent = 'Turn completed'; status.append(originalStatus);
  const controls = ['button', 'input', 'textarea', 'select', 'a'].map(tag => document.createElement(tag));
  const link = controls.at(-1); link.setAttribute('href', '/demo-pr'); link.setAttribute('tabindex', '0');
  const note = document.createElement('div'); note.className = 'task-note'; note.setAttribute('role', 'button'); note.tabIndex = 0;
  controls[0].disabled = true;
  root.append(title, status, ...controls, note);
  return { document, root, title, status, originalStatus, controls, link, note };
}
const pending = { lane: 'resolved', startedAt: 1000 };

test('pending tasks disable every control and link while retaining readable text and a keyboard exit', () => {
  const f = fixture();
  f.document.activeElement = f.link;
  renderTaskPending(f.root, pending, 1000);
  assert.equal(f.root.getAttribute('aria-busy'), 'true');
  assert.equal(f.root.getAttribute('data-task-pending'), 'resolved');
  assert.equal(f.document.activeElement, f.root);
  assert.equal(f.root.tabIndex, -1);
  assert.equal(f.title.textContent, 'Improve search');
  assert.ok([f.title, ...f.controls.slice(0, -1)].every(control => control.disabled));
  assert.equal(f.link.getAttribute('href'), null);
  assert.equal(f.link.tabIndex, -1);
  assert.equal(f.link.getAttribute('aria-disabled'), 'true');
  assert.equal(f.note.getAttribute('aria-disabled'), 'true');
  assert.equal(f.note.tabIndex, -1);
  assert.equal(f.status.querySelector('.task-pending-label').textContent, 'Resolving…');
});

test('refreshes preserve the animation; slow feedback appears after six seconds without inventing progress', () => {
  const f = fixture();
  renderTaskPending(f.root, pending, 1000);
  const spinner = f.status.querySelector('.task-pending-spinner');
  renderTaskPending(f.root, pending, 6999);
  assert.equal(f.status.querySelector('.task-pending-spinner'), spinner);
  assert.equal(f.root.querySelectorAll('.task-pending-rail').length, 1);
  assert.equal(f.root.querySelector('.task-pending-message'), null);
  renderTaskPending(f.root, pending, 7000);
  assert.equal(f.status.querySelector('.task-pending-label').textContent, 'Still resolving…');
  assert.match(f.root.querySelector('.task-pending-message').textContent, /Your task is still here/);
});

test('unlocking reconciled controls restores original restrictions, link attributes, status nodes, and focus attributes', () => {
  const f = fixture();
  f.document.activeElement = f.title;
  renderTaskPending(f.root, pending, 1000);
  const retained = f.document.createElement('li'); retained.className = 'task-card';
  retained.append(...f.root.childNodes);
  renderTaskPending(retained, pending, 1000);
  renderTaskPending(retained, undefined, 1100);
  renderTaskPending(f.root, undefined, 1100);
  assert.equal(retained.hasAttribute('data-task-pending'), false);
  assert.equal(retained.hasAttribute('aria-busy'), false);
  assert.equal(f.title.disabled, false);
  assert.equal(f.controls[0].disabled, true, 'an unavailable action remains disabled');
  assert.ok(f.controls.slice(1, -1).every(control => !control.disabled));
  assert.equal(f.link.getAttribute('href'), '/demo-pr');
  assert.equal(f.link.getAttribute('tabindex'), '0');
  assert.equal(f.link.hasAttribute('aria-disabled'), false);
  assert.equal(f.note.tabIndex, 0);
  assert.equal(f.note.hasAttribute('aria-disabled'), false);
  assert.equal(f.status.className, 'status complete');
  assert.equal(f.status.getAttribute('title'), 'Turn completed');
  assert.equal(f.status.childNodes[0], f.originalStatus);
  assert.equal(retained.querySelector('.task-pending-rail'), null);
  assert.equal(f.root.hasAttribute('tabindex'), false);
});

test('capture protection blocks background, modified-link, and synthetic activation only on pending tasks', () => {
  for (const busy of [false, true]) {
    let prevented = false, stopped = false;
    const event = {
      target: { closest: selector => { assert.equal(selector, '[data-task-pending]'); return busy ? {} : null; } },
      preventDefault() { prevented = true; }, stopImmediatePropagation() { stopped = true; },
    };
    blockPendingTaskAction(event);
    assert.equal(prevented, busy);
    assert.equal(stopped, busy);
  }
});

test('a pending task closes an open action menu before its disabled controls can be restored by a redraw', () => {
  const f = fixture();
  const menu = f.document.createElement('div');
  menu.setAttribute('popover', 'auto');
  menu.popoverOpen = true;
  menu.hidePopover = () => { menu.popoverOpen = false; };
  f.root.append(menu);
  renderTaskPending(f.root, pending, 1000);
  assert.equal(menu.popoverOpen, false);
});

test('keyboard activation on custom note buttons is blocked while Tab and navigation remain available', () => {
  for (const key of ['Enter', ' ', 'Tab', 'ArrowDown', 'Escape']) {
    let blocked = false;
    blockPendingTaskAction({
      type: 'keydown', key, target: { closest: () => ({}) },
      preventDefault() { blocked = true; }, stopImmediatePropagation() {},
    });
    assert.equal(blocked, ['Enter', ' '].includes(key));
  }
});

test('reopening and deferring tasks use the same lock with an accurate destination label', () => {
  for (const [lane, label] of [['open', 'Moving to Open…'], ['later', 'Moving to On Hold…']]) {
    const f = fixture();
    renderTaskPending(f.root, { ...pending, lane }, 1000);
    assert.equal(f.status.querySelector('.task-pending-label').textContent, label);
    renderTaskPending(f.root, { ...pending, lane }, 7000);
    assert.equal(f.status.querySelector('.task-pending-label').textContent, 'Still moving…');
  }
});
