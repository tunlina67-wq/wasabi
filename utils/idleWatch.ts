// utils/idleWatch.ts   — NEW file
// The rule behind the "head down or face out of view, nothing typed, mouse not moved for 30 s" signal (for the TEACHER to review).
// Pure logic, no browser calls, so it can be tested. useFaceWatch feeds it once a second.

export const IDLE_SECONDS = 30;      // head down AND no keyboard / mouse for this long → picture for the teacher
export const NO_INPUT_SECONDS = 40;  // no keyboard / mouse for this long, whatever the head is doing → picture for the teacher
export const COOLDOWN_MS = 60_000;   // at most one report (and one photo) per minute

// ---- tuning knobs for "head down" (watch the numbers in the camera-checks label, then adjust) ----
const CALIBRATE_SAMPLES = 10;  // the first 10 face pictures set what "normal" looks like for this student
const PITCH_UP = 1.15;         // nose-to-eyes ÷ mouth-to-eyes this many times its normal size = head tilted down
const DROP_Y = 0.08;           // face centre this much lower in the picture (0–1 of its height) = head dropped
const TICK_GAP_MS = 5000;      // no check for 5 s (tab hidden, page frozen) → start counting again
const ADAPT = 0.05;            // while the student types / moves the mouse, "normal" slowly follows their posture

export type FaceSample = { ratio: number | null; centerY: number };

// One MediaPipe face detection → two numbers. keypoints (BlazeFace): 0 right eye, 1 left eye, 2 nose tip, 3 mouth centre.
export function sampleFromDetection(d: any, frameH: number): FaceSample | null {
  const box = d?.boundingBox;
  if (!box || !frameH) return null;
  const centerY = (box.originY + box.height / 2) / frameH;
  const k = d.keypoints;
  let ratio: number | null = null;
  if (Array.isArray(k) && k.length >= 4) {
    const eyeY = (k[0].y + k[1].y) / 2;
    const span = k[3].y - eyeY;
    if (span > 0.01) ratio = (k[2].y - eyeY) / span; // looking down: the nose slides towards the mouth, so this number grows
  }
  return { ratio, centerY };
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

export type HeadReading = {
  down: boolean;          // true = not looking at the screen (head tilted down, dropped, or face out of view)
  calibrating: boolean;
  reason: 'tilt' | 'drop' | 'lost' | null;
  rel: number | null;    // pitch ratio compared with normal (1.00 = looking at the screen)
  drop: number | null;   // how much lower the face sits than normal (0.10 = 10 % of the picture height)
};

export class HeadPose {
  private seen: FaceSample[] = [];
  private baseRatio: number | null = null;
  private baseY: number | null = null;
  private ready = false;

  // sample = the face in this picture (null = no face); typing = the student used keyboard/mouse in the last few seconds
  measure(sample: FaceSample | null, now: number, typing: boolean): HeadReading {
    if (!sample) {
      // No face in the picture. A face detector usually loses the face when the head goes far down, so once we know what
      // this student looks like, "face out of view" counts as not looking at the screen. (Leaving the seat looks the same;
      // the teacher sees the picture and decides.)
      return { down: this.ready, calibrating: !this.ready, reason: this.ready ? 'lost' : null, rel: null, drop: null };
    }

    if (!this.ready) {
      this.seen.push(sample);
      if (this.seen.length >= CALIBRATE_SAMPLES) {
        const r = this.seen.map((s) => s.ratio).filter((x): x is number => x !== null);
        this.baseRatio = r.length >= CALIBRATE_SAMPLES / 2 ? median(r) : null;
        this.baseY = median(this.seen.map((s) => s.centerY));
        this.ready = true;
      }
      return { down: false, calibrating: !this.ready, reason: null, rel: null, drop: null };
    }

    const rel = sample.ratio !== null && this.baseRatio ? sample.ratio / this.baseRatio : null;
    const drop = sample.centerY - (this.baseY ?? sample.centerY);
    const tilt = rel !== null && rel >= PITCH_UP;
    const dropped = drop >= DROP_Y;
    const down = tilt || dropped;

    // sitting up and working = "normal" may drift a little (chair moved, student leaned back)
    if (!down && typing) {
      if (sample.ratio !== null && this.baseRatio) this.baseRatio += (sample.ratio - this.baseRatio) * ADAPT;
      if (this.baseY !== null) this.baseY += (sample.centerY - this.baseY) * ADAPT;
    }
    return { down, calibrating: false, reason: down ? (tilt ? 'tilt' : 'drop') : null, rel, drop };
  }
}

export class IdleWatch {
  private downSince = 0;
  private lastTick = 0;
  private firedStart = 0;
  private firedAt = 0;
  constructor(private seconds = IDLE_SECONDS, private cooldownMs = COOLDOWN_MS) {}

  // Called once a second. Returns the number of seconds if the signal should be reported NOW, otherwise null.
  tick(now: number, lastInputAt: number, headDown: boolean): number | null {
    if (this.lastTick && now - this.lastTick > TICK_GAP_MS) this.downSince = 0; // checks paused: start again
    this.lastTick = now;
    if (!headDown) { this.downSince = 0; return null; }
    if (!this.downSince) this.downSince = now;

    // the quiet stretch starts at the LATER of: head went down, last key / mouse movement
    const start = Math.max(this.downSince, lastInputAt);
    const idle = now - start;
    if (idle < this.seconds * 1000) return null;
    if (start === this.firedStart) return null;                               // this stretch was already reported
    if (this.firedAt && now - this.firedAt < this.cooldownMs) return null;    // 60 s between reports
    this.firedStart = start;
    this.firedAt = now;
    return Math.round(idle / 1000);
  }

  // for the on-screen test label: how long it has been quiet while the head is down (0 = not counting)
  quietFor(now: number, lastInputAt: number) {
    return this.downSince ? Math.max(0, Math.round((now - Math.max(this.downSince, lastInputAt)) / 1000)) : 0;
  }
}

// Both "quiet" signals together. Each one reports at most once per quiet stretch (a stretch ends at the next key / mouse move):
//   head      = head down or face out of view + no keyboard / mouse for 30 s
//   noInput   = no keyboard / mouse for 40 s, even with the face in view and looking at the screen
// If the head signal already took a picture in this stretch, the no-input one stays quiet (one picture per stretch is enough).
export class IdleSignals {
  private headWatch = new IdleWatch(IDLE_SECONDS);
  private stillWatch = new IdleWatch(NO_INPUT_SECONDS);
  private headFiredInput = -1;

  tick(now: number, lastInputAt: number, headDown: boolean): { head: number | null; noInput: number | null } {
    const head = this.headWatch.tick(now, lastInputAt, headDown);
    if (head !== null) this.headFiredInput = lastInputAt;
    const still = this.stillWatch.tick(now, lastInputAt, true);
    return { head, noInput: still !== null && lastInputAt !== this.headFiredInput ? still : null };
  }
  headQuietFor(now: number, lastInputAt: number) { return this.headWatch.quietFor(now, lastInputAt); }   // 0 = head is up
  inputQuietFor(now: number, lastInputAt: number) { return this.stillWatch.quietFor(now, lastInputAt); } // seconds since the last key / mouse move
}
