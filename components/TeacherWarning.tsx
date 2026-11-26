'use client';
// components/TeacherWarning.tsx — a warning from the teacher or a proctor (live view → Warn), on the student's screen:
// the waiting room and the exam itself. Checked every 8 s; it stays until the student presses "I understand"
// (then the teacher sees "seen ✓"). Only the device holding this exam's key gets it (app/api/student/exams/[id]/message).
import { useEffect, useState } from 'react';

export default function TeacherWarning({ examId, active }: { examId: string; active: boolean }) {
  const [msg, setMsg] = useState<{ id: number; message: string } | null>(null);
  useEffect(() => {
    if (!active) return;
    let stop = false;
    const check = () => fetch(`/api/student/exams/${examId}/message`, { cache: 'no-store' }).then((r) => r.json())
      .then((d) => { if (!stop && d?.warning) setMsg((m) => (m?.id === d.warning.id ? m : d.warning)); }).catch(() => {});
    check();
    const t = setInterval(check, 8000);
    return () => { stop = true; clearInterval(t); };
  }, [examId, active]);

  if (!msg) return null;
  const read = () => {
    const m = msg; setMsg(null);
    fetch(`/api/student/exams/${examId}/message`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: m.id }) }).catch(() => {});
  };
  return (
    <div className="fixed inset-0 z-[70] grid place-items-center bg-black/70 p-4" role="alertdialog" aria-labelledby="tw-title" aria-describedby="tw-text">
      <div className="w-full max-w-md rounded-2xl border-2 border-amber-400 p-6 text-center shadow-2xl" style={{ background: 'var(--surface)' }}>
        <p id="tw-title" className="text-lg font-bold text-amber-300">⚠ Warning from your teacher</p>
        <p id="tw-text" className="mt-3 whitespace-pre-wrap text-base text-slate-100">{msg.message}</p>
        <p className="mt-3 text-xs text-slate-400">This warning is recorded. Your exam continues: your time keeps running.</p>
        <button onClick={read} className="auth-button mt-5 w-full" autoFocus>I understand</button>
      </div>
    </div>
  );
}
