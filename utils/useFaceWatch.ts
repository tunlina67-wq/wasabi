'use client';
// utils/useFaceWatch.ts   — REPLACES the old file
// Looks at the camera picture IN THE BROWSER with small MediaPipe models. No video is uploaded.
// Reports only events: no face, several faces, a phone, camera covered,
// and "head down or face out of view with no keyboard or mouse for 30 s" (idle_head_down).
import { useEffect, useRef, useState, type RefObject } from 'react';
import { HeadPose, IdleSignals, sampleFromDetection, type FaceSample, type HeadReading } from './idleWatch';
import { quietMediaPipeInfo } from './quietMediaPipe';
import { NoFaceWatch, PhoneWatch, countFaces, toBox, PERSON_SCORE, PERSON_RECENT_MS, type Box, type FaceDet } from './detectionRules';

type Report = (type: string, details?: Record<string, number | string>, now?: boolean) => void;

// Files are tried in this order: your own site first (public/mediapipe), then the internet.
const WASM_SOURCES = ['/mediapipe/wasm', 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'];
const FACE_SOURCES = [
  '/mediapipe/blaze_face_short_range.tflite',
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
];
const OBJECT_SOURCES = [
  '/mediapipe/efficientdet_lite2.tflite',   // optional, finds phones better: used when the file is there (see the notes)
  '/mediapipe/efficientdet_lite0.tflite',
  'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite',
];

const CHECK_MS = 1000;        // look every second
const COVERED_SECONDS = 5;    // camera covered this long → event (no face: see NO_FACE_SECONDS in detectionRules.ts)
const DARK_LEVEL = 25;        // average brightness 0–255 below this = covered / lights off
const FLAT_LEVEL = 7;         // picture almost one colour (a hand or paper on the lens) …
const FLAT_MAX_BRIGHT = 110;  // … and not a bright white wall
const CONFIRM = 2;            // several faces must be seen in 2 checks in a row
const PHONE_SCORE = 0.25;      // the model must be at least this sure that an object is a phone
const FACE_CONFIDENCE = 0.3;  // lower = finds more faces (turned, tilted, glasses); the default is 0.5
const LOAD_TIMEOUT_MS = 45000;

export type FaceStatus = {
  state: 'off' | 'loading' | 'ready' | 'failed';
  step: string;          // what the checks are doing right now (shown to help testing)
  faces: number; phone: boolean; dark: boolean;
  ready: boolean;        // true after the FIRST real check finished
  debug: string;         // what the model saw in the last check (shown in the practice exam, for testing)
};

const log = (...a: unknown[]) => console.info('[camera checks]', ...a);

export function useFaceWatch(
  videoRef: RefObject<HTMLVideoElement | null>,
  opts: { faces: boolean; phone: boolean; covered: boolean; idle?: boolean },
  active: boolean,
  report: Report,
) {
  const [status, setStatus] = useState<FaceStatus>({ state: 'off', step: '', faces: 1, phone: false, dark: false, ready: false, debug: '' });
  const reportRef = useRef(report);
  reportRef.current = report;

  useEffect(() => {
    const wanted = opts.faces || opts.phone || opts.covered || opts.idle;
    log('start?', { active, ...opts });
    if (!active || !wanted) return;
    quietMediaPipeInfo();   // the harmless "INFO: Created TensorFlow Lite XNNPACK delegate" line is not an error

    let stopped = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    let faceDetector: any = null;
    let objectDetector: any = null;
    let tickNo = 0;
    let lastPhone = false;
    let objectsSeen = '';
    const canvas = document.createElement('canvas');
    canvas.width = 32; canvas.height = 24;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const noFace = new NoFaceWatch();
    const phoneWatch = new PhoneWatch();
    let personAt = 0;                 // last time the object model saw a person
    let phoneBoxes: Box[] = [], phoneBoxesAt = 0;
    let darkSince = 0, darkReported = false;
    let multiStreak = 0, multiReported = false, singleStreak = 0;

    // keyboard / mouse activity (only the TIME of the last one is kept, never what was typed)
    let lastInput = Date.now();
    const markInput = () => { lastInput = Date.now(); };
    const INPUT_EVENTS = ['keydown', 'mousemove', 'mousedown', 'wheel', 'touchstart', 'pointerdown', 'click', 'scroll'];
    if (opts.idle) INPUT_EVENTS.forEach((n) => window.addEventListener(n, markInput, { passive: true, capture: true }));
    const head = new HeadPose();
    const idle = new IdleSignals();

    const step = (s: string, state: FaceStatus['state'] = 'loading') => {
      log(s);
      if (!stopped) setStatus((p) => ({ ...p, state, step: s }));
    };
    step('waiting for the camera picture');

    // try each source in turn; the first that works wins
    async function firstThatWorks<T>(what: string, sources: string[], make: (src: string) => Promise<T>, checkLocal = false): Promise<T> {
      let last: unknown;
      for (const src of sources) {
        try {
          if (checkLocal && src.startsWith('/') && !(await fetch(src, { method: 'HEAD' })).ok) throw new Error('file not there');
          const r = await make(src); log(`${what}: loaded from`, src); return r;
        }
        catch (e) { last = e; log(`${what}: could not load from`, src, e); }
      }
      throw new Error(`${what} could not be loaded (${String((last as any)?.message ?? last).slice(0, 60)})`);
    }

    async function waitForVideo() {
      // do not depend on anyone else's "camera is on" flag: look at the video itself
      for (let i = 0; i < 100 && !stopped; i++) {
        const v = videoRef.current;
        if (v && v.readyState >= 2 && v.videoWidth > 0) return;
        await new Promise((r) => setTimeout(r, 300));
      }
      throw new Error('no camera picture');
    }

    async function load() {
      await waitForVideo();
      if (!(opts.faces || opts.phone || opts.idle)) return; // only the brightness check: no model needed
      step('loading engine');
      const { FilesetResolver, FaceDetector, ObjectDetector } = await import('@mediapipe/tasks-vision');
      const files = await firstThatWorks('engine', WASM_SOURCES, (src) => FilesetResolver.forVisionTasks(src));
      if (stopped) return;
      if (opts.faces || opts.idle) {
        step('loading face model');
        faceDetector = await firstThatWorks('face model', FACE_SOURCES, (src) =>
          FaceDetector.createFromOptions(files, {
            baseOptions: { modelAssetPath: src, delegate: 'CPU' }, runningMode: 'VIDEO', minDetectionConfidence: FACE_CONFIDENCE,
          }), true);
      }
      if (opts.phone && !stopped) {
        step('loading phone model');
        objectDetector = await firstThatWorks('phone model', OBJECT_SOURCES, (src) =>
          ObjectDetector.createFromOptions(files, {
            baseOptions: { modelAssetPath: src, delegate: 'CPU' }, runningMode: 'VIDEO',
            scoreThreshold: PHONE_SCORE, maxResults: 5, // all objects: we pick the phones ourselves, so a different label name cannot hide them
          }), true);
      }
    }

    // returns [average brightness, spread of brightness] of a tiny copy of the picture
    function look(video: HTMLVideoElement): [number, number] {
      if (!ctx) return [255, 255];
      ctx.drawImage(video, 0, 0, 32, 24);
      const px = ctx.getImageData(0, 0, 32, 24).data;
      const n = px.length / 4;
      let sum = 0, sum2 = 0;
      for (let i = 0; i < px.length; i += 4) {
        const y = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        sum += y; sum2 += y * y;
      }
      const mean = sum / n;
      return [mean, Math.sqrt(Math.max(0, sum2 / n - mean * mean))];
    }

    function check() {
      const video = videoRef.current;
      if (stopped || !video || video.readyState < 2 || video.videoWidth === 0 || document.hidden) return;
      tickNo++;
      const now = Date.now();
      const t = performance.now();

      // 1) covered: very dark, OR a flat one-colour picture (hand / paper on the lens)
      const [mean, spread] = look(video);
      const dark = opts.covered && (mean < DARK_LEVEL || (spread < FLAT_LEVEL && mean < FLAT_MAX_BRIGHT));
      if (dark) {
        if (!darkSince) darkSince = now;
        if (!darkReported && now - darkSince >= COVERED_SECONDS * 1000) {
          darkReported = true; log('COVERED reported', { mean, spread });
          reportRef.current('camera_covered', { brightness: Math.round(mean) }, true);
        }
      } else if (darkSince) {
        if (darkReported) reportRef.current('camera_uncovered', { seconds: Math.round((now - darkSince) / 1000) });
        darkSince = 0; darkReported = false;
      }

      // 2) faces
      let faces = 1;          // what the label shows: 0 = nobody, 1 = one, 2+ = several (only faces the model is sure about, and not on a phone)
      let faceScore = 0;
      let sample: FaceSample | null = null;
      if (faceDetector && !dark) {
        try {
          const dets = faceDetector.detectForVideo(video, t).detections;
          const list: FaceDet[] = dets.map((d: any) => ({ box: toBox(d) ?? { x: 0, y: 0, w: 0, h: 0 }, score: Number(d.categories?.[0]?.score ?? 0) }));
          const c = countFaces(list, now - phoneBoxesAt < 4000 ? phoneBoxes : []);
          faces = c.label;
          if (c.keep.length > 0) { sample = sampleFromDetection(dets[c.keep[0]], video.videoHeight); faceScore = list[c.keep[0]].score; }
          if (opts.faces) {
            // a lost face is only reported after 25 s, and not at all while the object model still sees a person
            const r = noFace.tick(now, c.present, now - personAt < PERSON_RECENT_MS);
            if (r.event === 'no_face') { log('NO FACE reported'); reportRef.current('no_face', undefined, true); }
            else if (r.event === 'face_back') reportRef.current('face_back', { seconds: r.seconds });
            if (faces > 1) {
              multiStreak++; singleStreak = 0;
              if (!multiReported && multiStreak >= CONFIRM) {
                multiReported = true; log('SEVERAL FACES reported', faces);
                reportRef.current('multiple_faces', { faces }, true);
              }
            } else {
              multiStreak = 0;
              if (++singleStreak >= 10) multiReported = false;
            }
          }
        } catch (e) { log('face check error', e); }
      }

      // 2b) suspicious stillness, two signals for the teacher to review (never a violation by themselves):
      //     head down / face out of view + no keyboard or mouse for 30 s   → idle_head_down
      //     no keyboard or mouse for 40 s, even with the face in view      → idle_no_input
      let headInfo = '';
      if (opts.idle) {
        const m: HeadReading | null = faceDetector
          ? (dark ? { down: false, calibrating: false, reason: null, rel: null, drop: null } : head.measure(sample, now, now - lastInput < 5000))
          : null;
        const sig = idle.tick(now, lastInput, m?.down ?? false);
        if (sig.head !== null && m) {
          log('IDLE HEAD DOWN reported', { secs: sig.head, rel: m.rel, drop: m.drop });
          reportRef.current('idle_head_down', {
            seconds: sig.head,
            why: m.reason === 'lost' ? 'face out of view' : m.reason === 'drop' ? 'head dropped' : 'head tilted down',
            pitch: m.rel === null ? 'n/a' : Number(m.rel.toFixed(2)),
            drop: m.drop === null ? 'n/a' : Number(m.drop.toFixed(2)),
          }, true);
        }
        if (sig.noInput !== null) {
          log('IDLE NO INPUT reported', { secs: sig.noInput });
          reportRef.current('idle_no_input', { seconds: sig.noInput }, true);
        }
        headInfo = m === null ? '' : m.calibrating ? ' · head: learning your posture'
          : ` · head ${m.down ? (m.reason === 'lost' ? 'OUT OF VIEW' : 'DOWN') : 'ok'}${m.rel !== null ? ` ×${m.rel.toFixed(2)}` : ''} · still ${idle.headQuietFor(now, lastInput)} s`;
        headInfo += ` · no key/mouse ${idle.inputQuietFor(now, lastInput)} s`;
      }

      // 3) phone + person (every second). The model finds phones only now and then, so 2 sightings within 8 s count.
      if (objectDetector && !dark) {
        let best = 0, seenPhone = false;
        try {
          const found = objectDetector.detectForVideo(video, t).detections;
          const seen = found.map((d: any) => ({ name: String(d.categories?.[0]?.categoryName ?? '?'), score: Number(d.categories?.[0]?.score ?? 0), box: toBox(d) }));
          const phones = seen.filter((s: { name: string }) => /phone/i.test(s.name));
          seenPhone = phones.length > 0;
          best = Math.max(0, ...phones.map((p: { score: number }) => p.score));
          if (seenPhone) { phoneBoxes = phones.map((p: { box: Box | null }) => p.box).filter((b: Box | null): b is Box => b !== null); phoneBoxesAt = now; }
          if (seen.some((s: { name: string; score: number }) => s.name === 'person' && s.score >= PERSON_SCORE)) personAt = now;
          objectsSeen = seen.map((s: { name: string; score: number }) => `${s.name} ${s.score.toFixed(2)}`).join(', ');
          if (objectsSeen) log('objects seen:', objectsSeen);
        } catch (e) { log('phone check error', e); }
        lastPhone = seenPhone;
        if (seenPhone) log('phone score', best.toFixed(2));
        if (phoneWatch.tick(now, seenPhone)) {
          log('PHONE reported');
          reportRef.current('phone_seen', { score: Number(best.toFixed(2)) }, true);
        }
      }

      if (tickNo % 5 === 0) log('tick', { faces, phone: lastPhone, brightness: Math.round(mean), spread: Math.round(spread), head: headInfo.trim() });
      const broken = ((opts.faces || opts.idle) && !faceDetector) || (opts.phone && !objectDetector);
      const debug = `faces ${faces}${faceScore ? ` (${faceScore.toFixed(2)})` : ''}${opts.phone ? ` · ${now - personAt < PERSON_RECENT_MS ? 'person near' : 'no person'} · objects: ${objectsSeen || 'none'}` : ''}`;
      setStatus((p) => ({ state: broken ? 'failed' : 'ready', step: broken ? p.step : `running${headInfo}`, faces, phone: lastPhone, dark, ready: true, debug }));
    }

    function startChecking() {
      if (stopped) return;
      step('running', 'ready');
      timer = setInterval(check, CHECK_MS);
      check();
    }

    // a stuck download must not stay silent: give up after 45 s and tell the teacher
    const timeout = new Promise<never>((_, reject) => { loadTimer = setTimeout(() => reject(new Error('timed out')), LOAD_TIMEOUT_MS); });

    Promise.race([load(), timeout])
      .then(() => { clearTimeout(loadTimer); startChecking(); })
      .catch((e: any) => {
        clearTimeout(loadTimer);
        if (stopped) return;
        console.error('[camera checks] could not start:', e);
        step(`failed: ${String(e?.message ?? e).slice(0, 80)}`, 'failed');
        reportRef.current('detector_unavailable', { reason: String(e?.message ?? e).slice(0, 80) }, true);
        // the brightness check needs no AI, so keep it running
        if (opts.covered) timer = setInterval(check, CHECK_MS);
      });

    return () => {
      stopped = true;
      INPUT_EVENTS.forEach((n) => window.removeEventListener(n, markInput, { capture: true } as any));
      clearInterval(timer);
      clearTimeout(loadTimer);
      try { faceDetector?.close(); } catch { /* already closed */ }
      try { objectDetector?.close(); } catch { /* already closed */ }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, opts.faces, opts.phone, opts.covered, opts.idle]);

  return status;
}
