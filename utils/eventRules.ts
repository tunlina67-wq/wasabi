// utils/eventRules.ts
// What each exam event is worth. Used by the server (the real decision, a student can't change it)
// and by the teacher's test run (to show exactly what a real exam would record).
//   rule      the exam switch that must be on for the event to be recorded at all
//   serious   RED: always stored as 'serious'
//   warn      YELLOW: stored as a 'warning' (becomes 'serious' once the exam's warning limit is passed)
//   warnRule  the event only counts (red or yellow, as above) when this exam switch is on; otherwise it is a note
//   (none)    BLUE / context: stored as a 'note'. Blue ones are shown to the teacher as "to check" (see violationReport.ts).
//   fullOnly  'serious' is RED only in a Full serious exam; in Light / Open book / Notes it is a YELLOW warning
// Anything not listed here is ignored, so a student can't invent event types.
export type EventSpec = { rule: string; warn?: true; warnRule?: string; serious?: true; fullOnly?: true; message?: string };
export type EventLevel = 'note' | 'warning' | 'serious';

export const KNOWN_EVENTS: Record<string, EventSpec> = {
  // ---- RED (serious) ----
  tab_hidden:           { rule: 'trackFocus', serious: true, warnRule: 'warnOnFocusLoss', message: 'You left the exam tab.' },
  focus_long:           { rule: 'trackFocus', serious: true, warnRule: 'warnOnFocusLoss', message: 'The exam window has been out of focus for over 30 seconds.' },
  page_closed:          { rule: 'trackFocus', serious: true, fullOnly: true },   // a reload in a Light test is a warning
  alt_f4:               { rule: 'trackFocus', serious: true, message: 'Alt+F4 is not allowed.' },
  screen_share_stopped: { rule: 'screenSnapshots', serious: true, message: 'You stopped sharing your screen.' },
  camera_off:           { rule: 'requireCamera', serious: true, message: 'Your camera is off.' },
  camera_covered:       { rule: 'requireCamera', serious: true, message: 'Your camera looks covered or too dark.' },
  multiple_screens:     { rule: 'screenSnapshots', serious: true, message: 'More than one screen was detected.' },
  no_face:              { rule: 'faceDetection', serious: true, message: 'Nobody has been visible to the camera for 30 seconds.' },
  phone_seen:           { rule: 'phoneDetection', serious: true, message: 'A phone is visible to the camera.' },

  // ---- YELLOW (warning) ----
  focus_lost:           { rule: 'trackFocus', warnRule: 'warnOnFocusLoss', message: 'The exam window lost focus.' },
  fullscreen_exit:      { rule: 'requireFullscreen', warn: true, message: 'You left fullscreen.' },
  print_screen:         { rule: 'trackFocus', warn: true, message: 'Screenshots are not allowed.' },
  screenshot_key:       { rule: 'trackFocus', warn: true, message: 'Screenshot and capture shortcuts are not allowed.' },
  system_key:           { rule: 'trackFocus', warn: true, message: 'System shortcut keys are not allowed.' },
  select_blocked:       { rule: 'blockSelect', warn: true, message: 'Selecting text is not allowed.' },
  copy:                 { rule: 'detectPaste', warn: true, message: 'Copying is recorded.' },
  cut:                  { rule: 'detectPaste', warn: true, message: 'Cutting is recorded.' },
  paste:                { rule: 'detectPaste', warn: true, message: 'Pasting is recorded.' },
  copy_blocked:         { rule: 'blockCopy', warn: true, message: 'Copying is not allowed.' },
  cut_blocked:          { rule: 'blockCopy', warn: true, message: 'Cutting is not allowed.' },
  paste_blocked:        { rule: 'blockPaste', warn: true, message: 'Pasting is not allowed.' },
  mic_off:              { rule: 'voiceDetection', warn: true, message: 'Your microphone is off.' },
  print_blocked:        { rule: 'blockPrintSave', warn: true, message: 'Printing and saving the exam page are not allowed.' },
  devtools_key:         { rule: 'blockDevTools', warn: true, message: 'Developer tools are not allowed.' },

  // ---- BLUE (a note for the teacher to check) ----
  multiple_faces:       { rule: 'faceDetection' },
  voice_detected:       { rule: 'voiceDetection' },
  idle_head_down:       { rule: 'faceDetection' },
  idle_no_input:        { rule: 'faceDetection' },

  // ---- context (notes) ----
  focus_blip:           { rule: 'trackFocus' },
  returned:             { rule: 'trackFocus' },
  right_click_blocked:  { rule: 'blockRightClick' },
  drag_blocked:         { rule: 'blockDrag' },
  camera_on:            { rule: 'requireCamera' },
  camera_denied:        { rule: 'requireCamera' },
  camera_uncovered:     { rule: 'requireCamera' },
  detector_unavailable: { rule: 'requireCamera' },
  face_back:            { rule: 'faceDetection' },
  voice_stopped:        { rule: 'voiceDetection' },
  screen_share_started: { rule: 'screenSnapshots' },
  screen_share_wrong:   { rule: 'screenSnapshots' },
};

// One event → its level, given the exam's switches and how many warnings came before it.
// null = not recorded at all (unknown event, or its check is switched off).
// mode: the exam mode ('full' etc.); needed for fullOnly events (without it they stay serious).
export function judgeEvent(type: string, rules: Record<string, unknown>, warningsBefore: number, quiet = false, mode?: string):
  { level: EventLevel; counts: boolean; message?: string } | null {
  const spec = KNOWN_EVENTS[type];
  if (!spec || !rules[spec.rule]) return null;
  const limit = Number(rules.warningsBeforeSerious ?? 3);
  const counts = (spec.warnRule ? Boolean(rules[spec.warnRule]) : true) && Boolean(spec.warn || spec.serious || spec.warnRule);
  if (!counts) return { level: 'note', counts: false };
  const red = spec.serious && !(spec.fullOnly && mode !== undefined && mode !== 'full');
  // red is always serious; past the limit, every new warning is serious too
  // (a quiet exam, the Light test, has no warning limit: a warning stays a warning)
  const level: EventLevel = red || (!quiet && warningsBefore + 1 > limit) ? 'serious' : 'warning';
  return { level, counts: true, message: spec.message };
}
