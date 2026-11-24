'use client';
// components/TeacherIdChip.tsx — "Your teacher ID: T-7K3Q9M [Copy]". Students type it under Join → Teacher ID.
import { useEffect, useState } from 'react';
import { copyText } from '@/utils/copyText';

export default function TeacherIdChip({ large = false }: { large?: boolean }) {
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let off = false;
    fetch('/api/teacher/code', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (!off && d?.code) setCode(d.code); }).catch(() => {});
    return () => { off = true; };
  }, []);
  if (!code) return null;
  return (
    <span className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 ${large ? 'text-sm' : 'text-xs'}`} style={{ background: 'var(--surface-2)' }}
      title="Tell students this ID: they type it under Join → Teacher ID to find your courses and ask to join">
      <span className="text-slate-400">Your teacher ID</span>
      <b className="font-mono tracking-wider text-slate-100">{code}</b>
      <button type="button" className="text-blue-300 hover:underline"
        onClick={async () => { if (await copyText(code)) { setCopied(true); setTimeout(() => setCopied(false), 1500); } }}>
        {copied ? '✓ Copied' : 'Copy'}
      </button>
    </span>
  );
}
