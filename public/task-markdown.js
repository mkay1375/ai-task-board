export function createTaskMarkdown(markdownIt) {
  const markdown = markdownIt({ html: false, breaks: true, linkify: true });
  markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content);
  markdown.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
    if (env?.title) return '';
    tokens[index].attrSet('target', '_blank');
    tokens[index].attrSet('rel', 'noopener noreferrer');
    return renderer.renderToken(tokens, index, options);
  };
  markdown.renderer.rules.link_close = (tokens, index, options, env, renderer) =>
    env?.title ? '' : renderer.renderToken(tokens, index, options);
  return {
    markdown,
    // Titles already sit inside a task-opening link or button.
    renderTitle: (text, { pending = false } = {}) => pending
      ? '<span class="task-title-placeholder" aria-hidden="true"></span><span class="sr-only">Waiting for a title</span>'
      : markdown.renderInline(text || '', { title: true }),
    renderNote: text => markdown.render(text || ''),
  };
}
