'use client';
// components/TeacherSpace.tsx
// What the teacher's dashboard, Courses page and Exams page share: the teacher's courses, exams and account, and the
// open "space" (their own courses, or one school they teach in; ?space=… in the address). Parts are never mixed.
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ExamMode } from '@/utils/examRules';

export type TExam = {
  id: string; title: string; status: 'draft' | 'published' | 'closed'; duration_minutes: number;
  start_time: string | null; end_time: string | null; created_at: string; mode: ExamMode; course_code: string | null;
  org_id: string | null; is_practice: number; section_name: string | null; batch_name: string | null;
};
export type TCourse = {
  section_only?: number | boolean; my_sections?: string | null;
  id: string; code: string; name: string; semester: string; student_count: number; exam_count: number;
  org_id: string | null; org_name: string | null; active_batch: string | null; pending_requests?: number;
};
type PlanInfo = { name: string; modes: string[]; advanced_rules: boolean; ends_at?: string | null };
export type TSchool = { id: string; name: string; status: string; orgStatus: string; isAdmin: boolean; isTeacher: boolean; plan: PlanInfo | null };
export type TAccount = {
  id: string; publicCode?: string | null; verification: { status: string } | null; plan: PlanInfo; usage: { courses: number; exams: number }; schools: TSchool[];
};

export function useTeacherSpace() {
  const router = useRouter();
  const [exams, setExams] = useState<TExam[]>([]);
  const [courses, setCourses] = useState<TCourse[]>([]);
  const [account, setAccount] = useState<TAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [space, setSpaceState] = useState<string>('personal'); // 'personal' or a school id

  const load = useCallback(async () => {
    try {
      const [re, rc, ra] = await Promise.all([fetch('/api/teacher/exams'), fetch('/api/teacher/courses'), fetch('/api/teacher/account', { cache: 'no-store' })]);
      if (re.status === 401) { router.push('/login'); return; }
      if (re.ok) setExams(await re.json()); else setError((await re.json().catch(() => ({}))).error ?? 'Could not load exams');
      if (rc.ok) setCourses(await rc.json());
      if (ra.ok) setAccount(await ra.json());
    } catch {
      setError('Could not reach the server.');
    } finally {
      setLoading(false);
    }
  }, [router]);
  useEffect(() => { load(); }, [load]);

  // the open space is kept in the address, so a refresh (and the links between the pages) keep it
  useEffect(() => {
    const s = new URLSearchParams(window.location.search).get('space');
    if (s) setSpaceState(s);
  }, []);
  const setSpace = (s: string) => {
    setSpaceState(s);
    const u = new URL(window.location.href);
    if (s === 'personal') u.searchParams.delete('space'); else u.searchParams.set('space', s);
    window.history.replaceState(null, '', u.toString());
  };

  const schools = (account?.schools ?? []).filter((s) => s.status === 'active');
  const school = space === 'personal' ? null : schools.find((s) => s.id === space) ?? null;
  const verified = account?.verification?.status === 'approved';
  const canTeachHere = school ? school.isTeacher && school.orgStatus === 'active' && !!school.plan : verified;
  const inSpace = <T extends { org_id: string | null }>(x: T) => (school ? x.org_id === school.id : !x.org_id);
  const spaceQuery = space === 'personal' ? '' : `?space=${encodeURIComponent(space)}`;

  return {
    exams, courses, account, loading, error, setError, reload: load,
    space, setSpace, spaceQuery, schools, school, verified, canTeachHere,
    spaceCourses: courses.filter(inSpace),
    spaceExams: exams.filter(inSpace).filter((x) => !x.is_practice),
  };
}

// My own courses | each school (only shown when the teacher teaches in a school too)
export function SpaceTabs({ space, schools, onPick }: { space: string; schools: TSchool[]; onPick: (s: string) => void }) {
  if (schools.length === 0) return null;
  return (
    <nav className="mb-6 flex gap-1 overflow-x-auto overflow-y-hidden border-b" aria-label="Where you teach">
      {[{ id: 'personal', label: 'My own courses' }, ...schools.map((s) => ({ id: s.id, label: s.name }))].map((t) => (
        <button key={t.id} onClick={() => onPick(t.id)} aria-current={space === t.id ? 'page' : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${space === t.id ? 'border-blue-500 text-white' : 'border-transparent text-slate-400 hover:text-white'}`}>
          {t.label}
        </button>
      ))}
    </nav>
  );
}

// "Fri, 27 Nov · 01:00" (date and time, in the viewer's own time zone)
export const whenText = (d: string | null) => (d
  ? new Date(d).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  : 'Time not set');
