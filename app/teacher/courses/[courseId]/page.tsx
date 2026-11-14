'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import JoinRequests from '@/components/JoinRequests';

type Person = { id: string; name: string; email: string };
type Course = { id: string; code: string; name: string; students: Person[] };

export default function CoursePage() {
  const { courseId } = useParams<{ courseId: string }>();
  const router = useRouter();
  const [course, setCourse] = useState<Course | null>(null);
  const [error, setError] = useState('');
  const [allStudents, setAllStudents] = useState<Person[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string[]>([]);

  async function load() {
    try {
      const res = await fetch(`/api/teacher/courses/${courseId}`);
      if (res.status === 401 || res.status === 403) { router.push('/login'); return; }
      const data = await res.json();
      if (res.ok) setCourse(data);
      else setError(data.error ?? 'Could not load course');
    } catch {
      setError('Could not reach the server');
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId]);

  async function openAdd() {
    setShowAdd(true);
    if (allStudents.length === 0) {
      const res = await fetch('/api/teacher/students');
      if (res.ok) setAllStudents(await res.json());
    }
  }

  async function change(method: 'POST' | 'DELETE', studentIds: string[]) {
    setError('');
    const res = await fetch(`/api/teacher/courses/${courseId}/students`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentIds }),
    });
    const data = await res.json();
    if (!res.ok) { setError(data.error ?? 'Could not update students'); return; }
    setPicked([]);
    load();
  }

  if (!course) {
    return (
      <main className="mx-auto max-w-4xl p-6">
        {error ? <p className="text-red-500">{error}</p> : <p className="opacity-70">Loading…</p>}
      </main>
    );
  }

  const inCourse = new Set(course.students.map((s) => s.id));
  const candidates = allStudents.filter(
    (s) => !inCourse.has(s.id) && `${s.name} ${s.email}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <main className="mx-auto max-w-4xl p-6">
      <Link href="/teacher/dashboard" className="text-sm underline opacity-70">← Back to dashboard</Link>
      <h1 className="mb-6 mt-2 text-2xl font-bold">{course.code} – {course.name}</h1>
      {error && <p className="mb-4 text-sm text-red-500">{error}</p>}
      <JoinRequests courseId={courseId} onAccepted={load} />

      <section className="rounded-lg border p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Students ({course.students.length})</h2>
          <button onClick={() => (showAdd ? setShowAdd(false) : openAdd())} className="rounded border px-3 py-1 text-sm">
            {showAdd ? 'Done' : 'Add students'}
          </button>
        </div>

        {course.students.length === 0 ? (
          <p className="mt-2 text-sm opacity-70">No students yet. Students in this course are notified when you publish an exam.</p>
        ) : (
          <ul className="mt-2 divide-y text-sm">
            {course.students.map((s) => (
              <li key={s.id} className="flex justify-between py-1">
                <span>{s.name} <span className="opacity-60">{s.email}</span></span>
                <button onClick={() => confirm(`Remove ${s.name} from ${course.code}?`) && change('DELETE', [s.id])}
                  className="text-red-500 underline">Remove</button>
              </li>
            ))}
          </ul>
        )}

        {showAdd && (
          <div className="mt-3 space-y-2 rounded border p-3">
            <input className="auth-input" placeholder="Search by name or email" value={search}
              onChange={(e) => setSearch(e.target.value)} />
            <div className="max-h-60 overflow-y-auto text-sm">
              {candidates.length === 0 ? (
                <p className="opacity-70">No students to add.</p>
              ) : candidates.map((s) => (
                <label key={s.id} className="flex items-center gap-2 py-1">
                  <input type="checkbox" checked={picked.includes(s.id)}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, s.id] : picked.filter((x) => x !== s.id))} />
                  {s.name} <span className="opacity-60">{s.email}</span>
                </label>
              ))}
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setPicked(candidates.map((s) => s.id))} className="rounded border px-3 py-1 text-sm">
                Select all shown
              </button>
              <button type="button" onClick={() => change('POST', picked)} disabled={picked.length === 0}
                className="auth-button flex-1">
                Add {picked.length} student(s)
              </button>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}