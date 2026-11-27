'use client';
// app/teacher/courses/page.tsx — the teacher's courses (from the dashboard's Courses card)
// Search, add a course, and for each course: open it, edit it (its Edit course tab) or delete it. A course whose
// students already sat an exam can't be deleted (their grades and evidence are kept): the server says so.
// Each course's Students button opens that course's own student list (its Students tab).
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import SectionPicker from '@/components/SectionPicker';
import { hueOf, tone } from '@/components/ListBits';
import { SpaceTabs, useTeacherSpace, type TCourse } from '@/components/TeacherSpace';

export default function TeacherCourses() {
  const router = useRouter();
  const t = useTeacherSpace();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [cCode, setCCode] = useState('');
  const [cName, setCName] = useState('');
  const [cSemester, setCSemester] = useState('');
  const [cSections, setCSections] = useState('A');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const shown = t.spaceCourses.filter((c) => `${c.code} ${c.name} ${c.semester} ${c.active_batch ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null); setBusy('new');
    const res = await fetch('/api/teacher/courses', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: cCode, name: cName, semester: cSemester, sections: cSections }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) { setMsg({ ok: false, text: d.error ?? 'Could not create the course' }); return; }
    router.push(`/teacher/courses/${d.id}`); // straight into the new course
  }

  async function remove(c: TCourse) {
    if (!confirm(`Delete ${c.code} – ${c.name}?\n\nIts terms, sections, exams, questions, invite links and student list are deleted too. This cannot be undone.`)) return;
    setMsg(null); setBusy(c.id);
    const res = await fetch(`/api/teacher/courses/${c.id}`, { method: 'DELETE' });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    // a big course: a platform admin has to approve; the request is made on the course's Edit course tab
    if (res.status === 409 && d.needsApproval) {
      if (confirm(`${d.error}\n\nOpen the course to send the request?`)) router.push(`/teacher/courses/${c.id}?tab=settings`);
      return;
    }
    if (!res.ok) { setMsg({ ok: false, text: d.error ?? 'Could not delete the course' }); return; }
    setMsg({ ok: true, text: `${c.code} – ${c.name} was deleted.` });
    t.reload();
  }

  return (
    <main className="page">
      <Link href={`/teacher/dashboard${t.spaceQuery}`} className="text-sm text-slate-400 hover:text-slate-200">← Dashboard</Link>
      <div className="mb-5 mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Courses</h1>
          <p className="page-sub">{t.spaceCourses.length} course{t.spaceCourses.length === 1 ? '' : 's'}</p>
        </div>
        <span className="flex flex-wrap gap-2">
          <input className="auth-input mt-0 w-56" placeholder="Search courses" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search courses" />
          <Link href={`/teacher/grades${t.spaceQuery}`} className="btn" title="Grades of every course: term → exam → section">🎓 Grades</Link>
          {t.canTeachHere && !adding && <button onClick={() => setAdding(true)} className="auth-button mt-0 w-auto px-4">+ New course</button>}
        </span>
      </div>

      <SpaceTabs space={t.space} schools={t.schools} onPick={(s) => { setAdding(false); t.setSpace(s); }} />
      {!t.loading && !t.canTeachHere && (
        <p className="mb-4 rounded-lg border border-amber-500/50 px-3 py-2 text-sm text-amber-200">
          Verify your teacher account to add courses.
        </p>
      )}

      {adding && (
        <form onSubmit={create} className="card mb-4 grid gap-3 sm:grid-cols-[120px_minmax(0,1fr)_130px] sm:items-end">
          <label><span className="text-sm">Code</span><input className="auth-input" placeholder="CS101" value={cCode} onChange={(e) => setCCode(e.target.value)} required maxLength={20} autoFocus /></label>
          <label><span className="text-sm">Course name</span><input className="auth-input" placeholder="Introduction to programming" value={cName} onChange={(e) => setCName(e.target.value)} required maxLength={255} /></label>
          <label><span className="text-sm">First term</span><input className="auth-input" placeholder="1/2026" value={cSemester} onChange={(e) => setCSemester(e.target.value)} maxLength={20} /></label>
          <div className="sm:col-span-2"><span className="text-sm">Sections</span><div className="mt-1"><SectionPicker value={cSections} onChange={setCSections} /></div></div>
          <span className="flex gap-2 sm:justify-end">
            <button type="button" onClick={() => setAdding(false)} className="btn">Cancel</button>
            <button disabled={busy === 'new'} className="auth-button mt-0 w-auto px-4">{busy === 'new' ? 'Creating…' : 'Create'}</button>
          </span>
        </form>
      )}
      {msg && <p className={`mb-4 rounded-lg border px-3 py-2 text-sm ${msg.ok ? 'border-green-600/50 text-green-300' : 'border-red-500/50 text-red-300'}`}>{msg.ok ? '✓ ' : ''}{msg.text}</p>}
      {t.error && <p className="mb-4 text-sm text-red-400">{t.error}</p>}

      {t.loading ? <p className="text-sm text-slate-400">Loading…</p> : shown.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-slate-400">
          {t.spaceCourses.length ? 'No course matches your search.' : t.canTeachHere ? 'No courses yet. Press "+ New course" to add your first one.' : 'No courses here.'}
        </p>
      ) : (
        <div className="dt-scroll">
          <table className="dt">
            <thead><tr><th>Code</th><th>Course</th><th>Running term</th><th className="dt-num">Students</th><th className="dt-num">Exams</th><th></th></tr></thead>
            <tbody>
              {shown.map((c) => {
                const pending = Number(c.pending_requests ?? 0);
                return (
                  <tr key={c.id} style={tone(hueOf(c.code))}>
                    <td><Link href={`/teacher/courses/${c.id}`}><span className="dt-code">{c.code}</span></Link></td>
                    <td>
                      <span className="dt-line">
                        <Link href={`/teacher/courses/${c.id}`} className="dt-title dt-cut hover:underline" title={c.name}>{c.name}</Link>
                        {c.my_sections && <span className="badge badge-info">{Number(c.section_only) ? 'you teach' : 'you also teach'} {c.my_sections}</span>}
                      </span>
                    </td>
                    <td>{c.active_batch ? <span className="badge badge-ok">● {c.active_batch}</span> : <span className="dt-small">none</span>}</td>
                    <td className="dt-num">
                      <Link href={`/teacher/courses/${c.id}?tab=students`} className="hover:underline" title={`Students of ${c.code}`}>{c.student_count}</Link>
                      {pending > 0 && <span className="badge badge-warn ml-1.5" title="waiting to join">+{pending}</span>}
                    </td>
                    <td className="dt-num">{c.exam_count}</td>
                    <td className="dt-actions">
                      <Link href={`/teacher/courses/${c.id}`} className="dt-btn">Open →</Link>
                      {!Number(c.section_only) && <Link href={`/teacher/courses/${c.id}?tab=settings`} className="dt-btn" title="Edit course" aria-label={`Edit ${c.code}`}>✏️</Link>}
                      {!Number(c.section_only) && (
                        <button onClick={() => remove(c)} disabled={busy === c.id} className="dt-btn dt-btn-del" title={`Delete ${c.code}`} aria-label={`Delete ${c.code}`}>
                          {busy === c.id ? '…' : '🗑'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
