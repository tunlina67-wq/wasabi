'use client';
// utils/useFaceWatch.ts   — REPLACES the old file
// Looks at the camera picture IN THE BROWSER with small MediaPipe models. No video is uploaded.
// Reports only events: no face, several faces, a phone, camera covered.
import { useEffect, useRef, useState, type RefObject } from 'react';

type Report = (type: string, details?: Record<string, number | string>, now?: boolean) => void;

// Must match the version in package.json: npm install @mediapipe/tasks-vision@0.10.14
const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
const OBJECT_MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite';

const CHECK_MS = 1000;        // look every second
const NO_FACE_SECONDS = 5;    // no face (or covered camera) this long → event
const DARK_LEVEL = 25;        // average brightness 0–255 below this = covered / lights off
const CONFIRM = 2;            // several faces / phone must be seen in 2 checks in a row
const LOAD_TIMEOUT_MS = 30000;

export type FaceStatus = {
  state: 'off' | 'loading' | 'ready' | 'failed';
  faces: number; phone: boolean; dark: boolean; ready: boolean;
};

const log = (...a: unknown[]) => console.info('[camera checks]', ...a);

export function useFaceWatch(
  videoRef: RefObject<HTMLVideoElement | null>,
  opts: { faces: boolean; phone: boolean; covered: boolean },
  active: boolean,
  report: Report,
) {
  const [status, setStatus] = useState<FaceStatus>({ state: 'off', faces: 1, phone: false, dark: false, ready: false });
  const reportRef = useRef(report);
  reportRef.current = report;

  useEffect(() => {
    if (!active || !(opts.faces || opts.phone || opts.covered)) return;
    let stopped = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    let faceDetector: any = null;
    let objectDetector: any = null;
    let tickNo = 0;
    const canvas = document.createElement('canvas');
    canvas.width = 32; canvas.height = 24;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    let noFaceSince = 0, noFaceReported = false;
    let darkSince = 0, darkReported = false;
    let multiStreak = 0, multiReported = false, singleStreak = 0;
    let phoneStreak = 0, phoneReported = false, noPhoneStreak = 0;

    setStatus((s) => ({ ...s, state: 'loading' }));

    async function load() {
      const needAI = opts.faces || opts.phone;
      if (!needAI) return; // only the brightness check: no model needed
      log('loading AI models…');
      const { FilesetResolver, FaceDetector, ObjectDetector } = await import('@mediapipe/tasks-vision');
      const files = await FilesetResolver.forVisionTasks(WASM);
      log('engine loaded');
      const make = async (delegate: 'GPU' | 'CPU') => {
        if (opts.faces) faceDetector = await FaceDetector.createFromOptions(files, {
          baseOptions: { modelAssetPath: FACE_MODEL, delegate }, runningMode: 'VIDEO', minDetectionConfidence: 0.5,
        });
        if (opts.phone) objectDetector = await ObjectDetector.createFromOptions(files, {
          baseOptions: { modelAssetPath: OBJECT_MODEL, delegate }, runningMode: 'VIDEO',
          categoryAllowlist: ['cell phone'], scoreThreshold: 0.35, maxResults: 3,
        });
      };
      try { await make('GPU'); log('models ready (GPU)'); }
      catch (e) { log('GPU failed, trying CPU', e); await make('CPU'); log('models ready (CPU)'); }
    }

    // a stuck download must not stay silent: give up after 30 s and tell the teacher
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out')), LOAD_TIMEOUT_MS));

    function brightness(video: HTMLVideoElement) {
      if (!ctx) return 255;
      ctx.drawImage(video, 0, 0, 32, 24);
      const px = ctx.getImageData(0, 0, 32, 24).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      return sum / (px.length / 4);
    }

    function check() {
      const video = videoRef.current;
      if (stopped || !video || video.readyState < 2 || document.hidden) return;
      tickNo++;
      const now = Date.now();
      const t = performance.now();

      // 1) covered or dark
      const dark = opts.covered && brightness(video) < DARK_LEVEL;
      if (dark) {
        if (!darkSince) darkSince = now;
        if (!darkReported && now - darkSince >= NO_FACE_SECONDS * 1000) { darkReported = true; reportRef.current('camera_covered', undefined, true); }
      } else if (darkSince) {
        if (darkReported) reportRef.current('camera_uncovered', { seconds: Math.round((now - darkSince) / 1000) });
        darkSince = 0; darkReported = false;
      }

      // 2) faces
      let faces = 1;
      if (faceDetector && !dark) {
        try { faces = faceDetector.detectForVideo(video, t).detections.length; } catch (e) { log('face check error', e); }
        if (faces === 0) {
          if (!noFaceSince) noFaceSince = now;
          if (!noFaceReported && now - noFaceSince >= NO_FACE_SECONDS * 1000) { noFaceReported = true; reportRef.current('no_face', undefined, true); }
        } else if (noFaceSince) {
          if (noFaceReported) reportRef.current('face_back', { seconds: Math.round((now - noFaceSince) / 1000) });
          noFaceSince = 0; noFaceReported = false;
        }
        if (faces > 1) {
          multiStreak++; singleStreak = 0;
          if (!multiReported && multiStreak >= CONFIRM) { multiReported = true; reportRef.current('multiple_faces', { faces }, true); }
        } else {
          multiStreak = 0;
          if (++singleStreak >= 10) multiReported = false;
        }
      }

      // 3) phone (every 2nd second: this model is heavier)
      let phone = status.phone;
      if (objectDetector && !dark && tickNo % 2 === 0) {
        try { phone = objectDetector.detectForVideo(video, t).detections.length > 0; } catch (e) { log('phone check error', e); }
        if (phone) {
          phoneStreak++; noPhoneStreak = 0;
          if (!phoneReported && phoneStreak >= CONFIRM) { phoneReported = true; reportRef.current('phone_seen', undefined, true); }
        } else {
          phoneStreak = 0;
          if (++noPhoneStreak >= 5) phoneReported = false;
        }
      }

      setStatus({ state: 'ready', faces, phone, dark, ready: true });
    }

    Promise.race([load(), timeout])
      .then(() => { if (!stopped) { setStatus((s) => ({ ...s, state: 'ready', ready: true })); timer = setInterval(check, CHECK_MS); } })
      .catch((e: any) => {
        if (stopped) return;
        console.error('[camera checks] could not start:', e);
        setStatus((s) => ({ ...s, state: 'failed' }));
        reportRef.current('detector_unavailable', { reason: String(e?.message ?? e).slice(0, 80) }, true);
        // the brightness check needs no AI, so keep it running
        if (opts.covered) timer = setInterval(check, CHECK_MS);
      });

    return () => {
      stopped = true;
      clearInterval(timer);
      faceDetector?.close();
      objectDetector?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, opts.faces, opts.phone, opts.covered]);

  return status;
}