'use client';
// utils/useExamMonitor.ts   — REPLACES the old file
// Watches the browser during an exam and reports raw events. It does NOT decide what is cheating:
// the server turns events into notes / warnings / serious, and a human reviews them.
import { useCallback, useEffect, useRef, useState } from 'react';

type Rules = Record<string, boolean | number>;
type Ev = { type: string; details?: Record<string, number | string> };

const FLUSH_MS = 5000;   // send collected events every 5 s (warnings go immediately)
const BLUR_WAIT = 400;   // a tab switch fires "blur" then "hidden"; wait so it's counted once
const REPEAT_MS = 3000;  // the same event type within 3 s counts once (8 right-clicks in a second = 1)
const ALWAYS = ['returned', 'face_back', 'camera_uncovered', 'voice_stopped', 'camera_on']; // never merged

export function useExamMonitor(examId: string, rules: Rules | null, active: boolean) {
  const queue = useRef<Ev[]>([]);
  const lastSent = useRef<Record<string, number>>({});
  const [warning, setWarning] = useState<string | null>(null);
  const [warnings, setWarnings] = useState(0);
  const [fullscreen, setFullscreen] = useState(true);
  const [recorded, setRecorded] = useState<string[]>([]);
  const [lockSignal, setLockSignal] = useState(0); // goes up when the server paused the exam

  const flush = useCallback(async () => {
    if (queue.current.length === 0) return;
    const batch = queue.current.splice(0, 30);
    try {
      const res = await fetch(`/api/student/exams/${examId}/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: batch }),
        keepalive: true,
      });
      if (!res.ok) { if (res.status >= 500) queue.current.unshift(...batch); return; }
      const d = await res.json();
      setWarnings(d.warnings);
      if (d.recorded?.length) setRecorded((r) => [...new Set([...r, ...d.recorded])]);
      if (d.locked) setLockSignal((n) => n + 1);
      if (d.messages?.length) {
        const last = d.messages[d.messages.length - 1];
        setWarning(d.warnings > d.limit
          ? `${last} This is recorded as SERIOUS for your teacher.`
          : `${last} This is recorded for your teacher. Warning ${d.warnings} of ${d.limit}.`);
      }
    } catch {
      queue.current.unshift(...batch);
    }
  }, [examId]);

  const report = useCallback((type: string, details?: Ev['details'], now = false) => {
    const t = Date.now();
    if (!ALWAYS.includes(type) && t - (lastSent.current[type] ?? 0) < REPEAT_MS) return; // repeat: skip
    lastSent.current[type] = t;
    queue.current.push({ type, details });
    if (now) flush();
  }, [flush]);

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
      let leftAt = 0;
      let blurTimer: ReturnType<typeof setTimeout> | undefined;
      const back = () => {
        if (!leftAt) return;
        report('returned', { seconds: Math.round((Date.now() - leftAt) / 1000) }, true);
        leftAt = 0;
      };
      listen(document, 'visibilitychange', () => {
        if (document.hidden) {
          clearTimeout(blurTimer);
          if (!leftAt) leftAt = Date.now();
          report('tab_hidden', undefined, true);
        } else back();
      });
      listen(window, 'blur', () => {
        blurTimer = setTimeout(() => {
          if (!document.hidden && !leftAt) { leftAt = Date.now(); report('focus_lost', undefined, true); }
        }, BLUR_WAIT);
      });
      listen(window, 'focus', () => { clearTimeout(blurTimer); if (!document.hidden) back(); });
      listen(document, 'keyup', (e: KeyboardEvent) => { if (e.key === 'PrintScreen') report('print_screen'); });
    }

    // ---- copy / cut / paste ----
    const clip = (e: ClipboardEvent) => {
      if (on('blockCopyPaste')) { e.preventDefault(); report(`${e.type}_blocked`); }
      else if (on('detectPaste')) {
        report(e.type, e.type === 'paste' ? { length: e.clipboardData?.getData('text').length ?? 0 } : undefined);
      }
    };
    if (on('blockCopyPaste') || on('detectPaste')) {
      listen(document, 'copy', clip);
      listen(document, 'cut', clip);
      listen(document, 'paste', clip);
    }
    if (on('blockCopyPaste')) {
      listen(document, 'contextmenu', (e: MouseEvent) => { e.preventDefault(); report('right_click_blocked'); });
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
    report,
    dismissWarning: () => setWarning(null),
    needFullscreen: Boolean(rules?.requireFullscreen) && active && !fullscreen,
    enterFullscreen: async () => {
      try {
        await document.documentElement.requestFullscreen?.();
        // Chrome/Edge: Esc must now be HELD to leave fullscreen, so a quick tap by accident does nothing
        await (navigator as any).keyboard?.lock?.(['Escape']);
      } catch { /* not supported: normal fullscreen */ }
    },
  };
}