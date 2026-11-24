export type ParsedQuestion = {
  type: 'mcq' | 'mcq_multi' | 'fill_blank' | 'paragraph';
  questionText: string;
  points: number;
  options: { text: string; isCorrect: boolean }[];
  acceptedAnswers: string[];
  needsReview: boolean;
};

const Q_START = /^(?:q(?:uestion)?\s*)?(\d{1,3})\s*[.):\-]\s*(.+)$/i; // "1." "2)" "Q3:" "Question 4 -"
const OPTION = /^\(?([a-h])[.)]\s+(.+)$/i;                            // "A." "b)" "(c)"
const ANSWER = /^(?:answer|ans|correct(?:\s+answer)?)\s*[:\-]\s*(.+)$/i; // "Answer: B"
const POINTS = /[([]\s*(\d+(?:\.\d+)?)\s*(?:marks?|points?|pts?)\s*[)\]]\s*$/i; // "(2 marks)" "[3 pts]"
const BLANK = /_{3,}/;                                                 // "____"

export function parseQuestions(raw: string): ParsedQuestion[] {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim());
  const numbered = lines.some((l) => Q_START.test(l));
  const blocks: string[][] = [];
  let current: string[] | null = null;

  for (const line of lines) {
    if (numbered) {
      // a numbered line starts a new question; other lines belong to the current one
      const m = line.match(Q_START);
      if (m) { current = [m[2]]; blocks.push(current); }
      else if (line && current) current.push(line);
    } else {
      // no numbering: a blank line separates questions
      if (!line) { current = null; continue; }
      if (!current) { current = []; blocks.push(current); }
      current.push(line);
    }
  }
  return blocks.map(toQuestion).filter((q) => q.questionText.length > 0);
}

function toQuestion(block: string[]): ParsedQuestion {
  let text = '';
  let answer: string | null = null;
  const options: { text: string; isCorrect: boolean }[] = [];

  for (const line of block) {
    const ans = line.match(ANSWER);
    if (ans) { answer = ans[1].trim(); continue; }

    const opt = line.match(OPTION);
    if (opt && text) {
      let t = opt[2].trim();
      const isCorrect = t.endsWith('*');
      if (isCorrect) t = t.slice(0, -1).trim();
      options.push({ text: t, isCorrect });
      continue;
    }
    // continuation line: extends the last option, or the question text
    if (options.length > 0) options[options.length - 1].text += ' ' + line;
    else text += (text ? '\n' : '') + line;
  }

  let points = 1;
  const pts = text.match(POINTS);
  if (pts) { points = Number(pts[1]); text = text.replace(POINTS, '').trim(); }

  // a single "option" is probably just part of the question
  if (options.length === 1) { text += '\n' + options[0].text; options.length = 0; }

  // Type rules: options → multiple choice; answer but no options → fill in the blank
  // (a blank OR a direct question); no options and no answer → paragraph.
  let type: ParsedQuestion['type'] =
    options.length >= 2 ? 'mcq' : answer ? 'fill_blank' : 'paragraph';
  let acceptedAnswers: string[] = [];

  if (answer && type === 'mcq') {
    // "Answer: B" → one; "Answer: A, C" / "A and C" / "AC" → several
    const letters = answer.replace(/\band\b|&/gi, ',').split(/[,;\s]+/).map((x) => x.replace(/[().]/g, '')).filter(Boolean);
    const allLetters = letters.length > 0 && letters.every((x) => /^[a-h]$/i.test(x));
    const packed = !allLetters && /^[a-h]{2,8}$/i.test(answer.trim()) ? answer.trim().split('') : null;
    const picks = (allLetters ? letters : packed ?? []).map((x) => x.toLowerCase().charCodeAt(0) - 97).filter((i) => i >= 0 && i < options.length);
    if (picks.length) options.forEach((o, i) => (o.isCorrect = picks.includes(i)));
    else {
      const idx = options.findIndex((o) => o.text.toLowerCase() === answer!.toLowerCase());
      if (idx >= 0) options.forEach((o, i) => (o.isCorrect = i === idx));
    }
  } else if (answer) {
    acceptedAnswers = answer.split(/[,;|]/).map((s) => s.trim()).filter(Boolean);
  }

  const correctCount = options.filter((o) => o.isCorrect).length;
  if (type === 'mcq' && correctCount >= 2) type = 'mcq_multi'; // several right options: "select all correct answers"
  const needsReview =
    (type === 'mcq' && correctCount !== 1) ||                  // no correct option
    (type === 'mcq_multi' && correctCount >= options.length) || // every option right: nothing to choose
    (type === 'fill_blank' && acceptedAnswers.length === 0) ||
    (type === 'paragraph' && BLANK.test(text));                // has ____ but no answer: probably forgotten

  return {
    type, questionText: text.trim(), points,
    options: type === 'mcq' || type === 'mcq_multi' ? options : [], acceptedAnswers, needsReview,
  };
}