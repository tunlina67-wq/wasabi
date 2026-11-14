export type ExamMode = 'light' | 'open_book' | 'notes' | 'full';

export const MODE_LABEL: Record<ExamMode, string> = {
  light: 'Light test', open_book: 'Open book', notes: 'Notes allowed', full: 'Full serious',
};

export type Rules = {
  allowPhone: boolean; allowLateEntry: boolean; allowLateSubmit: boolean; reconnectCode: boolean;
  identityPhotos: boolean;
  allowFiles: boolean; allowNoteSheet: boolean;
  requireFullscreen: boolean; lockOnFullscreenExit: boolean; trackFocus: boolean; warnOnFocusLoss: boolean;
  blockCopyPaste: boolean; detectPaste: boolean; trapWords: boolean; watermark: boolean; screenSnapshots: boolean;
  requireCamera: boolean; faceDetection: boolean; phoneDetection: boolean; cameraSnapshots: boolean; voiceDetection: boolean;
  warningsBeforeSerious: number;
};
type BoolKey = Exclude<keyof Rules, 'warningsBeforeSerious'>;

const OFF: Rules = {
  allowPhone: false, allowLateEntry: false, allowLateSubmit: false, reconnectCode: false,
  identityPhotos: false,
  allowFiles: false, allowNoteSheet: false,
  requireFullscreen: false, lockOnFullscreenExit: false, trackFocus: false, warnOnFocusLoss: false,
  blockCopyPaste: false, detectPaste: false, trapWords: false, watermark: false, screenSnapshots: false,
  requireCamera: false, faceDetection: false, phoneDetection: false, cameraSnapshots: false, voiceDetection: false,
  warningsBeforeSerious: 3,
};

// The defaults table we agreed on. The teacher can change any of these.
export const DEFAULT_RULES: Record<ExamMode, Rules> = {
  light: { ...OFF, allowPhone: true, allowLateEntry: true, allowLateSubmit: true, identityPhotos: false},
  open_book: { ...OFF, allowLateEntry: true, allowFiles: true, identityPhotos: false,
    trackFocus: true, blockCopyPaste: true, detectPaste: true, trapWords: true },
  notes: { ...OFF, allowLateEntry: true, allowNoteSheet: true, identityPhotos: false,
    trackFocus: true, blockCopyPaste: true, detectPaste: true, trapWords: true },
  full: { ...OFF, reconnectCode: true, identityPhotos: true,
    requireFullscreen: true, lockOnFullscreenExit: true, trackFocus: true, warnOnFocusLoss: true,
    blockCopyPaste: true, detectPaste: true, trapWords: true, watermark: true, screenSnapshots: true,
    requireCamera: true, faceDetection: true, phoneDetection: true, cameraSnapshots: true, voiceDetection: true },
};

// For the settings card: grouped switches with plain-language labels
export const RULE_GROUPS: { title: string; rules: { key: BoolKey; label: string }[] }[] = [
  { title: 'Entry & timing', rules: [
    { key: 'allowPhone', label: 'Allow phones (otherwise computer only)' },
    { key: 'allowLateEntry', label: 'Allow late entry (teacher approves each student)' },
    { key: 'allowLateSubmit', label: 'Allow submitting after time is up (marked late)' },
    { key: 'reconnectCode', label: 'Reconnect code needed after losing connection' },
  ] },
  { title: 'Materials', rules: [
    { key: 'allowFiles', label: 'Open book: files can be viewed inside the exam' },
    { key: 'allowNoteSheet', label: 'One note sheet prepared before the exam' },
  ] },
  { title: 'Browser monitoring', rules: [
    { key: 'requireFullscreen', label: 'Fullscreen required' },
    { key: 'lockOnFullscreenExit', label: 'Leaving fullscreen pauses the exam until the teacher approves' },
    { key: 'trackFocus', label: 'Record tab switches and window focus loss' },
    { key: 'warnOnFocusLoss', label: 'Warn the student when they leave the exam' },
    { key: 'blockCopyPaste', label: 'Block selecting, copying and pasting' },
    { key: 'detectPaste', label: 'Record pastes (typed vs pasted)' },
    { key: 'trapWords', label: 'Hidden trap words (catches copy-to-AI)' },
    { key: 'watermark', label: 'Watermark with student name and ID' },
    { key: 'screenSnapshots', label: 'Random screen snapshots (screen sharing)' },
  ] },
  { title: 'Camera & microphone', rules: [
    { key: 'requireCamera', label: 'Camera on for the whole exam' },
    { key: 'faceDetection', label: 'Face check (no face / several people)' },
    { key: 'phoneDetection', label: 'Phone seen on camera' },
    { key: 'cameraSnapshots', label: 'Random camera snapshots' },
    { key: 'voiceDetection', label: 'Voice / talking detection (microphone)' },
    { key: 'identityPhotos', label: 'Identity photo when joining and entering' },
  ] },
];

export function isMode(m: unknown): m is ExamMode {
  return typeof m === 'string' && m in DEFAULT_RULES;
}

// Mode defaults + whatever the teacher saved. Unknown keys are ignored.
export function resolveRules(mode: ExamMode, saved: unknown): Rules {
  const r: Rules = { ...DEFAULT_RULES[mode] };
  let s: any = saved;
  if (typeof s === 'string') { try { s = JSON.parse(s); } catch { s = null; } }
  if (s && typeof s === 'object') {
    for (const k of Object.keys(r) as (keyof Rules)[]) {
      const v = s[k];
      if (k === 'warningsBeforeSerious') {
        if (Number.isInteger(v) && v >= 1 && v <= 10) r.warningsBeforeSerious = v;
      } else if (typeof v === 'boolean') {
        r[k] = v;
      }
    }
  }
  // camera features can't work without the camera
  if (r.faceDetection || r.phoneDetection || r.cameraSnapshots) r.requireCamera = true;
  if (r.lockOnFullscreenExit) r.requireFullscreen = true;
  return r;
}