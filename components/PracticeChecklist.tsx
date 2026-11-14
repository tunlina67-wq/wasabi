'use client';
// components/PracticeChecklist.tsx
// Only in the practice exam: a list of things to try. Each item is ticked when the server confirms it recorded it.
import { useState } from 'react';
import { PRACTICE_CHECKS } from '@/utils/practice';

type Props = { rules: Record<string, boolean | number>; recorded: string[]; trapWord: string | null };

export default function PracticeChecklist({ rules, recorded, trapWord }: Props) {
  const [open, setOpen] = useState(true);
  const items = PRACTICE_CHECKS.filter((c) => Boolean(rules[c.rule]));
  const done = items.filter((c) => c.events.some((e) => recorded.includes(e))).length;

  return (
    <aside className="fixed bottom-4 left-4 z-[46] w-80 max-w-[calc(100vw-2rem)] rounded-lg border bg-[var(--background,white)] p-3 text-sm shadow-lg">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center justify-between font-semibold">
        <span>Practice checks · {done}/{items.length}</span>
        <span>{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <>
          <p className="mb-2 mt-1 text-xs opacity-70">
            Try each one. It is ticked only when the server has recorded it, so a tick means detection works end to end.
          </p>
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {items.map((c) => {
              const ok = c.events.some((e) => recorded.includes(e));
              return (
                <li key={c.text} className={`flex gap-2 ${ok ? 'text-green-500' : ''}`}>
                  <span>{ok ? '✔' : '○'}</span>
                  <span>{c.text}</span>
                </li>
              );
            })}
          </ul>
          {trapWord && rules.trapWords && (
            <p className="mt-2 rounded border p-1 text-xs">Hidden AI word for this paper: <b>{trapWord}</b></p>
          )}
        </>
      )}
    </aside>
  );
}