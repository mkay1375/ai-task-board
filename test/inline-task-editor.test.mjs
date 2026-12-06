import assert from 'node:assert/strict';
import test from 'node:test';
import { editTaskField, cancelTaskEdit, isTaskEditing } from '../public/inline-task-editor.js';

function fixture(t, kind = 'chat', note = '') {
  const requests = [];
  let refreshed = false;
  const document = { activeElement: null };
  const element = () => ({
    style: {}, attributes: {}, children: [], handlers: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    addEventListener(name, handler) { this.handlers[name] = handler; },
    append(...children) { this.children.push(...children); },
    replaceWith(node) { this.replacement = node; },
    focus() { document.activeElement = this; },
    closest() { return null; },
  });
  const noteAction = element();
  const preview = element();
  const host = { dataset: { highlightKey: `${kind}:sample-task` }, querySelector: selector =>
    selector.includes('[data-note]') ? noteAction : preview };
  document.createElement = element;
  document.querySelectorAll = () => [host];
  for (const [key, value] of Object.entries({ document, getComputedStyle: () => ({}) })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
    t.after(() => { if (original) Object.defineProperty(globalThis, key, original); else delete globalThis[key]; });
  }
  t.after(() => cancelTaskEdit());
  editTaskField({ entry: { kind, task: { id: 'sample-task', note } }, field: 'note',
    target: preview, trigger: noteAction,
    request: async (path, options) => { requests.push([path, JSON.parse(options.body)]); return { saved: true }; },
    apply: data => assert.deepEqual(data, { saved: true }),
    refresh: () => { refreshed = true; },
  });
  const form = preview.replacement;
  const [input, actions] = form.children;
  return { document, requests, form, input, actions: actions.children, noteAction, refreshed: () => refreshed };
}

test('cancelling an empty note keeps the compact controls and returns focus to the visible note action', t => {
  const f = fixture(t);
  assert.equal(isTaskEditing(), true);
  assert.deepEqual(f.actions.map(action => [action.type, action.attributes['aria-label']]),
    [['submit', 'Save note'], ['button', 'Cancel editing']]);
  f.input.value = 'Unsaved context';
  f.actions[1].handlers.click();
  assert.equal(isTaskEditing(), false);
  assert.equal(f.refreshed(), true);
  assert.equal(f.document.activeElement, f.noteAction);
  assert.deepEqual(f.requests, []);
});

for (const kind of ['chat', 'todo']) {
  test(`clearing a ${kind} note saves through the existing endpoint and focuses its note action`, async t => {
    const f = fixture(t, kind, 'Context to remove');
    f.input.value = '  ';
    await f.form.handlers.submit({ preventDefault() {} });
    assert.deepEqual(f.requests, [[`/api/${kind === 'todo' ? 'todos' : 'tasks'}/sample-task/note`, { note: '' }]]);
    assert.equal(isTaskEditing(), false);
    assert.equal(f.refreshed(), true);
    assert.equal(f.document.activeElement, f.noteAction);
    assert.equal(f.form.attributes['aria-busy'], undefined);
  });
}
