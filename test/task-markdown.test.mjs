import assert from 'node:assert/strict';
import test from 'node:test';
import markdownIt from 'markdown-it';
import { createTaskMarkdown } from '../public/task-markdown.js';

const { renderTitle, renderNote } = createTaskMarkdown(markdownIt);

test('titles render inline Markdown without nesting links inside task controls', () => {
  assert.equal(renderTitle('**Fix** _small_ `bug` ~~today~~'), '<strong>Fix</strong> <em>small</em> <code>bug</code> <s>today</s>');
  assert.equal(renderTitle('[Docs](https://example.com) https://example.com'), 'Docs https://example.com');
  assert.equal(renderTitle('# Heading'), '# Heading');
});

test('only explicitly pending titles render a decorative placeholder with an accessible label', () => {
  const pending = renderTitle('Untitled Codex chat', { pending: true });
  assert.match(pending, /class="task-title-placeholder" aria-hidden="true"/);
  assert.match(pending, /class="sr-only">Waiting for a title<\/span>/);
  assert.doesNotMatch(pending, /Untitled Codex chat/);
  assert.equal(renderTitle('Untitled Codex chat'), 'Untitled Codex chat', 'a real title may use the fallback wording');
  assert.equal(renderTitle('**Named** task', { pending: false }), '<strong>Named</strong> task');
});

test('notes render blocks and safe links', () => {
  const result = renderNote('**Plan**\nNext step\n\n- Review\n- Ship\n\n```js\nconst ready = true;\n```\n\n[Docs](https://example.com)');
  assert.match(result, /<strong>Plan<\/strong><br>\nNext step/);
  assert.match(result, /<ul>\n<li>Review<\/li>\n<li>Ship<\/li>\n<\/ul>/);
  assert.match(result, /<pre><code class="language-js">const ready = true;/);
  assert.match(result, /href="https:\/\/example.com" target="_blank" rel="noopener noreferrer"/);
});

test('task Markdown escapes HTML, rejects unsafe URLs and avoids remote images', () => {
  for (const render of [renderTitle, renderNote]) {
    const result = render('<script>alert(1)</script> [click](javascript:alert(1)) ![preview](https://example.com/image.png)');
    assert.doesNotMatch(result, /<script|<img|href="javascript:/);
    assert.match(result, /&lt;script&gt;/);
    assert.match(result, /preview/);
  }
});
