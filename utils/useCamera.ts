'use client';
// utils/useCamera.ts
// Keeps the camera (and microphone, if voice detection is on) running during the exam
// and reports when it stops. The stream is also what face / phone / voice detection will read (6b-2, 6b-3).
import { useCallback, useEffect, useRef, useState } from 'react';

type Report = (type: string, details?: Record<string, number | string>, now?: boolean) => void;
export type CameraState = 'off' | 'starting' | 'on' | 'denied' | 'lost';

export function useCamera(camera: boolean, microphone: boolean, active: boolean, report: Report) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [state, setState] = useState<CameraState>('off');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const startedOnce = useRef(false);

  const start = useCallback(async () => {
    if (!camera && !microphone) return;
    setState('starting');
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: camera ? { width: 640, height: 480, facingMode: 'user' } : false,
        audio: microphone,
      });
      setStream(s);
      setState('on');
      if (startedOnce.current) report('camera_on', undefined, true); // came back after a problem
      startedOnce.current = true;
    } catch (e: any) {
      setState('denied');
      report('camera_denied', { reason: String(e?.name ?? 'error') }, true);
    }
  }, [camera, microphone, report]);

  useEffect(() => { if (active) start(); }, [active, start]);

  // show it in the little preview
  useEffect(() => { if (videoRef.current && stream) videoRef.current.srcObject = stream; }, [stream]);

  // notice when it stops
  useEffect(() => {
    if (!stream) return;
    const offs: (() => void)[] = [];
    for (const t of stream.getTracks()) {
      // "ended": unplugged, permission removed, or the browser stopped it
      const ended = () => { setState('lost'); report(t.kind === 'video' ? 'camera_off' : 'mic_off', undefined, true); };
      t.addEventListener('ended', ended);
      offs.push(() => t.removeEventListener('ended', ended));
      if (t.kind === 'video') {
        // "mute": no frames for a while (laptop privacy switch, another app took the camera)
        const muted = () => report('camera_off', { muted: 1 }, true);
        const unmuted = () => report('camera_on', undefined, true);
        t.addEventListener('mute', muted);
        t.addEventListener('unmute', unmuted);
        offs.push(() => { t.removeEventListener('mute', muted); t.removeEventListener('unmute', unmuted); });
      }
    }
    return () => offs.forEach((o) => o());
  }, [stream, report]);

  // turn the camera light off when the exam ends or a new stream replaces this one
  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream]);
  useEffect(() => { if (!active) stream?.getTracks().forEach((t) => t.stop()); }, [active, stream]);

  return {
    stream,
    videoRef,
    state,
    retry: start,
    blocked: camera && active && state !== 'on', // the paper is hidden while this is true
  };
}