'use client';
// components/LiveAlerts.tsx — a student's "2 warnings" / "5 serious" on the live view (teacher) and the proctor page.
// Tapping a count opens what they were: each kind with how often and when (newest first), e.g. "Phone visible ×2 · 12:34".
import { useState } from 'react';

export type LiveAlert = { type: string; label: string; level: 'warning' | 'serious'; count: number; times: string[] };

const ICON: Record<string, string> = {
  phone_seen: '📱', second_device: '🚨', device_changed: '📱', multiple_faces: '👥', no_face: '🙈', camera_off: '📷', camera_covered: '📷',
  tab_hidden: '↗️', focus_long: '↗️', focus_lost: '↗️', page_closed: '✖️', alt_f4: '✖️', fullscreen_exit: '⛶',
  print_screen: '📸', screenshot_key: '📸', copy_blocked: '📋', cut_blocked: '📋', paste_blocked: '📋', copy: '📋', cut: '📋', paste: '📋',
  select_blocked: '🔤', voice_detected: '🎙️', screen_share_stopped: '🖥️', multiple_screens: '🖥️', devtools_key: '🛠️', print_blocked: '🖨️',
};
const hhmm = (s: string) => new Date(s).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
// "12:39 ×3, 12:34": the same minute once, with how many times
function whenText(times: string[]) {
  const out: { t: string; n: number }[] = [];
  for (const x of times) { const t = hhmm(x); const last = out[out.length - 1]; if (last?.t === t) last.n++; else out.push({ t, n: 1 }); }
  return out.map((o) => (o.n > 1 ? `${o.t} ×${o.n}` : o.t)).join(', ');
}

export default function LiveAlerts({ alerts, warnings, serious }: { alerts?: LiveAlert[]; warnings: number; serious: number }) {
  const [open, setOpen] = useState<'warning' | 'serious' | null>(null);
  if (!warnings && !serious) return null;
  const shown = (alerts ?? []).filter((a) => a.level === open);
  const badge = (level: 'warning' | 'serious', n: number) => n > 0 && (
    <button type="button" onClick={() => setOpen(open === level ? null : level)} aria-expanded={open === level}
      className={`badge cursor-pointer ${level === 'serious' ? 'badge-bad' : 'badge-warn'} ${open === level ? 'ring-1 ring-current' : ''}`}
      title={open === level ? 'Hide' : `What were the ${level === 'serious' ? 'serious events' : 'warnings'}?`}>
      {n} {level === 'serious' ? 'serious' : n === 1 ? 'warning' : 'warnings'} {open === level ? '▴' : '▾'}
    </button>
  );
  return (
    <>
      {badge('warning', warnings)}
      {badge('serious', serious)}
      {open && (
        <ul className={`live-alerts basis-full ${open === 'serious' ? 'live-alerts-bad' : ''}`}>
          {shown.length === 0 && <li className="text-slate-400">Nothing to show.</li>}
          {shown.map((a) => (
            <li key={a.level + a.type}>
              <span aria-hidden>{ICON[a.type] ?? (a.level === 'serious' ? '🔴' : '🟡')}</span>
              <span className="min-w-0 flex-1">
                <b className="text-slate-100">{a.label}</b>{a.count > 1 && <span className="text-slate-400"> ×{a.count}</span>}
                <span className="block text-[11px] text-slate-400">
                  {a.count > a.times.length ? 'latest ' : ''}{whenText(a.times)}{a.count > a.times.length ? ' …' : ''}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ---- Warn: the teacher / a proctor sends a warning they are sure about (the camera checks are not shown to students) ----
export type LastWarning = { message: string; at: string; seen: boolean } | null;
// ready-made wording, first the ones that fit what was recorded for this student
const PICKS: [types: string[], text: string][] = [
  [['phone_seen'], 'Put your phone away. Phones are not allowed in this exam.'],
  [['multiple_faces'], 'Only you may be on camera. Make sure nobody is with you.'],
  [['no_face', 'idle_head_down'], 'Stay in front of your camera for the whole exam.'],
  [['camera_covered', 'camera_off'], 'Your camera looks covered or off. Uncover it and keep it on.'],
  [['tab_hidden', 'focus_long', 'focus_lost', 'fullscreen_exit'], 'Stay on the exam page. Leaving it is recorded.'],
  [['second_device', 'device_changed'], 'Use only one device for this exam. Close it on any other device.'],
  [['voice_detected'], 'Please stay quiet during the exam.'],
  [['screenshot_key', 'print_screen', 'system_key'], 'Do not take screenshots or use system shortcuts during the exam.'],
  [[], 'Please follow the exam rules. This is a warning from your teacher.'],
];

export function WarnStudent({ name, alerts, last, onSend, disabled }: {
  name: string; alerts?: LiveAlert[]; last?: LastWarning; disabled?: boolean;
  onSend: (message: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const had = new Set((alerts ?? []).map((a) => a.type));
  const picks = [...PICKS].sort((a, b) => Number(b[0].some((t) => had.has(t))) - Number(a[0].some((t) => had.has(t)))).slice(0, 4);
  return (
    <>
      {last && (
        <span className="basis-full text-[11px] text-amber-200/90">
          ⚠ Warned {hhmm(last.at)}: “{last.message.length > 60 ? last.message.slice(0, 60) + '…' : last.message}” · {last.seen ? <b className="text-green-300">seen ✓</b> : 'not seen yet'}
        </span>
      )}
      <button type="button" disabled={disabled} onClick={() => setOpen(!open)} className="btn px-3 py-1 text-xs" aria-expanded={open}>⚠ Warn</button>
      {open && (
        <div className="warn-box basis-full">
          <b className="text-amber-200">Warn {name}: it shows on their screen and is recorded</b>
          {picks.map(([, p]) => <button key={p} type="button" onClick={() => setText(p)} aria-pressed={text === p} className="warn-pick">{p}</button>)}
          <textarea className="auth-input mt-0 min-h-16 text-xs" maxLength={300} placeholder="Or write your own…" value={text} onChange={(e) => setText(e.target.value)} />
          <span className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn px-3 py-1 text-xs">Cancel</button>
            <button type="button" disabled={busy || !text.trim()} className="auth-button mt-0 w-auto px-4 py-1 text-xs"
              onClick={async () => { setBusy(true); const ok = await onSend(text.trim()); setBusy(false); if (ok) { setOpen(false); setText(''); } }}>
              {busy ? 'Sending…' : 'Send warning'}</button>
          </span>
        </div>
      )}
    </>
  );
}
