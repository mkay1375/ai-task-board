import assert from 'node:assert/strict';
import test from 'node:test';
import { appendPullSuggestions } from '../public/pull-suggestions.js';

function fixture() {
  const document = {
    createElement(tagName) {
      return { tagName, ownerDocument: document, children: [], attributes: {}, handlers: {},
        append(...children) { this.children.push(...children); },
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(name, callback) { this.handlers[name] = callback; } };
    },
  };
  return document.createElement('div');
}

const suggestion = { url: 'https://github.com/demo/widget/pull/42', number: 42, repository: 'demo/widget' };

test('PR mentions stay unlinked until the user opens the confirmation flow', () => {
  const root = fixture();
  const calls = [];
  appendPullSuggestions(root, { pullSuggestions: [suggestion] }, (...args) => calls.push(args));
  assert.equal(calls.length, 0);
  const [section] = root.children;
  assert.match(section.children[1].textContent, /references/);
  const [inspect, confirm] = section.children[2].children;
  assert.equal(inspect.href, suggestion.url);
  assert.equal(inspect.target, '_blank');
  assert.equal(inspect.rel, 'noopener noreferrer');
  assert.match(inspect.attributes['aria-label'], /^View/);
  assert.match(confirm.attributes['aria-label'], /^Link/);
  confirm.handlers.click();
  assert.deepEqual(calls, [[suggestion, confirm]]);
});

test('confirmed links and tasks without suggestions omit the suggestion controls', () => {
  for (const task of [{}, { pullSuggestions: [] }, { pull: { number: 42 }, pullSuggestions: [suggestion] }]) {
    const root = fixture();
    appendPullSuggestions(root, task, () => assert.fail('Unexpected link'));
    assert.equal(root.children.length, 0);
  }
});
