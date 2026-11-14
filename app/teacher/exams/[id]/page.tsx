'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { parseQuestions } from '@/utils/parseQuestions';
import { setLabels } from '@/utils/question';
import { MODE_LABEL, DEFAULT_RULES, RULE_GROUPS, type ExamMode, type Rules } from '@/utils/examRules';

type QType = 'mcq' | 'fill_blank' | 'paragraph';
type Option = { id: string; option_text: string; is_correct: number | boolean; position: number };
type Question = {
  id: string; type: QType; question_text: string; points: number | string; position: number; question_set: string | null;
  accepted_answers: string[] | string | null; options: Option[]; needs_review: number | boolean;
};
type Exam = {
  id: string; title: string; description: string | null; status: string; duration_minutes: number;
  mode: ExamMode; rules: Rules; course: { id: string; code: string; name: string } | null;
  set_count: number; shuffle_questions: number | boolean; shuffle_options: number | boolean;
  start_time: string | null; end_time: string | null; questions: Question[];
};

const TYPE_LABEL: Record<QType, string> = {
  mcq: 'Multiple choice', fill_blank: 'Fill in the blank', paragraph: 'Paragraph',
};

// UTC date from the API → value for <input type="datetime-local"> in local time
function toLocalInput(d: string | null) {
  if (!d) return '';
  const x = new Date(d);
  x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 16);
}

export default function ExamEditor() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [exam, setExam] = useState<Exam | null>(null);
  const [error, setError] = useState('');

  // add-question form
  const [type, setType] = useState<QType>('mcq');
  const [text, setText] = useState('');
  const [points, setPoints] = useState('1');
  const [options, setOptions] = useState(['', '', '', '']);
  const [correct, setCorrect] = useState(0);
  const [accepted, setAccepted] = useState('');
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // edit-details form
  const [editing, setEditing] = useState(false);
  const [eTitle, setETitle] = useState('');
  const [eDuration, setEDuration] = useState('');
  const [eStart, setEStart] = useState('');
  const [eEnd, setEEnd] = useState('');
  // import box
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const preview = useMemo(() => parseQuestions(importText), [importText]);
  // sets & shuffle
  const [qSet, setQSet] = useState('');          // question form: '' = all sets
  const [importSet, setImportSet] = useState(''); // import box target set
  const [sCount, setSCount] = useState(1);
  const [sShuffleQ, setSShuffleQ] = useState(true);
  const [sShuffleO, setSShuffleO] = useState(true);

  const [sMode, setSMode] = useState<ExamMode>('light');
  const [sRules, setSRules] = useState<Rules>(DEFAULT_RULES.light);
  const [sCourse, setSCourse] = useState('');
  const [courses, setCourses] = useState<{ id: string; code: string; name: string; semester: string }[]>([]);
  

  async function load() {
    try {
      const res = await fetch(`/api/teacher/exams/${id}`);
      if (res.status === 401 || res.status === 403) { router.push('/login'); return; }
      const data = await res.json();
      if (res.ok) {
        setExam(data);
        setSCount(Number(data.set_count));
        setSShuffleQ(Boolean(data.shuffle_questions));
        setSShuffleO(Boolean(data.shuffle_options));
        setSMode(data.mode);
        setSRules(data.rules);
        setSCourse(data.course?.id ?? '');
      }
      else setError(data.error ?? 'Could not load exam');
    } catch {
      setError('Could not reach the server');
    }
  }

  useEffect(() => {
    load();
    fetch('/api/teacher/courses').then((r) => (r.ok ? r.json() : [])).then(setCourses);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  function resetForm() {
    setText(''); setPoints('1'); setOptions(['', '', '', '']); setCorrect(0); setAccepted(''); setEditingId(null); setQSet('');
  }

  function startEditQuestion(q: Question) {
    setEditingId(q.id);
    setType(q.type);
    setText(q.question_text);
    setPoints(String(Number(q.points)));
    const opts = q.options.map((o) => o.option_text);
    while (opts.length < 4) opts.push('');
    setOptions(opts);
    setCorrect(q.options.findIndex((o) => Boolean(o.is_correct))); // -1 = none chosen yet
    const acc = Array.isArray(q.accepted_answers) ? q.accepted_answers : [];
    setAccepted(acc.join(', '));
    setError('');
    document.getElementById('question-form')?.scrollIntoView({ behavior: 'smooth' });
    setQSet(q.question_set ?? '');
  }

  async function addQuestion(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    const body: Record<string, unknown> = { type, questionText: text, points: Number(points), questionSet: qSet || null };
    if (type === 'mcq') body.options = options.map((t, i) => ({ text: t, isCorrect: i === correct }));
    if (type === 'fill_blank') body.acceptedAnswers = accepted.split(',').map((s) => s.trim()).filter(Boolean);
    try {
      const url = editingId
        ? `/api/teacher/exams/${id}/questions/${editingId}`
        : `/api/teacher/exams/${id}/questions`;
      const res = await fetch(url, {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error ?? 'Could not add question'); return; }
      resetForm();
      load();
    } catch {
      setError('Could not reach the server');
    } finally {
      setSaving(false);
    }
  }
  async function deleteQuestion(questionId: string) {
    if (!confirm('Delete this question?')) return;
    const res = await fetch(`/api/teacher/exams/${id}/questions/${questionId}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? 'Could not delete');
    else load();
  }

  async function changeStatus(status: string) {
    const msg: Record<string, string> = {
      published: 'Publish this exam? Questions will be locked.',
      draft: 'Move back to draft so you can edit questions?',
      closed: 'Close this exam? This cannot be undone.',
    };
    if (!confirm(msg[status])) return;
    setError('');
    const res = await fetch(`/api/teacher/exams/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? 'Could not change status');
    else {
      if (status === 'published') alert(`Published. ${data.notified} student(s) notified.`);
      load();
    }
  }
  function startEditing() {
    if (!exam) return;
    setETitle(exam.title);
    setEDuration(String(exam.duration_minutes));
    setEStart(toLocalInput(exam.start_time));
    setEEnd(toLocalInput(exam.end_time));
    setEditing(true);
  }

  async function saveDetails(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const res = await fetch(`/api/teacher/exams/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: eTitle,
        description: exam?.description ?? null,
        durationMinutes: Number(eDuration),
        startTime: eStart ? new Date(eStart).toISOString() : null,
        endTime: eEnd ? new Date(eEnd).toISOString() : null,
      }),
    });
    const data = await res.json();
    if (!res.ok) { setError(data.error ?? 'Could not save'); return; }
    setEditing(false);
    load();
  }

  async function deleteExam() {
    if (!exam) return;
    if (!confirm(`Delete "${exam.title}" and all its questions? This cannot be undone.`)) return;
    const res = await fetch(`/api/teacher/exams/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) { setError(data.error ?? 'Could not delete'); return; }
    router.push('/teacher/dashboard');
  }
  async function importQuestions() {
    setError('');
    setImporting(true);
    try {
      const res = await fetch(`/api/teacher/exams/${id}/questions/bulk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: importText, questionSet: importSet || null }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error ?? 'Import failed'); return; }
      setImportText('');
      setShowImport(false);
      alert(`Imported ${data.imported} question(s).` +
        (data.needReview ? ` ${data.needReview} still need an answer before publishing.` : ''));
      load();
    } catch {
      setError('Could not reach the server');
    } finally {
      setImporting(false);
    }
  }

  async function saveSettings() {
    setError('');
    const res = await fetch(`/api/teacher/exams/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: {
        setCount: sCount, shuffleQuestions: sShuffleQ, shuffleOptions: sShuffleO,
        mode: sMode, rules: sRules, courseId: sCourse || undefined,
      } }),
    });
    const data = await res.json();
    if (!res.ok) { setError(data.error ?? 'Could not save settings'); return; }
    load();
  }

  // changing the exam type resets the switches to that type's defaults
  function changeMode(m: ExamMode) {
    if (m === sMode) return;
    if (!confirm(`Switch to ${MODE_LABEL[m]}? The monitoring switches will reset to its defaults.`)) return;
    setSMode(m);
    setSRules({ ...DEFAULT_RULES[m] });
  }

  function loadTextFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    file.text().then(setImportText); // the file's text goes into the box, so the preview shows it
    e.target.value = '';
  }

  if (!exam) {
    return (
      <main className="mx-auto max-w-4xl p-6">
        {error ? <p className="text-red-500">{error}</p> : <p className="opacity-70">Loading…</p>}
      </main>
    );
  }

  const editable = exam.status === 'draft';
  const notStarted = !exam.start_time || new Date(exam.start_time) > new Date();
  const canEditDetails = exam.status === 'draft' || (exam.status === 'published' && notStarted);
  const reviewCount = exam.questions.filter((q) => Boolean(q.needs_review)).length;
  const labels = setLabels(Number(exam.set_count));
  const perSet = labels.map((l) => {
    const qs = exam.questions.filter((q) => !q.question_set || q.question_set === l);
    return { label: l, count: qs.length, points: qs.reduce((s, q) => s + Number(q.points), 0) };
  });
  const total = exam.questions.reduce((sum, q) => sum + Number(q.points), 0);
  const fmt = (d: string | null) => (d ? new Date(d).toLocaleString() : '—');
  const answersOf = (q: Question) =>
    Array.isArray(q.accepted_answers) ? q.accepted_answers.join(', ') : String(q.accepted_answers ?? '');

  return (
    <main className="mx-auto max-w-4xl p-6">
      <Link href="/teacher/dashboard" className="text-sm underline opacity-70">← Back to dashboard</Link>

      <div className="mb-6 mt-2 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{exam.title}</h1>
          <p className="text-sm opacity-70">
            {exam.duration_minutes} min · {fmt(exam.start_time)} → {fmt(exam.end_time)} ·{' '}
            {exam.questions.length} questions · {total} points
            {reviewCount > 0 && <span className="ml-2 text-amber-500">· {reviewCount} need an answer</span>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full border px-2 py-0.5 text-xs">{exam.status}</span>
          {exam.status === 'draft' && (
            <button onClick={() => changeStatus('published')} className="auth-button px-3 py-1 text-sm">Publish</button>
          )}
          {exam.status === 'published' && (
            <>
              <Link href={`/teacher/exams/${id}/live`} className="auth-button px-3 py-1 text-sm">Live view</Link>
              <Link href={`/teacher/exams/${id}/results`} className="rounded border px-3 py-1 text-sm">Results</Link>
              <button onClick={() => changeStatus('draft')} className="rounded border px-3 py-1 text-sm">Unpublish</button>
              <button onClick={() => changeStatus('closed')} className="rounded border px-3 py-1 text-sm text-red-500">Close</button>
            </>

          )}
          {exam.status === 'closed' && (
            <Link href={`/teacher/exams/${id}/results`} className="auth-button px-3 py-1 text-sm">Results</Link>
          )}
        </div>
      </div>
      <section className="mb-6 rounded-lg border p-4">
        <h2 className="mb-3 text-lg font-semibold">Exam settings</h2>
        {editable ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <label>
                <span className="text-sm">Course</span>
                <select className="auth-input" value={sCourse} onChange={(e) => setSCourse(e.target.value)}>
                  <option value="">Choose a course…</option>
                    {courses.map((c) => <option key={c.id} value={c.id}>{c.code} – {c.name} ({c.semester})</option>)}
                </select>
              </label>
              <label>
                <span className="text-sm">Exam type</span>
                <select className="auth-input" value={sMode} onChange={(e) => changeMode(e.target.value as ExamMode)}>
                  {(Object.keys(MODE_LABEL) as ExamMode[]).map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
                </select>
              </label>
              <label>
                <span className="text-sm">Number of sets</span>
                <select className="auth-input" value={sCount} onChange={(e) => setSCount(Number(e.target.value))}>
                  {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} ({setLabels(n).join(', ')})</option>)}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={sShuffleQ} onChange={(e) => setSShuffleQ(e.target.checked)} />
                Shuffle question order for each student
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={sShuffleO} onChange={(e) => setSShuffleO(e.target.checked)} />
                Shuffle multiple-choice options
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {RULE_GROUPS.map((g) => (
                <div key={g.title} className="rounded border p-3">
                  <p className="mb-2 text-sm font-semibold">{g.title}</p>
                  {g.rules.map((r) => (
                    <label key={r.key} className="flex items-center gap-2 py-0.5 text-sm">
                      <input type="checkbox" checked={sRules[r.key]}
                        onChange={(e) => setSRules({ ...sRules, [r.key]: e.target.checked })} />
                      {r.label}
                    </label>
                  ))}
                </div>
              ))}
            </div>

            <label className="flex items-center gap-2 text-sm">
              Warnings before a student is flagged as serious:
              <input type="number" min={1} max={10} className="auth-input w-20" value={sRules.warningsBeforeSerious}
                onChange={(e) => setSRules({ ...sRules, warningsBeforeSerious: Number(e.target.value) })} />
            </label>

            <button type="button" onClick={saveSettings} className="auth-button">Save settings</button>
          </div>
        ) : (
          <div className="text-sm">
            <p className="mb-1">
              {exam.course ? `${exam.course.code} – ${exam.course.name}` : 'No course'} · {MODE_LABEL[exam.mode]} ·{' '}
              {labels.length} set(s) · questions {exam.shuffle_questions ? 'shuffled' : 'fixed'} ·
              options {exam.shuffle_options ? 'shuffled' : 'fixed'}
            </p>
            <p className="opacity-70">
              On: {RULE_GROUPS.flatMap((g) => g.rules).filter((r) => exam.rules[r.key]).map((r) => r.label).join(' · ') || 'nothing'}
            </p>
          </div>
        )}
        {labels.length > 1 && (
          <p className="mt-3 text-sm">
            {perSet.map((s) => (
              <span key={s.label} className={`mr-4 ${s.count === 0 ? 'text-red-500' : ''}`}>
                Set {s.label}: {s.count} questions · {s.points} pts
              </span>
            ))}
          </p>
        )}
      </section>

      {error && <p className="mb-4 text-sm text-red-500">{error}</p>}
      {editing ? (
        <form onSubmit={saveDetails} className="mb-6 grid gap-3 rounded-lg border p-4 sm:grid-cols-2">
          <label className="sm:col-span-2">
            <span className="text-sm">Title</span>
            <input className="auth-input" value={eTitle} onChange={(e) => setETitle(e.target.value)} required maxLength={255} />
          </label>
          <label>
            <span className="text-sm">Duration (minutes)</span>
            <input className="auth-input" type="number" min={1} max={600} value={eDuration}
              onChange={(e) => setEDuration(e.target.value)} required />
          </label>
          <div />
          <label>
            <span className="text-sm">Start</span>
            <input className="auth-input" type="datetime-local" value={eStart} onChange={(e) => setEStart(e.target.value)} />
          </label>
          <label>
            <span className="text-sm">End</span>
            <input className="auth-input" type="datetime-local" value={eEnd} onChange={(e) => setEEnd(e.target.value)} />
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <button className="auth-button flex-1">Save changes</button>
            <button type="button" onClick={() => setEditing(false)} className="rounded border px-4">Cancel</button>
          </div>
        </form>
      ) : (
        <div className="mb-6 flex gap-2">
          {canEditDetails && (
            <button onClick={startEditing} className="rounded border px-3 py-1 text-sm">Edit details</button>
          )}
          <button onClick={deleteExam} className="rounded border border-red-500 px-3 py-1 text-sm text-red-500">
            Delete exam
          </button>
        </div>
      )}

      <section className="mb-8">
        <h2 className="mb-3 text-lg font-semibold">Questions</h2>
        {exam.questions.length === 0 && <p className="text-sm opacity-70">No questions yet.</p>}
        <ol className="space-y-3">
          {exam.questions.map((q, i) => (
            <li key={q.id} className={`rounded-lg border p-3 ${q.needs_review ? 'border-amber-500' : ''}`}>
              <div className="mb-1 flex justify-between text-xs opacity-70">
                <span>
                  Q{i + 1} · {TYPE_LABEL[q.type]}
                  {labels.length > 1 && (
                    <span className="ml-2 rounded border px-1">{q.question_set ? `Set ${q.question_set}` : 'All sets'}</span>
                  )}
                  {Boolean(q.needs_review) && (
                    <span className="ml-2 rounded border border-amber-500 px-1 text-amber-500">Needs answer</span>
                  )}
                </span>
                <span className="flex gap-3">
                  {Number(q.points)} pt
                  {editable && (
                    <>
                      <button onClick={() => startEditQuestion(q)} className="underline">Edit</button>
                      <button onClick={() => deleteQuestion(q.id)} className="text-red-500 underline">Delete</button>
                    </>
                  )}
                </span>
              </div>
              <p className="whitespace-pre-wrap">{q.question_text}</p>
              {q.type === 'mcq' && (
                <ul className="mt-2 space-y-1 text-sm">
                  {q.options.map((o) => (
                    <li key={o.id} className={Boolean(o.is_correct) ? 'font-semibold text-green-500' : ''}>
                      {Boolean(o.is_correct) ? '✔' : '○'} {o.option_text}
                    </li>
                  ))}
                </ul>
              )}
              {q.type === 'fill_blank' && (
                <p className="mt-2 text-sm text-green-500">Accepted: {answersOf(q)}</p>
              )}
            </li>
          ))}
        </ol>
      </section>

      {editable && (
        <section className="mb-6 rounded-lg border p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Import questions</h2>
            <button type="button" onClick={() => setShowImport(!showImport)} className="rounded border px-3 py-1 text-sm">
              {showImport ? 'Hide' : 'Paste or upload'}
            </button>
          </div>

          {showImport && (
            <div className="mt-3 space-y-3">
              <p className="text-sm opacity-70">
                Number each question (1., 2., …) or separate them with blank lines. Options start with A., B., …
                Optional: put * after the correct option, add a line &quot;Answer: …&quot;, and write (2 marks) at the end of a question.
              </p>
              <pre className="whitespace-pre-wrap rounded border p-2 text-xs opacity-80">{`1. What is 5 x 3? (2 marks)
A. 8
B. 15*
C. 53
2. Who is the MC in Konosuba?
Answer: Kazuma
3. Explain why the sky is blue.`}</pre>

              <textarea className="auth-input min-h-48 font-mono text-sm" placeholder="Paste your questions here…"
                value={importText} onChange={(e) => setImportText(e.target.value)} />
              <label className="block text-sm">
                Or load a .txt file: <input type="file" accept=".txt,text/plain" onChange={loadTextFile} />
              </label>

              {preview.length > 0 && (
                <div className="rounded border p-2 text-sm">
                  <p className="mb-1 font-medium">
                    Preview: {preview.length} question(s) · {preview.filter((q) => q.needsReview).length} need an answer
                  </p>
                  <ol className="list-decimal space-y-1 pl-5">
                    {preview.map((q, i) => (
                      <li key={i}>
                        <span className="opacity-70">[{TYPE_LABEL[q.type]} · {q.points} pt]</span>{' '}
                        {q.questionText.length > 80 ? q.questionText.slice(0, 80) + '…' : q.questionText}
                        {q.needsReview && <span className="ml-2 text-xs text-amber-500">needs answer</span>}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              {labels.length > 1 && (
                <label className="block text-sm">
                  Import into:{' '}
                  <select className="auth-input inline-block w-auto" value={importSet} onChange={(e) => setImportSet(e.target.value)}>
                    <option value="">All sets</option>
                    {labels.map((l) => <option key={l} value={l}>Set {l} only</option>)}
                  </select>
                </label>
              )}
              <button type="button" onClick={importQuestions} disabled={importing || preview.length === 0}
                className="auth-button w-full">
                {importing ? 'Importing…' : `Import ${preview.length} question(s)`}
              </button>
            </div>
          )}
        </section>
      )}

      {editable ? (
        <section id="question-form" className={`rounded-lg border p-4 ${editingId ? 'border-blue-500' : ''}`}>
          <h2 className="mb-3 text-lg font-semibold">{editingId ? 'Edit question' : 'Add a question'}</h2>
          <form onSubmit={addQuestion} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <label>
                <span className="text-sm">Type</span>
                <select className="auth-input" value={type} onChange={(e) => setType(e.target.value as QType)}>
                  <option value="mcq">Multiple choice</option>
                  <option value="fill_blank">Fill in the blank</option>
                  <option value="paragraph">Paragraph</option>
                </select>
              </label>
              <label>
                <span className="text-sm">Points</span>
                <input className="auth-input" type="number" min={0.5} max={100} step="any" value={points}
                  onChange={(e) => setPoints(e.target.value)} required />
              </label>
              {labels.length > 1 && (
                <label>
                  <span className="text-sm">Set</span>
                  <select className="auth-input" value={qSet} onChange={(e) => setQSet(e.target.value)}>
                    <option value="">All sets</option>
                    {labels.map((l) => <option key={l} value={l}>Set {l} only</option>)}
                  </select>
                </label>
              )}
            </div>

            <label className="block">
              <span className="text-sm">Question</span>
              <textarea className="auth-input min-h-24" value={text} onChange={(e) => setText(e.target.value)} required />
            </label>

            {type === 'mcq' && (
              <div className="space-y-2">
                <span className="text-sm">Options (choose the correct one; leave unused ones empty)</span>
                {options.map((opt, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input type="radio" name="correct" checked={correct === i} onChange={() => setCorrect(i)} />
                    <input className="auth-input" placeholder={`Option ${String.fromCharCode(65 + i)}`} value={opt}
                      onChange={(e) => setOptions(options.map((o, j) => (j === i ? e.target.value : o)))} />
                  </div>
                ))}
                <button type="button" onClick={() => setOptions([...options, ''])} className="text-sm underline">
                  + Add option
                </button>
              </div>
            )}

            {type === 'fill_blank' && (
              <label className="block">
                <span className="text-sm">Accepted answers (separate with commas)</span>
                <input className="auth-input" placeholder="Bangkok, Krung Thep" value={accepted}
                  onChange={(e) => setAccepted(e.target.value)} required />
              </label>
            )}

            {type === 'paragraph' && (
              <p className="text-sm opacity-70">Paragraph answers are marked by the teacher after the exam.</p>
            )}

            {error && <p className="text-sm text-red-500">{error}</p>}
            <div className="flex gap-2">
              <button className="auth-button flex-1" disabled={saving}>
                {saving ? 'Saving…' : editingId ? 'Save changes' : 'Add question'}
              </button>
              {editingId && (
                <button type="button" onClick={resetForm} className="rounded border px-4">Cancel</button>
              )}
            </div>
          </form>
        </section>
      ) : (
        <p className="text-sm opacity-70">This exam is {exam.status}; questions can no longer be changed.</p>
      )}
    </main>
  );
}