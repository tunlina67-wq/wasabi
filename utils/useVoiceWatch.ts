'use client';
// utils/useVoiceWatch.ts   — REPLACES the old file
// Listens to the microphone IN THE BROWSER (nothing is recorded or uploaded) and reports "voice_detected"
// only for real, fairly loud talking that lasts a few seconds (see voiceGate.ts for the rules).
// Returns the current level so the practice exam can show it while testing.
import { useEffect, useRef, useState } from 'react';
import { FRAME_MS, VoiceGate } from './voiceGate';

type Report = (type: string, details?: Record<string, number | string>, now?: boolean) => void;
export type VoiceStatus = { level: number; floor: number; loud: boolean; on: boolean };

const log = (...a: unknown[]) => console.info('[voice checks]', ...a);

export function useVoiceWatch(stream: MediaStream | null | undefined, active: boolean, report: Report): VoiceStatus {
  const [status, setStatus] = useState<VoiceStatus>({ level: -120, floor: -75, loud: false, on: false });
  const reportRef = useRef(report);
  reportRef.current = report;

  useEffect(() => {
    if (!active) return;
    if (!stream || stream.getAudioTracks().length === 0) { log('no microphone in the stream: talking check is off'); return; }

    let ctx: AudioContext | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      ctx = new Ctx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.2;    // follow the sound closely (the default 0.8 smears 0.1 s sounds)
      source.connect(analyser);                // not connected to the speakers: no echo
      ctx.resume().catch(() => {});

      const buf = new Float32Array(analyser.frequencyBinCount);
      const binHz = ctx.sampleRate / analyser.fftSize;
      // total power of the bins between lo and hi Hz, in dB (the sum, so it does not depend on how wide the band is)
      const band = (lo: number, hi: number) => {
        let sum = 0;
        const from = Math.max(1, Math.floor(lo / binHz)), to = Math.min(buf.length - 1, Math.ceil(hi / binHz));
        for (let i = from; i <= to; i++) sum += Math.pow(10, buf[i] / 10);
        return 10 * Math.log10(sum + 1e-12);
      };

      const gate = new VoiceGate();
      let n = 0;
      setStatus((s) => ({ ...s, on: true }));
      timer = setInterval(() => {
        if (!ctx || ctx.state !== 'running') { ctx?.resume().catch(() => {}); return; }
        analyser.getFloatFrequencyData(buf);
        const mid = band(300, 3400), high = band(4000, 8000);
        const hit = gate.push(Date.now(), mid, high);
        if (++n % 5 === 0) setStatus({ level: Math.round(mid), floor: Math.round(gate.floorDb), loud: gate.loud, on: true });
        if (n % 50 === 0) log('level', { mid: Math.round(mid), high: Math.round(high), floor: Math.round(gate.floorDb) });
        if (hit) {
          log('TALKING reported', hit);
          reportRef.current('voice_detected', { seconds: hit.seconds, peak_db: hit.peakDb, room_db: hit.floorDb }, true);
        }
      }, FRAME_MS);
    } catch (e) {
      log('talking check could not start', e);
    }

    return () => {
      clearInterval(timer);
      ctx?.close().catch(() => {});
      setStatus((s) => ({ ...s, on: false }));
    };
  }, [active, stream]);

  return status;
}
