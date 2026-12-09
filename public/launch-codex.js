import { initializePreferences } from './preferences.js';
import { initializeTheme } from './task-actions.js';
import { requestOpenInCodex } from './open-codex.js';
await initializePreferences();

initializeTheme();
const status = document.getElementById('launch-status');
const retry = document.getElementById('launch-retry');
const url = new URLSearchParams(location.hash.slice(1)).get('chat');

async function launch() {
  retry.hidden = true;
  if (!url) {
    status.textContent = 'No Codex link was provided.';
    return;
  }
  status.textContent = 'Opening Codex in the desktop app…';
  try {
    await requestOpenInCodex(url);
    status.textContent = 'The link was sent to Codex. You can close this window.';
    window.close();
  } catch (error) {
    status.textContent = error.message || 'Could not open Codex.';
    retry.hidden = false;
  }
}

retry.addEventListener('click', launch);
void launch();
