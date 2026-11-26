'use client';
// components/TestRunChecklist.tsx
// The teacher's test run: one line for EVERY setting that is ticked, so the teacher can see each one working.
//   auto    ticked by itself when the browser sees it work (the same events a real exam records)
//   used    ticked when the teacher uses it (opens the calculator, moves to the next question …)
//   look    the browser can't tell: the teacher looks and marks ✓ works / ✗ not working
//   off     on for the real exam, but not part of a test run (camera, identity photo, late entry …)
import { useState } from 'react';
import { RULE_GROUPS, type Rules } from '@/utils/examRules';

export type Mark = 'ok' | 'bad';
export type Signals = { tools: string[]; movedOn: boolean; paused: boolean };
type Check =
  | { how: 'auto'; try: string; events: string[] }
  | { how: 'used'; try: string; signal: (s: Signals) => boolean }
  | { how: 'look'; try: string }
  | { how: 'off'; why: string };

const CHECKS: Partial<Record<keyof Rules, Check>> = {
  blockSelect: { how: 'auto', try: 'Drag over question text, double-click it, or press Ctrl+A', events: ['select_blocked'] },
  blockCopy: { how: 'auto', try: 'Click a question and press Ctrl+C', events: ['copy_blocked', 'cut_blocked'] },
  blockPaste: { how: 'auto', try: 'Press Ctrl+V in an answer box', events: ['paste_blocked'] },
  blockRightClick: { how: 'auto', try: 'Right-click anywhere on the page', events: ['right_click_blocked'] },
  blockDrag: { how: 'auto', try: 'Type a word in an answer box, select it and drag it out', events: ['drag_blocked'] },
  blockPrintSave: { how: 'auto', try: 'Press Ctrl+P or Ctrl+S', events: ['print_blocked', 'screenshot_key'] },
  blockDevTools: { how: 'auto', try: 'Press F12 or Ctrl+Shift+I', events: ['devtools_key'] },
  noSpellcheck: { how: 'look', try: 'Type "recieve" in an answer box: no red underline and no suggestions' },
  detectPaste: { how: 'auto', try: 'Copy or paste some text (only possible where copy / paste is not blocked)', events: ['copy', 'cut', 'paste'] },
  trackFocus: { how: 'auto', try: 'Switch to another tab or window and come back, or reload the page (F5)', events: ['tab_hidden', 'focus_lost', 'focus_blip', 'page_closed'] },
  warnOnFocusLoss: { how: 'auto', try: 'Switch tabs: a yellow warning bar appears when you come back', events: ['tab_hidden', 'focus_lost'] },
  requireFullscreen: { how: 'auto', try: 'Press Esc to leave fullscreen (the page then asks you back)', events: ['fullscreen_exit'] },
  trapWords: { how: 'auto', try: 'Type the hidden AI word (shown in the controls) into a written answer', events: ['trap_word_found'] },
  watermark: { how: 'look', try: 'Faint "TEST RUN" text runs across the whole page' },
  warnBeforeLeave: { how: 'look', try: 'Press F5: the browser asks "Leave site?". Choose Cancel' },
  forwardOnly: { how: 'used', try: 'Press "Next question": the question before gets a 🔒', signal: (s) => s.movedOn },
  allowFiles: { how: 'used', try: 'Open 📚 Files at the top and page through the open-book files', signal: (s) => s.tools.includes('files') },
  digitalNotes: { how: 'used', try: 'Open 📝 Note sheet at the top', signal: (s) => s.tools.includes('notes') },
  calculator: { how: 'used', try: 'Open 🧮 Calculator at the top and work out a sum', signal: (s) => s.tools.includes('calc') },
  digitalScratch: { how: 'used', try: 'Open ✏️ Scratch paper at the top and write on it', signal: (s) => s.tools.includes('scratch') },
  // paper / permission only, nothing on screen to try
  allowScratchPaper: { how: 'off', why: 'plain paper on the desk' },
  allowNoteSheet: { how: 'off', why: 'a paper note sheet' },
  allowPhone: { how: 'off', why: 'checked when a student enters' },
  allowLateEntry: { how: 'off', why: 'the ready room' },
  allowLateSubmit: { how: 'off', why: 'the real deadline' },
  reconnectCode: { how: 'off', why: 'a real attempt' },
  honestyPledge: { how: 'off', why: 'the ready room' },
  hideCorrectAnswers: { how: 'off', why: 'the student result page' },
  studentNoteUpload: { how: 'off', why: 'student uploads' },
  lockOnFullscreenExit: { how: 'used', try: 'Press Esc or F5: the exam pauses; write a reason, then continue (3 rejoins, the 4th removes)', signal: (x) => x.paused },
  screenSnapshots: { how: 'off', why: 'screen sharing' },
  requireCamera: { how: 'off', why: 'the camera' },
  faceDetection: { how: 'off', why: 'the camera' },
  phoneDetection: { how: 'off', why: 'the camera' },
  cameraSnapshots: { how: 'off', why: 'the camera' },
  voiceDetection: { how: 'off', why: 'the microphone' },
  identityPhotos: { how: 'off', why: 'the camera' },
};

export type Line = { key: string; label: string; check: Check; state: 'works' | 'bad' | 'open' | 'off' };

// every ticked setting, in the order of the settings screen, with its state now
export function checklist(rules: Rules, recorded: string[], signals: Signals, marks: Record<string, Mark>): Line[] {
  return RULE_GROUPS.flatMap((g) => g.rules)
    .filter((r) => rules[r.key] && CHECKS[r.key])
    .map((r) => {
      const check = CHECKS[r.key]!;
      const state: Line['state'] =
        check.how === 'off' ? 'off'
        : marks[r.key] === 'bad' ? 'bad'
        : marks[r.key] === 'ok' ? 'works'
        : check.how === 'auto' && check.events.some((e) => recorded.includes(e)) ? 'works'
        : check.how === 'used' && check.signal(signals) ? 'works'
        : 'open';
      return { key: r.key, label: r.label, check, state };
    });
}

const ICON = { works: '✔', bad: '✗', open: '○', off: '–' } as const;
const TONE = { works: 'text-green-400', bad: 'text-red-400', open: 'text-slate-300', off: 'text-slate-500' } as const;

// one line: what it is, how to try it, and (for "look" items, or to report a fault) ✓ / ✗
function Row({ l, setMark }: { l: Line; setMark?: (k: string, m: Mark | null) => void }) {
  return (
    <li className={`rounded-lg border px-2.5 py-1.5 ${l.state === 'bad' ? 'border-red-500/50 bg-red-500/5' : l.state === 'works' ? 'border-green-600/40 bg-green-500/5' : ''}`}>
      <div className="flex items-start gap-2">
        <span className={`w-4 shrink-0 font-bold ${TONE[l.state]}`} aria-hidden>{ICON[l.state]}</span>
        <div className="min-w-0 flex-1">
          <p className={`font-medium ${TONE[l.state]}`}>{l.label}</p>
          <p className="text-xs text-slate-400">
            {l.check.how === 'off' ? `Not part of a test run (needs ${l.check.why})` : `Try: ${l.check.try}`}
          </p>
        </div>
        {setMark && l.check.how !== 'off' && (
          <span className="flex shrink-0 gap-1">
            {l.check.how === 'look' && (
              <button type="button" onClick={() => setMark(l.key, l.state === 'works' ? null : 'ok')} title="It works"
                className={`h-6 w-6 rounded border text-xs ${l.state === 'works' ? 'border-green-600 bg-green-600 text-white' : 'text-slate-400 hover:text-green-300'}`}>✓</button>
            )}
            <button type="button" onClick={() => setMark(l.key, l.state === 'bad' ? null : 'bad')} title="Not working"
              className={`h-6 w-6 rounded border text-xs ${l.state === 'bad' ? 'border-red-600 bg-red-600 text-white' : 'text-slate-400 hover:text-red-300'}`}>✗</button>
          </span>
        )}
      </div>
    </li>
  );
}

export function ChecklistList({ lines, setMark }: { lines: Line[]; setMark?: (k: string, m: Mark | null) => void }) {
  const tryable = lines.filter((l) => l.state !== 'off');
  const off = lines.filter((l) => l.state === 'off');
  return (
    <div className="space-y-2 text-sm">
      {tryable.length === 0 && <p className="text-xs text-slate-400">No ticked setting can be tried in a test run.</p>}
      <ul className="space-y-1.5">{tryable.map((l) => <Row key={l.key} l={l} setMark={setMark} />)}</ul>
      {off.length > 0 && (
        <details>
          <summary className="cursor-pointer text-xs text-slate-500">{off.length} ticked setting{off.length === 1 ? '' : 's'} not part of a test run</summary>
          <ul className="mt-1.5 space-y-1.5">{off.map((l) => <Row key={l.key} l={l} />)}</ul>
        </details>
      )}
    </div>
  );
}

export const tally = (lines: Line[]) => ({
  works: lines.filter((l) => l.state === 'works').length,
  bad: lines.filter((l) => l.state === 'bad').length,
  open: lines.filter((l) => l.state === 'open').length,
  tryable: lines.filter((l) => l.state !== 'off').length,
});

// the floating panel during the test run (bottom left)
export default function TestRunChecklist({ lines, setMark }: { lines: Line[]; setMark: (k: string, m: Mark | null) => void }) {
  const [open, setOpen] = useState(true);
  const t = tally(lines);
  return (
    <aside className="fixed bottom-4 left-4 z-[46] w-96 max-w-[calc(100vw-2rem)] rounded-xl border shadow-2xl" style={{ background: 'var(--surface)' }}>
      <button onClick={() => setOpen(!open)} className="flex w-full items-center justify-between px-3 py-2 text-sm font-semibold">
        <span>✅ Settings check · {t.works}/{t.tryable} working{t.bad ? <span className="ml-1 text-red-400">· {t.bad} not working</span> : null}</span>
        <span>{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="max-h-[55vh] overflow-y-auto border-t p-3">
          <p className="mb-2 text-xs text-slate-400">Every ticked setting. Try each one: it ticks itself when it works. Mark the ones the browser can&apos;t see with ✓, and anything wrong with ✗.</p>
          <ChecklistList lines={lines} setMark={setMark} />
        </div>
      )}
    </aside>
  );
}
