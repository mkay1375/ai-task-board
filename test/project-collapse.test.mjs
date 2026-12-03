import assert from 'node:assert/strict';
import test from 'node:test';
import { setupProjectCollapse } from '../public/project-collapse.js';

function fixture(saved) {
  let click;
  const storage = { getItem: () => saved, setItem: (key, value) => { saved = value; } };
  const root = { addEventListener: (type, handler) => { click = handler; }, contains: () => true };
  const collapsed = setupProjectCollapse(root, () => storage);
  const key = JSON.stringify(['open', 'demo/project']);
  const classes = new Set();
  const group = { classList: { toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) } };
  const attributes = {};
  const button = {
    dataset: { projectCollapse: key, projectName: 'Demo Project' },
    closest: () => group,
    setAttribute: (name, value) => { attributes[name] = value; },
  };
  return { root, storage, key, collapsed, classes, attributes,
    toggle: () => click({ target: { closest: () => button } }),
    unrelated: () => click({ target: { closest: () => null } }),
  };
}

test('projects toggle independently by lane and persist across board reloads', () => {
  const f = fixture(null);
  assert.equal(f.collapsed(f.key), false);
  f.toggle();
  assert.equal(f.collapsed(f.key), true);
  assert.equal(f.collapsed(JSON.stringify(['resolved', 'demo/project'])), false);
  assert.ok(f.classes.has('project-collapsed'));
  assert.equal(f.attributes['aria-expanded'], 'false');
  assert.equal(f.attributes['aria-label'], 'Expand Demo Project');
  const reloaded = setupProjectCollapse(f.root, () => f.storage);
  assert.equal(reloaded(f.key), true);
  // Use a fresh fixture because the reloaded controller replaces the root handler.
  const restored = fixture(f.storage.getItem());
  restored.toggle();
  assert.equal(restored.collapsed(f.key), false);
  assert.equal(restored.attributes['aria-expanded'], 'true');
  assert.equal(restored.attributes['aria-label'], 'Collapse Demo Project');
  assert.deepEqual(JSON.parse(restored.storage.getItem()), []);
});

test('invalid or unavailable storage leaves projects usable and links do not toggle them', () => {
  for (const saved of ['broken', '{}', '[null, 3]']) {
    const f = fixture(saved);
    assert.equal(f.collapsed(f.key), false);
    f.unrelated();
    assert.equal(f.collapsed(f.key), false);
    f.toggle();
    assert.equal(f.collapsed(f.key), true);
  }
  const f = fixture(null);
  const collapsed = setupProjectCollapse(f.root, () => { throw new Error('Storage disabled'); });
  f.toggle();
  assert.equal(collapsed(f.key), true);
});
