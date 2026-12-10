import { useSyncExternalStore } from 'react';

let message = '';
const listeners = new Set<() => void>();
export function reportPreferenceStatus(_error: unknown, next: string) {
  if (message === next) return;
  message = next;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function usePreferenceError() {
  return useSyncExternalStore(
    subscribe,
    () => message,
    () => message,
  );
}
