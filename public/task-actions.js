const svgNamespace = 'http://www.w3.org/2000/svg';

export function setTaskAction(element, icon, label, taskTitle) {
  const svg = document.createElementNS(svgNamespace, 'svg');
  const use = document.createElementNS(svgNamespace, 'use');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `#task-icon-${icon}`);
  svg.append(use);
  element.replaceChildren(svg);
  element.title = label;
  element.setAttribute('aria-label', `${label}: ${taskTitle}`);
}

export function initializeTheme(select) {
  let theme = 'system';
  try { theme = localStorage.getItem('ai-board-theme') || 'system'; } catch {}
  if (!['system', 'light', 'dark'].includes(theme)) theme = 'system';
  document.documentElement.dataset.theme = theme;
  if (select) {
    select.value = theme;
    select.addEventListener('change', () => {
      document.documentElement.dataset.theme = select.value;
      try { localStorage.setItem('ai-board-theme', select.value); } catch {}
    });
  }
}
