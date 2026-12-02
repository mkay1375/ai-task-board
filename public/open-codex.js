export function bindOpenInCodex(link, url) {
  link.hidden = !url;
  if (url) link.href = `/open-codex#${new URLSearchParams({ chat: url })}`;
  else link.removeAttribute('href');
}
