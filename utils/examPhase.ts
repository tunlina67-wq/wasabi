// utils/examPhase.ts   (safe in the browser)
// Where an exam is in time, for lists: upcoming → ongoing → finished. Drafts and exams without a start time have none.
// The end of writing is the same as the server's deadline: start + duration, at most the end time.
export type ExamPhase = 'upcoming' | 'ongoing' | 'finished' | 'unscheduled' | 'draft';
type Timed = { status: string; start_time: string | null; end_time: string | null; duration_minutes: number };

export function examPhase(e: Timed, now: number): ExamPhase {
  if (e.status === 'draft') return 'draft';
  if (e.status === 'closed') return 'finished';
  if (!e.start_time) return 'unscheduled';
  const start = new Date(e.start_time).getTime();
  const byDuration = start + Number(e.duration_minutes) * 60000;
  const end = e.end_time ? Math.min(new Date(e.end_time).getTime(), byDuration) : byDuration;
  if (now < start) return 'upcoming';
  return now < end ? 'ongoing' : 'finished';
}

export const PHASE_BADGE: Record<ExamPhase, { text: string; cls: string }> = {
  upcoming: { text: 'Upcoming', cls: 'badge-info' },
  ongoing: { text: '● Ongoing', cls: 'badge-ok' },
  finished: { text: 'Finished', cls: '' },
  unscheduled: { text: 'Time not set', cls: 'badge-warn' },
  draft: { text: 'Draft', cls: 'badge-warn' },
};
