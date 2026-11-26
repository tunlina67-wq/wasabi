'use client';
// components/ScopeFilter.tsx — narrow an admin list to a teacher → a course → a section (each level is optional).
// Each list asks for the levels it needs (courses: teacher; exams and students: course + section; grades: all three).
// Picking a teacher shortens the course list; a course shows its sections. The query goes to the list API
// (?teacherId=&courseId=&sectionId=) and to its Download report.
import { useEffect, useState } from 'react';

export type Scope = { teacherId: string; courseId: string; sectionId: string };
export const NO_SCOPE: Scope = { teacherId: '', courseId: '', sectionId: '' };
type Level = 'teacher' | 'course' | 'section';
type Data = {
  teachers: { id: string; name: string; email: string }[];
  courses: { id: string; code: string; name: string; semester: string | null; teacher_id: string }[];
  sections: { id: string; name: string; course_id: string; term: string; term_status: string }[];
};

export function scopeQuery(s: Scope): string {
  return (s.teacherId ? `&teacherId=${encodeURIComponent(s.teacherId)}` : '')
    + (s.courseId ? `&courseId=${encodeURIComponent(s.courseId)}` : '')
    + (s.sectionId ? `&sectionId=${encodeURIComponent(s.sectionId)}` : '');
}

let cache: Promise<Data> | null = null; // one fetch per page visit, shared by every list on the page
const loadScopes = () => (cache ??= fetch('/api/admin/scopes', { cache: 'no-store' }).then((r) => r.json()).then((d) => ({
  teachers: d.teachers ?? [], courses: d.courses ?? [], sections: d.sections ?? [],
})).catch(() => { cache = null; return { teachers: [], courses: [], sections: [] }; }));

// "CS101 · section A (1/2026)", for the summary line above a list
export function useScopeText(s: Scope): string {
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => { loadScopes().then(setD); }, []);
  if (!d) return '';
  const bits: string[] = [];
  const t = d.teachers.find((x) => x.id === s.teacherId);
  const c = d.courses.find((x) => x.id === s.courseId);
  const sec = d.sections.find((x) => x.id === s.sectionId);
  if (t && !c) bits.push(`teacher ${t.name}`);
  if (c) bits.push(c.code);
  if (sec) bits.push(`section ${sec.name} (${sec.term})`);
  return bits.join(' · ');
}

export default function ScopeFilter({ levels, value, onChange }: { levels: Level[]; value: Scope; onChange: (s: Scope) => void }) {
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => { loadScopes().then(setD); }, []);
  const has = (l: Level) => levels.includes(l);
  const courses = (d?.courses ?? []).filter((c) => !value.teacherId || c.teacher_id === value.teacherId);
  const sections = (d?.sections ?? []).filter((s) => s.course_id === value.courseId);
  const any = !!(value.teacherId || value.courseId || value.sectionId);
  return (
    <div className="date-range">
      <span className="date-range-label">{has('teacher') && !has('course') ? 'Teacher' : 'Course'}</span>
      <div className="flex flex-wrap items-center gap-2">
        {has('teacher') && (
          <select aria-label="Teacher" className="date-input max-w-[14rem]" value={value.teacherId} disabled={!d}
            onChange={(e) => onChange({ teacherId: e.target.value, courseId: '', sectionId: '' })}>
            <option value="">All teachers</option>
            {d?.teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        {has('course') && (
          <select aria-label="Course" className="date-input max-w-[18rem]" value={value.courseId} disabled={!d}
            onChange={(e) => onChange({ ...value, courseId: e.target.value, sectionId: '' })}>
            <option value="">All courses{value.teacherId ? ' of this teacher' : ''}</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.code} – {c.name}{c.semester ? ` (${c.semester})` : ''}</option>)}
          </select>
        )}
        {has('section') && value.courseId && (
          <select aria-label="Section" className="date-input max-w-[14rem]" value={value.sectionId}
            onChange={(e) => onChange({ ...value, sectionId: e.target.value })}>
            <option value="">All sections</option>
            {sections.map((s) => <option key={s.id} value={s.id}>Section {s.name} · {s.term}{s.term_status === 'active' ? '' : ' (ended)'}</option>)}
          </select>
        )}
        {any && <button type="button" onClick={() => onChange(NO_SCOPE)} className="text-xs text-slate-400 hover:text-slate-200">clear</button>}
      </div>
    </div>
  );
}
