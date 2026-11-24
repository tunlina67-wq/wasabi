'use client';
// app/t/[id]/page.tsx   — NEW file   (public)
// A teacher's public profile: name, bio, verified badge and their own courses that are open to join.
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import JoinableCourses, { type JoinableCourse } from '@/components/JoinableCourses';
import { profileUrl } from '@/utils/siteUrl';
import { copyText } from '@/utils/copyText';

type Profile = {
  teacher: { name: string; bio: string | null; verified: boolean; since: string; code?: string | null };
  joinable?: JoinableCourse[] | null; // signed in as a student: the courses to join here, with sections
  courses: { code: string; name: string; description: string | null; batch: string; starts_on: string | null; ends_on: string | null; invite: string }[];
};
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString() : '');

export default function TeacherProfilePage() {
  const { id } = useParams<{ id: string }>();
  const [p, setP] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const q = new URLSearchParams();
    for (const k of ['via', 'code']) { const v = sp.get(k); if (v) q.set(k, v); }
    fetch(`/api/public/teachers/${encodeURIComponent(id)}${q.size ? `?${q}` : ''}`, { cache: 'no-store' })
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (r.ok) setP(d); else setError(d.error ?? 'Not found'); })
      .catch(() => setError('Could not reach the server'));
  }, [id]);

  return (
    <main className="min-h-screen bg-gray-950 px-4 py-12 text-gray-100">
      <div className="mx-auto max-w-2xl">
        <Link href="/" className="auth-link text-sm">← WASABI</Link>
        {error && (
          <div className="card mt-6">
            <p className="font-semibold text-white">This profile is not available</p>
            <p className="mt-1 text-sm text-slate-400">{/only shown/.test(error) ? 'The teacher shows their profile only to people who open it from one of their course links.' : 'This teacher profile does not exist.'}</p>
          </div>
        )}
        {!p && !error && <p className="mt-6 opacity-70">Loading…</p>}
        {p && (
          <>
            <div className="mt-6 rounded-xl bg-gray-900 p-6">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-3xl font-bold text-white">{p.teacher.name}</h1>
                {p.teacher.verified && <span className="rounded-full border border-green-600 px-2 text-xs text-green-400">✓ verified teacher</span>}
              </div>
              <p className="mt-1 text-sm text-gray-400">Teaching on WASABI since {day(p.teacher.since)}{p.teacher.code ? <> · teacher ID <b className="font-mono text-gray-200">{p.teacher.code}</b></> : null}</p>
              {p.teacher.bio && <p className="mt-4 whitespace-pre-line text-gray-200">{p.teacher.bio}</p>}
              <button onClick={async () => { if (await copyText(p.teacher.code ? profileUrl(p.teacher.code) : window.location.href)) setCopied(true); }} className="mt-4 rounded border border-gray-600 px-3 py-1 text-sm">
                {copied ? 'Link copied' : 'Copy profile link'}
              </button>
            </div>
            {p.joinable ? (
              <>
                <h2 className="mt-8 text-lg font-semibold text-white">Courses you can join</h2>
                <p className="mb-2 text-sm text-gray-400">Choose your section, then Join. You join at once if your teacher&apos;s student list for this term has you in that section; otherwise your teacher decides.</p>
                {p.joinable.length === 0 ? <p className="text-sm text-gray-400">No course of theirs is open for joining right now.</p>
                  : <JoinableCourses courses={p.joinable} showTeacher={false} />}
                <Link href="/student/dashboard" className="auth-link mt-4 inline-block text-sm">← My exams</Link>
              </>
            ) : (<>
            <h2 className="mt-8 text-lg font-semibold text-white">Open courses</h2>
            {p.courses.length === 0 ? <p className="mt-2 text-sm text-gray-400">No courses are open to join right now.</p> : (
              <ul className="mt-3 space-y-3">
                {p.courses.map((c) => (
                  <li key={c.invite} className="rounded-xl border border-gray-800 bg-gray-900 p-4">
                    <div className="font-semibold text-white">{c.code} – {c.name}</div>
                    <div className="text-sm text-gray-400">{c.batch}{c.starts_on ? ` · ${day(c.starts_on)}` : ''}{c.ends_on ? ` → ${day(c.ends_on)}` : ''}</div>
                    {c.description && <p className="mt-1 text-sm text-gray-300">{c.description}</p>}
                    <Link href={`/join/${c.invite}`} className="auth-link mt-2 inline-block text-sm">View &amp; join →</Link>
                  </li>
                ))}
              </ul>
            )}
            </>)}
          </>
        )}
      </div>
    </main>
  );
}
