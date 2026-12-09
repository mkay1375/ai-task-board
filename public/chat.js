import { initializePreferences } from './preferences.js';
import { projectName } from './board-model.js';
import { initializeTheme } from './task-actions.js';
import { bindOpenInCodex } from './open-codex.js';
import markdownIt from '/markdown-it.js';

await initializePreferences();

const title = document.getElementById('chat-title');
const context = document.getElementById('chat-context');
const state = document.getElementById('chat-state');
const older = document.getElementById('older');
const list = document.getElementById('chat-messages');
const chatId = location.pathname.split('/').at(-1);
let cursor;
const markdown = markdownIt({ html: false, breaks: true, linkify: true });
markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content);
markdown.renderer.rules.link_open = (tokens, index, options, _env, renderer) => {
  tokens[index].attrSet('target', '_blank');
  tokens[index].attrSet('rel', 'noopener noreferrer');
  return renderer.renderToken(tokens, index, options);
};

async function loadMessages() {
  older.disabled = true;
  older.setAttribute('aria-busy', 'true');
  try {
    const query = cursor ? `?${new URLSearchParams({ before: cursor })}` : '';
    const response = await fetch(`/api/chats/${chatId}${query}`);
    const chat = await response.json();
    if (!response.ok) throw new Error(chat.error);
    title.textContent = chat.title;
    document.title = `${chat.title} · AI Task Board`;
    context.textContent = ['Read-only chat', projectName(chat.project), chat.instance].filter(Boolean).join(' · ');
    const open = document.getElementById('open-codex');
    bindOpenInCodex(open, chat.openUrl, message => { state.textContent = message; });
    const anchor = list.firstElementChild;
    const items = chat.messages.map(message => {
      const item = document.createElement('li');
      item.className = 'chat-message';
      item.dataset.role = message.role;
      const role = document.createElement('h2');
      role.textContent = message.role;
      const text = document.createElement('div');
      text.className = 'markdown';
      text.innerHTML = markdown.render(message.text);
      item.append(role, text);
      return item;
    });
    list.prepend(...items);
    if (anchor && items.length) anchor.scrollIntoView({ block: 'start' });
    cursor = chat.nextCursor;
    older.hidden = !cursor;
    state.textContent = list.children.length ? '' : 'No saved messages were found.';
  } catch (error) {
    state.textContent = error.message || 'The chat could not be loaded.';
  } finally {
    older.disabled = false;
    older.removeAttribute('aria-busy');
  }
}

older.addEventListener('click', loadMessages);
initializeTheme();
void loadMessages();
