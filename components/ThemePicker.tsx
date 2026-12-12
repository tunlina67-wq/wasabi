'use client';
// components/ThemePicker.tsx — the palette button in the header: Dark (original) · Light · Manga · Notebook. Saved in this browser.
// ThemeSync keeps the page on the right theme as you move around (the exam screens are always Light).
import { useEffect, useState } from 'react';
import Icon from '@/components/Icon';
import { usePathname } from 'next/navigation';
import { THEMES, applyTheme, savedTheme, setTheme, EXAM_PATH, type ThemeId } from '@/utils/theme';

export function ThemeSync() {
  const path = usePathname();
  useEffect(() => { applyTheme(path); }, [path]);
  return null;
}

export default function ThemePicker() {
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState<ThemeId>('dark');
  const path = usePathname();
  useEffect(() => {
    setCur(savedTheme());
    const on = () => setCur(savedTheme());
    window.addEventListener('wasabi-theme', on);
    return () => window.removeEventListener('wasabi-theme', on);
  }, []);
  const now = THEMES.find((t) => t.id === cur) ?? THEMES[0];
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`Theme: ${now.label}`} title={`Theme: ${now.label}`} className="btn px-2.5">
        <Icon name="palette" size={17} />
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-60 rounded-xl border p-1.5 shadow-2xl" style={{ background: 'var(--surface)' }} role="menu">
          <p className="px-3 pb-1 pt-2 text-xs text-slate-400">Theme (this browser){EXAM_PATH.test(path) ? ' · exams are always Light' : ''}</p>
          {THEMES.map((t) => (
            <button key={t.id} type="button" role="menuitemradio" aria-checked={cur === t.id}
              onClick={() => { setTheme(t.id); setCur(t.id); setOpen(false); }}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-white/5 ${cur === t.id ? 'bg-blue-500/10' : ''}`}>
              <Icon name={t.icon} size={18} className="text-slate-300" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-slate-100">{t.label}</span>
                <span className="block text-xs text-slate-400">{t.hint}</span>
              </span>
              {cur === t.id && <span className="text-blue-300" aria-hidden>✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
