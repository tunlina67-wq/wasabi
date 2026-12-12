'use client';
// components/TeacherReports.tsx
// "Generate report" for teachers, the same report sheets as the admin Reports tab (print / save as PDF / CSV):
//   <CourseReport>  every exam of one course, one row per exam and section
//   <ExamReport>    every student of one exam: mark, handed in, time taken, violations
// Rows come from /api/teacher/reports (only the teacher's own courses and exams).
import ReportButton, { dateCell, type Col } from '@/components/ReportButton';

type ExamRow = {
  title: string; term: string; date: string | null; section: string; handedIn: number; students: number; status: string;
};
type ResultRow = {
  studentNo: string | null; name: string; section: string; score: number | null; max: number | null;
  startedAt: string | null; submittedAt: string | null; state: string; warnings: number; serious: number;
};

const took = (r: ResultRow) => {
  if (!r.startedAt || !r.submittedAt) return '';
  const s = Math.max(0, Math.round((new Date(r.submittedAt).getTime() - new Date(r.startedAt).getTime()) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h} h ${m} min` : m ? `${m} min ${sec} s` : `${sec} s`;
};
const violations = (r: ResultRow) => (r.warnings + r.serious ? `${r.warnings + r.serious}${r.serious ? ` (${r.serious} serious)` : ''}` : '0');
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'report';

const EXAM_COLS: Col<ExamRow>[] = [
  ['Exam title', (r) => r.title],
  ['Term', (r) => r.term],
  ['Exam date', (r) => dateCell(r.date) || 'not set'],
  ['Section', (r) => r.section],
  ['Participants / students', (r) => `${r.handedIn} / ${r.students}`],
  ['Exam status', (r) => r.status],
];

const RESULT_COLS: Col<ResultRow>[] = [
  ['Student ID', (r) => r.studentNo ?? ''],
  ['Student name', (r) => r.name],
  ['Section', (r) => r.section],
  ['Score', (r) => (r.score == null ? '' : r.max != null ? `${r.score} / ${r.max}` : r.score)],
  ['Status', (r) => r.state],
  ['Handed in', (r) => dateCell(r.submittedAt)],
  ['Time taken', took],
  ['Violations', violations],
];

export function CourseReport({ courseId, code, name }: { courseId: string; code: string; name: string }) {
  return (
    <ReportButton<ExamRow> url={`/api/teacher/reports?type=exams&course=${encodeURIComponent(courseId)}`} pick={(d) => d.rows ?? []}
      cols={EXAM_COLS} name={`wasabi-exams-${slug(code)}`} title={`Exams of ${code} – ${name}`} />
  );
}

export function ExamReport({ examId, title }: { examId: string; title: string }) {
  return (
    <ReportButton<ResultRow> url={`/api/teacher/reports?type=results&exam=${encodeURIComponent(examId)}`} pick={(d) => d.rows ?? []}
      cols={RESULT_COLS} name={`wasabi-results-${slug(title)}`} title={`${title || 'Exam'} · results`} />
  );
}
