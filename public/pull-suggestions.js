// A chat reference is a suggestion, not proof that the chat owns the PR.
export function appendPullSuggestions(root, task, onLink) {
  if (task.pull || !task.pullSuggestions?.length) return;
  const document = root.ownerDocument;
  const section = document.createElement('section');
  section.className = 'detail-section pull-suggestions';
  const title = document.createElement('h3');
  title.textContent = 'PRs mentioned in this chat';
  const explanation = document.createElement('p');
  explanation.className = 'pull-suggestions-note';
  explanation.textContent = 'These links are references. Link a PR only if it belongs to this task.';
  section.append(title, explanation);
  for (const suggestion of task.pullSuggestions) {
    const row = document.createElement('div');
    row.className = 'property pull-suggestion';
    const inspect = document.createElement('a');
    inspect.className = 'link-control';
    inspect.href = suggestion.url;
    inspect.target = '_blank';
    inspect.rel = 'noopener noreferrer';
    inspect.textContent = `${suggestion.repository} #${suggestion.number}`;
    inspect.setAttribute('aria-label', `View ${suggestion.repository} PR #${suggestion.number} on GitHub`);
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'btn quiet';
    link.textContent = `Link PR #${suggestion.number}`;
    link.setAttribute('aria-label', `Link ${suggestion.repository} PR #${suggestion.number} to this task`);
    link.addEventListener('click', () => onLink(suggestion, link));
    row.append(inspect, link);
    section.append(row);
  }
  root.append(section);
}
