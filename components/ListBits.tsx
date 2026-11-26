// components/ListBits.tsx — small pieces shared by the admin lists (people, courses, exams, grades).
// Rows put the important numbers big on the right (<Nums>); colours come from a hue (hueOf) that each theme
// draws its own way (globals.css "tone": vivid in Light, grey screentone in Manga, crayon in Notebook).
import type { CSSProperties, ReactNode } from 'react';

// the same text always gets the same hue (a course code, a person's name …)
export function hueOf(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}
export const tone = (h: number) => ({ '--h': h } as CSSProperties);

export type Num = { n: ReactNode; label: string; cls?: string; sub?: ReactNode };

export function Nums({ items }: { items: Num[] }) {
  return (
    <span className="row-nums">
      {items.map((x) => (
        <span key={x.label} className="row-num">
          <b className={x.cls}>{x.n}</b>
          <span>{x.label}</span>
          {x.sub && <i>{x.sub}</i>}
        </span>
      ))}
    </span>
  );
}

// a calendar chip: "NOV / 29 / 7:31 AM"
export function DateChip({ iso, h }: { iso: string | null; h: number }) {
  if (!iso) return <span className="date-chip date-chip-none" style={tone(h)}><span className="date-chip-m">—</span><b>?</b><span className="date-chip-t">no date</span></span>;
  const d = new Date(iso);
  return (
    <span className="date-chip" style={tone(h)} title={d.toLocaleString()}>
      <span className="date-chip-m">{d.toLocaleDateString([], { month: 'short' })}</span>
      <b>{d.getDate()}</b>
      <span className="date-chip-t">{d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
    </span>
  );
}
