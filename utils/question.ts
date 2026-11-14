export type QType = 'mcq' | 'fill_blank' | 'paragraph';
export type QuestionInput = {
  type: QType;
  text: string;
  points: number;
  options: { text: string; isCorrect: boolean }[];
  accepted: string[] | null;
  questionSet: string | null; // 'A'–'E', or null = in every set
};

export function validateQuestion(body: any): { error: string } | { value: QuestionInput } {
  const type = body?.type;
  const text = String(body?.questionText ?? '').trim();
  const points = Number(body?.points ?? 1);
  if (!['mcq', 'fill_blank', 'paragraph'].includes(type)) return { error: 'Type must be mcq, fill_blank or paragraph' };
  if (!text) return { error: 'Question text is required' };
  if (!(points > 0 && points <= 100)) return { error: 'Points must be more than 0 and at most 100' };
  const rawSet = body?.questionSet;
  const questionSet = rawSet ? String(rawSet).trim().toUpperCase() : null;
  if (questionSet && !/^[A-E]$/.test(questionSet)) return { error: 'Set must be A–E, or empty for all sets' };

  let options: { text: string; isCorrect: boolean }[] = [];
  let accepted: string[] | null = null;

  if (type === 'mcq') {
    options = (Array.isArray(body.options) ? body.options : [])
      .map((o: any) => ({ text: String(o?.text ?? '').trim(), isCorrect: !!o?.isCorrect }))
      .filter((o: { text: string }) => o.text);
    if (options.length < 2) return { error: 'Multiple choice needs at least 2 options' };
    if (options.filter((o) => o.isCorrect).length !== 1) return { error: 'Mark exactly one correct option' };
  } else if (type === 'fill_blank') {
    accepted = (Array.isArray(body.acceptedAnswers) ? body.acceptedAnswers : [])
      .map((a: any) => String(a).trim())
      .filter(Boolean);
    if (!accepted || accepted.length === 0) return { error: 'Give at least one accepted answer' };
  }

    return { value: { type, text, points, options, accepted, questionSet } };
}
// 3 → ['A', 'B', 'C']
export function setLabels(count: number): string[] {
  return Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i));
}