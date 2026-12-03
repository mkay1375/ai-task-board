import { initializeTheme } from './task-actions.js';
initializeTheme();
const status = document.getElementById('launch-status');
const retry = document.getElementById('launch-retry');
const url = new URLSearchParams(location.hash.slice(1)).get('chat');

async function launch() {
  retry.hidden = true;
  if (!url) {
    status.textContent = 'No chat link was provided.';
    return;
  }
  status.textContent = 'Opening the chat in the desktop app…';
  try {
    const response = await fetch('/api/open-codex', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    if (!response.ok) throw new Error((await response.json()).error);
    status.textContent = 'The chat link was sent to Codex. You can close this tab.';
    window.close();
  } catch (error) {
    status.textContent = error.message || 'Could not open Codex.';
    retry.hidden = false;
  }
}

retry.addEventListener('click', launch);
void launch();
