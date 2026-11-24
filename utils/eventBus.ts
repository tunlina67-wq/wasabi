// utils/eventBus.ts   — NEW file
// A tiny "something was reported" announcement inside the browser. useExamMonitor announces every event it records;
// useSnapshots listens and takes the right picture. This way no page code has to connect the two.
type Details = Record<string, number | string> | undefined;
type Listener = (type: string, details?: Details) => void;

const listeners = new Set<Listener>();

export function onExamEvent(fn: Listener) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function emitExamEvent(type: string, details?: Details) {
  listeners.forEach((fn) => {
    try { fn(type, details); } catch { /* a listener must never break reporting */ }
  });
}
