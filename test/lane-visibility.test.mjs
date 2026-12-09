import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { columnTasks } from '../public/bulk-done.js';
import { boardEntries, filterEntries, groupProjects, projectKey } from '../public/board-model.js';

const source = readFileSync(new URL('../public/board.js', import.meta.url), 'utf8');
const render = source.slice(source.indexOf('function renderTasks('), source.indexOf('function applyTaskHighlights()'));

test('empty and filtered On Hold stays available and keeps the selected mobile lane', () => {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      hidden: false, textContent: '', innerHTML: '', nextSibling: {},
      classList: { toggle() {} }, setAttribute() {}, removeAttribute() {},
      querySelectorAll: () => [],
    });
    return elements.get(id);
  };
  let tasks = [];
  let search = '';
  const context = vm.createContext({
    $: element, entries: () => boardEntries({ tasks }),
    filters: overrides => ({ today: false, search, ...overrides }),
    filterEntries, groupProjects, projectKey, columnTasks, laneNames: { open: 'Open', later: 'On Hold', resolved: 'Resolved' },
    isTaskEditing: () => false, cardDragging: false, preserveTaskFocus: () => () => {}, preserveCardMoreActions: () => () => {}, document: {},
    board: { autoResolve: { enabled: true } },
    view: 'board', mobileLane: 'later', cardClick: {}, pendingTodos: [], pendingDone: new Set(),
    renderedKey: undefined, motionContext: undefined, selectedProject: '', attentionOnly: false,
    captureCardPositions: () => new Map(), bindProjectLinks() {}, projectTarget: () => null,
    html: String, projectCodexMarkup: () => '', projectRepositoryMarkup: () => '',
    renderLane() {}, columnCollapse: { update() {} }, applyTaskHighlights() {},
    statusFilter: { active: false, update() {} },
    updateCountdowns() {}, updatePendingTaskStates() {}, animateCardPositions() {},
  });
  vm.runInContext(render, context);
  for (const filtered of [false, true]) {
    if (filtered) {
      tasks = [{ id: 'deferred', title: 'Revisit draft', later: true }];
      search = 'no match';
    }
    context.renderTasks(true);
    assert.equal(element('lane-later').hidden, false);
    assert.match(element('mobile-lanes').innerHTML, /aria-selected="true"[^>]*data-lane="later">On Hold<span class="lane-count">0/);
    assert.equal(context.mobileLane, 'later');
    assert.equal(element('bulk-done-later').hidden, true);
    assert.equal(element('bulk-done-open').hidden, true);
  }
});
