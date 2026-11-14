'use client';
// Listens to the microphone level IN THE BROWSER. Nothing is recorded or uploaded:
// it only measures how loud the speech frequencies are, and reports "talking started / stopped".
import { useEffect, useRef } from 'react';

type Report = (type: string, details?: Record<string, number | string>, now?: boolean) => void;

const STEP_MS = 200;          // measure 5 times a second
const CALIBRATE_STEPS = 50;   // first 10 s: learn how loud the room normally is (fan, air-con…)
const MARGIN_DB = 12;         // this much louder than the room = someone speaking near the mic
const WINDOW = 25;            // look at the last 5 s…
const TALK_STEPS = 15;        // …talking if 3 s of it were loud (speech has small pauses)
const QUIET_END_MS = 10000;   // 10 s of quiet ends one talking episode

export function useVoiceWatch(stream: MediaStream | null, active: boolean, report: Report) {
  const reportRef = useRef(report);
  reportRef.current = report;

  useEffect(() => {
    if (!active || !stream || stream.getAudioTracks().length === 0) return;

    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    ctx.createMediaStreamSource(stream).connect(analyser); // not connected to the speakers: no echo
    const bins = new Float32Array(analyser.frequencyBinCount);
    const hz = ctx.sampleRate / analyser.fftSize;
    const lo = Math.floor(300 / hz), hi = Math.ceil(3400 / hz); // the range of the human voice

    // browsers start audio "suspended" until the user clicks or types once
    const resume = () => { if (ctx.state === 'suspended') ctx.resume(); };
    window.addEventListener('click', resume);
    window.addEventListener('keydown', resume);

    const calibration: number[] = [];
    let floor = 0;
    const recent: boolean[] = [];
    let talking = false, talkStart = 0, quietMs = 0;

    function level() {
      analyser.getFloatFrequencyData(bins); // dB per frequency
      let sum = 0;
      for (let i = lo; i <= hi; i++) if (Number.isFinite(bins[i])) sum += 10 ** (bins[i] / 10);
      return sum > 0 ? 10 * Math.log10(sum / (hi - lo + 1)) : -120;
    }

    const timer = setInterval(() => {
      if (ctx.state !== 'running') return;
      const db = level();

      if (calibration.length < CALIBRATE_STEPS) {
        calibration.push(db);
        if (calibration.length === CALIBRATE_STEPS) {
          const sorted = [...calibration].sort((a, b) => a - b);
          floor = sorted[Math.floor(sorted.length / 2)]; // median = the normal room sound
        }
        return;
      }

      const loud = db > floor + MARGIN_DB;
      if (!loud && !talking) floor = floor * 0.995 + db * 0.005; // follow slow changes (air-con turning on)
      recent.push(loud);
      if (recent.length > WINDOW) recent.shift();
      const loudCount = recent.filter(Boolean).length;

      if (!talking && loudCount >= TALK_STEPS) {
        talking = true;
        talkStart = Date.now();
        quietMs = 0;
        reportRef.current('voice_detected', undefined, true);
      } else if (talking) {
        quietMs = loud ? 0 : quietMs + STEP_MS;
        if (quietMs >= QUIET_END_MS) {
          talking = false;
          reportRef.current('voice_stopped', { seconds: Math.round((Date.now() - talkStart - QUIET_END_MS) / 1000) });
          recent.length = 0;
        }
      }
    }, STEP_MS);

    return () => {
      clearInterval(timer);
      window.removeEventListener('click', resume);
      window.removeEventListener('keydown', resume);
      ctx.close();
    };
  }, [stream, active]);
}