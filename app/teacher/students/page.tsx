'use client';
// app/teacher/students/page.tsx — every student of my courses in one table, by course and section (from the dashboard's
// "students" card). Pick a course and a section, search; a row opens that course's Students tab (to change section,
// move to another course, or remove).
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

type Row = {
  courseId: string; code: string; courseName: string; school: string | null; orgId: string | null;
  term: string | null; termStatus: string | null; section: string | null;
  studentId: string; name: string; accountName: string; email: string; studentNo: string | null;
};

export default function MyStudents() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [course, setCourse] = useState(() => (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('course') ?? ''));
  const [section, setSection] = useState('');
  const [q, setQ] = useState('');
  const [space, setSpace] = useState(() => (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('space') ?? '')); // '' all · 'personal' · org id

  useEffect(() => {
    fetch('/api/teacher/my-students', { cache: 'no-store' }).then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setError(d.error ?? 'Could not load the students'); else setRows(d.students);
    }).catch(() => setError('Could not reach the server'));
  }, []);

  const inSpace = useMemo(() => (rows ?? []).filter((r) => !space || (space === 'personal' ? !r.orgId : r.orgId === space)), [rows, space]);
  const courses = useMemo(() => [...new Map(inSpace.map((r) => [r.courseId, `${r.code} – ${r.courseName}`])).entries()], [inSpace]);
  const sections = useMemo(() => [...new Set(inSpace.filter((r) => r.courseId === course).map((r) => r.section ?? '—'))].sort(), [inSpace, course]);
  const shown = inSpace.filter((r) => (!course || r.courseId === course) && (!section || (r.section ?? '—') === section)
    && (!q.trim() || `${r.name} ${r.accountName} ${r.email} ${r.studentNo ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  const people = new Set(shown.map((r) => r.studentId)).size;

  return (
    <main className="page">
      <Link href="/teacher/dashboard" className="text-sm text-slate-400 hover:text-slate-200">← Dashboard</Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Students</h1>
          <p className="page-sub">Everyone in your courses, by course and section. Open a row to change their section, move them to another course, or remove them.</p>
        </div>
        {rows && <span className="badge">{people} student{people === 1 ? '' : 's'} · {shown.length} course place{shown.length === 1 ? '' : 's'}</span>}
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <select className="auth-input mt-0 w-auto" value={course} onChange={(e) => { setCourse(e.target.value); setSection(''); }} aria-label="Course">
          <option value="">All courses</option>
          {courses.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        {course && sections.length > 1 && (
          <div className="seg" role="group" aria-label="Section">
            <button type="button" aria-pressed={!section} onClick={() => setSection('')}>All sections</button>
            {sections.map((x) => <button key={x} type="button" aria-pressed={section === x} onClick={() => setSection(x)}>{x === '—' ? 'No section' : `Section ${x}`}</button>)}
          </div>
        )}
        <input className="auth-input mt-0 max-w-64" placeholder="Search name, email, student ID" value={q} onChange={(e) => setQ(e.target.value)} />
        {space && <button className="btn" onClick={() => setSpace('')}>Show every space</button>}
      </div>

      {error && <p className="mt-4 text-sm text-red-400">{error}</p>}
      {!rows && !error && <p className="mt-4 text-slate-400">Loading…</p>}
      {rows && (
        <div className="table-wrap mt-4">
          <table>
            <thead><tr><th>Course</th><th>Term</th><th>Section</th><th>Name</th><th>Email</th><th>Student ID</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={`${r.courseId}-${r.studentId}`} className="cursor-pointer hover:bg-white/[0.03]"
                  onClick={() => router.push(`/teacher/courses/${r.courseId}?tab=students`)} title="Open this course's Students tab">
                  <td><b className="text-slate-100">{r.code}</b> <span className="text-xs text-slate-400">{r.courseName}</span>{r.school && <span className="badge ml-1">{r.school}</span>}</td>
                  <td className="text-xs">{r.term ?? '—'}{r.termStatus === 'ended' && <span className="text-slate-500"> (ended)</span>}</td>
                  <td>{r.section ?? <span className="text-slate-500">—</span>}</td>
                  <td className="font-medium text-slate-100">{r.name}{r.accountName !== r.name && <span className="block text-xs text-slate-500">account: {r.accountName}</span>}</td>
                  <td className="text-xs text-slate-400">{r.email}</td>
                  <td className="font-mono text-xs">{r.studentNo ?? <span className="text-slate-500">—</span>}</td>
                </tr>
              ))}
              {shown.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-slate-400">No students here yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
