// utils/practice.ts
// The practice exam is an ordinary exam with is_practice = TRUE. It goes through exactly the same code as
// a real exam (ready room, codes, monitoring, autosave, submit, marking). Only the rules below differ.

export const PRACTICE_WAIT_MIN = 30;

// A real exam has one timetable for everyone. A practice exam has none: each tester's own clock decides.
//  - before joining:            the start is 30 min away (the ready room is open, like a real exam)
//  - after joining:             the start is 30 min after they joined
//  - after "Skip waiting":      the start is the moment they clicked it
// Everything else (code valid 10 min, deadline = start + duration) is calculated by the normal examTimes().
export function applyPractice<T extends { is_practice?: unknown; start_time: unknown; end_time: unknown }>(
  exam: T,
  attempt: { practice_start?: unknown; joined_ready_at?: unknown } | null,
  now = new Date(),
): T {
  if (!exam.is_practice) return exam;
  const start = attempt?.practice_start ? new Date(attempt.practice_start as string)
    : attempt?.joined_ready_at ? new Date(new Date(attempt.joined_ready_at as string).getTime() + PRACTICE_WAIT_MIN * 60000)
    : new Date(now.getTime() + PRACTICE_WAIT_MIN * 60000);
  return { ...exam, start_time: start, end_time: null };
}

// What the practice exam asks the tester to try. Each item is ticked when the SERVER records
// one of its event types, so a tick proves the whole chain works: browser → server rules → database.
export const PRACTICE_CHECKS: { rule: string; text: string; events: string[] }[] = [
  { rule: 'blockCopy', text: 'Click a question and press Ctrl+C', events: ['copy', 'copy_blocked'] },
  { rule: 'blockPaste', text: 'Press Ctrl+V in an answer box', events: ['paste', 'paste_blocked'] },
  { rule: 'blockRightClick', text: 'Right-click anywhere', events: ['right_click_blocked'] },
  { rule: 'blockPrintSave', text: 'Press Ctrl+P (print) or Ctrl+S (save)', events: ['print_blocked', 'screenshot_key'] },
  { rule: 'blockDevTools', text: 'Press F12 or Ctrl+Shift+I', events: ['devtools_key'] },
  { rule: 'trackFocus', text: 'Switch to another tab, then come back', events: ['tab_hidden'] },
  { rule: 'trackFocus', text: 'Click on another window (e.g. the taskbar), then come back', events: ['focus_lost'] },
  { rule: 'requireFullscreen', text: 'Hold Esc to leave fullscreen, then write a reason', events: ['fullscreen_exit'] },
  { rule: 'screenSnapshots', text: 'Click "Stop sharing" in the browser bar, then share again', events: ['screen_share_stopped'] },
  { rule: 'faceDetection', text: 'Move out of the camera for 10 seconds', events: ['no_face'] },
  { rule: 'faceDetection', text: 'Ask someone to stand next to you on camera', events: ['multiple_faces'] },
  { rule: 'phoneDetection', text: 'Hold a phone up to the camera for a few seconds', events: ['phone_seen'] },
  { rule: 'requireCamera', text: 'Cover the camera with your hand for 10 seconds', events: ['camera_covered'] },
  { text: 'Look down, or leave the camera picture, for 30 seconds without touching the keyboard or mouse (head down / face out of view).', rule: 'faceDetection', events: ['idle_head_down'] },
  { text: 'Face the screen and do not touch the keyboard or mouse for 40 seconds.', rule: 'faceDetection', events: ['idle_no_input'] },
  { text: 'Keep your head down for 30 seconds without touching the keyboard or mouse', rule: 'faceDetection', events: ['idle_head_down'] },
  { rule: 'voiceDetection', text: 'Talk out loud for about 5 seconds (wait 10 s after starting first)', events: ['voice_detected'] },
  { rule: 'trapWords', text: 'Type the hidden AI word (shown below) into the paragraph answer', events: ['trap_word_found'] },
  { text: 'Use a second screen (extend the desktop) – red', rule: 'screenSnapshots', events: ['multiple_screens'] },
  { text: 'Stay out of the exam window for over 30 seconds – red', rule: 'trackFocus', events: ['focus_long'] },
  { text: 'Reload the exam page with F5 – red', rule: 'trackFocus', events: ['page_closed'] },
  { text: 'Press Alt+F4 (the window may close, just reopen it) – red', rule: 'trackFocus', events: ['alt_f4'] },
  { text: 'Press Win+Shift+S (Mac: Cmd+Shift+4) – yellow', rule: 'trackFocus', events: ['screenshot_key'] },
  { text: 'Try to select text: drag over the question, double-click it, or press Ctrl+A – yellow', rule: 'blockSelect', events: ['select_blocked'] },
  { text: 'No head or person visible for 30 seconds – red', rule: 'faceDetection', events: ['no_face'] },
  { text: 'No keyboard or mouse for 40 seconds – blue (to check)', rule: 'faceDetection', events: ['idle_no_input'] },
];