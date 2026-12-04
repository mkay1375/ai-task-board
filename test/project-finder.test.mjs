import test from 'node:test';
import assert from 'node:assert/strict';
import { filterProjects, setupProjectFinder } from '../public/project-finder.js';

test('searches saved names, paths and instances independently of task activity', () => {
  const projects = [
    { name: 'Atlas', path: '/workspace/atlas', instanceId: 'personal', instanceName: 'Personal' },
    { name: 'Atlas', path: '/workspace/clients/atlas', instanceId: 'work', instanceName: 'Work' },
  ];
  assert.equal(filterProjects(projects, '').length, 2);
  assert.deepEqual(filterProjects(projects, ' ATLAS personal '), [projects[0]]);
  assert.deepEqual(filterProjects(projects, 'clients'), [projects[1]]);
  assert.deepEqual(filterProjects(projects, 'atlas', 'personal'), [projects[0]]);
  assert.deepEqual(filterProjects(projects, 'missing'), []);
});

test('loads enabled instances, binds new-conversation links, caches and preserves healthy results on refresh failure', async t => {
  class Element {
    constructor() { this.value = ''; this.children = []; this.events = {}; this.attrs = {}; this.classList = { toggle() {} }; }
    addEventListener(name, fn) { this.events[name] = fn; }
    replaceChildren(...children) { this.children = children; }
    append(child) { this.children.push(child); }
    setAttribute(key, value) { this.attrs[key] = value; }
    removeAttribute(key) { delete this.attrs[key]; }
    querySelector(selector) { return this.parts[selector]; }
    querySelectorAll() { return this.children.filter(child => child.tag === 'a'); }
    set innerHTML(value) { this.parts = Object.fromEntries(['strong', 'small', '.saved-project-instance'].map(key => [key, new Element()])); }
    showModal() { this.open = true; }
    close() { this.open = false; this.events.close?.(); }
    focus() {}
    scrollIntoView() {}
    click() { this.clicked = true; }
  }
  const ids = ['project-finder', 'project-query', 'project-instance', 'project-results', 'project-status', 'project-count', 'go-to-project', 'close-project-finder', 'refresh-projects'];
  const elements = Object.fromEntries(ids.map(id => [id, new Element()]));
  const originalDocument = globalThis.document;
  const originalOption = globalThis.Option;
  globalThis.document = {
    getElementById: id => elements[id],
    querySelector: () => elements['project-finder'].open ? elements['project-finder'] : null,
    createElement: tag => Object.assign(new Element(), { tag }),
    addEventListener() {},
  };
  globalThis.Option = class {};
  t.after(() => { globalThis.document = originalDocument; globalThis.Option = originalOption; });
  const calls = [];
  let fail = false;
  setupProjectFinder({
    getInstances: () => [{ id: 'one', name: 'Personal', enabled: true }, { id: 'two', name: 'Work', enabled: true }, { id: 'paused', enabled: false }],
    request: async path => {
      calls.push(path);
      if (fail && path.endsWith('two')) throw new Error('Offline');
      return [{ name: 'Atlas', path: '/workspace/atlas', projectOpenUrl: `codex://new?path=${encodeURIComponent('/workspace/atlas')}` }];
    },
    bindOpen: (link, url) => { link.launchUrl = url; },
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  elements['go-to-project'].events.click();
  await settle();
  assert.equal(calls.length, 2);
  assert.equal(elements['project-results'].children.length, 2);
  const link = elements['project-results'].children[0];
  assert.equal(link.launchUrl, 'codex://new?path=%2Fworkspace%2Fatlas');
  elements['project-query'].events.keydown({ key: 'Enter', preventDefault() {} });
  assert.equal(link.clicked, true);
  elements['project-finder'].close();
  elements['go-to-project'].events.click();
  await settle();
  assert.equal(calls.length, 2);
  fail = true;
  elements['refresh-projects'].events.click();
  await settle();
  assert.equal(calls.length, 4);
  assert.match(elements['project-status'].textContent, /Could not refresh Work/);
  assert.equal(elements['project-results'].children.length, 2);
});
