import assert from 'node:assert/strict';
import test from 'node:test';
import { createTaskTextUpdates } from '../public/task-text-updates.js';

// Track connected-node removals: removing either an indicator or its ancestor
// restarts CSS animation and can briefly blank a clipped runtime fill.
function element(className, children = [], { dataset = {}, title = '', text = '', progress = '' } = {}) {
  const node = {
    className, dataset, title, childNodes: [], parent: null, detachments: 0, text,
    style: {
      progress,
      setProperty(name, value) { assert.equal(name, '--runtime-progress'); this.progress = value; },
      getPropertyValue(name) { assert.equal(name, '--runtime-progress'); return this.progress; },
    },
    get innerHTML() { return this.text + this.childNodes.map(child => child.outerHTML).join(''); },
    get outerHTML() { return JSON.stringify([this.className, this.dataset, this.title, this.style.progress, this.innerHTML]); },
    get textContent() { return this.text + this.childNodes.map(child => child.textContent).join(''); },
    set textContent(value) { this.replaceChildren(); this.text = value; },
    get isConnected() { return this.parent ? this.parent.isConnected : Boolean(this.connectedRoot); },
    querySelector(selector) {
      const matches = child => selector === '[data-running-start]' ? child.dataset.runningStart !== undefined
        : selector.slice(1).split('.').every(name => child.className.split(' ').includes(name));
      for (const child of this.childNodes) {
        if (matches(child)) return child;
        const found = child.querySelector(selector);
        if (found) return found;
      }
      return null;
    },
    insertBefore(child, reference) {
      child.remove();
      child.parent = this;
      this.childNodes.splice(reference ? this.childNodes.indexOf(reference) : this.childNodes.length, 0, child);
    },
    replaceChildren(...next) {
      for (const child of [...this.childNodes]) child.remove();
      for (const child of next) this.insertBefore(child, null);
    },
    remove() {
      if (!this.parent) return;
      if (this.isConnected) this.detachments++;
      this.parent.childNodes.splice(this.parent.childNodes.indexOf(this), 1);
      this.parent = null;
    },
  };
  node.replaceChildren(...children);
  return node;
}

function card({ start = '1000', progress = '20%', phase = '0', title = 'Demo task', note = '', running = true } = {}) {
  const timer = element('running-time', [], { dataset: { runningStart: start }, text: progress });
  const status = element(`status ${running ? 'progress' : 'complete'}`, [
    element(running ? 'status-dot' : 'icon'),
    element('status-label', [], { text: running ? 'Codex running' : 'Turn completed' }),
    ...(running && start ? [timer] : []),
  ], { title: running ? 'Codex running' : 'Turn completed' });
  return element('task-card', [
    element('card-title-row', [element('title', [], { text: title })]),
    ...(note ? [element('task-note', [], { text: note })] : []),
    element('card-footer', [status, element('card-actions')]),
    ...(running && start ? [element('task-runtime', [element('task-runtime-fill')], {
      dataset: { runtimeStart: start, runtimePhase: phase }, progress,
    })] : []),
  ]);
}

const updater = () => createTaskTextUpdates({ document: {
  hidden: true, addEventListener() {}, defaultView: { addEventListener() {} },
} }).update;

test('board refreshes retain connected running indicators while timers, text and controls update', () => {
  const current = card();
  current.connectedRoot = true;
  const footer = current.querySelector('.card-footer');
  const status = current.querySelector('.status.progress');
  const dot = current.querySelector('.status-dot');
  const runtime = current.querySelector('.task-runtime');
  const fill = current.querySelector('.task-runtime-fill');
  const update = updater();
  const clicked = [];
  for (let index = 1; index <= 3; index++) {
    const next = card({ progress: `${20 + index}%`, phase: '1', title: `Title ${index}`, note: index % 2 ? 'New note' : '' });
    next.querySelector('.card-actions').click = () => clicked.push(index);
    const expected = next.innerHTML;
    update(current, next);
    assert.equal(current.innerHTML, expected);
    assert.equal(current.querySelector('.card-footer'), footer);
    assert.equal(current.querySelector('.status.progress'), status);
    assert.equal(current.querySelector('.status-dot'), dot);
    assert.equal(current.querySelector('.task-runtime'), runtime);
    assert.equal(current.querySelector('.task-runtime-fill'), fill);
    assert.equal(runtime.style.progress, `${20 + index}%`);
    assert.equal(runtime.dataset.runtimePhase, '1');
    assert.equal(status.querySelector('[data-running-start]').textContent, `${20 + index}%`);
    current.querySelector('.card-actions').click();
  }
  assert.deepEqual(clicked, [1, 2, 3], 'fresh controls use the latest task state');
  assert.equal(footer.detachments + status.detachments + dot.detachments + runtime.detachments + fill.detachments, 0);
});

test('a new turn replaces its indicators and completion removes the running state', () => {
  const update = updater();
  const current = card();
  const dot = current.querySelector('.status-dot');
  const runtime = current.querySelector('.task-runtime');
  update(current, card({ start: '2000', progress: '0%' }));
  assert.notEqual(current.querySelector('.status-dot'), dot);
  assert.notEqual(current.querySelector('.task-runtime'), runtime);
  assert.equal(current.querySelector('[data-running-start]').dataset.runningStart, '2000');
  update(current, card({ running: false }));
  assert.equal(current.querySelector('.status-dot'), null);
  assert.equal(current.querySelector('.task-runtime'), null);
  assert.equal(current.querySelector('.status.complete').title, 'Turn completed');
  update(current, card({ start: '3000' }));
  assert.equal(current.querySelector('.task-runtime').dataset.runtimeStart, '3000');
});

test('running tasks without a known start keep their pulse until timing becomes available', () => {
  const update = updater();
  const current = card({ start: '' });
  const dot = current.querySelector('.status-dot');
  update(current, card({ start: '', note: 'New note' }));
  assert.equal(current.querySelector('.status-dot'), dot);
  update(current, card());
  assert.notEqual(current.querySelector('.status-dot'), dot);
  assert.equal(current.querySelector('.task-runtime').dataset.runtimeStart, '1000');
});
