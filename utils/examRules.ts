export type ExamMode = 'light' | 'open_book' | 'notes' | 'full';

// 'notes' (Notes allowed) is no longer offered: older exams saved with it run and show as Open book.
export const MODE_LABEL: Record<ExamMode, string> = {
  light: 'Light test', open_book: 'Open book', notes: 'Open book', full: 'Full serious',
};
// the exam types a teacher can choose
export const PICKABLE_MODES: ExamMode[] = ['light', 'open_book', 'full'];
// a saved mode as it is used from now on ('notes' → 'open_book')
export const currentMode = (m: ExamMode): ExamMode => (m === 'notes' ? 'open_book' : m);

export type ShowScore = 'never' | 'release' | 'immediate';
export const SHOW_SCORE_LABEL: Record<ShowScore, string> = {
  release: 'When I send the grades',
  immediate: 'Right after they submit (auto-marked part)',
  never: 'Never (only I see results)',
};

export type Rules = {
  allowPhone: boolean; allowLateEntry: boolean; allowLateSubmit: boolean; reconnectCode: boolean;
  identityPhotos: boolean;
  allowFiles: boolean; allowNoteSheet: boolean;
  digitalNotes: boolean; studentNoteUpload: boolean; allowScratchPaper: boolean; digitalScratch: boolean; calculator: boolean;
  requireFullscreen: boolean; lockOnFullscreenExit: boolean; trackFocus: boolean; warnOnFocusLoss: boolean;
  // blocking (each on its own; before, one switch "blockCopyPaste" did select + copy + paste + right-click + drag)
  blockSelect: boolean; blockCopy: boolean; blockPaste: boolean; blockRightClick: boolean; blockDrag: boolean;
  blockPrintSave: boolean; blockDevTools: boolean; noSpellcheck: boolean;
  detectPaste: boolean; trapWords: boolean; watermark: boolean; screenSnapshots: boolean; warnBeforeLeave: boolean;
  requireCamera: boolean; faceDetection: boolean; phoneDetection: boolean; cameraSnapshots: boolean; voiceDetection: boolean;
  multipleFaces: boolean;          // another face next to the student (off by default: posters and reflections can look like one)
  // exam flow
  honestyPledge: boolean; forwardOnly: boolean; hideCorrectAnswers: boolean;
  warningsBeforeSerious: number;   // 1–10
  minMinutesBeforeSubmit: number;  // 0 = submit any time
  codeMinutes: number;             // how long the shared exam code works after the start (1–60)
  lateSubmitMinutes: number;       // with allowLateSubmit: how long after the time is up papers can still be handed in (1 minute – 7 days)
  showScore: ShowScore;
  cheatingNote: string;            // the teacher's own words on what counts as cheating (students read it before starting)
};
type NumKey = 'warningsBeforeSerious' | 'minMinutesBeforeSubmit' | 'codeMinutes' | 'lateSubmitMinutes';
export type BoolKey = Exclude<keyof Rules, NumKey | 'showScore' | 'cheatingNote'>;

const NUM_RANGE: Record<NumKey, [number, number]> = {
  warningsBeforeSerious: [1, 10], minMinutesBeforeSubmit: [0, 600], codeMinutes: [1, 60], lateSubmitMinutes: [1, 10080],
};

const OFF: Rules = {
  allowPhone: false, allowLateEntry: false, allowLateSubmit: false, reconnectCode: false,
  identityPhotos: false,
  allowFiles: false, allowNoteSheet: false,
  digitalNotes: false, studentNoteUpload: false, allowScratchPaper: false, digitalScratch: false, calculator: false,
  requireFullscreen: false, lockOnFullscreenExit: false, trackFocus: false, warnOnFocusLoss: false,
  blockSelect: false, blockCopy: false, blockPaste: false, blockRightClick: false, blockDrag: false,
  blockPrintSave: false, blockDevTools: false, noSpellcheck: false,
  detectPaste: false, trapWords: false, watermark: false, screenSnapshots: false, warnBeforeLeave: false,
  requireCamera: false, faceDetection: false, phoneDetection: false, cameraSnapshots: false, voiceDetection: false, multipleFaces: false,
  honestyPledge: false, forwardOnly: false, hideCorrectAnswers: false,
  warningsBeforeSerious: 3, minMinutesBeforeSubmit: 0, codeMinutes: 10, lateSubmitMinutes: 30, showScore: 'release', cheatingNote: '',
};

// Switches that were removed: always off, also in exams saved before (they are no longer shown anywhere).
//   note sheets (paper / digital / student upload), the calculator, voice detection, and the reconnect code
//   (a lost connection is a technical issue: the student continues without a code)
export const REMOVED_RULES = ['allowNoteSheet', 'digitalNotes', 'studentNoteUpload', 'calculator', 'voiceDetection', 'reconnectCode'] as const;

// cheap browser blocks every non-light mode gets
const BLOCKS = { blockSelect: true, blockCopy: true, blockPaste: true, blockRightClick: true, blockDrag: true, blockPrintSave: true };

// The defaults table we agreed on. The teacher can change any of these.
export const DEFAULT_RULES: Record<ExamMode, Rules> = {
  // light still blocks selecting / copying / pasting by default (the teacher can switch it off); this covers the
  // in-exam note sheet and scratch paper too, because the block applies to the whole exam page
  // light: records and warns only (tab switches recorded, blocked copy / paste warned); no camera, no snapshots
  light: { ...OFF, allowPhone: true, allowLateEntry: true, allowLateSubmit: true,
    blockSelect: true, blockCopy: true, blockPaste: true, detectPaste: true, trackFocus: true, warnBeforeLeave: true },
  // open book / notes: less serious; no camera, but screen pictures when something happens (screen sharing)
  open_book: { ...OFF, allowLateEntry: true, allowFiles: true, ...BLOCKS,
    trackFocus: true, detectPaste: true, trapWords: true, warnBeforeLeave: true, screenSnapshots: true, hideCorrectAnswers: true },
  notes: { ...OFF, allowLateEntry: true, allowFiles: true, ...BLOCKS,   // no longer offered: the same as Open book
    trackFocus: true, detectPaste: true, trapWords: true, warnBeforeLeave: true, screenSnapshots: true, hideCorrectAnswers: true },
  // full serious: everything, camera and snapshots included
  full: { ...OFF, identityPhotos: true, ...BLOCKS, blockDevTools: true, noSpellcheck: true,
    requireFullscreen: true, lockOnFullscreenExit: true, trackFocus: true, warnOnFocusLoss: true,
    detectPaste: true, trapWords: true, watermark: true, screenSnapshots: true, warnBeforeLeave: true,
    requireCamera: true, faceDetection: true, phoneDetection: true, cameraSnapshots: true,
    honestyPledge: true, hideCorrectAnswers: true },
};

// For the settings card: grouped switches with plain-language labels
// note: a short hint shown beside the switch (e.g. when it is worth turning on)
export const RULE_GROUPS: { title: string; rules: { key: BoolKey; label: string; note?: string }[] }[] = [
  { title: 'Entry & timing', rules: [
    { key: 'allowPhone', label: 'Allow phones (otherwise computer only)' },
    { key: 'allowLateEntry', label: 'Allow late entry (teacher approves each student)' },
    { key: 'allowLateSubmit', label: 'Allow submitting after time is up (marked late)' },
  ] },
  { title: 'Exam flow', rules: [
    { key: 'honestyPledge', label: 'Honesty statement: students tick "I will not use outside help" before starting' },
    { key: 'forwardOnly', label: 'Forward only: one question at a time, no going back' },
    { key: 'warnBeforeLeave', label: 'Ask "leave this page?" before a refresh or close' },
    { key: 'hideCorrectAnswers', label: 'Hide the correct answers when students see their result' },
  ] },
  { title: 'Materials', rules: [
    { key: 'allowFiles', label: 'Open book: files you upload can be opened inside the exam' },
    { key: 'allowScratchPaper', label: 'Plain paper allowed for working out' },
    { key: 'digitalScratch', label: 'Digital scratch paper inside the exam (no paper needed)' },
  ] },
  { title: 'Blocking', rules: [
    { key: 'blockSelect', label: 'Block selecting text' },
    { key: 'blockCopy', label: 'Block copying and cutting' },
    { key: 'blockPaste', label: 'Block pasting' },
    { key: 'blockRightClick', label: 'Block the right-click menu' },
    { key: 'blockDrag', label: 'Block dragging text and pictures' },
    { key: 'blockPrintSave', label: 'Block printing and saving the page (Ctrl+P, Ctrl+S)' },
    { key: 'blockDevTools', label: 'Block developer-tool shortcuts (F12, Ctrl+U, Ctrl+Shift+I)' },
    { key: 'noSpellcheck', label: 'No spellcheck or autocomplete in answer boxes' },
  ] },
  { title: 'Browser monitoring', rules: [
    { key: 'requireFullscreen', label: 'Fullscreen required' },
    { key: 'lockOnFullscreenExit', label: 'Leaving fullscreen pauses the exam until the teacher approves' },
    { key: 'trackFocus', label: 'Record tab switches and window focus loss' },
    { key: 'warnOnFocusLoss', label: 'Warn the student when they leave the exam' },
    { key: 'detectPaste', label: 'Record copies and pastes (when they are allowed)' },
    { key: 'trapWords', label: 'Hidden trap words (catches copy-to-AI)' },
    { key: 'watermark', label: 'Watermark with student name and ID' },
    { key: 'screenSnapshots', label: 'Random screen snapshots (screen sharing)' },
  ] },
  { title: 'Camera & microphone', rules: [
    { key: 'requireCamera', label: 'Camera on for the whole exam' },
    { key: 'faceDetection', label: 'Face check (nobody at the computer)' },
    { key: 'phoneDetection', label: 'Phone seen on camera' },
    { key: 'multipleFaces', label: 'Several people on camera (another face next to the student)', note: 'Recommended for Zoom exams' },
    { key: 'cameraSnapshots', label: 'Random camera snapshots' },
    { key: 'identityPhotos', label: 'Identity photo when joining and entering' },
  ] },
];

// What each exam type can't use at all (always off, and greyed out on the settings screen):
//   Light test        no camera / microphone / identity photo, no screen snapshots
//   Open book         no camera / identity photo (screen snapshots are allowed)
//   Full serious      everything
const CAMERA_KEYS: BoolKey[] = ['requireCamera', 'faceDetection', 'phoneDetection', 'multipleFaces', 'cameraSnapshots', 'voiceDetection', 'identityPhotos'];
export const MODE_OFF: Record<ExamMode, BoolKey[]> = {
  light: [...CAMERA_KEYS, 'screenSnapshots'], open_book: CAMERA_KEYS, notes: CAMERA_KEYS, full: [],
};
export const modeOffNote = (mode: ExamMode, key: BoolKey): string | null =>
  !MODE_OFF[mode].includes(key) ? null : key === 'screenSnapshots' ? 'not in a Light test' : 'Full serious only';

// Light test: quiet. Students are never shown warnings or a warning count, warnings never turn serious by count,
// and there is no rejoin limit. Everything is still recorded for the teacher, each at its own level.
export const isQuietMode = (mode: unknown) => mode === 'light';

export function isMode(m: unknown): m is ExamMode {
  return typeof m === 'string' && m in DEFAULT_RULES;
}

// Mode defaults + whatever the teacher saved. Unknown keys are ignored.
export function resolveRules(mode: ExamMode, saved: unknown): Rules {
  const r: Rules = { ...DEFAULT_RULES[mode] };
  let s: any = saved;
  if (typeof s === 'string') { try { s = JSON.parse(s); } catch { s = null; } }
  if (s && typeof s === 'object') {
    // exams saved before the split: the old single switch covers all five blocks
    if (typeof s.blockCopyPaste === 'boolean' && s.blockSelect === undefined) {
      for (const k of ['blockSelect', 'blockCopy', 'blockPaste', 'blockRightClick', 'blockDrag'] as const) r[k] = s.blockCopyPaste;
    }
    for (const k of Object.keys(r) as (keyof Rules)[]) {
      const v = s[k];
      if (k in NUM_RANGE) {
        const [lo, hi] = NUM_RANGE[k as NumKey];
        if (Number.isInteger(v) && v >= lo && v <= hi) (r as any)[k] = v;
      } else if (k === 'showScore') {
        if (v === 'never' || v === 'release' || v === 'immediate') r.showScore = v;
      } else if (k === 'cheatingNote') {
        if (typeof v === 'string') r.cheatingNote = v.trim().slice(0, 1000);
      } else if (typeof v === 'boolean') {
        (r as any)[k] = v;
      }
    }
  }
  // switches this exam type can't use, and switches that were removed
  for (const k of MODE_OFF[mode]) r[k] = false;
  for (const k of REMOVED_RULES) r[k] = false;
  // the digital version includes the permission it stands for
  if (r.digitalScratch) r.allowScratchPaper = true;
  // camera features can't work without the camera
  if (r.faceDetection || r.phoneDetection || r.multipleFaces || r.cameraSnapshots) r.requireCamera = true;
  if (r.lockOnFullscreenExit) r.requireFullscreen = true;
  return r;
}
