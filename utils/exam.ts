export type ExamDetails = {
  title: string; description: string | null; duration: number; start: Date | null; end: Date | null;
};

export function parseExamDetails(body: any): { error: string } | { value: ExamDetails } {
  const title = String(body?.title ?? '').trim();
  const description = body?.description ? String(body.description).trim() : null;
  const duration = Number(body?.durationMinutes);
  const start = body?.startTime ? new Date(body.startTime) : null;
  const end = body?.endTime ? new Date(body.endTime) : null;

  if (!title || title.length > 255) return { error: 'Title is required (max 255 characters)' };
  if (!Number.isInteger(duration) || duration < 1 || duration > 600) return { error: 'Duration must be 1–600 minutes' };
  if ((start && isNaN(start.getTime())) || (end && isNaN(end.getTime()))) return { error: 'Invalid date' };
  if (start && end && end <= start) return { error: 'End time must be after start time' };
  if (start && end && end.getTime() - start.getTime() < duration * 60000)
    return { error: 'The time between start and end is shorter than the exam duration' };

  return { value: { title, description, duration, start, end } };
}