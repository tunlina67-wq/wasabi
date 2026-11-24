export type QType = 'mcq' | 'mcq_multi' | 'fill_blank' | 'paragraph';
export type QuestionInput = {
  type: QType;
  text: string;
  points: number;
  options: { text: string; isCorrect: boolean }[];
  accepted: string[] | null;
  questionSet: string | null; // 'A'–'E', or null = in every set
  draft: boolean;             // saved unfinished: kept, but blocks publishing until it is completed
};

export function validateQuestion(body: any): { error: string } | { value: QuestionInput } {
  const type = body?.type;
  const text = String(body?.questionText ?? '').trim();
  const points = Number(body?.points ?? 1);
  if (!['mcq', 'mcq_multi', 'fill_blank', 'paragraph'].includes(type)) return { error: 'Type must be mcq, mcq_multi, fill_blank or paragraph' };
  if (!text) return { error: 'Question text is required' };
  if (!(points > 0 && points <= 100)) return { error: 'Points must be more than 0 and at most 100' };
  const rawSet = body?.questionSet;
  const questionSet = rawSet ? String(rawSet).trim().toUpperCase() : null;
  if (questionSet && !/^[A-E]$/.test(questionSet)) return { error: 'Set must be A–E, or empty for all sets' };

  let options: { text: string; isCorrect: boolean }[] = [];
  let accepted: string[] | null = null;

  // "Save as draft": only the type and the question text are needed now; the rest can be finished later
  const draft = body?.draft === true;
  if (draft) {
    if (type === 'mcq' || type === 'mcq_multi') {
      options = (Array.isArray(body.options) ? body.options : [])
        .map((o: any) => ({ text: String(o?.text ?? '').trim(), isCorrect: !!o?.isCorrect }))
        .filter((o: { text: string }) => o.text);
    }
    if (type === 'fill_blank') accepted = (Array.isArray(body.acceptedAnswers) ? body.acceptedAnswers : []).map((a: any) => String(a).trim()).filter(Boolean);
    return { value: { type, text, points, options, accepted, questionSet, draft } };
  }

  if (type === 'mcq' || type === 'mcq_multi') {
    options = (Array.isArray(body.options) ? body.options : [])
      .map((o: any) => ({ text: String(o?.text ?? '').trim(), isCorrect: !!o?.isCorrect }))
      .filter((o: { text: string }) => o.text);
    if (options.length < 2) return { error: 'Multiple choice needs at least 2 options' };
    const right = options.filter((o) => o.isCorrect).length;
    if (type === 'mcq' && right !== 1) return { error: 'Mark exactly one correct option' };
    // "select all correct answers": at least two, and not every option (otherwise there is nothing to choose)
    if (type === 'mcq_multi' && right < 2) return { error: 'A multiple-answer question needs at least 2 correct options' };
    if (type === 'mcq_multi' && right === options.length) return { error: 'Leave at least one option wrong' };
  } else if (type === 'fill_blank') {
    accepted = (Array.isArray(body.acceptedAnswers) ? body.acceptedAnswers : [])
      .map((a: any) => String(a).trim())
      .filter(Boolean);
    if (!accepted || accepted.length === 0) return { error: 'Give at least one accepted answer' };
  }

    return { value: { type, text, points, options, accepted, questionSet, draft: false } };
}
// 3 → ['A', 'B', 'C']
export function setLabels(count: number): string[] {
  return Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i));
}