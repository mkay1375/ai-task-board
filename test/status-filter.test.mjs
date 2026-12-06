import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { setupStatusFilter } from '../public/status-filter.js';
import { boardEntries, filterEntries, taskStatusFilters } from '../public/board-model.js';

function fixture(saved = null, blocked = false) {
  const elements = new Map();
  const document = { listeners: {}, defaultView: { innerWidth: 1000, innerHeight: 800, addEventListener() {} },
    addEventListener(type, handler) { this.listeners[type] = handler; },
    getElementById: id => element(id) };
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      id, hidden: true, checked: false, style: {}, attributes: {}, listeners: {}, ownerDocument: document,
      classList: { toggle() {} },
      addEventListener(type, handler) { this.listeners[type] = handler; },
      setAttribute(name, value) { this.attributes[name] = value; },
      getBoundingClientRect: () => ({ top: 100, right: 424 }),
      focus() { document.activeElement = this; },
      querySelectorAll: () => [],
      contains(target) { return target === this || target.id?.startsWith('status-') || target.id === 'all-statuses'; },
    });
    return elements.get(id);
  }
  let entries = boardEntries({ tasks: [
    { id: 'wait', codexStatus: 'Waiting for input' },
    { id: 'run', codexStatus: 'Codex running' },
    { id: 'done', manualDone: true },
  ] });
  let changes = 0;
  const storage = () => {
    if (blocked) throw new Error('Storage disabled');
    return { getItem: () => saved, setItem: (key, value) => { saved = value; } };
  };
  const controller = setupStatusFilter(element('status-filter'), element('active-status-filters'), () => { changes++; update(); }, storage);
  function update() { controller.update(entries, filterEntries(entries, { today: false, statuses: controller.value }).length); }
  update();
  return { element, controller, document, saved: () => saved, changes: () => changes,
    check(id, checked) {
      if (id === 'all') {
        element('all-statuses').checked = checked;
        element('all-statuses').listeners.change();
      } else element('status-options').listeners.change({ target: { value: id, checked } });
    },
    scope(next) { entries = next; update(); },
  };
}

test('status selection persists, all becomes indeterminate, and counts exclude the status selection', () => {
  const f = fixture();
  assert.equal(f.controller.value, null);
  assert.equal(f.element('all-statuses').checked, true);
  f.check('all', false);
  assert.deepEqual(f.controller.value, []);
  assert.equal(f.element('status-result-count').textContent, '0 tasks shown');
  f.check('attention', true);
  f.check('running', true);
  assert.deepEqual(f.controller.value, ['attention', 'running']);
  assert.equal(f.element('all-statuses').indeterminate, true);
  assert.equal(f.element('status-result-count').textContent, '2 tasks shown');
  assert.equal(f.element('status-count-resolved').textContent, 1);
  assert.equal(f.element('all-status-count').textContent, 3);
  assert.equal(f.element('active-status-filters').hidden, false);
  assert.match(f.element('status-chips').innerHTML, /Remove Running filter/);
  assert.deepEqual(fixture(f.saved()).controller.value, ['attention', 'running']);
  f.controller.value.push('resolved');
  assert.deepEqual(f.controller.value, ['attention', 'running']);
  f.scope(boardEntries({ tasks: [{ id: 'running', codexStatus: 'Codex running' }] }));
  assert.equal(f.element('status-count-attention').textContent, 0);
  assert.equal(f.element('status-result-count').textContent, '1 task shown');
  f.check('all', true);
  assert.equal(f.controller.value, null);
  assert.equal(f.element('all-statuses').indeterminate, false);
  assert.equal(f.element('active-status-filters').hidden, true);
});

test('invalid saved preferences fall back to all, intentional empty preferences survive, and blocked storage works', () => {
  for (const saved of ['invalid', '{}', '[null]', '["unknown"]', '["running",3]']) {
    assert.equal(fixture(saved).controller.value, null);
  }
  const empty = fixture('[]');
  assert.deepEqual(empty.controller.value, []);
  assert.equal(empty.element('all-statuses').indeterminate, false);
  empty.controller.reset();
  assert.equal(empty.controller.value, null);
  assert.equal(JSON.parse(empty.saved()).length, taskStatusFilters.length);
  const blocked = fixture(null, true);
  blocked.check('running', false);
  assert.equal(blocked.controller.value.includes('running'), false);
  assert.equal(blocked.changes(), 1);
});

test('the picker closes with Escape, outside clicks, focus departure, and Done', () => {
  const f = fixture();
  const open = () => f.element('status-trigger').listeners.click();
  const closed = () => {
    assert.equal(f.element('status-panel').hidden, true);
    assert.equal(f.element('status-trigger').attributes['aria-expanded'], 'false');
  };
  open();
  assert.equal(f.element('status-panel').hidden, false);
  assert.equal(f.document.activeElement.id, 'all-statuses');
  let prevented = false;
  f.document.listeners.keydown({ key: 'Escape', preventDefault() { prevented = true; } });
  closed();
  assert.equal(prevented, true);
  assert.equal(f.document.activeElement.id, 'status-trigger');
  open();
  f.document.listeners.pointerdown({ target: { id: 'search' } });
  closed();
  open();
  f.document.listeners.focusin({ target: { id: 'instance-filter' } });
  closed();
  open();
  f.element('done-status').listeners.click();
  closed();
  assert.equal(f.document.activeElement.id, 'status-trigger');
});

test('clearing filters recovers both current tasks and loaded history', () => {
  const source = readFileSync(new URL('../public/board.js', import.meta.url), 'utf8');
  const clear = source.slice(source.indexOf('function clearTaskFilters()'), source.indexOf('function renderTasks('));
  const now = new Date(2026, 11, 6, 12);
  const entries = boardEntries({ tasks: [
    { id: 'today', project: 'demo', updatedAt: now.getTime() / 1000, codexStatus: 'Codex running' },
    { id: 'history', project: 'demo', updatedAt: now.getTime() / 1000 - 86400, manualDone: true },
  ] });
  const search = { value: 'no matches', focus() { this.focused = true; } };
  const instance = { value: 'other' };
  const context = vm.createContext({ selectedProject: 'other', attentionOnly: true,
    $: id => id === 'search' ? search : instance, todayFilter: { checked: true },
    statusFilter: { value: [], reset() { this.value = null; } } });
  const visible = () => filterEntries(entries, { project: context.selectedProject, attention: context.attentionOnly,
    instance: instance.value, search: search.value, today: context.todayFilter.checked, statuses: context.statusFilter.value }, now);
  assert.equal(visible().length, 0);
  vm.runInContext(clear + '\nclearTaskFilters();', context);
  assert.deepEqual(visible().map(entry => entry.task.id), ['today', 'history']);
  assert.equal(search.focused, true);
});
