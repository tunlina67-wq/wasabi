// utils/cheating.ts   (safe in the browser)
// What counts as cheating in one exam, in plain words for students, built from the exam's switches (utils/examRules.ts)
// and the events the system records for them (utils/eventRules.ts). Shown before the exam starts, together with the
// teacher's own note (rules.cheatingNote). A lost connection is never cheating: it is recorded as a technical issue.
type R = Record<string, unknown>;

export function cheatingList(rules: R): string[] {
  const on = (k: string) => Boolean(rules[k]);
  const list: string[] = [];
  if (on('trackFocus')) {
    list.push('Leaving the exam: switching to another tab, window or app, or clicking outside the exam');
    list.push('Taking screenshots (PrintScreen, Win+Shift+S, Cmd+Shift+4)');
    list.push('Closing or reloading the exam page, or pressing Alt+F4');
  }
  if (on('requireFullscreen')) {
    list.push(on('lockOnFullscreenExit')
      ? 'Leaving fullscreen: a screenshot is taken, the exam pauses, and you must ask your teacher to rejoin'
      : 'Leaving fullscreen (a screenshot is taken)');
  }
  if (on('blockCopy') || on('blockPaste') || on('detectPaste')) list.push('Copying, cutting or pasting text');
  if (on('blockSelect')) list.push('Selecting the question text');
  if (on('blockPrintSave')) list.push('Printing or saving the exam page');
  if (on('blockDevTools')) list.push('Opening developer tools');
  if (on('trapWords')) list.push('Copying questions into an AI tool (the questions contain hidden trap words)');
  if (on('screenSnapshots')) list.push('Stopping screen sharing, or using a second screen');
  if (on('requireCamera')) list.push('Turning off or covering your camera');
  if (on('faceDetection')) list.push('Leaving the camera view so that nobody is visible');
  if (on('phoneDetection') && !on('allowPhone')) list.push('Having a phone visible to the camera');
  list.push('Getting help from another person');
  return list;
}

export const TECHNICAL_NOTE = 'Losing your internet connection is not cheating: it is recorded as a technical issue, and you continue where you stopped as soon as you are back online.';
