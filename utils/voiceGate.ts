// utils/voiceGate.ts   — NEW file
// Decides "someone is talking loudly" from microphone levels. Pure logic (no browser calls), so it can be tested.
// useVoiceWatch feeds it 10 times a second with two numbers measured in the browser:
//   mid  = loudness of the speech band (300–3400 Hz), in dB (0 = loudest possible, quiet room ≈ -70, talking ≈ -35 … -20)
//   high = loudness above 4 kHz
// Keyboard clicks, a cough, a chair, a fan or hiss must NOT count; a few seconds of real talking must.

export const FRAME_MS = 100;
const WINDOW_FRAMES = 60;      // look at the last 6 s …
const NEED_VOICED = 20;        // … and ask for 2 s of speech-like sound inside them
const MIN_RUN = 3;             // a sound must last 0.3 s in a row to count (a key click or a tap is 0.1 s)
const MARGIN_DB = 15;          // louder than the room's usual noise by this much
const ABS_MIN_DB = -42;        // and not a whisper (talking loudly, as the teacher asked for)
const MID_OVER_HIGH_DB = 5;    // speech has far more energy at 300–3400 Hz than above 4 kHz; clicks and hiss do not
const FLOOR_FRAMES = 300;      // "usual noise" = the quietest 20 % of the last 30 s
const FLOOR_MIN_DB = -75;
const WARMUP_FRAMES = 50;      // learn the room for 5 s before judging anything
const COOLDOWN_MS = 45_000;    // at most one report per 45 s (each one counts as a warning)

export type VoiceHit = { seconds: number; peakDb: number; floorDb: number };

const clamp = (v: number) => (Number.isFinite(v) ? Math.max(-120, Math.min(0, v)) : -120);

export class VoiceGate {
  private floorHist: number[] = [];
  private voiced: boolean[] = [];
  private levels: number[] = [];
  private run = 0;
  private frames = 0;
  private lastFired = 0;
  floorDb = FLOOR_MIN_DB;     // for the on-screen test line
  loud = false;               // is the current frame loud enough to count

  push(now: number, midRaw: number, highRaw: number): VoiceHit | null {
    const mid = clamp(midRaw), high = clamp(highRaw);
    this.frames++;

    this.floorHist.push(mid);
    if (this.floorHist.length > FLOOR_FRAMES) this.floorHist.shift();
    const sorted = [...this.floorHist].sort((a, b) => a - b);
    this.floorDb = Math.max(FLOOR_MIN_DB, sorted[Math.floor((sorted.length - 1) * 0.2)]);

    this.loud = mid >= this.floorDb + MARGIN_DB && mid >= ABS_MIN_DB && mid - high >= MID_OVER_HIGH_DB;
    this.run = this.loud ? this.run + 1 : 0;

    this.voiced.push(this.loud && this.run >= MIN_RUN);
    this.levels.push(mid);
    if (this.run === MIN_RUN) for (let i = 1; i <= MIN_RUN; i++) this.voiced[this.voiced.length - i] = true; // the whole run counts
    if (this.voiced.length > WINDOW_FRAMES) { this.voiced.shift(); this.levels.shift(); }

    if (this.frames < WARMUP_FRAMES) return null;
    const count = this.voiced.filter(Boolean).length;
    if (count < NEED_VOICED || now - this.lastFired < COOLDOWN_MS) return null;

    this.lastFired = now;
    const peak = Math.max(...this.levels.filter((_, i) => this.voiced[i]));
    this.voiced.fill(false);   // the next report needs fresh speech
    return { seconds: Math.round(count * FRAME_MS / 100) / 10, peakDb: Math.round(peak), floorDb: Math.round(this.floorDb) };
  }
}
