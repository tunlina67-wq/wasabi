// app/api/teacher/attempts/[attemptId]/export/route.ts
//   GET ?tz=Asia/Bangkok → one student's result as a zip: result.html, answers.csv, violations.csv, photos/
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/utils/db';
import { getUserFromRequest } from '@/utils/auth';
import { isStaff } from '@/utils/access';
import { attemptReport, loadOwnAttempt } from '@/utils/attemptReport';
import { addStudent, validTimeZone } from '@/utils/resultExport';
import { createZip, safeName, zipHeaders } from '@/utils/zip';
import { markDownloaded, purgeDownloadedPhotos } from '@/utils/photoRetention';

type Ctx = { params: Promise<{ attemptId: string }> };
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });


export async function GET(req: NextRequest, { params }: Ctx) {
  const user = getUserFromRequest(req);
  if (!user) return bad('Not logged in', 401);
  if (!isStaff(user)) return bad('Teachers only', 403);
  const { attemptId } = await params;
  const tz = validTimeZone(req.nextUrl.searchParams.get('tz'));

  const conn = await getConnection();
  let started = false;
  try {
    const a = await loadOwnAttempt(conn, attemptId, user);
    if (!a) return bad('Report not found', 404);
    await purgeDownloadedPhotos(conn);
    const r = await attemptReport(conn, a);
    const { stream, zip } = createZip();
    started = true;
    // filled while the browser downloads; the connection closes when the zip is done
    (async () => {
      const added: number[] = [];
      let complete = false;
      try { await addStudent(zip, conn, r, '', tz, added); complete = true; }
      catch (e) { await zip.add('EXPORT-ERROR.txt', `The export stopped early: ${e instanceof Error ? e.message : e}`).catch(() => {}); }
      finally {
        // only a zip that went out in full counts as downloaded (a cancelled download fails while writing)
        const sent = await zip.close().then(() => true, () => false);
        if (complete && sent) await markDownloaded(conn, added).catch(() => {});
        await conn.end();
      }
    })();
    return new Response(stream, { headers: zipHeaders(`${safeName(r.exam.title, 40)} - ${safeName(r.student.name, 40)}.zip`) });
  } finally {
    if (!started) await conn.end();
  }
}
