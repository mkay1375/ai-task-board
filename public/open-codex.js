const pending = new Set();

export async function requestOpenInCodex(url) {
  const response = await fetch('/api/open-codex', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  if (!response.ok) {
    const body = await response.json();
    throw new Error(body.error || 'Could not open Codex.');
  }
}

export function bindOpenInCodex(link, url, onError) {
  link.hidden = !url;
  if (url) link.href = `/open-codex#${new URLSearchParams({ chat: url })}`;
  else link.removeAttribute('href');
  link.onclick = async event => {
    if (!url || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (pending.has(url)) return;
    pending.add(url);
    link.setAttribute('aria-busy', 'true');
    try {
      await requestOpenInCodex(url);
    } catch (error) {
      onError(error.message || 'Could not open Codex.');
    } finally {
      pending.delete(url);
      link.removeAttribute('aria-busy');
    }
  };
}
