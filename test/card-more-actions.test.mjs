import assert from 'node:assert/strict';
import test from 'node:test';
import { setupCardMoreActions, preserveCardMoreActions } from '../public/card-more-actions.js';

function fixture(t) {
  const document = {
    activeElement: null, current: null,
    querySelector: () => document.current?.menu.open ? document.current.menu : null,
    getElementById: id => document.current?.menu.id === id ? document.current.menu : null,
  };
  function element(tagName, dataset = {}) {
    const attributes = new Map(), listeners = new Map();
    const node = {
      tagName, dataset, children: [], style: {}, visible: true, open: false, opens: 0,
      classList: { add() {} },
      setAttribute: (name, value) => attributes.set(name, value),
      getAttribute: name => attributes.get(name) ?? null,
      hasAttribute: name => name.startsWith('data-')
        ? name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()) in dataset : attributes.has(name),
      append(...children) {
        for (const child of children) {
          if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1);
          child.parent = node;
          node.children.push(child);
        }
      },
      replaceChildren(...children) { node.children = []; node.append(...children); },
      contains: target => node.children.includes(target),
      querySelector: () => null,
      querySelectorAll: selector => selector.startsWith('[role="menuitem"]')
        ? node.children.filter(child => child.getAttribute('role') === 'menuitem' && !child.disabled)
        : selector.startsWith(':scope > button') ? node.children.filter(child => child.tagName === 'button') : [],
      matches: () => node.open,
      getBoundingClientRect: () => ({ top: 40, right: 400, bottom: 60, width: 210, height: 160 }),
      getClientRects: () => node.visible ? [{}] : [],
      focus() { document.activeElement = node; },
      addEventListener(name, callback, capture = false) {
        if (!listeners.has(name)) listeners.set(name, []);
        listeners.get(name).push({ callback, capture });
      },
      emit(name, event, capture = false) {
        for (const listener of listeners.get(name) || []) if (listener.capture === capture) listener.callback(event);
      },
      showPopover() { node.open = true; node.opens++; node.emit('toggle', { newState: 'open' }); },
      hidePopover() { node.open = false; node.emit('toggle', { newState: 'closed' }); },
      closest: () => node,
      click() {
        const event = { target: node };
        // Browser clicks reach ancestor capture listeners before target actions.
        node.parent?.emit('click', event, true);
        node.emit('click', event);
        node.parent?.emit('click', event);
      },
      key(key) { node.emit('keydown', { key, preventDefault() {}, stopPropagation() {} }); },
    };
    return node;
  }
  document.createElement = element;
  for (const [name, value] of Object.entries({ document, innerWidth: 1024, innerHeight: 768 })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  function card({ title = 'Demo task', reset = false, pull = false, later = false } = {}) {
    const titleRow = element('div'), actions = element('div');
    const action = (label, dataset) => {
      const button = element('button', dataset);
      button.setAttribute('aria-label', `${label}: ${title}`);
      return button;
    };
    titleRow.append(action('Rename task', { rename: 'chat:demo' }), action('Add note', { note: 'chat:demo' }));
    actions.append(action('Open Terminal', {}), action(later ? 'Move to Open' : 'Move to On Hold', { later: 'demo' }));
    const link = pull ? action('Open PR #42', {}) : null;
    const resetAction = reset ? action('Use Settings', { autoReset: 'demo' }) : null;
    const item = {
      dataset: { highlightKey: 'chat:demo' },
      querySelector: selector => selector === '.card-title-row' ? titleRow
        : selector === '.card-actions' ? actions : { insertBefore() {} },
      querySelectorAll: () => link ? [link] : [],
    };
    setupCardMoreActions(item, { id: 'demo', title, later }, resetAction ? { querySelector: () => resetAction } : null);
    const [trigger, menu] = titleRow.children;
    return { trigger, menu, action: key => menu.children.find(child => child.dataset.moreAction === key) };
  }
  function redraw(options) {
    const restore = preserveCardMoreActions(document);
    const previous = document.current;
    document.current = options === null ? null : card(options);
    previous?.menu.hidePopover(); // Removing the old card closes its native popover.
    restore();
    return document.current;
  }
  document.current = card({ reset: true });
  return { document, card, redraw };
}

test('background redraws keep the menu open and retain its selected action with fresh controls', t => {
  const f = fixture(t);
  f.document.current.trigger.click();
  f.document.current.action('reset').focus();
  for (let index = 0; index < 5; index++) {
    const current = f.redraw({ title: `Demo task ${index}`, reset: true, pull: true });
    assert.equal(current.menu.open, true);
    assert.equal(current.trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(f.document.activeElement, current.action('reset'), 'new PR actions must not shift keyboard selection');
    assert.equal(current.action('rename').getAttribute('aria-label'), `Rename task: Demo task ${index}`);
  }
});

test('an unchanged connected menu retains its focus without being reopened', t => {
  const f = fixture(t);
  const current = f.document.current;
  current.trigger.click();
  current.action('note').focus();
  preserveCardMoreActions(f.document)();
  assert.equal(current.menu.opens, 1);
  assert.equal(f.document.activeElement, current.action('note'));
});

test('removed or hidden tasks do not reopen their menus and unavailable actions fall back safely', t => {
  const f = fixture(t);
  f.document.current.trigger.click();
  f.document.current.action('reset').focus();
  const next = f.redraw({ reset: false });
  assert.equal(f.document.activeElement, next.action('rename'));
  const restore = preserveCardMoreActions(f.document);
  next.trigger.visible = false;
  restore();
  assert.equal(next.menu.open, false);
  next.trigger.visible = true;
  next.trigger.click();
  assert.doesNotThrow(() => f.redraw(null));
});

test('Escape and outside dismissal stay closed on later updates', t => {
  const f = fixture(t);
  f.document.current.trigger.click();
  f.document.current.menu.key('Escape');
  assert.equal(f.document.activeElement, f.document.current.trigger);
  assert.equal(f.redraw({}).menu.open, false);
  f.document.current.trigger.click();
  f.document.current.menu.hidePopover();
  assert.equal(f.redraw({}).menu.open, false);
});

test('choosing an action closes before its pending-state redraw and uses the latest handler', t => {
  const f = fixture(t);
  f.document.current.trigger.click();
  const latest = f.redraw({ title: 'Updated demo task' });
  let clicked = false;
  latest.action('later').addEventListener('click', () => {
    clicked = true;
    assert.equal(latest.menu.open, false, 'capture dismissal must precede the action handler');
    assert.equal(f.redraw({ later: true }).menu.open, false);
  });
  latest.action('later').click();
  assert.equal(clicked, true);
});
