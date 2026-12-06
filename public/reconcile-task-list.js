// Preserve connected cards and their hover/focus state during background updates.
export function reconcileTaskList(parent, candidates, updateCard) {
  const key = node => node.dataset.renderKey || node.dataset.highlightKey;
  const previous = [...parent.children];
  const keyed = new Map(previous.filter(node => key(node)).map(node => [key(node), node]));
  const retained = new Set();
  candidates.forEach((candidate, index) => {
    const candidateKey = key(candidate);
    const current = candidateKey ? keyed.get(candidateKey) : previous[index];
    let node = candidate;
    if (current && current.tagName === candidate.tagName && key(current) === candidateKey) {
      if (candidate.dataset.renderChildren !== undefined) {
        // Group shells stay connected too; moving cards into fresh groups would
        // reset hover even if the same card nodes were reused.
        for (const attr of candidate.attributes) current.setAttribute(attr.name, attr.value);
        reconcileTaskList(current, [...candidate.children], updateCard);
        node = current;
      } else if (candidate.dataset.highlightKey) {
        if (current.innerHTML !== candidate.innerHTML) {
          if (updateCard) updateCard(current, candidate);
          else current.replaceChildren(...candidate.childNodes);
        }
        if (candidate.dataset.motionAlias) current.dataset.motionAlias = candidate.dataset.motionAlias;
        else delete current.dataset.motionAlias;
        node = current;
      } else if (current.outerHTML === candidate.outerHTML) {
        node = current;
      }
    }
    retained.add(node);
    if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] || null);
  });
  for (const node of previous) if (!retained.has(node)) node.remove();
}
