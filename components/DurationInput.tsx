'use client';
// components/DurationInput.tsx — a length of time as a number + a unit (minutes / hours / days), stored in minutes.
// The unit shown at first is the largest one the value fits exactly (90 → 90 minutes, 120 → 2 hours, 2880 → 2 days).
import { useState } from 'react';

const UNITS = [{ key: 'min', label: 'minutes', mins: 1 }, { key: 'hour', label: 'hours', mins: 60 }, { key: 'day', label: 'days', mins: 1440 }] as const;
type Unit = (typeof UNITS)[number]['key'];

const fitUnit = (m: number): Unit => (m % 1440 === 0 ? 'day' : m % 60 === 0 ? 'hour' : 'min');
export const durationText = (m: number) => {
  const u = UNITS.find((x) => x.key === fitUnit(m))!;
  const n = m / u.mins;
  return `${n} ${n === 1 ? u.label.slice(0, -1) : u.label}`;
};

export default function DurationInput({ minutes, onChange, max, label }: { minutes: number; onChange: (m: number) => void; max: number; label: string }) {
  const [unit, setUnit] = useState<Unit>(() => fitUnit(minutes));
  const per = UNITS.find((u) => u.key === unit)!.mins;
  const clamp = (m: number) => Math.max(1, Math.min(max, Math.round(m)));
  return (
    <span className="mt-1 inline-flex items-stretch overflow-hidden rounded-lg border" style={{ background: 'var(--surface-2)' }}>
      <input type="number" min={1} max={Math.floor(max / per)} step={1} aria-label={label}
        className="w-24 bg-transparent px-3 py-2 text-sm tabular-nums outline-none"
        value={Math.round((minutes / per) * 100) / 100}
        onChange={(e) => onChange(clamp((Number(e.target.value) || 1) * per))} />
      <select aria-label={`${label}: unit`} className="border-l bg-transparent px-2 py-2 text-sm outline-none" style={{ borderColor: 'var(--line)' }}
        value={unit}
        onChange={(e) => {
          const next = e.target.value as Unit;
          const nPer = UNITS.find((u) => u.key === next)!.mins;
          setUnit(next);
          // keep the same number in the new unit (2 hours → 2 days), within the limit
          onChange(clamp(Math.max(1, Math.round(minutes / per)) * nPer));
        }}>
        {UNITS.filter((u) => u.mins <= max).map((u) => <option key={u.key} value={u.key}>{u.label}</option>)}
      </select>
    </span>
  );
}
