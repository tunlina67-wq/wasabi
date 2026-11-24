// utils/quietMediaPipe.ts   — NEW file
// MediaPipe prints "INFO: Created TensorFlow Lite XNNPACK delegate for CPU." through console.error. It is only information,
// but the Next.js dev overlay shows anything sent to console.error as a red "Console Error". This sends lines that start with
// "INFO:" to console.info instead; every real error still goes to console.error as before.
let done = false;

export function quietMediaPipeInfo(target: Pick<Console, 'error' | 'info'> = console) {
  if (done || typeof window === 'undefined') return;
  done = true;
  const original = target.error;
  target.error = (...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].startsWith('INFO:')) { target.info(...args); return; }
    original.apply(target, args);
  };
}

// only for tests
export function resetQuietMediaPipe() { done = false; }
