'use client';
// components/GradeBook.tsx — one course's grades: term → exam → section.
// Terms are folding cards: the running term is open, planned and past terms are folded (newest first).
// Inside a term: its exams. Tapping an exam shows its grade list (name, student ID, section, marks), with a section
// filter and a search, and downloads that exam (and section) as CSV. The whole term can be downloaded too (every exam).
// Used by the course's Grades tab and the teacher's Grades page (app/teacher/grades/page.tsx).
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { downloadCsv, toCsv } from '@/utils/csvExport';

type Result = { status: string; review: string | null; score: number; max: number; toMark: number; warnings: number; serious: number };
type GExam = { id: string; title: string; status: string; startTime: string | null; endTime: string | null; durationMinutes: number; batchId: string | null; sectionIds: string[] };
type GStudent = { id: string; name: string; email: string; studentNo: string | null; batch: string | null; section: string | null; batchId: string | null; sectionId: string | null; results: Record<string, Result> };
type GTerm = { id: string; name: string; status: 'planned' | 'active' | 'ended'; startsOn: string | null; endsOn: string | null };
type G = { course: { code: string; name: string }; batches: GTerm[]; sections: { id: string; name: string; batchId: string }[]; exams: GExam[]; students: GStudent[] };

const TERM_BADGE = { active: { text: '● Running', cls: 'badge-ok' }, planned: { text: 'Planned', cls: 'badge-info' }, ended: { text: 'Past', cls: '' } } as const;
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : 'no date');
const fileSafe = (s: string) => s.replace(/[^\w\-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
const endOf = (e: GExam) => (e.startTime ? (e.endTime ? new Date(e.endTime).getTime() : new Date(e.startTime).getTime() + e.durationMinutes * 60000) : null);

// what one student has for one exam, in words (for the table and the CSV)
function cell(r: Result | undefined, ended: boolean) {
  if (!r) return { marks: null as number | null, text: ended ? 'absent' : 'not taken', tone: ended ? 'text-red-300' : 'text-slate-500' };
  if (r.status === 'submitted') return r.toMark
    ? { marks: r.score, text: `${r.toMark} to mark`, tone: 'text-amber-300' }
    : { marks: r.score, text: 'marked', tone: 'text-green-300' };
  if (r.status === 'banned') return { marks: null, text: 'removed', tone: 'text-red-300' };
  return { marks: null, text: r.status.replace('_', ' '), tone: 'text-sky-300' };
}

export default function GradeBook({ courseId }: { courseId: string }) {
  const [g, setG] = useState<G | null>(null);
  const [error, setError] = useState('');
  const [openTerm, setOpenTerm] = useState<string | null>(null);
  const [examId, setExamId] = useState<string | null>(null);
  const [section, setSection] = useState('all');
  const [q, setQ] = useState('');
  const [now] = useState(() => Date.now()); // "is the exam over" (absent vs not taken yet)

  const load = useCallback(async () => {
    setError('');
    const r = await fetch(`/api/teacher/courses/${courseId}/grades`, { cache: 'no-store' }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) { setError(d.error ?? 'Could not load the grades'); return; }
    setG(d);
  }, [courseId]);
  useEffect(() => { setG(null); setExamId(null); setOpenTerm(null); load(); }, [load]);

  // the terms with their exams; exams without a term go with the running (or first) term
  const terms = useMemo(() => {
    if (!g) return [];
    const list: GTerm[] = g.batches.length ? g.batches : [{ id: '', name: 'All exams', status: 'active', startsOn: null, endsOn: null }];
    const home = list[0].id;
    return list.map((t) => ({
      ...t,
      exams: g.exams.filter((e) => (e.batchId ?? home) === t.id || (!g.batches.length))
        .sort((a, b) => (b.startTime ?? '').localeCompare(a.startTime ?? '')),
    }));
  }, [g]);
  const shownTerm = openTerm ?? terms[0]?.id ?? null; // the running term is open at first

  if (error) return <p className="text-sm text-red-400">{error}</p>;
  if (!g) return <p className="text-sm text-slate-400">Loading grades…</p>;

  // ---- one exam's grade list ----
  function examRows(t: GTerm, e: GExam) {
    const inExam = (s: GStudent) => !!s.results[e.id]
      || ((!t.id || s.batchId === t.id) && (e.sectionIds.length === 0 || (!!s.sectionId && e.sectionIds.includes(s.sectionId))));
    return g!.students.filter(inExam).sort((a, b) => (a.section ?? '').localeCompare(b.section ?? '') || a.name.localeCompare(b.name));
  }
  function download(t: GTerm, e: GExam, rows: GStudent[], sectionName: string | null) {
    const ended = (endOf(e) ?? Infinity) < now;
    const lines: (string | number | null)[][] = [['Name', 'Student ID', 'Section', 'Marks', 'Max', 'Status', 'Email']];
    for (const s of rows) {
      const r = s.results[e.id];
      const c = cell(r, ended);
      lines.push([s.name, s.studentNo ?? '', s.section ?? '', c.marks, r?.max ?? '', c.text, s.email]);
    }
    downloadCsv(`grades-${fileSafe([g!.course.code, t.name, e.title, sectionName ? `section-${sectionName}` : ''].filter(Boolean).join('-'))}.csv`, toCsv(lines));
  }
  // the whole term: every exam as columns (score, max, status)
  function downloadTerm(t: (typeof terms)[number]) {
    const header = ['Name', 'Student ID', 'Section'];
    for (const e of t.exams) header.push(`${e.title} (marks)`, `${e.title} (max)`, `${e.title} (status)`);
    const lines: (string | number | null)[][] = [header];
    const people = g!.students.filter((s) => (!t.id || s.batchId === t.id) || t.exams.some((e) => s.results[e.id]));
    for (const s of people.sort((a, b) => (a.section ?? '').localeCompare(b.section ?? '') || a.name.localeCompare(b.name))) {
      const row: (string | number | null)[] = [s.name, s.studentNo ?? '', s.section ?? ''];
      for (const e of t.exams) {
        const r = s.results[e.id]; const c = cell(r, (endOf(e) ?? Infinity) < now);
        row.push(c.marks, r?.max ?? '', c.text);
      }
      lines.push(row);
    }
    downloadCsv(`grades-${fileSafe(`${g!.course.code}-${t.name}-all-exams`)}.csv`, toCsv(lines));
  }

  return (
    <div className="space-y-3">
      {terms.map((t, ti) => {
        const open = shownTerm === t.id;
        const badge = TERM_BADGE[t.status];
        return (
          <section key={t.id || 'all'} className="term-card" data-open={open} data-status={t.status} style={{ '--i': ti } as React.CSSProperties}>
            <button type="button" className="term-card-head" aria-expanded={open} onClick={() => { setOpenTerm(open ? '__none' : t.id); setExamId(null); setSection('all'); }}>
              <span className="term-card-chevron" aria-hidden>›</span>
              <span className="min-w-0 flex-1 text-left">
                <span className="flex flex-wrap items-center gap-2">
                  <b className="text-base text-slate-100">{t.name}</b>
                  <span className={`badge ${badge.cls}`}>{badge.text}</span>
                </span>
                <span className="block text-xs text-slate-400">
                  {t.startsOn || t.endsOn ? `${day(t.startsOn)} – ${day(t.endsOn)} · ` : ''}{t.exams.length} exam{t.exams.length === 1 ? '' : 's'}
                </span>
              </span>
            </button>
            <div className="fold" data-open={open}><div>
              <div className="border-t px-4 pb-4 pt-3" style={{ borderColor: 'var(--line)' }}>
                {t.exams.length === 0 ? <p className="py-3 text-sm text-slate-400">No exams in this term yet.</p> : (
                  <>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-slate-400">Pick an exam to see its grades.</p>
                      <button onClick={() => downloadTerm(t)} className="btn px-3 py-1 text-xs" title="Every exam of this term in one file">⬇ Whole term (CSV)</button>
                    </div>
                    <ul className="space-y-2">
                      {t.exams.map((e) => {
                        const sel = examId === e.id;
                        const rows = examRows(t, e);
                        const ended = (endOf(e) ?? Infinity) < now;
                        const handed = rows.filter((s) => s.results[e.id]?.status === 'submitted');
                        const toMark = handed.filter((s) => s.results[e.id].toMark > 0).length;
                        const secs = g.sections.filter((s) => s.batchId === (e.batchId ?? t.id) && (e.sectionIds.length === 0 || e.sectionIds.includes(s.id)));
                        const sec = secs.find((s) => s.id === section) ?? null;
                        const listed = rows.filter((s) => (!sec || s.sectionId === sec.id) && `${s.name} ${s.studentNo ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));
                        const marked = listed.map((s) => s.results[e.id]).filter((r) => r?.status === 'submitted');
                        const avg = marked.length ? marked.reduce((n, r) => n + r!.score, 0) / marked.length : null;
                        return (
                          <li key={e.id} className="grade-exam" data-open={sel}>
                            <button type="button" className="grade-exam-head" aria-expanded={sel} onClick={() => { setExamId(sel ? null : e.id); setSection('all'); setQ(''); }}>
                              <span className="min-w-0 flex-1 text-left">
                                <span className="block truncate font-semibold text-slate-100">{e.title}</span>
                                <span className="block text-xs text-slate-400">
                                  {day(e.startTime)}{e.sectionIds.length ? ` · section ${secs.map((s) => s.name).join(', ')}` : ' · all sections'}
                                </span>
                              </span>
                              <span className="flex shrink-0 items-center gap-2 text-xs">
                                <span className="tabular-nums text-slate-300">{handed.length}/{rows.length} handed in</span>
                                {toMark > 0 ? <span className="badge badge-warn">✎ {toMark} to mark</span>
                                  : handed.length > 0 ? <span className="badge badge-ok">✓ marked</span>
                                  : !ended ? <span className="badge badge-info">not over</span> : null}
                              </span>
                            </button>
                            <div className="fold" data-open={sel}><div>
                              <div className="px-3 pb-3">
                                <div className="mb-2 flex flex-wrap items-center gap-2">
                                  {secs.length > 1 && (
                                    <span className="seg" role="group" aria-label="Section">
                                      <button aria-pressed={!sec} onClick={() => setSection('all')}>All sections</button>
                                      {secs.map((s) => <button key={s.id} aria-pressed={sec?.id === s.id} onClick={() => setSection(s.id)}>Section {s.name}</button>)}
                                    </span>
                                  )}
                                  <input className="auth-input mt-0 w-48 py-1 text-sm" placeholder="Search name or ID" value={q} onChange={(x) => setQ(x.target.value)} aria-label="Search students" />
                                  <span className="ml-auto flex items-center gap-2">
                                    {avg !== null && <span className="text-xs text-slate-400">average <b className="text-slate-200">{Math.round(avg * 10) / 10}</b></span>}
                                    <Link href={`/teacher/exams/${e.id}/results`} className="btn px-3 py-1 text-xs">Results →</Link>
                                    <button onClick={() => download(t, e, listed, sec?.name ?? null)} disabled={listed.length === 0} className="auth-button mt-0 w-auto px-3 py-1 text-xs">
                                      ⬇ CSV{sec ? ` · section ${sec.name}` : ''}
                                    </button>
                                  </span>
                                </div>
                                {listed.length === 0 ? <p className="py-3 text-sm text-slate-400">No students here.</p> : (
                                  <div className="table-wrap">
                                    <table>
                                      <thead><tr className="text-xs uppercase tracking-wide text-slate-400"><th>Name</th><th>Student ID</th><th>Section</th><th className="text-right">Marks</th><th>Status</th></tr></thead>
                                      <tbody>
                                        {listed.map((s) => {
                                          const r = s.results[e.id]; const c = cell(r, ended);
                                          return (
                                            <tr key={s.id}>
                                              <td className="font-medium text-slate-100">{s.name}</td>
                                              <td className="font-mono text-xs text-slate-300">{s.studentNo ?? '—'}</td>
                                              <td className="text-slate-400">{s.section ?? '—'}</td>
                                              <td className="text-right tabular-nums">{c.marks !== null ? <><b className="text-slate-100">{c.marks}</b><span className="text-slate-500"> / {r?.max}</span></> : <span className="text-slate-500">—</span>}</td>
                                              <td className={`text-xs ${c.tone}`}>{c.text}</td>
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                              </div>
                            </div></div>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
              </div>
            </div></div>
          </section>
        );
      })}
    </div>
  );
}
