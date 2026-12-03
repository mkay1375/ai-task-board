export function chatMessage(item) {
  if (item?.type === 'agentMessage' && typeof item.text === 'string') {
    const questions = (item.questions || []).map(question => {
      const options = (question.options || []).map(option =>
        [option.label, option.description].filter(Boolean).join(' — '));
      return [question.title, ...options].filter(Boolean).join('\n');
    }).filter(Boolean);
    return { role: 'Codex', text: [item.text, ...questions].filter(Boolean).join('\n\n') };
  }
  if (item?.type === 'userMessage' && Array.isArray(item.content)) {
    const text = item.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
    return { role: 'You', text: text || 'Attachment' };
  }
  return null;
}

export function replyStatus(message) {
  if (message?.questions?.length) return 'question';
  const text = message?.text?.trim();
  if (!text) return null;
  const lastParagraph = text.split(/\n\s*\n/).at(-1);
  return /\?$/.test(lastParagraph) && !/^(?:>|\x60)/.test(lastParagraph) ? 'question' : 'reply';
}

export function turnActivity(status, message) {
  const labels = {
    completed: 'Last turn completed', failed: 'Last turn failed', interrupted: 'Last turn interrupted',
    inProgress: 'Last recorded turn is in progress',
    waitingForInput: 'Waiting for input',
  };
  return {
    status: labels[status] || 'Activity unavailable',
    reply: status === 'waitingForInput' ? 'question' : replyStatus(message),
  };
}
