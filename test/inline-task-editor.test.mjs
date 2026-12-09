import assert from 'node:assert/strict';
import test from 'node:test';
import { editTaskField, cancelTaskEdit, isTaskEditing } from '../public/inline-task-editor.js';

function fixture(t, kind = 'chat', note = '', overrides = {}) {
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
  const moreAction = overrides.more ? element() : null;
  const preview = element();
  const host = { dataset: { highlightKey: `${kind}:sample-task` }, querySelector: selector =>
    selector === '.card-more-trigger' ? moreAction : selector.includes('[data-note]') ? noteAction : preview };
  document.createElement = element;
  document.querySelectorAll = () => [host];
  for (const [key, value] of Object.entries({ document, getComputedStyle: () => ({}) })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
    t.after(() => { if (original) Object.defineProperty(globalThis, key, original); else delete globalThis[key]; });
  }
  t.after(() => cancelTaskEdit());
  const options = { entry: { kind, task: { id: 'sample-task', note } }, field: 'note',
    target: preview, trigger: noteAction,
    request: async (path, options) => { requests.push([path, JSON.parse(options.body)]); return { saved: true }; },
    apply: data => assert.deepEqual(data, { saved: true }),
    refresh: () => { refreshed = true; },
    ...overrides,
  };
  editTaskField(options);
  const form = preview.replacement;
  const [input, actions] = form.children;
  return { document, requests, form, input, actions: actions.children, noteAction, moreAction, reopen: (trigger = noteAction) => editTaskField({ ...options, trigger, target: null }), refreshed: () => refreshed };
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

test('cancelling a note opened from More returns focus to the visible menu trigger', t => {
  const f = fixture(t, 'chat', '', { more: true });
  f.actions[1].handlers.click();
  assert.equal(isTaskEditing(), false);
  assert.equal(f.document.activeElement, f.moreAction);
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

for (const kind of ['chat', 'todo']) {
  for (const note of ['', 'Existing context']) {
    test(`clicking the same ${kind} note action again cancels ${note ? 'an existing' : 'an empty'} note without saving`, t => {
      const f = fixture(t, kind, note);
      f.input.value = 'Unsaved replacement';
      f.reopen();
      assert.equal(isTaskEditing(), false);
      assert.equal(f.refreshed(), true);
      assert.equal(f.document.activeElement, f.noteAction);
      assert.deepEqual(f.requests, []);
    });
  }
}

test('another note action focuses the current draft without cancelling it', t => {
  const f = fixture(t);
  f.input.value = 'Keep this draft';
  f.reopen({});
  assert.equal(isTaskEditing(), true);
  assert.equal(f.input.value, 'Keep this draft');
  assert.equal(f.document.activeElement, f.input);
  assert.equal(f.refreshed(), false);
  cancelTaskEdit();
});

test('clicking the note action during a save leaves the pending edit intact', async t => {
  let resolveSave;
  const f = fixture(t, 'chat', '', { request: () => new Promise(resolve => { resolveSave = resolve; }) });
  f.input.value = 'Save this note';
  const saving = f.form.handlers.submit({ preventDefault() {} });
  f.reopen();
  assert.equal(isTaskEditing(), true);
  assert.equal(f.refreshed(), false);
  assert.equal(f.input.disabled, true);
  resolveSave({ saved: true });
  await saving;
  assert.equal(isTaskEditing(), false);
  assert.equal(f.refreshed(), true);
});
