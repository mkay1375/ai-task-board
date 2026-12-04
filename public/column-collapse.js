export function setupColumnCollapse(root, controls, notify = () => {}, storage = () => localStorage) {
  const key = 'ai-board-collapsed-columns';
  const lanes = [...root.querySelectorAll('.lane')];
  const ids = lanes.map(lane => lane.id.replace('lane-', ''));
  let collapsed = new Set(['later', 'resolved']);
  let entries = [];
  try {
    const saved = JSON.parse(storage().getItem(key));
    if (Array.isArray(saved)) collapsed = new Set(saved.filter(id => ids.includes(id)));
  } catch {}
  for (const lane of lanes) {
    const header = lane.querySelector('.lane-header');
    const heading = lane.querySelector('.lane-heading');
    const button = document.createElement('button');
    button.className = 'column-toggle';
    const title = heading.querySelector('h2');
    // Keep the heading semantics outside the button's phrasing content.
    const label = document.createElement('span');
    label.className = 'column-name';
    label.textContent = title.textContent;
    title.textContent = '';
    heading.replaceChild(label, title);
    heading.before(title);
    title.className = 'column-heading';
    title.append(button);
    button.append(heading);
    const glyph = document.createElement('span');
    glyph.className = 'column-glyph';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.innerHTML = '<svg class="icon" viewBox="0 0 24 24"><path d="m8 7 5 5-5 5M17 5v14"/></svg>';
    const attention = document.createElement('span');
    attention.className = 'column-attention';
    button.append(glyph, attention);
    const body = document.createElement('div');
    body.className = 'column-body';
    body.id = `${lane.id}-body`;
    for (const child of [...lane.children]) if (child !== header) body.append(child);
    lane.append(body);
    button.setAttribute('aria-controls', body.id);
    button.addEventListener('click', () => {
      const next = new Set(collapsed);
      const id = lane.id.replace('lane-', '');
      if (!next.delete(id)) next.add(id);
      change(next, `${label.textContent} ${next.has(id) ? 'collapsed' : 'expanded'}.`);
      if (!next.has(id) && matchMedia('(max-width:760px)').matches) lane.scrollIntoView({ block: 'nearest', inline: 'start' });
    });
  }
  function update(nextEntries = entries) {
    entries = nextEntries;
    for (const lane of lanes) {
      const id = lane.id.replace('lane-', '');
      const closed = collapsed.has(id);
      const button = lane.querySelector('.column-toggle');
      const name = lane.querySelector('.column-name').textContent;
      const count = lane.querySelector('.lane-count').textContent;
      const attentionCount = entries.filter(entry => entry.lane === id && entry.status.attention).length;
      const badge = lane.querySelector('.column-attention');
      badge.textContent = `⚠ ${attentionCount}`;
      badge.hidden = !attentionCount;
      badge.title = `${attentionCount} tasks need attention`;
      lane.classList.toggle('column-collapsed', closed);
      lane.querySelector('.column-body').hidden = closed;
      button.setAttribute('aria-expanded', String(!closed));
      button.setAttribute('aria-label', `${closed ? 'Expand' : 'Collapse'} ${name}, ${count} tasks, ${attentionCount} need attention`);
      button.title = `${closed ? 'Expand' : 'Collapse'} ${name}`;
    }
    const visible = lanes.filter(lane => !lane.hidden);
    const count = visible.filter(lane => collapsed.has(lane.id.replace('lane-', ''))).length;
    controls.querySelector('#focus-open').setAttribute('aria-pressed', String(count === visible.length - 1 && !collapsed.has('open')));
    controls.querySelector('[role="status"]').textContent = count ? `${count} ${count === 1 ? 'column' : 'columns'} collapsed · Layout saved on this device` : 'All columns expanded';
  }
  function save() { try { storage().setItem(key, JSON.stringify([...collapsed])); } catch {} }
  function change(next, message) {
    const previous = collapsed;
    collapsed = next;
    save(); update();
    notify(message, () => { collapsed = previous; save(); update(); });
  }
  controls.querySelector('#focus-open').addEventListener('click', () => {
    change(new Set(ids.filter(id => id !== 'open')), 'Open focused. Other columns collapsed.');
    root.querySelector('#lane-open').scrollIntoView({ block: 'nearest', inline: 'start' });
  });
  controls.querySelector('#expand-columns').addEventListener('click', () => change(new Set(), 'All columns expanded.'));
  update();
  return { update };
}
