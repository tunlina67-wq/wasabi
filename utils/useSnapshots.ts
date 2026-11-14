'use client';
// utils/useSnapshots.ts   — REPLACES the old file
// Random camera and screen snapshots, a camera snapshot when the camera sees a problem,
// and a SCREEN snapshot 2 s after the student leaves the exam page (shows what they switched to).
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

type Report = (type: string, details?: Record<string, number | string>, now?: boolean) => void;
export type ShareState = 'off' | 'on' | 'wrong' | 'stopped' | 'denied';

const PER_EXAM = 4;
const EVIDENCE = ['multiple_faces', 'phone_seen', 'camera_covered'];
const LEAVE_DELAY_MS = 2000;     // wait until the other window/site is on screen
const LEAVE_EVERY_MS = 15000;    // at most one "left the page" picture per 15 s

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
  const evidenceAt = useRef<Record<string, number>>({});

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

  const reportWithEvidence = useCallback<Report>((type, details, now) => {
    report(type, details, now);
    if (opts.camera && EVIDENCE.includes(type) && Date.now() - (evidenceAt.current[type] ?? 0) > 60000) {
      evidenceAt.current[type] = Date.now();
      capture('camera', type);
    }
  }, [report, capture, opts.camera]);

  // ---- leaving the exam page: picture of the screen 2 s later ----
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
    window.addEventListener('blur', left);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('fullscreenchange', onFullscreen);
      window.removeEventListener('blur', left);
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
      if ((window.screen as any).isExtended) report('multiple_screens');
    } catch {
      setShare('denied');
    }
  }, [report]);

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
    return () => screenStream.current?.getTracks().forEach((t) => t.stop());
  }, [active]);

  return { reportWithEvidence, share, startShare, needShare: opts.screen && active && share !== 'on' };
}