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
