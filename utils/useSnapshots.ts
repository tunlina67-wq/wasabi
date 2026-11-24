'use client';
// utils/useSnapshots.ts   — REPLACES the old file
// Random camera and screen snapshots, a picture for every event listed in PICTURE_FOR below, and a SCREEN snapshot
// 2 s after the student switches to another tab (shows what they switched to).
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { onExamEvent } from './eventBus';

type Report = (type: string, details?: Record<string, number | string>, now?: boolean) => void;
export type ShareState = 'off' | 'on' | 'wrong' | 'stopped' | 'denied';

const PER_EXAM = 4;
// Which event takes which picture:  event → [camera or screen, reason saved with the picture, minimum seconds between two, wait before taking it (ms)]
// The event only reaches here if its check is switched on for the exam, and a picture is only taken if that kind of snapshot is on.
type Pic = ['camera' | 'screen', string, number, number];
const COPY: Pic = ['screen', 'copy_attempt', 20, 0];
// Window lost focus and STILL away after the grace time (useExamMonitor reports it then, with no details): a picture of what is on screen.
// A short loss of focus (a focus_blip) takes no picture. When focus_lost is reported late because something else happened,
// it carries details and the student is already back on the exam page, so there is nothing to show: no picture either.
const STILL_AWAY: Pic = ['screen', 'left_page', 15, 0];
const PICTURE_FOR: Record<string, Pic> = {
  multiple_faces: ['camera', 'multiple_faces', 60, 0],
  phone_seen: ['camera', 'phone_seen', 60, 0],
  camera_covered: ['camera', 'camera_covered', 60, 0],
  idle_head_down: ['camera', 'suspicious_activity', 20, 0],   // each idle signal already waits 60 s between its own reports
  idle_no_input: ['camera', 'suspicious_activity', 20, 0],
  voice_detected: ['camera', 'talking', 30, 0],
  print_screen: ['screen', 'print_screen', 10, 300],
  screenshot_key: ['screen', 'print_screen', 10, 300],    // Win+Shift+S, Win+G, Cmd+Shift+3/4/5, Ctrl+P …: same reason as PrintScreen
  alt_f4: ['screen', 'system_key', 10, 300],              // only if the window is still open after the key
  focus_long: STILL_AWAY,                                 // still away from the exam window after 30 s: what is on screen now
  system_key: ['screen', 'system_key', 10, 600],          // the Start menu / task switcher needs a moment to appear
  right_click_blocked: ['screen', 'right_click', 20, 0],
  copy_blocked: COPY, cut_blocked: COPY, paste_blocked: COPY, copy: COPY, cut: COPY, paste: COPY,
};
const LEAVE_DELAY_MS = 2000;     // wait until the other window/site is on screen
const TIP_SECONDS = 25;          // how long the "click Hide" notice stays

// Chrome and Edge show their own bar ("… is sharing your screen · Stop sharing · Hide") at the bottom of the screen.
// A website cannot hide, move, shrink or time it out. What we can do is tell the student, right after sharing starts,
// to click "Hide" on that bar so "Stop sharing" is not pressed by accident. The notice sits just above where the bar appears.
function showShareTip(holder: { current: HTMLElement | null }) {
  try {
    holder.current?.remove();
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.style.cssText = 'position:fixed;left:50%;bottom:76px;transform:translateX(-50%);z-index:2147483000;max-width:min(92vw,520px);'
      + 'background:#facc15;color:#111;padding:10px 14px;border-radius:8px;font:600 14px/1.35 system-ui,sans-serif;'
      + 'box-shadow:0 4px 18px rgba(0,0,0,.5);text-align:center;cursor:pointer';
    box.textContent = 'Your browser shows a bar at the bottom of the screen with a "Stop sharing" button. '
      + 'Click "Hide" on that bar now, so you do not press Stop by accident. Stopping locks the exam and is recorded. (Click here to close this note.)';
    box.onclick = () => box.remove();
    document.body.appendChild(box);
    holder.current = box;
    setTimeout(() => box.remove(), TIP_SECONDS * 1000);
  } catch { /* the note is only a help */ }
}
const LEAVE_EVERY_MS = 15000;    // at most one "left the page" picture per 15 s
const SCREENS_CHECK_MS = 10000;  // how often to look again for a second screen (the browser's own change event may not fire)

export function useSnapshots(
  examId: string,
  opts: { camera: boolean; screen: boolean },
  deadline: string | null,
  active: boolean,
  videoRef: RefObject<HTMLVideoElement | null>,
  report: Report,
) {
  const [share, setShare] = useState<ShareState>('off');
  const screenStream = useRef<MediaStream | null>(null);
  const screenVideo = useRef<HTMLVideoElement | null>(null);
  const pictureAt = useRef<Record<string, number>>({});
  const tip = useRef<HTMLElement | null>(null);
  const extended = useRef(false);   // a second screen was seen and already reported

  // More than one screen (Chrome and Edge tell the page: screen.isExtended is true when the computer uses an EXTENDED desktop).
  // Reported once each time a second screen appears. Firefox and Safari do not say, so nothing can be reported there.
  const checkScreens = useCallback(() => {
    const now = Boolean((window.screen as any)?.isExtended);
    if (now && !extended.current) report('multiple_screens', undefined, true);
    extended.current = now;
  }, [report]);

  function toJpeg(source: CanvasImageSource, w: number, h: number, maxWidth: number, quality: number) {
    const scale = Math.min(1, maxWidth / w);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  }

  // A hidden tab may stop drawing its <video>, so for the screen we read the frame straight from the stream
  async function grabScreen(): Promise<string | null> {
    const track = screenStream.current?.getVideoTracks()[0];
    if (!track || track.readyState !== 'live') return null;
    const IC = (window as any).ImageCapture;
    if (IC) {
      try {
        const bmp: ImageBitmap = await new IC(track).grabFrame();
        return toJpeg(bmp, bmp.width, bmp.height, 1280, 0.6);
      } catch { /* fall back to the video element */ }
    }
    const v = screenVideo.current;
    return v && v.readyState >= 2 && v.videoWidth ? toJpeg(v, v.videoWidth, v.videoHeight, 1280, 0.6) : null;
  }

  const capture = useCallback(async (kind: 'camera' | 'screen', reason: string) => {
    let image: string | null = null;
    if (kind === 'screen') image = await grabScreen();
    else {
      const v = videoRef.current;
      if (v && v.readyState >= 2 && v.videoWidth) image = toJpeg(v, v.videoWidth, v.videoHeight, 320, 0.7);
    }
    if (!image) return;
    try {
      await fetch(`/api/student/exams/${examId}/snapshots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, reason, image }),
      });
    } catch { /* offline: skip */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId, videoRef]);

  // kept so existing calls keep working: the picture is now taken by the listener below, for every reported event
  const reportWithEvidence = useCallback<Report>((type, details, now) => { report(type, details, now); }, [report]);

  // ---- a picture for each event in PICTURE_FOR ----
  useEffect(() => {
    if (!active) return;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const off = onExamEvent((type, details) => {
      const pic = type === 'focus_lost' ? (details === undefined ? STILL_AWAY : undefined) : PICTURE_FOR[type];
      if (!pic) return;
      const [kind, reason, everyS, waitMs] = pic;
      if (!(kind === 'camera' ? opts.camera : opts.screen)) return;
      const key = `${kind}:${reason}`;
      if (Date.now() - (pictureAt.current[key] ?? 0) < everyS * 1000) return;
      pictureAt.current[key] = Date.now();
      if (waitMs === 0) { capture(kind, reason); return; }
      const t = setTimeout(() => { timers.delete(t); capture(kind, reason); }, waitMs);
      timers.add(t);
    });
    return () => { off(); timers.forEach(clearTimeout); };
  }, [active, opts.camera, opts.screen, capture]);

  // ---- switching to another tab: picture of the screen 2 s later (window focus loss: see STILL_AWAY above) ----
  useEffect(() => {
    if (!active || !opts.screen) return;
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const left = () => {
      if (Date.now() - last < LEAVE_EVERY_MS) return;
      clearTimeout(timer);
      timer = setTimeout(() => { last = Date.now(); capture('screen', 'left_page'); }, LEAVE_DELAY_MS);
    };
    const onVisibility = () => { if (document.hidden) left(); };
    // leaving fullscreen: picture straight away, so whatever popped up (a notification…) is in it
    const onFullscreen = () => { if (!document.fullscreenElement) setTimeout(() => capture('screen', 'fullscreen_exit'), 300); };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('fullscreenchange', onFullscreen);
    };
  }, [active, opts.screen, capture]);

  const startShare = useCallback(async () => {
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'monitor' } as any, audio: false });
      const track = s.getVideoTracks()[0];
      if ((track.getSettings() as any).displaySurface !== 'monitor') {
        s.getTracks().forEach((t) => t.stop());
        setShare('wrong');
        report('screen_share_wrong');
        return;
      }
      screenStream.current = s;
      if (!screenVideo.current) {
        screenVideo.current = document.createElement('video');
        screenVideo.current.muted = true;
        screenVideo.current.playsInline = true;
      }
      screenVideo.current.srcObject = s;
      await screenVideo.current.play().catch(() => {});
      track.addEventListener('ended', () => { setShare('stopped'); report('screen_share_stopped', undefined, true); });
      setShare('on');
      report('screen_share_started');
      showShareTip(tip);
      checkScreens();
    } catch {
      setShare('denied');
    }
  }, [report, checkScreens]);

  // ---- a second screen plugged in or switched on during the exam (and one that was already there when it started) ----
  useEffect(() => {
    if (!active || !opts.screen) return;
    extended.current = false;
    checkScreens();
    const scr: any = window.screen;
    scr?.addEventListener?.('change', checkScreens);
    const timer = setInterval(checkScreens, SCREENS_CHECK_MS);
    return () => { scr?.removeEventListener?.('change', checkScreens); clearInterval(timer); };
  }, [active, opts.screen, checkScreens]);

  // random times: one in each quarter of the exam
  useEffect(() => {
    if (!active || !deadline || !(opts.camera || opts.screen)) return;
    const span = new Date(deadline).getTime() - Date.now() - 60000;
    if (span <= 0) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const slice = span / PER_EXAM;
    for (let i = 0; i < PER_EXAM; i++) {
      if (opts.camera) timers.push(setTimeout(() => capture('camera', 'random'), slice * i + Math.random() * slice));
      if (opts.screen) timers.push(setTimeout(() => capture('screen', 'random'), slice * i + Math.random() * slice));
    }
    return () => timers.forEach(clearTimeout);
  }, [active, deadline, opts.camera, opts.screen, capture]);

  useEffect(() => {
    if (!active) screenStream.current?.getTracks().forEach((t) => t.stop());
    return () => { screenStream.current?.getTracks().forEach((t) => t.stop()); tip.current?.remove(); };
  }, [active]);

  return { reportWithEvidence, share, startShare, needShare: opts.screen && active && share !== 'on' };
}
