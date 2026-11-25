// utils/localInput.ts
// <input type="datetime-local"> values (local time, "2026-11-26T05:00") for the exam start / end fields.

// UTC date (from the API) → value for the input, in local time
export function toLocalInput(d: string | Date | null) {
  if (!d) return '';
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return '';
  x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 16);
}

// start + minutes, as an input value ('' when either is missing)
export function plusMinutes(start: string, minutes: string | number) {
  const m = Number(minutes);
  if (!start || !(m > 0)) return '';
  const d = new Date(start);
  if (Number.isNaN(d.getTime())) return '';
  d.setMinutes(d.getMinutes() + m);
  return toLocalInput(d);
}

// The end follows start + duration: after the start or the duration changes, the end becomes the new start + duration,
// unless the teacher set an end of their own (one that is not empty and not the old start + duration).
export function followEnd(prev: { start: string; duration: string | number; end: string }, next: { start: string; duration: string | number }) {
  const followed = !prev.end || prev.end === plusMinutes(prev.start, prev.duration);
  return followed ? plusMinutes(next.start, next.duration) : prev.end;
}
