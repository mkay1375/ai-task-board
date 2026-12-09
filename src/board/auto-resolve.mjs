import { randomUUID } from 'node:crypto';
import { taskAutoResolveEnabled } from '../../public/board-model.js';

export const autoResolveDelayMs = 30000;

// Called only after a successful local lifecycle read. Never infer duration from
// chat creation/update times: resumed chats can contain many separate requests.
export function reconcileAutoResolve(task, previous, now = Date.now(), settings = { enabled: true, delaySeconds: autoResolveDelayMs / 1000 }) {
  settings = { ...settings, enabled: taskAutoResolveEnabled(task, settings) };
  if ((task.autoResolve?.reason === 'merge' && task.pullState === 'merged') ||
      (task.autoResolve?.reason === 'close' && (task.pullState === 'closed' || task.autoResolve.state === 'cancelled'))) {
    if (task.autoResolve.state === 'pending' && (!settings.enabled || settings.resolvePulls === false ||
        /in progress|Codex running|Waiting for (approval|input)/.test(task.codexStatus || ''))) {
      task.autoResolve = { ...task.autoResolve, state: 'cancelled' };
      task.reopened = true;
    }
    if (task.autoResolve.state === 'pending' && now >= task.autoResolve.deadline) {
      task.autoResolve = { ...task.autoResolve, state: 'resolved' };
    }
    const newTurnAfterCancellation = task.autoResolve.reason === 'close' &&
      task.autoResolve.state === 'cancelled' && task.turn?.id && task.turn.id !== task.autoResolve.sourceTurnId;
    if (!newTurnAfterCancellation) return;
  }
  const turn = task.turn;
  const completed = task.codexStatus === 'Last turn completed';
  const current = task.autoResolve;
  const sameTurn = turn && current?.turnId === turn.id;
  const withinQuestionLimit = Number.isSafeInteger(task.userMessageCount) && task.userMessageCount >= 0 &&
    task.userMessageCount <= (settings.maxUserMessages ?? 3);
  if (!withinQuestionLimit) {
    if (turn && !sameTurn) task.autoResolve = { turnId: turn.id, state: 'skipped' };
    else if (current?.state === 'pending') task.autoResolve = { ...current, state: 'cancelled' };
    return;
  }
  if (!settings.enabled || (settings.resolvePulls === false && ['merged', 'closed'].includes(task.pullState)) || task.later || !completed || !turn) {
    if (current?.state === 'pending') task.autoResolve = { ...current, state: 'cancelled' };
    return;
  }
  if (sameTurn) {
    if (current.state === 'pending') {
      if (task.manualDone || (task.pullState === 'merged' && !task.reopened)) {
        task.autoResolve = { ...current, state: 'cancelled' };
      } else if (now >= current.deadline) {
        task.autoResolve = { ...current, state: 'resolved' };
      }
    }
    return;
  }
  const delayMs = settings.delaySeconds * 1000;
  const duration = turn.durationMs ?? (turn.completedAt - turn.startedAt);
  const recent = now - turn.completedAt >= 0 && now - turn.completedAt <= 30000;
  const wasRunning = /in progress|Codex running|Waiting for (approval|input)/.test(previous?.codexStatus || '');
  const eligible = typeof turn.id === 'string' && turn.id.length > 0 &&
    Number.isFinite(turn.startedAt) && Number.isFinite(turn.completedAt) && turn.completedAt >= turn.startedAt &&
    Number.isFinite(duration) && duration >= 0 && duration < (settings.shortTaskSeconds ?? 120) * 1000 &&
    (recent || wasRunning) && !task.manualDone && !(task.pullState === 'merged' && !task.reopened);
  task.autoResolve = { turnId: turn.id, state: eligible ? 'pending' : 'skipped',
    ...(eligible ? { deadline: now + delayMs, delayMs } : {}) };
}

// A newly confirmed PR closure gets its own countdown, even without turn timing.
export function reconcileClosedPull(task, previous, now, settings) {
  settings = { ...settings, enabled: taskAutoResolveEnabled(task, settings) };
  if (task.pullState === 'open' && task.autoResolve?.reason === 'close' &&
      ['pending', 'resolved'].includes(task.autoResolve.state)) {
    task.autoResolve = { ...task.autoResolve, state: 'cancelled' };
    task.reopened = true;
  }
  if (!['merged', 'closed'].includes(task.pullState) || previous?.pullState === task.pullState ||
      task.manualDone || task.later) return;
  if (!settings.enabled || settings.resolvePulls === false) {
    task.reopened = true;
    return;
  }
  const delayMs = settings.delaySeconds * 1000;
  const reason = task.pullState === 'merged' ? 'merge' : 'close';
  task.autoResolve = { reason, turnId: `${reason}:${randomUUID()}`, sourceTurnId: task.turn?.id ?? null,
    state: 'pending', deadline: now + delayMs, delayMs };
}
