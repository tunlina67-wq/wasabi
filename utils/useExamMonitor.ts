'use client';
// utils/useExamMonitor.ts   — REPLACES the old file
// Watches the browser during an exam and reports raw events. It does NOT decide what is cheating:
// the server turns events into notes / warnings / serious, and a human reviews them.
import { useCallback, useEffect, useRef, useState } from 'react';
import { loadList, saveList } from './offlineQueue';
import { emitExamEvent } from './eventBus';
import { judgeEvent, type EventLevel } from './eventRules';

type Rules = Record<string, boolean | number>;
type Ev = { type: string; details?: Record<string, number | string>; at?: number };

const FLUSH_MS = 5000;   // send collected events every 5 s (warnings go immediately)
const BLUR_GRACE_MS = 6000;  // the window lost focus: wait this long before it counts as leaving (a short loss is probably an accident)
const COMPANION_LOOKBACK_MS = 2000; // another violation up to 2 s BEFORE the focus loss (Alt+Tab is seen before the window blurs) belongs to it
// If one of these happens around a focus loss, the focus loss is part of something real and counts. Otherwise it is only a note.
const COMPANIONS = ['fullscreen_exit', 'system_key', 'print_screen', 'screenshot_key', 'alt_f4', 'copy', 'cut', 'paste', 'copy_blocked',
  'cut_blocked', 'paste_blocked', 'right_click_blocked', 'screen_share_stopped'];
const REPEAT_MS = 3000;  // the same event type within 3 s counts once (8 right-clicks in a second = 1)
const REPEAT_FOR: Record<string, number> = { select_blocked: 10000 }; // trying to select text: one drag or a few double-clicks count once
const LONG_AWAY_MS = 30000;  // the exam window has been out of focus this long (and the tab was not hidden): serious
const META_WAIT_MS = 400;    // the Windows key is reported after this wait, unless it turns out to be part of a screenshot shortcut
const DRAG_PX = 8;           // the mouse moves this far with the button down on plain text = trying to select it
const ALWAYS = ['returned', 'face_back', 'camera_uncovered', 'voice_stopped', 'camera_on']; // never merged

export type LoggedEvent = { type: string; level: EventLevel; at: number; details?: Record<string, number | string> };

// preview = the teacher's test run: nothing is sent or stored; each event is judged in the browser
// with the same table the server uses, and kept in `log` to show what a real exam would record.
// quiet = the Light test: events are recorded but the student is never shown a warning (test run only; real exams: the server decides)
// mode = the exam mode, so the test run judges mode-dependent events (page_closed) like the server does
export function useExamMonitor(examId: string, rules: Rules | null, active: boolean, owner?: string, preview = false, quiet = false, mode?: string) {
  const queue = useRef<Ev[]>([]);
  const lastSent = useRef<Record<string, number>>({});
  const lastCompanion = useRef(0);   // when the last COMPANIONS event was reported
  const [warning, setWarning] = useState<string | null>(null);
  const [warnings, setWarnings] = useState(0);
  const [fullscreen, setFullscreen] = useState(true);
  const [recorded, setRecorded] = useState<string[]>([]);
  const [lockSignal, setLockSignal] = useState(0); // goes up when the server paused the exam
  const [log, setLog] = useState<LoggedEvent[]>([]); // test run only
  const previewWarnings = useRef(0);
  const rulesRef = useRef(rules);
  useEffect(() => { rulesRef.current = rules; }, [rules]);

  // Events not sent yet are kept in IndexedDB, so a reload or a lost connection does not lose them.
  // The key includes the student, so on a shared computer one student's events never reach another's exam.
  const qkey = `${examId}:${owner ?? ''}:events`;
  const restored = useRef(false);
  const persist = useCallback(() => { if (owner) void saveList(qkey, queue.current); }, [qkey, owner]);
  useEffect(() => {
    if (!active || !owner || restored.current) return;
    restored.current = true;
    loadList<Ev>(qkey).then((saved) => { if (saved.length) { queue.current.unshift(...saved); persist(); } });
  }, [active, owner, qkey, persist]);

  const flush = useCallback(async () => {
    if (queue.current.length === 0) return;
    if (preview) {
      const batch = queue.current.splice(0);
      const r = rulesRef.current ?? {};
      const got: LoggedEvent[] = [];
      const msgs: string[] = [];
      let serious = false;
      for (const ev of batch) {
        const j = judgeEvent(ev.type, r, previewWarnings.current, quiet, mode);
        if (!j) continue;
        if (j.counts) { previewWarnings.current++; if (j.message && !quiet) msgs.push(j.message); if (j.level === 'serious') serious = true; }
        got.push({ type: ev.type, level: j.level, at: ev.at ?? Date.now(), details: ev.details });
      }
      if (!got.length) return;
      setLog((l) => [...l, ...got]);
      setWarnings(previewWarnings.current);
      setRecorded((x) => [...new Set([...x, ...got.map((g) => g.type)])]);
      if (msgs.length) {
        const n = previewWarnings.current;
        void n;
        setWarning(serious
          ? `${msgs[msgs.length - 1]} This would be recorded as SERIOUS for the teacher.`
          : `${msgs[msgs.length - 1]} This would be recorded for the teacher as a warning.`);
      }
      return;
    }
    const batch = queue.current.splice(0, 30);
    // an event that waited more than 10 s (offline) says how long it waited
    const sent = batch.map((ev) => {
      const lag = Math.round((Date.now() - (ev.at ?? Date.now())) / 1000);
      return { type: ev.type, details: lag > 10 ? { ...ev.details, queued_s: lag } : ev.details };
    });
    try {
      const res = await fetch(`/api/student/exams/${examId}/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: sent }),
        keepalive: true,
      });
      if (!res.ok) { if (res.status >= 500) queue.current.unshift(...batch); persist(); return; }
      persist();
      const d = await res.json();
      setWarnings(d.warnings);
      if (d.recorded?.length) setRecorded((r) => [...new Set([...r, ...d.recorded])]);
      if (d.locked) setLockSignal((n) => n + 1);
      if (d.messages?.length) {
        const last = d.messages[d.messages.length - 1];
        setWarning(d.serious
          ? `${last} This is recorded as SERIOUS for your teacher.`
          : `${last} This is recorded for your teacher.`);
      }
    } catch {
      queue.current.unshift(...batch);
      persist();
    }
  }, [examId, persist, preview, quiet, mode]);

  const report = useCallback((type: string, details?: Ev['details'], now = false) => {
    const t = Date.now();
    if (COMPANIONS.includes(type)) lastCompanion.current = t;
    if (!ALWAYS.includes(type) && t - (lastSent.current[type] ?? 0) < (REPEAT_FOR[type] ?? REPEAT_MS)) return; // repeat: skip
    lastSent.current[type] = t;
    queue.current.push({ type, details, at: t });
    persist();
    emitExamEvent(type, details); // tells useSnapshots, which takes the picture for this event
    if (now) flush();
  }, [flush, persist]);

  useEffect(() => {
    if (!rules || !active) return;
    const on = (k: string) => Boolean(rules[k]);
    const cleanups: (() => void)[] = [];
    const listen = (target: Document | Window, name: string, fn: (e: any) => void) => {
      target.addEventListener(name, fn);
      cleanups.push(() => target.removeEventListener(name, fn));
    };

    // ---- leaving the page ----
    if (on('trackFocus')) {
      let leftAt = 0;   // the student is away: the tab was hidden, or the window stayed unfocused longer than the grace time
      let blurAt = 0;   // the window just lost focus and we are still waiting to see whether it matters
      let unfocused = false;   // the window has no focus right now
      let blurTimer: ReturnType<typeof setTimeout> | undefined;
      let longTimer: ReturnType<typeof setTimeout> | undefined;
      let metaTimer: ReturnType<typeof setTimeout> | undefined;
      const back = () => {
        if (!leftAt) return;
        report('returned', { seconds: Math.round((Date.now() - leftAt) / 1000) }, true);
        leftAt = 0;
      };
      // the window got focus back
      const refocused = () => {
        clearTimeout(blurTimer);
        clearTimeout(longTimer);
        unfocused = false;
        if (!blurAt) { back(); return; }
        const start = blurAt;
        blurAt = 0;
        const seconds = Math.round((Date.now() - start) / 1000);
        if (lastCompanion.current >= start - COMPANION_LOOKBACK_MS) {
          // something else happened around it (left fullscreen, system key, copy …): it counts, as before
          leftAt = start;
          report('focus_lost', { seconds }, true);
          back();
        } else {
          // a short loss of focus and nothing else: only a note for the teacher. No warning, nothing shown to the student.
          report('focus_blip', { seconds });
        }
      };
      listen(document, 'visibilitychange', () => {
        if (document.hidden) {
          clearTimeout(blurTimer);
          clearTimeout(longTimer);   // the tab is hidden: tab_hidden (serious) already says it
          blurAt = 0;
          if (!leftAt) leftAt = Date.now();
          report('tab_hidden', undefined, true);
        } else back();
      });
      listen(window, 'blur', () => {
        if (document.hidden || leftAt || blurAt) return;
        blurAt = Date.now();
        unfocused = true;
        blurTimer = setTimeout(() => {
          // still away after the grace time: it counts (yellow)
          if (blurAt && !document.hidden) { leftAt = blurAt; blurAt = 0; report('focus_lost', undefined, true); }
        }, BLUR_GRACE_MS);
        longTimer = setTimeout(() => {
          // still away after 30 s (and not by hiding the tab): serious
          if (unfocused && !document.hidden) report('focus_long', { seconds: Math.round(LONG_AWAY_MS / 1000) }, true);
        }, LONG_AWAY_MS);
      });
      listen(window, 'focus', () => { if (document.hidden) { clearTimeout(blurTimer); clearTimeout(longTimer); blurAt = 0; unfocused = false; } else refocused(); });
      // the tab or window is being closed, or the page is reloaded (serious). keepalive lets the request finish while the page goes away.
      listen(window, 'pagehide', () => report('page_closed', undefined, true));
      listen(document, 'keyup', (e: KeyboardEvent) => { if (e.key === 'PrintScreen') report('print_screen'); });

      // Screenshot / capture shortcuts (yellow). Win+Shift+S, Win+G (Game Bar), Win+Alt+R (record), Cmd+Shift+3/4/5 (Mac),
      // Ctrl+Shift+S (Firefox screenshot), Ctrl+P (print to PDF), Ctrl+S (save the page).
      const shotKey = (e: KeyboardEvent): string | null => {
        const c = e.code ?? '';
        if (e.metaKey && e.shiftKey && c === 'KeyS') return 'Win+Shift+S';
        if (e.metaKey && e.shiftKey && (c === 'Digit3' || c === 'Digit4' || c === 'Digit5')) return `Cmd+Shift+${c.slice(-1)}`;
        if (e.metaKey && e.altKey && c === 'KeyR') return 'Win+Alt+R';
        if (e.metaKey && c === 'KeyG') return 'Win+G';
        if (e.ctrlKey && e.shiftKey && c === 'KeyS') return 'Ctrl+Shift+S';
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && c === 'KeyP') return 'Ctrl+P (print)';
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && c === 'KeyS') return 'Ctrl+S (save page)';
        return null;
      };

      // System shortcuts. With Keyboard Lock (fullscreen, Chrome/Edge) most of them reach the page
      // instead of Windows, so we can stop them; without it we can still see the first key.
      listen(document, 'keydown', (e: KeyboardEvent) => {
        const k = e.key.toLowerCase();
        const shot = shotKey(e);
        if (e.key === 'PrintScreen') report('print_screen');
        else if (e.altKey && k === 'f4') { e.preventDefault(); report('alt_f4', undefined, true); }
        else if (shot) {
          e.preventDefault();
          clearTimeout(metaTimer); metaTimer = undefined;   // the Windows key was part of this shortcut: one event, not two
          report('screenshot_key', { key: shot }, true);
        }
        else if (e.key === 'Meta' || e.key === 'OS') {
          // wait a moment: if a screenshot shortcut follows (Win+Shift+S), only that is reported
          if (!metaTimer) metaTimer = setTimeout(() => { metaTimer = undefined; report('system_key', { key: 'Windows key' }); }, META_WAIT_MS);
        }
        else if (e.altKey && k === 'tab') { e.preventDefault(); report('system_key', { key: 'Alt+Tab' }); }
        else if ((e.ctrlKey || e.metaKey) && ['t', 'n', 'w', 'tab'].includes(k)) {
          e.preventDefault(); // new tab / new window / close tab / next tab
          report('system_key', { key: `Ctrl+${k === 'tab' ? 'Tab' : k.toUpperCase()}` });
        }
      });
      cleanups.push(() => { clearTimeout(blurTimer); clearTimeout(longTimer); clearTimeout(metaTimer); });
    }

    // Clipboard: replace whatever is in it after PrintScreen and whenever the student comes back,
    // so a screenshot copied to the clipboard (PrintScreen, Win+Shift+S) can't be pasted anywhere.
    if (on('blockCopy')) {
      const wipe = () => { navigator.clipboard?.writeText('Screenshots are not allowed during this exam.').catch(() => {}); };
      listen(document, 'keyup', (e: KeyboardEvent) => { if (e.key === 'PrintScreen') wipe(); });
      listen(window, 'focus', wipe);
    }

    // ---- copy / cut / paste (each blocked on its own switch; recorded when allowed and "record" is on) ----
    const clip = (e: ClipboardEvent) => {
      const blocked = e.type === 'paste' ? on('blockPaste') : on('blockCopy');
      if (blocked) { e.preventDefault(); report(`${e.type}_blocked`); }
      else if (on('detectPaste')) {
        report(e.type, e.type === 'paste' ? { length: e.clipboardData?.getData('text').length ?? 0 } : undefined);
      }
    };
    if (on('blockCopy') || on('blockPaste') || on('detectPaste')) {
      listen(document, 'copy', clip);
      listen(document, 'cut', clip);
      listen(document, 'paste', clip);
    }
    if (on('blockRightClick')) listen(document, 'contextmenu', (e: MouseEvent) => { e.preventDefault(); report('right_click_blocked'); });
    if (on('blockDrag')) {
      listen(document, 'dragstart', (e: DragEvent) => { e.preventDefault(); report('drag_blocked'); });
      listen(document, 'drop', (e: DragEvent) => { e.preventDefault(); report('drag_blocked'); });
    }
    // Ctrl+C / Ctrl+X / Ctrl+V: reported from the key press too, so they are caught even when the browser
    // sends no clipboard event (same type within 3 s = one)
    if (on('blockCopy') || on('blockPaste')) {
      listen(document, 'keydown', (e: KeyboardEvent) => {
        if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
        const k = e.key.toLowerCase();
        if (k === 'c' && on('blockCopy')) report('copy_blocked', { how: 'Ctrl+C' });
        else if (k === 'x' && on('blockCopy')) report('cut_blocked', { how: 'Ctrl+X' });
        else if (k === 'v' && on('blockPaste')) report('paste_blocked', { how: 'Ctrl+V' });
      });
    }
    if (on('blockSelect')) {
      // no text selection on the exam page (so no copy button / mini menu); the answer boxes still work
      const noSelect = document.createElement('style');
      noSelect.textContent = 'body{-webkit-user-select:none;user-select:none}input,textarea{-webkit-user-select:text;user-select:text}';
      document.head.appendChild(noSelect);
      cleanups.push(() => noSelect.remove());
      listen(document, 'selectstart', (e: Event) => {
        const el = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement;
        if (!el?.closest('input, textarea')) e.preventDefault();
      });

      // Trying to select text is reported (yellow). The selection itself is already blocked above, and the browser does not
      // fire "selectstart" on text that cannot be selected, so we watch what the student DOES: drag the mouse over plain text,
      // double / triple click it, or press Ctrl+A. Answer boxes, buttons, links and options are left alone.
      const inControl = (t: EventTarget | null) => {
        const el = t instanceof Element ? t : (t as Node | null)?.parentElement;
        // [data-exam-viewer]: an open-book picture / PDF page; dragging there moves the page around, it is not selecting
        return Boolean(el?.closest('input, textarea, select, button, a, label, summary, [contenteditable="true"], [role="button"], [role="radio"], [role="checkbox"], [role="option"], [data-exam-viewer]'));
      };
      let downAt: { x: number; y: number } | null = null;
      listen(document, 'mousedown', (e: MouseEvent) => {
        downAt = null;
        if (e.button !== 0 || inControl(e.target)) return;
        if (e.detail >= 2) { report('select_blocked', { how: e.detail >= 3 ? 'triple-click' : 'double-click' }); return; }
        downAt = { x: e.clientX, y: e.clientY };
      });
      listen(document, 'mousemove', (e: MouseEvent) => {
        if (!downAt) return;
        if (!(e.buttons & 1)) { downAt = null; return; }
        if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) >= DRAG_PX) { downAt = null; report('select_blocked', { how: 'drag' }); }
      });
      listen(document, 'mouseup', () => { downAt = null; });
      listen(document, 'keydown', (e: KeyboardEvent) => {
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a' && !inControl(e.target)) {
          e.preventDefault(); report('select_blocked', { how: 'Ctrl+A' });
        }
      });
    }

    // ---- printing and saving the page: the shortcuts are stopped, and a printout is blank ----
    if (on('blockPrintSave')) {
      const blank = document.createElement('style');
      blank.textContent = '@media print{body{display:none!important}}';
      document.head.appendChild(blank);
      cleanups.push(() => blank.remove());
      listen(document, 'keydown', (e: KeyboardEvent) => {
        const c = e.code ?? '';
        if ((e.ctrlKey || e.metaKey) && !e.altKey && (c === 'KeyP' || c === 'KeyS')) {
          e.preventDefault();
          if (!on('trackFocus')) report('print_blocked', { key: c === 'KeyP' ? 'Ctrl+P' : 'Ctrl+S' }); // with focus checks on it is already reported
        }
      });
      listen(window, 'beforeprint', () => report('print_blocked', { how: 'browser menu' }));
    }

    // ---- developer-tool shortcuts (only the shortcut: the browser menu still works) ----
    if (on('blockDevTools')) {
      listen(document, 'keydown', (e: KeyboardEvent) => {
        const k = e.key.toLowerCase();
        const dev = e.key === 'F12'
          || ((e.ctrlKey || e.metaKey) && !e.shiftKey && k === 'u')
          || ((e.ctrlKey || e.metaKey) && (e.shiftKey || e.altKey) && ['i', 'j', 'c'].includes(k));
        if (dev) { e.preventDefault(); report('devtools_key', { key: e.key === 'F12' ? 'F12' : `Ctrl+${e.shiftKey ? 'Shift+' : ''}${k.toUpperCase()}` }); }
      });
    }

    // ---- "leave this page?" before a refresh or close (it can only ask, not stop it) ----
    if (on('warnBeforeLeave')) {
      listen(window, 'beforeunload', (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; });
    }

    // ---- fullscreen ----
    if (on('requireFullscreen')) {
      setFullscreen(Boolean(document.fullscreenElement));
      listen(document, 'fullscreenchange', () => {
        const fs = Boolean(document.fullscreenElement);
        setFullscreen(fs);
        if (!fs) report('fullscreen_exit', undefined, true);
      });
    }

    const timer = setInterval(flush, FLUSH_MS);
    return () => { cleanups.forEach((c) => c()); clearInterval(timer); flush(); };
  }, [rules, active, report, flush]);

  return {
    warnings,
    warning,
    recorded,
    lockSignal,
    log,
    // test run only: put back what was recorded before a page reload
    restoreLog: (saved: LoggedEvent[]) => {
      previewWarnings.current = saved.filter((e) => e.level !== 'note').length;
      setLog(saved);
      setWarnings(previewWarnings.current);
      setRecorded([...new Set(saved.map((e) => e.type))]);
    },
    report,
    dismissWarning: () => setWarning(null),
    needFullscreen: Boolean(rules?.requireFullscreen) && active && !fullscreen,
    enterFullscreen: async () => {
      try {
        await document.documentElement.requestFullscreen?.();
        // Chrome/Edge Keyboard Lock (fullscreen only): ALL keys go to the exam page instead of Windows,
        // so the Windows key, Alt+Tab, Ctrl+T/W/N and often PrintScreen no longer work.
        // Esc must be HELD to leave fullscreen, so a quick tap by accident does nothing. Ctrl+Alt+Del always works.
        await (navigator as any).keyboard?.lock?.();
      } catch { /* not supported: normal fullscreen */ }
    },
  };
}
