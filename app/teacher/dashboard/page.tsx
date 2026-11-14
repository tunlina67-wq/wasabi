'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { MODE_LABEL, type ExamMode } from '@/utils/examRules';

type Exam = {
  id: string;
  title: string;
  status: 'draft' | 'published' | 'closed';
  duration_minutes: number;
  start_time: string | null;
  end_time: string | null;
  created_at: string;
  mode: ExamMode; course_code: string | null;
};

export default function TeacherDashboard() {
  const router = useRouter();
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // form fields
  const [title, setTitle] = useState('');
  const [duration, setDuration] = useState('60');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [saving, setSaving] = useState(false);

  const [courseId, setCourseId] = useState('');
  const [mode, setMode] = useState<ExamMode>('light');
  
  type Course = { id: string; code: string; name: string; semester: string; student_count: number; exam_count: number };
  const [courses, setCourses] = useState<Course[]>([]);
  const [cCode, setCCode] = useState('');
  const [cName, setCName] = useState('');
  const [cSemester, setCSemester] = useState('');

  async function loadExams() {
    setLoading(true);
    try {
      const res = await fetch('/api/teacher/exams');
      if (res.status === 401 || res.status === 403) {
        router.push('/login');
        return;
      }
      const data = await res.json();
      if (res.ok) setExams(data);
      else setError(data.error ?? 'Could not load exams');
    } catch {
      setError('Could not reach the server. Check the terminal for errors.');
    } finally {
      setLoading(false);
    }
  }

  async function createPractice() {
      const res = await fetch('/api/teacher/practice', { method: 'POST' });
      const d = await res.json();
      if (res.ok) router.push(`/teacher/exams/${d.id}`); else setError(d.error ?? 'Could not create the practice exam');
    }

  async function loadCourses() {
    const res = await fetch('/api/teacher/courses');
    if (res.ok) setCourses(await res.json());
  }

  async function createCourse(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const res = await fetch('/api/teacher/courses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: cCode, name: cName, semester: cSemester }),
    });
    const data = await res.json();
    if (!res.ok) { setError(data.error ?? 'Could not create course'); return; }
    setCCode('');
    setCName('');
    loadCourses();
  }

  useEffect(() => {
    loadExams();
    loadCourses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function createExam(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    const res = await fetch('/api/teacher/exams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        courseId,
        mode,
        title,
        durationMinutes: Number(duration),
        // datetime-local gives local Bangkok time; toISOString() converts it to UTC
        startTime: start ? new Date(start).toISOString() : null,
        endTime: end ? new Date(end).toISOString() : null,
      }),
    });
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error ?? 'Could not create exam');
      return;
    }
    setTitle('');
    setStart('');
    setEnd('');
    loadExams();
  }

  async function logout() {
    await fetch('/api/logout', { method: 'POST' });
    router.push('/login');
  }

  const fmt = (d: string | null) => (d ? new Date(d).toLocaleString() : '—');

  return (
    <main className="mx-auto max-w-4xl p-6">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-bold">Teacher dashboard</h1>
        <button onClick={logout} className="rounded border px-3 py-1 text-sm">Log out</button>
      </div>

      <section className="mb-8 rounded-lg border p-4">
        <h2 className="mb-3 text-lg font-semibold">My courses</h2>
        {courses.length === 0 ? (
          <p className="mb-3 text-sm opacity-70">No courses yet. Add one below.</p>
        ) : (
          <ul className="mb-4 divide-y rounded border">
            {courses.map((c) => (
              <li key={c.id} className="flex items-center justify-between p-2">
                <Link href={`/teacher/courses/${c.id}`} className="underline">
                  <b>{c.code}</b> – {c.name} <span className="opacity-60">({c.semester})</span>
                </Link>
                <span className="text-xs opacity-70">{c.student_count} students · {c.exam_count} exams</span>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={createCourse} className="flex flex-wrap gap-2">
          <input className="auth-input max-w-32" placeholder="CS101" value={cCode}
            onChange={(e) => setCCode(e.target.value)} required maxLength={20} />
          <input className="auth-input flex-1" placeholder="Course name" value={cName}
            onChange={(e) => setCName(e.target.value)} required maxLength={255} />
          <input className="auth-input" placeholder="1/2026" value={cSemester}
            onChange={(e) => setCSemester(e.target.value)} list="semester-list" required maxLength={20} />
            <datalist id="semester-list">
                {[...new Set(courses.map((c) => c.semester).filter(Boolean))].map((s) => <option key={s} value={s} />)}
                </datalist>
          <button className="auth-button">Add course</button>
        </form>
      </section>

      <section className="mb-8 rounded-lg border p-4">
        <h2 className="mb-3 text-lg font-semibold">Create a new exam</h2>
        <form onSubmit={createExam} className="grid gap-3 sm:grid-cols-2">
          <label className="sm:col-span-2">
            <span className="text-sm">Title</span>
            <input className="auth-input" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={255} />
          </label>
          <label>
            <span className="text-sm">Course</span>
            <select className="auth-input" value={courseId} onChange={(e) => setCourseId(e.target.value)} required>
              <option value="">Choose a course…</option>
                {courses.map((c) => <option key={c.id} value={c.id}>{c.code} – {c.name} ({c.semester})</option>)}
            </select>
          </label>
          <label>
            <span className="text-sm">Exam type</span>
            <select className="auth-input" value={mode} onChange={(e) => setMode(e.target.value as ExamMode)}>
              {(Object.keys(MODE_LABEL) as ExamMode[]).map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
            </select>
          </label>
          <label>
            <span className="text-sm">Duration (minutes)</span>
            <input className="auth-input" type="number" min={1} max={600} value={duration}
              onChange={(e) => setDuration(e.target.value)} required />
          </label>
          <div />
          <label>
            <span className="text-sm">Start (optional)</span>
            <input className="auth-input" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            <span className="text-sm">End (optional)</span>
            <input className="auth-input" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
          {error && <p className="text-sm text-red-500 sm:col-span-2">{error}</p>}
          <button className="auth-button sm:col-span-2" disabled={saving}>
            {saving ? 'Saving…' : 'Create exam'}
          </button>
        </form>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">My exams</h2>
          <button onClick={createPractice} className="rounded border px-3 py-1 text-sm">Practice exam</button>
        {loading ? (
          <p className="text-sm opacity-70">Loading…</p>
        ) : exams.length === 0 ? (
          <p className="text-sm opacity-70">No exams yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {exams.map((x) => (
              <li key={x.id} className="flex items-center justify-between p-3">
                <div>
                  <Link href={`/teacher/exams/${x.id}`} className="font-medium underline">{x.title}</Link>
                  <p className="text-xs opacity-70">
                    {x.duration_minutes} min · {fmt(x.start_time)} → {fmt(x.end_time)}· created {fmt(x.created_at)}
                  </p>
                </div>
                <span className="flex gap-2 text-xs">
                  {x.course_code && <span className="rounded border px-2 py-0.5">{x.course_code}</span>}
                  <span className="rounded border px-2 py-0.5">{MODE_LABEL[x.mode]}</span>
                  <span className="rounded-full border px-2 py-0.5">{x.status}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}