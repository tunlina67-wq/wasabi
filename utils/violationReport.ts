// utils/violationReport.ts   — NEW FILE
// Turns one attempt's events + snapshots into the teacher's report. No database and no React in here,
// so the same code feeds the report page, the live view and the CSV.
// The system only RECORDS evidence. "confirmed" / "possible" says how solid the evidence is,
// never whether the student cheated: the teacher decides.
import { EVENT_LABEL } from './eventLabels';

export type Level = 'note' | 'warning' | 'serious';
export type EventRow = { id: number | string; type: string; level: Level; details?: any; created_at: Date | string };
export type SnapRow = { id: number; kind: 'camera' | 'screen'; reason: string; taken_at: Date | string };
// one pause ("rejoin request"): the student left fullscreen, wrote what happened, the teacher decided
export type LockRow = {
  id: number; locked_at: Date | string; reason: string | null; reason_at?: Date | string | null;
  status: string; decided_at?: Date | string | null; decided_by?: string | null;
};

export type ReportInput = {
  exam: { id: string; title: string; mode: string; isPractice: boolean; rules: Record<string, boolean | number> };
  attempt: {
    id: string | number; set: string | null; startedAt: Date | string | null; submittedAt: Date | string | null;
    reviewStatus?: string | null; reviewNote?: string | null; reviewedAt?: Date | string | null; reviewedBy?: string | null;
    status?: string | null; rejoinCount?: number | null; banReason?: string | null;
  };
  student: { name: string; studentNo?: string | null; email?: string | null };
  events: EventRow[];
  snapshots: SnapRow[];
  locks?: LockRow[];
};

// ---- what counts as a function (one line per switch the teacher can turn on) ----
type Fn = { key: string; label: string; rule: string | null; types: string[] };
export const FUNCTIONS: Fn[] = [
  { key: 'focus', label: 'Tab and window focus', rule: 'trackFocus', types: ['tab_hidden', 'focus_lost', 'focus_long', 'returned', 'print_screen', 'system_key', 'screenshot_key', 'alt_f4', 'page_closed'] },
  { key: 'fullscreen', label: 'Fullscreen required', rule: 'requireFullscreen', types: ['fullscreen_exit'] },
  { key: 'lock', label: 'Pause when fullscreen is left', rule: 'lockOnFullscreenExit', types: [] },
  { key: 'selectblock', label: 'Selecting text blocked', rule: 'blockSelect', types: ['select_blocked'] },
  { key: 'copyblock', label: 'Copying / cutting blocked', rule: 'blockCopy', types: ['copy_blocked', 'cut_blocked'] },
  { key: 'pasteblock', label: 'Pasting blocked', rule: 'blockPaste', types: ['paste_blocked'] },
  { key: 'rightclick', label: 'Right-click menu blocked', rule: 'blockRightClick', types: ['right_click_blocked'] },
  { key: 'drag', label: 'Dragging blocked', rule: 'blockDrag', types: ['drag_blocked'] },
  { key: 'print', label: 'Printing / saving the page blocked', rule: 'blockPrintSave', types: ['print_blocked'] },
  { key: 'devtools', label: 'Developer-tool shortcuts blocked', rule: 'blockDevTools', types: ['devtools_key'] },
  { key: 'paste', label: 'Copy / paste detected', rule: 'detectPaste', types: ['copy', 'cut', 'paste'] },
  { key: 'trap', label: 'Trap word', rule: 'trapWords', types: ['trap_word_found'] },
  { key: 'camera', label: 'Camera required', rule: 'requireCamera', types: ['camera_denied', 'camera_off', 'camera_on', 'mic_off'] },
  { key: 'face', label: 'Face detection', rule: 'faceDetection', types: ['no_face', 'face_back', 'multiple_faces', 'detector_unavailable'] },
  { key: 'idle', label: 'No keyboard or mouse for 40 s, or head down / face out of view for 30 s (teacher reviews the picture)', rule: 'faceDetection', types: ['idle_head_down', 'idle_no_input'] },
  { key: 'phone', label: 'Phone detection', rule: 'phoneDetection', types: ['phone_seen'] },
  { key: 'covered', label: 'Covered camera', rule: 'requireCamera', types: ['camera_covered', 'camera_uncovered'] },
  { key: 'screen', label: 'Screen snapshots and sharing', rule: 'screenSnapshots', types: ['screen_share_started', 'screen_share_stopped', 'screen_share_wrong', 'multiple_screens', 'screen_snapshot'] },
  { key: 'camsnap', label: 'Camera snapshots', rule: 'cameraSnapshots', types: ['camera_snapshot'] },
  { key: 'identity', label: 'Identity photos', rule: 'identityPhotos', types: ['identity_photo'] },
  { key: 'watermark', label: 'Watermark', rule: 'watermark', types: [] },
  { key: 'connection', label: 'Connection watch (always on)', rule: null, types: ['connection_lost', 'heartbeat_gap'] },
];

// events that give context but are not something to review
const CONTEXT = new Set([
  'joined_ready', 'identity_photo', 'practice_wait_skipped', 'late_requested', 'late_allowed', 'entered', 'reconnected',
  'reconnect_needed', 'resumed_other_browser', 'reconnect_code_given', 'code_tries_reset', 'consent_given', 'unbanned',
  'pause_reason_given', 'pause_approved', 'pause_denied', // shown inside the fullscreen-exit row instead
  'returned', 'focus_blip', 'face_back', 'camera_on', 'camera_uncovered', 'voice_stopped', 'screen_share_started',
  'camera_snapshot', 'screen_snapshot', 'submitted', 'auto_submitted', 'reviewed', 'banned',
  'warnings_limit', // the old warning limit (removed): not a violation of its own
]);
// recorded as serious under the old warning limit; now they are warnings (never serious)
const NEVER_SERIOUS = new Set(['select_blocked', 'focus_lost']);

const EXTRA_LABEL: Record<string, string> = {
  focus_blip: 'Window lost focus briefly (6 s or less, nothing else happened)', idle_no_input: 'No keyboard or mouse for 40 s', idle_head_down: 'Head down / face out of view, no keyboard or mouse for 30 s', system_key: 'Pressed a system key', connection_lost: 'Technical issue: lost connection (not cheating)', heartbeat_gap: 'Technical issue: no sign of the browser for a while',
  rejoin_limit: 'Left too many times: rejoin denied, attempt banned',
  pause_reason_given: 'Gave a reason for leaving', pause_approved: 'Rejoin allowed', pause_denied: 'Rejoin denied (exam ended)',
};
export const labelOf = (t: string) => EVENT_LABEL[t] ?? EXTRA_LABEL[t] ?? t.replace(/_/g, ' ');

// which snapshot reason belongs to which event
const SNAP_FOR: Record<string, string[]> = {
  multiple_faces: ['multiple_faces'], phone_seen: ['phone_seen'], camera_covered: ['camera_covered'], idle_head_down: ['suspicious_activity'], idle_no_input: ['suspicious_activity'],
  tab_hidden: ['left_page'], focus_lost: ['left_page'], fullscreen_exit: ['fullscreen_exit', 'left_page'],
  print_screen: ['print_screen'], system_key: ['system_key'], right_click_blocked: ['right_click'], voice_detected: ['talking'],
  copy_blocked: ['copy_attempt'], cut_blocked: ['copy_attempt'], paste_blocked: ['copy_attempt'],
  copy: ['copy_attempt'], cut: ['copy_attempt'], paste: ['copy_attempt'],
  screenshot_key: ['print_screen'], alt_f4: ['system_key'], focus_long: ['left_page'],
  rejoin_limit: ['fullscreen_exit'],   // the picture taken when the exit that got the student banned happened
};
const SNAP_BEFORE_MS = 5_000;   // a snapshot can be taken a little before the event is written …
const SNAP_AFTER_MS = 15_000;   // … or up to 15 s after it (left_page waits 2 s, uploads take time)

// signals that are solid by themselves (the browser or server saw the thing directly)
const HARD = new Set(['trap_word_found', 'rejoin_limit', 'multiple_screens', 'alt_f4']);
// Signals the system cannot judge (a student who is thinking or staring looks the same as one using a phone; a second face may be a poster;
// loud sound may be a TV). They are BLUE ("to check"), not red / yellow and not "confirmed" or "possible": the picture goes to the teacher, who decides.
export const REVIEW_TYPES = new Set(['idle_head_down', 'idle_no_input', 'multiple_faces', 'voice_detected']);
const LOCK_WINDOW_MS = 10_000;   // the pause row is written in the same request as the fullscreen_exit event
const CAMERA_NEAR_MS = 60_000;   // 'camera shot': the closest camera picture within a minute

// The attempts the teacher sees counted for every student, next to the serious violations.
// technical: a lost connection is never a violation; it is counted so the teacher knows it happened.
export const ATTEMPT_COUNTERS = {
  screenshots: { label: 'Screenshot attempts', short: 'Screenshot', types: ['print_screen', 'screenshot_key'] },
  switches: { label: 'Browser / tab switches', short: 'Switch', types: ['tab_hidden', 'focus_lost', 'focus_long'] },
  fullscreen: { label: 'Fullscreen exits', short: 'Fullscreen', types: ['fullscreen_exit'] },
  technical: { label: 'Technical issues (connection)', short: 'Technical', types: ['connection_lost', 'heartbeat_gap'] },
} as const;
export type CounterKey = keyof typeof ATTEMPT_COUNTERS;
export type AttemptCounts = Record<CounterKey, number>;

export type Violation = {
  id: number | string;
  timeUtc: string;
  studentNo: string | null; studentName: string;
  exam: string; set: string | null; mode: string; demo: boolean;
  type: string; label: string; level: Level | 'review';
  signal: string;
  activeFunctions: string[];
  snapshotId: number | null; snapshotKind: string | null;
  cameraSnapshotId: number | null;          // closest camera picture within 60 s (may be a random one)
  leaveReason: string | null;               // what the student wrote when asked what happened
  rejoin: { status: string; requestedUtc: string | null; decidedUtc: string | null; decidedBy: string | null } | null;
  evidence: 'confirmed' | 'possible' | 'review'; evidenceWhy: string;
  decision: string | null;
};

export type Report = {
  demo: boolean; banner: string | null;
  header: {
    exam: string; set: string | null; mode: string; studentNo: string | null; studentName: string; startedUtc: string | null; submittedUtc: string | null;
    status: string | null; rejoinCount: number; banReason: string | null;
  };
  runSummary: {
    functions: { key: string; label: string; on: boolean; events: number }[];
    warningLimit: number | null;
    totals: { note: number; warning: number; serious: number; review: number; violations: number; confirmed: number; possible: number };
    attempts: AttemptCounts;
  };
  violations: Violation[];
  review: { status: string | null; note: string | null; atUtc: string | null; by: string | null };
};

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const ms = (d: Date | string) => new Date(d).getTime();
const parse = (v: any) => { try { return typeof v === 'string' ? JSON.parse(v) : v ?? {}; } catch { return {}; } };

function signalText(details: any): string {
  const skip = new Set(['snapshotId', 'queued_s']);
  return Object.entries(details ?? {}).filter(([k]) => !skip.has(k)).map(([k, v]) => `${k}=${v}`).join(', ');
}

/** The local time for display, in the teacher's own time zone (a name such as "Asia/Bangkok"). */
export function localTime(isoString: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(isoString));
  } catch { return isoString; }
}

export function buildReport(input: ReportInput): Report {
  const { exam, attempt, student } = input;
  const demo = exam.isPractice;
  const rules = exam.rules ?? {};
  const events = [...input.events].sort((a, b) => ms(a.created_at) - ms(b.created_at) || Number(a.id) - Number(b.id));

  const active = FUNCTIONS.filter((f) => f.rule === null || Boolean(rules[f.rule]));
  const activeLabels = active.map((f) => f.label);

  // link snapshots to events: nearest matching snapshot, each used once
  const used = new Set<number>();
  const snapFor = (e: EventRow): SnapRow | null => {
    const reasons = SNAP_FOR[e.type];
    if (!reasons) return null;
    const t = ms(e.created_at);
    const shared = e.type === 'rejoin_limit';   // shows the same picture as the exit that got the student banned
    let best: SnapRow | null = null;
    for (const s of input.snapshots) {
      if ((!shared && used.has(s.id)) || !reasons.includes(s.reason)) continue;
      const dt = ms(s.taken_at) - t;
      if (dt < -SNAP_BEFORE_MS || dt > SNAP_AFTER_MS) continue;
      if (!best || Math.abs(dt) < Math.abs(ms(best.taken_at) - t)) best = s;
    }
    if (best && !shared) used.add(best.id);
    return best;
  };

  // link each fullscreen exit to its pause row (reason + teacher decision), each row used once
  const usedLocks = new Set<number>();
  const lockFor = (e: EventRow): LockRow | null => {
    if (e.type !== 'fullscreen_exit') return null;
    const t = ms(e.created_at);
    let best: LockRow | null = null;
    for (const l of input.locks ?? []) {
      if (usedLocks.has(l.id)) continue;
      const dt = Math.abs(ms(l.locked_at) - t);
      if (dt > LOCK_WINDOW_MS) continue;
      if (!best || dt < Math.abs(ms(best.locked_at) - t)) best = l;
    }
    if (best) usedLocks.add(best.id);
    return best;
  };
  const cameraNear = (e: EventRow, exclude: number | null): number | null => {
    const t = ms(e.created_at);
    let best: SnapRow | null = null;
    for (const s of input.snapshots) {
      if (s.kind !== 'camera' || s.id === exclude || s.reason.startsWith('id_')) continue;
      const dt = Math.abs(ms(s.taken_at) - t);
      if (dt > CAMERA_NEAR_MS) continue;
      if (!best || dt < Math.abs(ms(best.taken_at) - t)) best = s;
    }
    return best?.id ?? null;
  };

  const decision = attempt.reviewStatus
    ? `${attempt.reviewStatus}${attempt.reviewNote ? ` – ${attempt.reviewNote}` : ''}` : null;

  const violations: Violation[] = events.filter((e) => !CONTEXT.has(e.type)).map((e) => {
    const d = parse(e.details);
    const snap = snapFor(e);
    const lock = lockFor(e);
    const late = Number(d.queued_s) > 10;
    let evidence: Violation['evidence'] = 'possible';
    let why = 'This kind of event can happen innocently; no picture or second signal supports it.';
    if (REVIEW_TYPES.has(e.type)) {
      evidence = 'review';
      const pic = snap ? ` (picture: snapshot ${snap.id})` : '';
      if (e.type === 'multiple_faces') why = `The system cannot tell.${pic} The camera saw more than one face. It can be a second person, but also a photo, a poster, a phone screen or a reflection. The teacher decides from the picture.`;
      else if (e.type === 'voice_detected') why = `The system cannot tell.${pic} The microphone heard loud talking (the sound is not recorded). It can be the student reading aloud, a TV, or someone in the next room. The teacher decides from the picture.`;
      else {
        const what = e.type === 'idle_no_input' ? 'No keyboard or mouse use' : 'Head down or face out of view, with no keyboard or mouse use';
        why = `The system cannot tell. ${what}${pic}: the student may be thinking or reading, or may be using something else. The teacher decides from the picture.`;
      }
      if (late) why += ` Sent ${d.queued_s} s late from an offline browser, so the time is less reliable.`;
    }
    else if (late) why = `Sent ${d.queued_s} s late from a browser that was offline, so the time is less reliable.`;
    else if (snap) { evidence = 'confirmed'; why = `A ${snap.kind} picture was taken at that moment (snapshot ${snap.id}).`; }
    else if (HARD.has(e.type)) { evidence = 'confirmed'; why = 'The system saw this directly (confirmed in more than one check).'; }
    return {
      id: e.id, timeUtc: iso(e.created_at)!,
      studentNo: student.studentNo ?? null, studentName: student.name,
      exam: exam.title, set: attempt.set, mode: exam.mode, demo,
      type: e.type, label: labelOf(e.type), level: REVIEW_TYPES.has(e.type) ? 'review' : NEVER_SERIOUS.has(e.type) && e.level === 'serious' ? 'warning' : e.level,
      signal: signalText(d), activeFunctions: activeLabels,
      snapshotId: snap?.id ?? null, snapshotKind: snap?.kind ?? null,
      cameraSnapshotId: cameraNear(e, snap?.id ?? null),
      leaveReason: lock?.reason ?? null,
      rejoin: lock ? { status: lock.status, requestedUtc: iso(lock.reason_at), decidedUtc: iso(lock.decided_at), decidedBy: lock.decided_by ?? null } : null,
      evidence, evidenceWhy: why, decision,
    };
  });

  const count = (types: string[]) => events.filter((e) => types.includes(e.type)).length;
  const totals = {
    note: violations.filter((v) => v.level === 'note').length,
    warning: violations.filter((v) => v.level === 'warning').length,
    serious: violations.filter((v) => v.level === 'serious').length,
    review: violations.filter((v) => v.level === 'review').length,
    violations: violations.length,
    confirmed: violations.filter((v) => v.evidence === 'confirmed').length,
    possible: violations.filter((v) => v.evidence === 'possible').length,
  };

  return {
    demo, banner: demo ? 'DEMO – practice exam, not graded' : null,
    header: {
      exam: exam.title, set: attempt.set, mode: exam.mode, studentNo: student.studentNo ?? null, studentName: student.name,
      startedUtc: iso(attempt.startedAt), submittedUtc: iso(attempt.submittedAt),
      status: attempt.status ?? null, rejoinCount: Number(attempt.rejoinCount ?? 0), banReason: attempt.banReason ?? null,
    },
    runSummary: {
      functions: FUNCTIONS.map((f) => ({ key: f.key, label: f.label, on: f.rule === null || Boolean(rules[f.rule]), events: count(f.types) })),
      warningLimit: null, // there is no warning limit any more
      totals,
      attempts: Object.fromEntries(Object.entries(ATTEMPT_COUNTERS).map(([k, c]) => [k, count([...c.types])])) as AttemptCounts,
    },
    violations,
    review: { status: attempt.reviewStatus ?? null, note: attempt.reviewNote ?? null, atUtc: iso(attempt.reviewedAt), by: attempt.reviewedBy ?? null },
  };
}

// ---- CSV (one row per violation; a header block says whether it is a DEMO) ----
const cell = (v: unknown) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;   // stops Excel running text a student could control as a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function reportToCsv(r: Report, timeZone: string): string {
  const head = ['DEMO', `Time (${timeZone})`, 'Student no.', 'Student', 'Exam', 'Set', 'Mode', 'Event', 'Level',
    'Signal', 'Reason for leaving', 'Rejoin', 'Snapshot id', 'Camera shot id', 'Evidence', 'Why', 'Active functions', 'Teacher decision'];
  const rows = r.violations.map((v) => [
    v.demo ? 'DEMO' : '', localTime(v.timeUtc, timeZone), v.studentNo ?? '', v.studentName, v.exam, v.set ?? '', v.mode,
    v.label, v.level, v.signal, v.leaveReason ?? '', v.rejoin ? v.rejoin.status : '', v.snapshotId ?? '', v.cameraSnapshotId ?? '', v.evidence, v.evidenceWhy, v.activeFunctions.join('; '), v.decision ?? '',
  ]);
  return [head, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
}

// ---- a suggested rating for the teacher (rules over the evidence above; NOT a decision: the teacher decides) ----
export type Suggestion = { rating: 'clear' | 'flagged' | 'cheating'; score: number; why: string[] };

export function suggestRating(r: Report): Suggestion {
  const v = r.violations;
  const has = (t: string) => v.some((x) => x.type === t);
  const confirmedSerious = v.filter((x) => x.level === 'serious' && x.evidence === 'confirmed');
  const why: string[] = [];
  let score = 0; // 0 = nothing, 100 = very likely cheating

  if (has('trap_word_found')) { score += 60; why.push('The hidden AI trap word appeared in an answer (strong sign of copying into an AI).'); }
  if (has('rejoin_limit') || r.header.banReason) { score += 40; why.push(`Removed from the exam${r.header.banReason ? `: ${r.header.banReason}` : ''}.`); }
  if (has('phone_seen')) { score += 35; why.push('A phone was seen on camera.'); }
  if (has('multiple_screens')) { score += 30; why.push('More than one screen was detected.'); }
  if (confirmedSerious.length) { score += Math.min(45, confirmedSerious.length * 15); why.push(`${confirmedSerious.length} serious event(s) with confirmed evidence.`); }
  const otherSerious = r.runSummary.totals.serious - confirmedSerious.length;
  if (otherSerious > 0) { score += Math.min(20, otherSerious * 5); why.push(`${otherSerious} more serious event(s) without a picture.`); }
  const warnings = r.runSummary.totals.warning;
  if (warnings > 0) { score += Math.min(20, warnings * 3); why.push(`${warnings} warning(s).`); }
  if (r.runSummary.totals.review > 0) { score += 5; why.push(`${r.runSummary.totals.review} event(s) the system cannot judge (look at the pictures).`); }

  score = Math.min(100, score);
  const rating: Suggestion['rating'] = score >= 60 ? 'cheating' : score >= 15 ? 'flagged' : 'clear';
  if (!why.length) why.push('Nothing that counts was recorded.');
  return { rating, score, why };
}
