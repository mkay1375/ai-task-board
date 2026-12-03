import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileTaskList } from '../public/reconcile-task-list.js';

// A small DOM fixture records detachments, which must not happen to unchanged
// cards or their ancestors when another task changes.
function element(tagName, dataset = {}, children = []) {
  const node = {
    tagName, dataset, children: [], parent: null, detachments: 0,
    get attributes() { return Object.entries(this.dataset).map(([name, value]) => ({ name, value })); },
    setAttribute(name, value) { this.dataset[name] = value; },
    get childNodes() { return this.children; },
    get innerHTML() { return this.children.map(child => child.outerHTML).join(''); },
    get outerHTML() { return JSON.stringify([this.tagName, this.dataset, this.innerHTML]); },
    insertBefore(child, reference) {
      child.remove();
      child.parent = this;
      this.children.splice(reference ? this.children.indexOf(reference) : this.children.length, 0, child);
    },
    replaceChildren(...next) {
      for (const child of [...this.children]) child.remove();
      for (const child of next) this.insertBefore(child, null);
    },
    remove() {
      if (!this.parent) return;
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.parent = null;
      this.detachments++;
    },
  };
  node.replaceChildren(...children);
  return node;
}
const button = label => element('BUTTON', { label });
const card = (id, label) => element('LI', { highlightKey: id }, [button(label)]);
const group = (id, cards) => element('LI', { renderKey: id, renderChildren: '' }, [
  element('H3', { label: id }), element('UL', { renderChildren: '' }, cards),
]);

test('animated project wrappers and cards stay connected across collapsed board updates', () => {
  const project = (collapsed, title) => element('LI', {
    renderKey: 'demo', renderChildren: '', class: collapsed ? 'group project-collapsed' : 'group',
  }, [element('H3'), element('DIV', { renderChildren: '', class: 'project-content' }, [
    element('UL', { renderChildren: '' }, [card('a', title)]),
  ])]);
  const original = project(true, 'Working');
  const wrapper = original.children[1];
  const tasks = wrapper.children[0];
  const task = tasks.children[0];
  const list = element('UL', {}, [original]);
  for (const collapsed of [true, false, true]) {
    reconcileTaskList(list, [project(collapsed, 'Updated')]);
    assert.equal(list.children[0], original);
    assert.equal(original.children[1], wrapper);
    assert.equal(wrapper.children[0], tasks);
    assert.equal(tasks.children[0], task);
    assert.equal(original.dataset.class, collapsed ? 'group project-collapsed' : 'group');
  }
  assert.equal(wrapper.detachments + tasks.detachments + task.detachments, 0);
});

test('live updates retain hovered card shells, children, focus targets, and ancestor groups', () => {
  const hovered = card('waiting', 'Choose a layout');
  const titleButton = hovered.children[0];
  const project = group('demo', [hovered, card('other', 'Working')]);
  const list = element('UL', {}, [project]);
  const cards = project.children[1];
  hovered.dataset.highlightStartedAt = '100';
  for (let index = 0; index < 5; index++) {
    reconcileTaskList(list, [group('demo', [card('waiting', 'Choose a layout'), card('other', `Working ${index}`)])]);
    assert.equal(list.children[0], project);
    assert.equal(project.children[1], cards);
    assert.equal(cards.children[0], hovered);
    assert.equal(hovered.children[0], titleButton);
  }
  assert.equal(hovered.dataset.highlightStartedAt, '100');
  assert.equal(hovered.detachments + titleButton.detachments + project.detachments + cards.detachments, 0);
});

test('changed card content and handlers update in place; ordering and removal remain correct', () => {
  const original = card('a', 'Old title');
  const second = card('b', 'Second');
  const parent = element('UL', {}, [original, second]);
  const changed = card('a', 'New title');
  const clicked = [];
  changed.children[0].click = () => clicked.push('new handler');
  reconcileTaskList(parent, [changed, card('b', 'Second')]);
  assert.equal(parent.children[0], original);
  assert.equal(original.detachments, 0);
  assert.equal(original.children[0].dataset.label, 'New title');
  original.children[0].click();
  assert.deepEqual(clicked, ['new handler']);
  reconcileTaskList(parent, [card('b', 'Second'), card('a', 'New title')]);
  assert.deepEqual(parent.children, [second, original]);
  reconcileTaskList(parent, [card('b', 'Second')]);
  assert.deepEqual(parent.children, [second]);
  assert.equal(original.parent, null);
});
