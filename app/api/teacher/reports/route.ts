// app/api/teacher/reports/route.ts   (teachers: only their own courses and exams)
//   ?type=exams&course=       one row per exam and section of that course (as the admin Reports tab)
//   ?type=results&exam=       one row per student of that exam
// Rows come from utils/reports.ts; the teacher's own test students are kept (they see them on their pages too).
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { courseAccess, examAccess, isStaff } from '@/utils/access';
import { examReportRows, resultReportRows } from '@/utils/reports';

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const sp = req.nextUrl.searchParams;
  const type = sp.get('type');
  const json = (body: object) => NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });

  const conn = await getConnection();
  try {
    if (type === 'exams') {
      const courseId = sp.get('course') ?? '';
      const acc = await courseAccess(conn, user, courseId, 'read');
      if ('error' in acc) return acc.error;
      return json({ rows: await examReportRows(conn, courseId, false) });
    }
    if (type === 'results') {
      const examId = sp.get('exam') ?? '';
      const acc = await examAccess(conn, user, examId, 'read');
      if ('error' in acc) return acc.error;
      const r = await resultReportRows(conn, examId, false);
      return r ? json(r) : bad('Exam not found', 404);
    }
    return bad('Unknown report');
  } finally {
    await conn.end();
  }
}
