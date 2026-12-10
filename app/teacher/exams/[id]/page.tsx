'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { cheatingList } from '@/utils/cheating';
import ProctorLinks from '@/components/ProctorLinks';
import { downloadSecure } from '@/components/SecureImg';
import { parseQuestions } from '@/utils/parseQuestions';
import { setLabels } from '@/utils/question';
import { examPhase } from '@/utils/examPhase';
import { toLocalInput, followEnd } from '@/utils/localInput';
import DurationInput, { durationText } from '@/components/DurationInput';
import { OpenBookFiles } from '@/components/OpenBookFiles';
import { MODE_LABEL, DEFAULT_RULES, RULE_GROUPS, SHOW_SCORE_LABEL, PICKABLE_MODES, currentMode, modeOffNote, type ExamMode, type Rules, type ShowScore } from '@/utils/examRules';

type QType = 'mcq' | 'mcq_multi' | 'fill_blank' | 'paragraph';
type Option = { id: string; option_text: string; is_correct: number | boolean; position: number };
type Question = {
  id: string; type: QType; question_text: string; points: number | string; position: number; question_set: string | null;
  accepted_answers: string[] | string | null; options: Option[]; needs_review: number | boolean;
  section_ids?: string[]; // [] = every section
};
type Exam = {
  id: string; title: string; description: string | null; status: string; duration_minutes: number;
  mode: ExamMode; rules: Rules; course: { id: string; code: string; name: string } | null;
  set_count: number; shuffle_questions: number | boolean; shuffle_options: number | boolean;
  start_time: string | null; end_time: string | null; questions: Question[];
  sectionIds: string[]; termSections: { id: string; name: string }[];
  questionSections?: { id: string; name: string }[]; // the sections a question can be limited to
  is_practice?: number | boolean;
};


// a question as the save API wants it (used to take a section off the original when that section gets its own version)
function bodyOf(q: Question, sectionIds: string[]) {
  return {
    type: q.type, questionText: q.question_text, points: Number(q.points), questionSet: q.question_set, sectionIds,
    draft: Boolean(Number(q.needs_review)),
    options: q.options.map((o) => ({ text: o.option_text, isCorrect: Boolean(Number(o.is_correct)) })),
    acceptedAnswers: Array.isArray(q.accepted_answers) ? q.accepted_answers : [],
  };
}

const TYPE_LABEL: Record<QType, string> = {
  mcq: 'Multiple choice', mcq_multi: 'Multiple answers', fill_blank: 'Fill in the blank', paragraph: 'Paragraph',
};
const TYPE_BADGE: Record<QType, string> = { mcq: 'badge-accent', mcq_multi: 'badge-ok', fill_blank: 'badge-info', paragraph: 'badge-warn' };
const ALL_TYPES: QType[] = ['mcq', 'mcq_multi', 'fill_blank', 'paragraph'];
const isChoice = (t: QType) => t === 'mcq' || t === 'mcq_multi';
const TYPE_HINT: Record<QType, string> = {
  mcq: 'Options, one is right. Marked automatically.',
  mcq_multi: 'Options, 2 or more are right. Students tick all. All or nothing.',
  fill_blank: 'A short answer. Marked automatically.',
  paragraph: 'A written answer. You mark it.',
};


export default function ExamEditor() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [exam, setExam] = useState<Exam | null>(null);
  const [error, setError] = useState('');
  // "Close" waits until the writing time is over (same deadline as the server: start + duration, at most the end time)
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setClock(Date.now()), 30_000); return () => clearInterval(t); }, []);

  // add-question form
  const [type, setType] = useState<QType>('mcq');
  const [text, setText] = useState('');
  const [points, setPoints] = useState('1');
  const [options, setOptions] = useState(['', '', '', '']);
  const [correct, setCorrect] = useState(0);             // multiple choice: the one right option
  const [corrects, setCorrects] = useState<number[]>([]); // multiple answers: every right option
  const [accepted, setAccepted] = useState('');
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // page tabs and the settings side menu
  const [pageTab, setPageTab] = useState<'questions' | 'settings' | 'details'>('questions');
  const [settingsPart, setSettingsPart] = useState('General');
  const [notice, setNotice] = useState('');
  // Save settings: 'saving' while it goes, then 'saved' for a few seconds (shown on the button and as a pop-up)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [askProctors, setAskProctors] = useState<string | null>(null); // after publishing: offer proctor links (optional)
  const [delQ, setDelQ] = useState<Question | null>(null); // the question in the delete dialog
  const [deleting, setDeleting] = useState(false);
  // edit-details form
  const [eTitle, setETitle] = useState('');
  const [eDuration, setEDuration] = useState('');
  const [eStart, setEStart] = useState('');
  const [eEnd, setEEnd] = useState('');
  const [eDesc, setEDesc] = useState(''); // the message students see on the ready page
  // "Add questions" card: one by one, or import (paste / .txt / .docx); list filter by set
  const [addTab, setAddTab] = useState<'one' | 'import' | 'past'>('one');
  // questions from my past exams: where they go (set / section), and the list lighting up while one is dragged over it
  const [pastSet, setPastSet] = useState('');
  const [pastSec, setPastSec] = useState('');
  const [dropOn, setDropOn] = useState(false);
  const [copying, setCopying] = useState(false);
  const [setFilter, setSetFilter] = useState('');
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [openQs, setOpenQs] = useState<string[]>([]); // question cards unfolded (all options shown)
  const toggleQ = (qid: string) => setOpenQs((xs) => (xs.includes(qid) ? xs.filter((x) => x !== qid) : [...xs, qid]));
  useEffect(() => { if (!fileNote) return; const t = setTimeout(() => setFileNote(null), 6000); return () => clearTimeout(t); }, [fileNote]);
  // import box
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const preview = useMemo(() => parseQuestions(importText), [importText]);
  // sets & shuffle
  const [qSet, setQSet] = useState('');          // question form: '' = all sets
  const [importSet, setImportSet] = useState(''); // import box target set
  // sections: one paper for several sections, some questions only for some sections
  const [secFilter, setSecFilter] = useState('');            // list: '' = every section
  const [qSecs, setQSecs] = useState<string[]>([]);            // form: [] = every section
  const [importSec, setImportSec] = useState('');              // import: '' = every section
  const linkRead = useRef(false);                              // ?section=… from the course page, applied once
  const [splitFrom, setSplitFrom] = useState<string | null>(null);              // making a section's own version of this question
  const [sCount, setSCount] = useState(1);
  const [sShuffleQ, setSShuffleQ] = useState(true);
  const [sShuffleO, setSShuffleO] = useState(true);

  const [sMode, setSMode] = useState<ExamMode>('light');
  const [sRules, setSRules] = useState<Rules>(DEFAULT_RULES.light);
  const [sCourse, setSCourse] = useState('');
  const [sSections, setSSections] = useState<string[]>([]); // [] = every section of the term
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
        setSMode(currentMode(data.mode));
        setSRules(data.rules);
        setSCourse(data.course?.id ?? '');
        setSSections(data.sectionIds ?? []);
        setETitle(data.title);
        setEDuration(String(data.duration_minutes));
        setEStart(toLocalInput(data.start_time));
        setEEnd(toLocalInput(data.end_time));
        setEDesc(data.description ?? '');
        if (!linkRead.current) {
          linkRead.current = true;
          const want = new URLSearchParams(window.location.search).get('section') ?? '';
          if (want && (data.questionSections ?? []).some((x: { id: string }) => x.id === want)) {
            setSecFilter(want); setQSecs([want]); setImportSec(want);
          }
        }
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
    setText(''); setPoints('1'); setOptions(['', '', '', '']); setCorrect(0); setCorrects([]); setAccepted(''); setEditingId(null); setQSet(setFilter);
    setQSecs(secFilter ? [secFilter] : []); setSplitFrom(null);
  }

  function startEditQuestion(q: Question) {
    setAddTab('one');
    setEditingId(q.id);
    setType(q.type);
    setText(q.question_text);
    setPoints(String(Number(q.points)));
    const opts = q.options.map((o) => o.option_text);
    while (opts.length < 4) opts.push('');
    setOptions(opts);
    setCorrect(q.options.findIndex((o) => Boolean(o.is_correct))); // -1 = none chosen yet
    setCorrects(q.options.map((o, i) => (o.is_correct ? i : -1)).filter((i) => i >= 0));
    const acc = Array.isArray(q.accepted_answers) ? q.accepted_answers : [];
    setAccepted(acc.join(', '));
    setError('');
    document.getElementById('question-form')?.scrollIntoView({ behavior: 'smooth' });
    setQSet(q.question_set ?? '');
    setQSecs(q.section_ids ?? []);
    setSplitFrom(null);
  }

  // "Change for Section B": a copy of the question just for that section; the original stays for the others
  function startSectionVersion(q: Question, sectionId: string) {
    startEditQuestion(q);
    setEditingId(null);
    setSplitFrom(q.id);
    setQSecs([sectionId]);
  }

  // the list's section switch also sets where new questions go
  function pickSection(v: string) {
    setSecFilter(v);
    if (!editingId && !splitFrom) setQSecs(v ? [v] : []);
    setImportSec(v);
  }

  function pickSet(l: string) {
    setSetFilter(l);
    if (!editingId && !splitFrom) setQSet(l);
    setImportSet(l);
  }
  // Edit while viewing one section: a question shared with other sections gets this section's own version
  // (the other sections keep theirs); a question only for this section is edited as it is
  const sharedBeyond = (q: Question, sid: string) =>
    Boolean(sid) && !(q.section_ids?.length === 1 && q.section_ids[0] === sid);
  function editFromList(q: Question) {
    if (sharedBeyond(q, secFilter)) startSectionVersion(q, secFilter);
    else startEditQuestion(q);
  }

  async function addQuestion(e: React.FormEvent) {
    e.preventDefault();
    await saveQuestion(false);
  }
  // draft = keep it unfinished (no correct answer yet is fine); it blocks publishing until finished
  async function saveQuestion(draft: boolean) {
    setError(''); setNotice('');
    if (!text.trim()) { setError('Write the question first'); return; }
    setSaving(true);
    const wasEditing = Boolean(editingId);
    const body: Record<string, unknown> = { type, questionText: text, points: Number(points), questionSet: qSet || null, sectionIds: qSecs, draft };
    if (!editingId && splitFrom) body.insertAfter = splitFrom;
    if (type === 'mcq') body.options = options.map((t, i) => ({ text: t, isCorrect: i === correct }));
    if (type === 'mcq_multi') body.options = options.map((t, i) => ({ text: t, isCorrect: corrects.includes(i) }));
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
      // a section's own version was saved: take those sections off the original
      const orig = !editingId && splitFrom ? exam?.questions.find((q) => q.id === splitFrom) : null;
      if (orig) {
        const all = (exam?.questionSections ?? []).map((x) => x.id);
        const rest = (orig.section_ids?.length ? orig.section_ids : all).filter((x) => !qSecs.includes(x));
        const r2 = rest.length
          ? await fetch(`/api/teacher/exams/${id}/questions/${orig.id}`, {
              method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bodyOf(orig, rest)) })
          : await fetch(`/api/teacher/exams/${id}/questions/${orig.id}`, { method: 'DELETE' }); // the copy covers every section
        if (!r2.ok) setError((await r2.json()).error ?? 'The new version was saved, but the original still goes to every section');
      }
      setNotice(draft ? 'Saved as a draft. Finish it before publishing.' : wasEditing ? 'Changes saved.' : 'Question added.');
      resetForm();
      load();
    } catch {
      setError('Could not reach the server');
    } finally {
      setSaving(false);
    }
  }
  // delete everywhere, or take it off only the set / section being viewed
  async function removeQuestion(q: Question, how: 'all' | 'set' | 'section') {
    if (!exam) return;
    setError(''); setNotice(''); setDeleting(true);
    const url = `/api/teacher/exams/${id}/questions/${q.id}`;
    const send = (u: string, method: string, body?: unknown) =>
      fetch(u, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
        .then(async (r) => { if (!r.ok) throw new Error((await r.json()).error ?? 'Could not change the question'); });
    try {
      const allSecs = (exam.questionSections ?? []).map((x) => x.id);
      const secsNow = q.section_ids?.length ? q.section_ids : allSecs;
      if (how === 'section') {
        const rest = secsNow.filter((x) => x !== secFilter);
        if (rest.length) await send(url, 'PUT', bodyOf(q, rest.length === allSecs.length ? [] : rest));
        else await send(url, 'DELETE');
        setNotice(`Removed from Section ${(exam.questionSections ?? []).find((x) => x.id === secFilter)?.name ?? ''}. The other sections keep it.`);
      } else if (how === 'set') {
        const rest = setLabels(Number(exam.set_count)).filter((l) => l !== setFilter);
        if (rest.length === 1) {
          await send(url, 'PUT', { ...bodyOf(q, q.section_ids ?? []), questionSet: rest[0] });
        } else {
          // one question can be in one set or in all of them: give each remaining set its own copy, in the same place
          for (const l of [...rest].reverse())
            await send(`/api/teacher/exams/${id}/questions`, 'POST', { ...bodyOf(q, q.section_ids ?? []), questionSet: l, insertAfter: q.id });
          await send(url, 'DELETE');
        }
        setNotice(`Removed from Set ${setFilter}. ${rest.length === 1 ? `It is now Set ${rest[0]} only.` : `Sets ${rest.join(', ')} each keep a copy.`}`);
      } else {
        await send(url, 'DELETE');
        setNotice('Question deleted.');
      }
      if (editingId === q.id || splitFrom === q.id) resetForm(); // the form was open on it (or on a section copy of it)
      setDelQ(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reach the server');
      setDelQ(null);
      load();
    } finally {
      setDeleting(false);
    }
  }

  async function changeStatus(status: string) {
    const msg: Record<string, string> = {
      published: 'Publish this exam? Questions will be locked.\n\nTip: "▶ Test run" lets you take it as a student first (optional).',
      draft: 'Move back to draft so you can edit questions?',
      closed: 'Close this exam?\n\nStudents can no longer enter it, and nothing can be changed. Results stay available. You can reopen it later.',
    };
    const reopening = exam?.status === 'closed' && status === 'published';
    if (!confirm(reopening
      ? 'Reopen this exam?\n\nIt becomes published again: students can take it during its time, and Unpublish / editing the times work again. Answers already handed in are kept.'
      : msg[status])) return;
    setError('');
    const res = await fetch(`/api/teacher/exams/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    const data = await res.json();
    if (!res.ok) setError(data.error ?? 'Could not change status');
    else {
      if (status === 'published' && !reopening && exam && exam.mode !== 'light') {
        setAskProctors(`Published. ${data.notified} student(s) notified (dashboard and email).`); // then: proctor links? (optional)
      } else if (status === 'published') {
        alert(reopening ? 'Reopened: the exam is published again.' : `Published. ${data.notified} student(s) notified (dashboard and email).`);
      }
      load();
    }
  }
  async function saveDetails(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const res = await fetch(`/api/teacher/exams/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: eTitle,
        description: eDesc.trim() || null,
        durationMinutes: Number(eDuration),
        startTime: eStart ? new Date(eStart).toISOString() : null,
        endTime: eEnd ? new Date(eEnd).toISOString() : null,
      }),
    });
    const data = await res.json();
    if (!res.ok) { setError(data.error ?? 'Could not save'); return; }
    setNotice('Details saved.');
    load();
  }

  async function deleteExam() {
    if (!exam) return;
    if (!confirm(`Delete "${exam.title}" and all its questions? This cannot be undone.`)) return;
    let res = await fetch(`/api/teacher/exams/${id}`, { method: 'DELETE' });
    let data = await res.json();
    // a platform admin is told how many students took it, and may confirm deleting their results too
    if (res.status === 409 && /Confirm to delete anyway/.test(data.error ?? '') && confirm(`${data.error}\n\nDelete anyway?`)) {
      res = await fetch(`/api/teacher/exams/${id}?force=1`, { method: 'DELETE' });
      data = await res.json();
    }
    if (!res.ok) { setError(data.error ?? 'Could not delete'); return; }
    router.push('/teacher/dashboard');
  }
  // copy questions of one of my earlier exams to the end of this paper (dragged onto the list, or ticked and added)
  async function copyQuestions(fromExamId: string, questionIds: string[]) {
    if (!questionIds.length) return;
    setError(''); setCopying(true);
    const r = await fetch(`/api/teacher/exams/${id}/questions/copy`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromExamId, questionIds, questionSet: pastSet || null, sectionIds: pastSec ? [pastSec] : [] }) });
    const d = await r.json().catch(() => ({}));
    setCopying(false);
    if (!r.ok) { setError(d.error ?? 'Could not copy the questions'); return; }
    await load();
    setFileNote(`✓ Added ${d.copied} question${d.copied === 1 ? '' : 's'} from “${d.from}”.${d.needReview ? ` ${d.needReview} still need an answer before publishing.` : ''}`);
  }

  async function importQuestions() {
    setError('');
    setImporting(true);
    try {
      const res = await fetch(`/api/teacher/exams/${id}/questions/bulk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: importText, questionSet: importSet || null, sectionIds: importSec ? [importSec] : [] }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error ?? 'Import failed'); return; }
      setImportText('');
      setFileNote(null);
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
    setError(''); setSaveState('saving');
    const res = await fetch(`/api/teacher/exams/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: {
        setCount: sCount, shuffleQuestions: sShuffleQ, shuffleOptions: sShuffleO,
        mode: sMode, rules: sRules, courseId: sCourse || undefined,
        // only when the course stays the same: sections belong to a course
        ...(sCourse === exam?.course?.id ? { sectionIds: sSections } : {}),
      } }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) {
      setError(data.error ?? (res ? 'Could not save settings' : 'Could not reach the server'));
      setSaveState('failed'); setTimeout(() => setSaveState((v) => (v === 'failed' ? 'idle' : v)), 4000);
      return;
    }
    setNotice(data.note ? `Settings saved. ${data.note}` : 'Settings saved.');
    setSaveState('saved'); setTimeout(() => setSaveState((v) => (v === 'saved' ? 'idle' : v)), 3500);
    load();
  }

  // changing the exam type resets the switches to that type's defaults
  function changeMode(m: ExamMode) {
    if (m === sMode) return;
    if (!confirm(`Switch to ${MODE_LABEL[m]}? The monitoring switches will reset to its defaults.`)) return;
    setSMode(m);
    setSRules({ ...DEFAULT_RULES[m], cheatingNote: sRules.cheatingNote ?? '' }); // the teacher's note stays
  }

  // .txt or .docx: the file's text goes into the box, so the same detection rules and the preview apply
  async function loadQuestionFile(file: File | undefined) {
    if (!file) return;
    setError(''); setFileNote(null);
    try {
      if (/\.docx$/i.test(file.name)) {
        const mammoth = await import('mammoth/mammoth.browser');
        const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
        setImportText(value.replace(/\n{3,}/g, '\n\n'));
      } else if (/\.(txt|text)$/i.test(file.name) || file.type === 'text/plain') {
        setImportText(await file.text());
      } else {
        setError('Choose a Word file (.docx) or a text file (.txt). Old .doc files: save them as .docx first.');
        return;
      }
      setFileNote(`Loaded ${file.name}. Check the preview, then import.`);
    } catch {
      setError('Could not read that file. Save it again as .docx (or copy the text and paste it).');
    }
  }
  function loadTextFile(e: React.ChangeEvent<HTMLInputElement>) {
    loadQuestionFile(e.target.files?.[0]);
    e.target.value = '';
  }

  if (!exam) {
    return (
      <main className="page">
        {error ? <p className="text-red-500">{error}</p> : <p className="opacity-70">Loading…</p>}
      </main>
    );
  }

  const editable = exam.status === 'draft';
  // finished (closed, or its writing time is over): a record, only its data can be seen (teacher and admin alike)
  const finished = exam.status === 'closed' || (!Number(exam.is_practice) && examPhase(exam, clock) === 'finished');
  const notStarted = !exam.start_time || new Date(exam.start_time) > new Date();
  const canEditDetails = exam.status === 'draft' || (exam.status === 'published' && notStarted);
  const reviewCount = exam.questions.filter((q) => Boolean(q.needs_review)).length;
  const labels = setLabels(Number(exam.set_count));
  const total = exam.questions.reduce((sum, q) => sum + Number(q.points), 0);
  const secs = exam.questionSections ?? [];
  const secName = (sid: string) => secs.find((x) => x.id === sid)?.name ?? '?';
  const inSection = (q: Question, sid: string) => !sid || !q.section_ids?.length || q.section_ids.includes(sid);
  const inSet = (q: Question, l: string) => !l || !q.question_set || q.question_set === l;
  // the questions of the paper that is tapped: its set and its section (All = every question)
  const shown = exam.questions.filter((q) => inSet(q, setFilter) && inSection(q, secFilter));
  const shownTotal = shown.reduce((sum, q) => sum + Number(q.points), 0);
  const fmt = (d: string | null) => (d ? new Date(d).toLocaleString() : '—');
  const answersOf = (q: Question) =>
    Array.isArray(q.accepted_answers) ? q.accepted_answers.join(', ') : String(q.accepted_answers ?? '');

  const groups = ['General', ...RULE_GROUPS.map((g) => g.title)];
  const onIn = (title: string) => RULE_GROUPS.find((g) => g.title === title)?.rules.filter((r) => sRules[r.key] && !modeOffNote(sMode, r.key)).length ?? 0;
  const tile = (on: boolean) => `rounded-xl border p-3 text-left transition ${on ? 'border-blue-500 bg-blue-500/10' : 'hover:border-slate-500'}`;

  const overview = (secs.length > 1 || labels.length > 1) && (() => {
              // every paper: one per section × set, so uneven papers are easy to spot
              const rows = secs.length > 1 ? secs : [{ id: '', name: '' }];
              const cols = labels.length > 1 ? labels : [''];
              const cell = (sid: string, l: string) => {
                const qs = exam.questions.filter((q) => inSet(q, l) && inSection(q, sid));
                return { n: qs.length, pts: qs.reduce((t, q) => t + Number(q.points), 0), drafts: qs.filter((q) => q.needs_review).length };
              };
              const all = rows.flatMap((r) => cols.map((c) => cell(r.id, c)));
              const maxPts = Math.max(...all.map((c) => c.pts));
              const maxN = Math.max(...all.map((c) => c.n));
              const uneven = all.some((c) => c.n === 0 || c.pts !== maxPts || c.n !== maxN);
              return (
                <details open={uneven} className="papers-overview shrink-0 overflow-hidden rounded-xl border" style={{ background: 'var(--surface)' }}>
                  <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-sm font-semibold text-slate-200">
                    <span>📊 Papers overview <span className="font-normal text-slate-400">· {rows.length * cols.length} papers</span></span>
                    {uneven ? <span className="badge badge-warn">uneven</span> : <span className="badge badge-ok">✓ all equal</span>}
                  </summary>
                  <div className="overflow-x-auto border-t">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                          <th className="px-2 py-1.5"></th>
                          {cols.map((c) => <th key={c} className="px-1.5 py-1.5">{c ? `Set ${c}` : 'Paper'}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.id} className="border-t">
                            <th className="whitespace-nowrap px-2 py-1 text-left font-semibold text-slate-200">{r.id ? `Sec ${r.name}` : 'All'}</th>
                            {cols.map((c) => {
                              const x = cell(r.id, c);
                              const here = secFilter === r.id && setFilter === c;
                              const tone = x.n === 0 ? 'border-red-500/60 bg-red-500/10 text-red-300'
                                : x.pts !== maxPts || x.n !== maxN ? 'border-amber-500/50 bg-amber-500/5 text-amber-200'
                                : 'text-slate-200';
                              return (
                                <td key={c} className="px-1 py-1">
                                  <button type="button" onClick={() => { pickSection(r.id); pickSet(c); }}
                                    title="Show this paper"
                                    className={`w-full whitespace-nowrap rounded-md border px-2 py-1 text-left transition hover:border-blue-500/60 ${tone} ${here ? 'ring-2 ring-blue-500' : ''}`}>
                                    <b>{x.n}</b> q · <b>{x.pts}</b> pts
                                    {x.drafts > 0 && <span className="ml-1 text-amber-300" title={`${x.drafts} unfinished`}>✎{x.drafts}</span>}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="border-t px-3 py-1.5 text-[11px] leading-snug text-slate-500">
                    <span className="text-red-300">Red</span>: empty · <span className="text-amber-200">yellow</span>: less than the biggest ({maxN} q · {maxPts} pts) · click to open
                  </p>
                </details>
              );
  })();

  return (
    <main className="page max-w-7xl">
      <Link href={exam.course ? `/teacher/courses/${exam.course.id}` : '/teacher/dashboard'} className="text-sm text-slate-400 hover:text-slate-200">
        ← {exam.course ? `${exam.course.code} – ${exam.course.name}` : 'Back to dashboard'}
      </Link>

      {/* ===================== header ===================== */}
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="page-title">{exam.title}</h1>
          <p className="mt-2 flex flex-wrap gap-1.5">
            <span className={`badge ${exam.status === 'published' ? 'badge-ok' : exam.status === 'closed' ? '' : 'badge-warn'}`}>{exam.status}</span>
            <span className="badge">{MODE_LABEL[exam.mode]}</span>
            <span className="badge">⏱ {exam.duration_minutes} min</span>
            <span className="badge">🗓 {fmt(exam.start_time)} → {fmt(exam.end_time)}</span>
            <span className="badge">{exam.questions.length} questions · {total} points</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {finished && (
            <>
              <Link href={`/teacher/exams/${id}/live`} className="btn">Live view</Link>
              <Link href={`/teacher/exams/${id}/results`} className="auth-button w-auto px-5">Results</Link>
            </>
          )}
          {!finished && (exam.questions.length > 0
            ? <Link href={`/teacher/exams/${id}/test`} className="btn px-4 py-2" title="Take the exam as a student would, with its rules. Nothing is saved.">▶ Test run</Link>
            : <button disabled className="btn px-4 py-2 disabled:cursor-not-allowed disabled:opacity-50" title="Add a question first, then try the exam as a student would">▶ Test run</button>)}
          {exam.status === 'draft' && <button onClick={() => changeStatus('published')} className="auth-button w-auto px-6">Publish</button>}
          {exam.status === 'published' && !finished && (
            <>
              {/* the live view: who is in, who handed in (proctored exams also show the exam code and ready room) */}
              <Link href={`/teacher/exams/${id}/live`} className="auth-button w-auto px-4">● Live view</Link>
              <Link href={`/teacher/exams/${id}/results`} className="btn">Results</Link>
              <button onClick={() => changeStatus('draft')} className="btn">Unpublish</button>
              {(() => {
                const start = exam.start_time ? new Date(exam.start_time).getTime() : null;
                const byDuration = start === null ? null : start + exam.duration_minutes * 60_000;
                const deadline = byDuration === null ? null
                  : exam.end_time ? Math.min(byDuration, new Date(exam.end_time).getTime()) : byDuration;
                const tooEarly = deadline !== null && clock < deadline;
                return (
                  <button onClick={() => changeStatus('closed')} disabled={tooEarly}
                    className="btn btn-danger disabled:cursor-not-allowed disabled:opacity-50"
                    title={tooEarly ? `Students may still be writing. You can close the exam after ${new Date(deadline).toLocaleString()}.` : 'Close the exam'}>
                    Close
                  </button>
                );
              })()}
            </>
          )}
        </div>
      </div>

      {editable && (
        <p className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm text-amber-200">
          📝 <b>Draft</b>: everything you add or change is saved straight away, and students can&apos;t see this exam until you publish it.
          {reviewCount > 0 && <span className="badge badge-warn">{reviewCount} unfinished question{reviewCount === 1 ? '' : 's'}: finish before publishing</span>}
        </p>
      )}

      {/* ===================== page tabs ===================== */}
      <div className="course-tabs mb-5 mt-5" role="tablist">
        {([
          ['questions', '📝 Questions', `${exam.questions.length}`],
          ['settings', '⚙️ Settings', MODE_LABEL[exam.mode]],
          ['details', '🗓 Details', ''],
        ] as const).map(([k, label, extra]) => (
          <button key={k} role="tab" aria-selected={pageTab === k} aria-current={pageTab === k ? 'page' : undefined} onClick={() => { setPageTab(k); setNotice(''); setError(''); }}
            className="course-tab">
            {label}{extra && <span className="course-tab-num">{extra}</span>}
          </button>
        ))}
      </div>

      {notice && <p className="mb-4 rounded-lg border border-green-600/50 bg-green-500/10 px-3 py-2 text-sm text-green-300" role="status">✓ {notice}</p>}
      {error && pageTab !== 'questions' && <p className="mb-4 text-sm text-red-400">{error}</p>}

      {/* ===================== QUESTIONS: list on the left, add / edit on the right ===================== */}
      {pageTab === 'questions' && (
        <div className={editable ? 'grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(380px,440px)]' : ''}>
          <section className={`min-w-0 ${dropOn ? 'drop-target' : ''}`}
            onDragOver={(e) => { if (editable && e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropOn(true); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOn(false); }}
            onDrop={(e) => {
              setDropOn(false);
              const raw = e.dataTransfer.getData(DRAG_TYPE);
              if (!editable || !raw) return;
              e.preventDefault();
              try { const d = JSON.parse(raw); copyQuestions(String(d.from), (d.ids ?? []).map(String)); } catch { /* not ours */ }
            }}>
            {dropOn && <div className="drop-hint">📥 Drop to add {pastSet ? `to Set ${pastSet}` : 'to this exam'}{pastSec ? ` · Section ${secName(pastSec)} only` : ''}</div>}
            <div className="q-toolbar mb-3">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-sm text-slate-300">
                  {(secFilter || setFilter) && <span className="text-slate-400">{[secFilter && `Section ${secName(secFilter)}`, setFilter && `Set ${setFilter}`].filter(Boolean).join(' · ')}: </span>}
                  <b className="text-slate-100">{shown.length}</b> question{shown.length === 1 ? '' : 's'} · <b className="text-slate-100">{shownTotal}</b> pts
                </span>
                <span className="flex flex-wrap gap-2 text-xs text-slate-400">
                  {ALL_TYPES.map((t) => {
                    const n = shown.filter((q) => q.type === t).length;
                    return n ? <span key={t} className="inline-flex items-center gap-1"><span className={`q-dot q-dot-${t}`} />{n} {TYPE_LABEL[t].toLowerCase()}</span> : null;
                  })}
                </span>
                {shown.length > 0 && (
                  <button type="button" className="text-xs text-blue-300 hover:underline"
                    onClick={() => setOpenQs(openQs.length ? [] : shown.map((q) => q.id))}>{openQs.length ? 'Fold all' : 'Unfold all'}</button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {secs.length > 1 && (
                  <div className="seg" role="group" aria-label="Show section">
                    <button type="button" aria-pressed={secFilter === ''} onClick={() => pickSection('')}>All sections</button>
                    {secs.map((x) => (
                      <button key={x.id} type="button" aria-pressed={secFilter === x.id} onClick={() => pickSection(x.id)}>
                        {x.name} <span className="opacity-60">({exam.questions.filter((q) => inSet(q, setFilter) && inSection(q, x.id)).length})</span>
                      </button>
                    ))}
                  </div>
                )}
                {labels.length > 1 && (
                  <div className="seg" role="group" aria-label="Show set">
                    <button type="button" aria-pressed={setFilter === ''} onClick={() => pickSet('')}>All sets</button>
                    {labels.map((l) => {
                      const n = exam.questions.filter((q) => inSet(q, l) && inSection(q, secFilter)).length;
                      return (
                        <button key={l} type="button" aria-pressed={setFilter === l} onClick={() => pickSet(l)} className={n === 0 ? 'text-red-400' : ''}>
                          Set {l} <span className="opacity-60">({n})</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
            {!editable && overview && <div className="mb-3">{overview}</div>}
            {editable && addTab === 'past' && fileNote && <p className="mb-3 rounded-lg border border-green-600/50 bg-green-500/10 px-3 py-2 text-sm text-green-300">{fileNote}</p>}
            {secFilter && (
              <p className="mb-3 rounded-lg border border-blue-500/40 bg-blue-500/5 px-3 py-2 text-sm text-blue-200">
                Section {secName(secFilter)}&apos;s paper. New questions go to Section {secName(secFilter)} only. <b>Edit</b> on a shared question makes
                Section {secName(secFilter)}&apos;s own version; the other sections keep the original.
              </p>
            )}

            {exam.questions.length === 0 ? (
              <div className="rounded-xl border border-dashed p-10 text-center text-sm text-slate-400">
                <p className="text-3xl">📝</p>
                <p className="mt-2 font-medium text-slate-200">No questions yet</p>
                <p>Write them one by one, import a Word / text file, or drag questions in from your past exams{editable ? ' (panel on the right)' : ''}.</p>
              </div>
            ) : (
              <ol className="space-y-2.5">
                {/* numbered by place in the list shown, so a paper reads 1, 2, 3… with no gaps */}
                {shown.map((q, i) => {
                  const open = openQs.includes(q.id) || editingId === q.id;
                  const right = q.options.map((o, j) => ({ o, j })).filter((x) => x.o.is_correct);
                  const summary = isChoice(q.type)
                    ? (right.length ? right.map((x) => `${String.fromCharCode(65 + x.j)}. ${x.o.option_text}`).join(' · ') : 'no right answer yet')
                    : q.type === 'fill_blank' ? (answersOf(q) || 'no accepted answer yet') : 'marked by you after the exam';
                  return (
                  <li key={q.id} className={`q-card ${q.needs_review ? 'q-card-draft' : ''} ${editingId === q.id ? 'q-card-editing' : ''}`} data-open={open}>
                    <div className="flex items-start gap-3">
                      <span className={`q-num q-num-${q.type}`}>{i + 1}</span>
                      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => toggleQ(q.id)} aria-expanded={open}>
                        <p className={`whitespace-pre-wrap font-medium text-slate-100 ${open ? '' : 'line-clamp-2'}`}>{q.question_text}</p>
                        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                          <span className={`q-type q-type-${q.type}`}>{TYPE_LABEL[q.type]}</span>
                          <span>{Number(q.points)} pt</span>
                          {labels.length > 1 && q.question_set && <span className="badge">Set {q.question_set} only</span>}
                          {secs.length > 1 && !!q.section_ids?.length && <span className="badge badge-info">Section {q.section_ids.map(secName).join(', ')} only</span>}
                          {Boolean(q.needs_review) && <span className="badge badge-warn">✎ unfinished</span>}
                          {!open && <span className={`min-w-0 truncate ${/^no /.test(summary) ? 'text-amber-300' : q.type === 'paragraph' ? 'text-slate-500' : 'text-green-300'}`}>{q.type === 'paragraph' ? '' : '✓ '}{summary}</span>}
                        </span>
                      </button>
                      <span className="flex shrink-0 items-center gap-1">
                        {editable && (
                          <>
                            <button onClick={() => editFromList(q)} className={`q-icon ${q.needs_review ? 'text-amber-300' : ''}`}
                              title={sharedBeyond(q, secFilter) ? `Make Section ${secName(secFilter)}'s own version (the other sections keep the original)` : q.needs_review ? 'Finish this question' : 'Edit'}
                              aria-label="Edit question">✎{sharedBeyond(q, secFilter) ? <span className="ml-0.5 text-[10px]">{secName(secFilter)}</span> : ''}</button>
                            <button onClick={() => setDelQ(q)} className="q-icon hover:text-red-300" aria-label="Delete question" title="Delete">🗑</button>
                          </>
                        )}
                        <button type="button" onClick={() => toggleQ(q.id)} className="q-icon q-chev" aria-label={open ? 'Fold' : 'Unfold'}>›</button>
                      </span>
                    </div>
                    <div className="fold" data-open={open}><div>
                      <div className="pl-10 pt-2.5">
                        {q.type === 'mcq_multi' && <p className="mb-1.5 text-xs font-medium text-green-300">Students see: “Select all correct answers”</p>}
                        {isChoice(q.type) && (
                          <ul className="grid gap-1 sm:grid-cols-2">
                            {q.options.map((o, j) => (
                              <li key={o.id} className={`rounded-lg border px-2.5 py-1 text-sm ${o.is_correct ? 'border-green-600/60 bg-green-500/10 text-green-300' : 'text-slate-300'}`}>
                                <b className="mr-1">{String.fromCharCode(65 + j)}.</b>{o.option_text}{Boolean(o.is_correct) && ' ✓'}
                              </li>
                            ))}
                          </ul>
                        )}
                        {q.type === 'fill_blank' && (
                          <p className="text-sm"><span className="text-slate-400">Accepted: </span>
                            {answersOf(q) ? <span className="text-green-300">{answersOf(q)}</span> : <span className="text-amber-300">none yet</span>}</p>
                        )}
                        {q.type === 'paragraph' && <p className="text-xs text-slate-500">A written answer: you mark it after the exam.</p>}
                        <p className="mt-2 flex flex-wrap gap-1 text-[11px] text-slate-500">
                          {labels.length > 1 && !q.question_set && <span>every set</span>}
                          {secs.length > 1 && !q.section_ids?.length && <span>· every section</span>}
                        </p>
                      </div>
                    </div></div>
                  </li>
                  );
                })}
              </ol>
            )}
            {!editable && (
              <p className="mt-4 rounded-lg border p-3 text-sm text-slate-400">
                {finished
                  ? <>This exam is <b>finished</b>: it is kept as a record, so nothing can be changed, unpublished or deleted. Its results are still available.</>
                  : <>This exam is published: its questions can&apos;t be changed (Unpublish to edit them).</>}
              </p>
            )}
          </section>

          {/* ---------- the add / edit panel: stays in view while the list scrolls ---------- */}
          {editable && (
            <div className="flex flex-col gap-3 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)]">
            {overview}
            <aside id="question-form" className={`overflow-hidden rounded-xl border lg:flex lg:min-h-0 lg:flex-1 lg:flex-col ${editingId || splitFrom ? 'border-blue-500' : ''}`}
              style={{ background: 'var(--surface)' }}>
              {editingId || splitFrom ? (
                <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
                  <h2 className="font-semibold">
                    {editingId
                      ? `✏️ Editing question ${shown.findIndex((q) => q.id === editingId) + 1 || ''}`
                      : `✏️ Section ${qSecs.map(secName).join(', ')}'s version of question ${shown.findIndex((q) => q.id === splitFrom) + 1 || ''}`}
                  </h2>
                  <span className="flex gap-1">
                    {splitFrom && (() => {
                      const orig = exam.questions.find((q) => q.id === splitFrom);
                      return orig ? <button type="button" onClick={() => startEditQuestion(orig)} className="btn px-2.5 py-1 text-xs" title="Change the shared question itself">Edit for every section</button> : null;
                    })()}
                    <button type="button" onClick={resetForm} className="btn px-2.5 py-1 text-xs">Cancel</button>
                  </span>
                </div>
              ) : (
                <div className="border-b p-3">
                  <div className="seg-tabs max-w-none" role="tablist" aria-label="How to add questions" style={{ '--at': ['one', 'import', 'past'].indexOf(addTab) } as React.CSSProperties}>
                    <span className="seg-tabs-pill" aria-hidden />
                    {([['one', '✍️', 'Write'], ['import', '📄', 'Import file'], ['past', '📚', 'Past exams']] as const).map(([k, icon, label]) => (
                      <button key={k} type="button" role="tab" aria-selected={addTab === k} onClick={() => setAddTab(k)} className="seg-tab">
                        <span aria-hidden>{icon}</span> {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-y-auto">
                {addTab === 'past' && !editingId && !splitFrom ? (
                  <PastQuestions examId={id} labels={labels} secs={secs} toSet={pastSet} setToSet={setPastSet} toSec={pastSec} setToSec={setPastSec}
                    busy={copying} onCopy={copyQuestions} />
                ) : addTab === 'one' || editingId || splitFrom ? (
                  <form onSubmit={addQuestion} className="space-y-3.5 p-4">
                    {splitFrom && (
                      <p className="rounded-lg border border-blue-500/40 bg-blue-500/5 p-2.5 text-xs text-blue-200">
                        Change this copy for the chosen section(s). The original stays for the other sections, in the same place on the paper.
                      </p>
                    )}
                    <div className="grid grid-cols-2 gap-1.5">
                      {ALL_TYPES.map((t) => (
                        <button key={t} type="button" aria-pressed={type === t} title={TYPE_HINT[t]}
                          onClick={() => {
                            if (t === 'mcq_multi' && type === 'mcq' && correct >= 0 && !corrects.length) setCorrects([correct]);
                            if (t === 'mcq' && type === 'mcq_multi' && corrects.length) setCorrect(corrects[0]);
                            setType(t);
                          }}
                          className={`rounded-lg border px-2.5 py-2 text-left transition ${type === t ? 'border-blue-500 bg-blue-500/10' : 'hover:border-slate-500'}`}>
                          <span className="block text-sm font-semibold text-slate-100">{TYPE_LABEL[t]}</span>
                          <span className="block text-[11px] leading-tight text-slate-400">{TYPE_HINT[t]}</span>
                        </button>
                      ))}
                    </div>

                    <label className="block"><span className="text-sm text-slate-400">Question</span>
                      <textarea className="auth-input min-h-24" value={text} onChange={(e) => setText(e.target.value)} required
                        placeholder={type === 'fill_blank' ? 'The capital of Thailand is ____.' : type === 'mcq' ? 'What is 5 × 3?' : type === 'mcq_multi' ? 'Which of these are prime numbers?' : 'Explain why the sky is blue.'} />
                    </label>

                    {isChoice(type) && (
                      <div className="space-y-1.5">
                        <span className="block text-xs text-slate-400">
                          {type === 'mcq' ? 'Click the circle of the ONE correct option' : 'Tick EVERY correct option (at least 2)'} · empty options are left out
                        </span>
                        {options.map((opt, i) => {
                          const right = type === 'mcq' ? correct === i : corrects.includes(i);
                          return (
                            <div key={i} className={`flex items-center gap-2 rounded-lg border py-0.5 pl-2.5 pr-1 ${right ? 'border-green-600/60 bg-green-500/5' : ''}`}>
                              {type === 'mcq'
                                ? <input type="radio" name="correct" checked={right} onChange={() => setCorrect(i)} aria-label={`Option ${String.fromCharCode(65 + i)} is correct`} />
                                : <input type="checkbox" checked={right} onChange={() => setCorrects(right ? corrects.filter((x) => x !== i) : [...corrects, i])} aria-label={`Option ${String.fromCharCode(65 + i)} is correct`} />}
                              <b className="w-3 text-sm text-slate-400">{String.fromCharCode(65 + i)}</b>
                              <input className="auth-input mt-0 border-transparent py-1.5" placeholder={`Option ${String.fromCharCode(65 + i)}`} value={opt}
                                onChange={(e) => setOptions(options.map((o, j) => (j === i ? e.target.value : o)))} />
                              {right && <span className="badge badge-ok shrink-0">✓</span>}
                              <button type="button" disabled={options.length <= 2} title={options.length <= 2 ? 'At least 2 options' : `Remove option ${String.fromCharCode(65 + i)}`}
                                onClick={() => {
                                  // remove the option and keep the right answer(s) pointing at the same options
                                  setOptions(options.filter((_, j) => j !== i));
                                  setCorrect(correct === i ? -1 : correct > i ? correct - 1 : correct);
                                  setCorrects(corrects.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)));
                                }}
                                className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-30"
                                aria-label={`Remove option ${String.fromCharCode(65 + i)}`}>✕</button>
                            </div>
                          );
                        })}
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" onClick={() => setOptions([...options, ''])} className="btn px-2.5 py-1 text-xs">+ Add option</button>
                          {type === 'mcq_multi' && <span className="text-xs text-slate-400">{corrects.length} correct ticked</span>}
                        </div>
                      </div>
                    )}

                    {type === 'fill_blank' && (
                      <label className="block"><span className="text-sm text-slate-400">Accepted answers (commas between; any counts as right)</span>
                        <input className="auth-input" placeholder="Bangkok, Krung Thep" value={accepted} onChange={(e) => setAccepted(e.target.value)} required />
                      </label>
                    )}
                    {type === 'paragraph' && <p className="rounded-lg border p-2.5 text-xs text-slate-400" style={{ background: 'var(--surface-2)' }}>Paragraph answers are marked by the teacher after the exam.</p>}

                    <div className="grid grid-cols-2 gap-2">
                      <label><span className="text-sm text-slate-400">Points</span>
                        <input className="auth-input" type="number" min={0.5} max={100} step="any" value={points} onChange={(e) => setPoints(e.target.value)} required />
                      </label>
                      {labels.length > 1 && (
                        <label><span className="text-sm text-slate-400">Set</span>
                          <select className="auth-input" value={qSet} onChange={(e) => setQSet(e.target.value)}>
                            <option value="">Every set</option>
                            {labels.map((l) => <option key={l} value={l}>Set {l} only</option>)}
                          </select>
                        </label>
                      )}
                    </div>
                    {secs.length > 1 && (
                      <fieldset>
                        <legend className="text-sm text-slate-400">Sections</legend>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          <label className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm ${qSecs.length === 0 ? 'border-blue-500 bg-blue-500/10' : ''}`}>
                            <input type="checkbox" checked={qSecs.length === 0} onChange={() => setQSecs([])} /> Every section
                          </label>
                          {secs.map((x) => {
                            const on = qSecs.includes(x.id);
                            return (
                              <label key={x.id} className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm ${on ? 'border-blue-500 bg-blue-500/10' : ''}`}>
                                <input type="checkbox" checked={on}
                                  onChange={() => {
                                    const next = on ? qSecs.filter((v) => v !== x.id) : [...qSecs, x.id];
                                    setQSecs(next.length === secs.length ? [] : next); // all ticked = every section
                                  }} />
                                {x.name}
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                    )}

                    {error && <p className="text-sm text-red-400">{error}</p>}
                    <div className="flex gap-2">
                      <button className="auth-button mt-0 flex-1" disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Add question'}</button>
                      <button type="button" disabled={saving} onClick={() => saveQuestion(true)} className="btn px-3"
                        title="Keep it unfinished (for example, no correct answer yet). It must be finished before publishing.">💾 Save as draft</button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-3.5 p-4">
                    {/* reuse: this exam's questions as a file, to import into another exam (the same format as below) */}
                    {exam.questions.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs" style={{ background: 'var(--surface-2)' }}>
                        <span className="text-slate-300">Reuse these questions in another exam: download them, then import the file there.</span>
                        <span className="flex flex-wrap gap-1.5">
                          {(labels.length > 1 ? ['', ...labels] : ['']).map((l) => (
                            <button key={l || 'all'} type="button" className="btn px-2.5 py-1 text-xs"
                              onClick={() => downloadSecure(`/api/teacher/exams/${id}/questions/export${l ? `?set=${l}` : ''}`,
                                `${exam.title.replace(/[^\w\- ]+/g, '').trim() || 'exam'}${l ? ` - Set ${l}` : ''} - questions.txt`)}>
                              ⬇ {l ? `Set ${l}` : labels.length > 1 ? 'All questions' : 'Download questions (.txt)'}
                            </button>
                          ))}
                        </span>
                      </div>
                    )}
                    {/* drop a Word or text file, or paste */}
                    <label onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => { e.preventDefault(); loadQuestionFile(e.dataTransfer.files?.[0]); }}
                      className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed p-5 text-center transition hover:border-blue-500/60">
                      <span className="text-2xl">📄</span>
                      <span className="text-sm font-semibold text-slate-100">Drop a .docx or .txt file, or click to choose</span>
                      <span className="text-xs text-slate-400">or paste the questions below</span>
                      <input type="file" accept=".docx,.txt,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="hidden" onChange={loadTextFile} />
                    </label>
                    {fileNote && <p className="text-sm text-green-400">{fileNote}</p>}

                    <details className="rounded-lg border p-3 text-sm" style={{ background: 'var(--surface-2)' }}>
                      <summary className="cursor-pointer font-medium text-slate-200">How to write the file (types are found automatically)</summary>
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-300">
                        <li>Number each question (1., 2), Q3: …), or leave a blank line between questions.</li>
                        <li><b>Multiple choice</b>: options on their own lines, A. B. C. … Mark the right one with <code>*</code> at the end, or a line <code>Answer: B</code>.</li>
                        <li><b>Multiple answers</b>: mark two or more options with <code>*</code>, or write <code>Answer: A, C</code>.</li>
                        <li><b>Fill in the blank</b>: no options, but a line <code>Answer: …</code> (several: <code>Answer: Bangkok, Krung Thep</code>).</li>
                        <li><b>Paragraph</b>: no options and no answer: the teacher marks it.</li>
                        <li>Points: <code>(2 marks)</code> or <code>[3 pts]</code> at the end of the question (default 1).</li>
                      </ul>
                      <pre className="mt-2 whitespace-pre-wrap rounded border p-2 text-xs text-slate-400">{`1. What is 5 x 3? (2 marks)
A. 8
B. 15*
C. 53
2. The capital of Thailand is ____.
Answer: Bangkok, Krung Thep
3. Explain why the sky is blue. (5 marks)`}</pre>
                    </details>

                    <textarea className="auth-input min-h-32 font-mono text-sm" placeholder="Paste your questions here…"
                      value={importText} onChange={(e) => setImportText(e.target.value)} aria-label="Questions to import" />

                    {preview.length > 0 && (
                      <div>
                        <p className="mb-2 flex flex-wrap items-center gap-1.5 text-sm">
                          <b className="mr-1">Found {preview.length}:</b>
                          {ALL_TYPES.map((t) => {
                            const n = preview.filter((q) => q.type === t).length;
                            return n ? <span key={t} className={`badge ${TYPE_BADGE[t]}`}>{n} {TYPE_LABEL[t].toLowerCase()}</span> : null;
                          })}
                          {preview.some((q) => q.needsReview) && <span className="badge badge-warn">⚠ {preview.filter((q) => q.needsReview).length} need an answer</span>}
                        </p>
                        <ol className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                          {preview.map((q, i) => (
                            <li key={i} className={`rounded-lg border p-2.5 text-sm ${q.needsReview ? 'border-amber-500/60' : ''}`} style={{ background: 'var(--surface-2)' }}>
                              <div className="mb-1 flex flex-wrap gap-1">
                                <span className="badge">{i + 1}</span>
                                <span className={`badge ${TYPE_BADGE[q.type]}`}>{TYPE_LABEL[q.type]}</span>
                                <span className="badge">{q.points} pt</span>
                                {q.needsReview && <span className="badge badge-warn">needs an answer</span>}
                              </div>
                              <p className="whitespace-pre-wrap text-slate-200">{q.questionText}</p>
                              {isChoice(q.type) && (
                                <ul className="mt-1 space-y-0.5 text-xs">
                                  {q.options.map((o, j) => <li key={j} className={o.isCorrect ? 'text-green-300' : 'text-slate-400'}>{String.fromCharCode(65 + j)}. {o.text}{o.isCorrect && ' ✓'}</li>)}
                                </ul>
                              )}
                              {q.type === 'fill_blank' && <p className="mt-1 text-xs text-green-300">Accepted: {q.acceptedAnswers.join(', ') || '—'}</p>}
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}

                    {(labels.length > 1 || secs.length > 1) && (
                      <div className="grid grid-cols-2 gap-2">
                        {labels.length > 1 && (
                          <select className="auth-input mt-0" value={importSet} onChange={(e) => setImportSet(e.target.value)} aria-label="Import into which set">
                            <option value="">Every set</option>
                            {labels.map((l) => <option key={l} value={l}>Set {l} only</option>)}
                          </select>
                        )}
                        {secs.length > 1 && (
                          <select className="auth-input mt-0" value={importSec} onChange={(e) => setImportSec(e.target.value)} aria-label="Import for which section">
                            <option value="">Every section</option>
                            {secs.map((x) => <option key={x.id} value={x.id}>Section {x.name} only</option>)}
                          </select>
                        )}
                      </div>
                    )}
                    {error && <p className="text-sm text-red-400">{error}</p>}
                    <div className="flex gap-2">
                      <button type="button" onClick={importQuestions} disabled={importing || preview.length === 0} className="auth-button mt-0 flex-1">
                        {importing ? 'Importing…' : `Import ${preview.length} question(s)`}
                      </button>
                      {importText && <button type="button" onClick={() => { setImportText(''); setFileNote(null); }} className="btn">Clear</button>}
                    </div>
                  </div>
                )}
              </div>
            </aside>
            </div>
          )}
        </div>
      )}

      {/* ===================== SETTINGS: a side menu, one part at a time ===================== */}
      {pageTab === 'settings' && (editable ? (
        <section className="overflow-hidden rounded-xl border" style={{ background: 'var(--surface)' }}>
          <div className="grid md:grid-cols-[220px_minmax(0,1fr)]">
            <nav className="flex gap-1 overflow-x-auto border-b p-2 md:flex-col md:border-b-0 md:border-r" aria-label="Settings parts">
              {groups.map((g) => (
                <button key={g} type="button" onClick={() => setSettingsPart(g)} aria-current={settingsPart === g}
                  className={`flex shrink-0 items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm transition ${settingsPart === g ? 'bg-blue-500/15 font-semibold text-slate-100' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'}`}>
                  {g}
                  {g !== 'General' && <span className={`badge ${onIn(g) ? 'badge-info' : ''}`}>{onIn(g)} on</span>}
                </button>
              ))}
            </nav>

            <div className="p-5 md:max-h-[60vh] md:overflow-y-auto">
              {settingsPart === 'General' ? (
                <div className="space-y-5">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label><span className="text-sm text-slate-400">Course</span>
                      <select className="auth-input" value={sCourse} onChange={(e) => setSCourse(e.target.value)}>
                        <option value="">Choose a course…</option>
                        {courses.map((c) => <option key={c.id} value={c.id}>{c.code} – {c.name} ({c.semester})</option>)}
                      </select>
                    </label>
                    <label><span className="text-sm text-slate-400">Exam type</span>
                      <select className="auth-input" value={sMode} onChange={(e) => changeMode(e.target.value as ExamMode)}>
                        {PICKABLE_MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
                      </select>
                    </label>
                    <label><span className="text-sm text-slate-400">Number of sets</span>
                      <select className="auth-input" value={sCount} onChange={(e) => setSCount(Number(e.target.value))}>
                        {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} ({setLabels(n).join(', ')})</option>)}
                      </select>
                    </label>
                  </div>

                  {exam.termSections.length > 0 && sCourse === exam.course?.id && (
                    <fieldset>
                      <legend className="text-sm text-slate-400">Who sits it</legend>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <label className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm ${sSections.length === 0 ? 'border-blue-500 bg-blue-500/10' : ''}`}>
                          <input type="checkbox" checked={sSections.length === 0} onChange={() => setSSections([])} /> All sections
                        </label>
                        {exam.termSections.map((x) => {
                          const on = sSections.includes(x.id);
                          return (
                            <label key={x.id} className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm ${on ? 'border-blue-500 bg-blue-500/10' : ''}`}>
                              <input type="checkbox" checked={on} onChange={() => setSSections(on ? sSections.filter((y) => y !== x.id) : [...sSections, x.id])} />
                              Section {x.name}
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  )}

                  <div className="grid gap-2 sm:grid-cols-2">
                    {([
                      ['Shuffle question order', 'Each student gets the questions in a different order', sShuffleQ, setSShuffleQ],
                      ['Shuffle options', 'Multiple-choice options in a different order', sShuffleO, setSShuffleO],
                    ] as const).map(([t, d, v, set]) => (
                      <label key={t} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${v ? 'border-blue-500/60 bg-blue-500/5' : ''}`}>
                        <input type="checkbox" className="mt-1" checked={v} onChange={(e) => set(e.target.checked)} />
                        <span><b className="block text-sm text-slate-100">{t}</b><span className="text-xs text-slate-400">{d}</span></span>
                      </label>
                    ))}
                  </div>

                  {sMode === 'light' ? (
                    <p className="rounded-lg border p-3 text-sm text-slate-400" style={{ background: 'var(--surface-2)' }}>
                      🔕 <b className="text-slate-200">Light test is quiet:</b> students are never shown warnings or a warning count, there is no warning
                      rejoin limit, and screenshots, system keys or blocked copy / paste are only warnings. Everything is still recorded for you.
                    </p>
                  ) : (
                    <p className="rounded-lg border p-3 text-sm text-slate-400" style={{ background: 'var(--surface-2)' }}>
                      🔴 <b className="text-slate-200">Serious</b>: leaving the tab or fullscreen, screenshots, system keys, blocked copy / paste, printing.
                      🟡 <b className="text-slate-200">Warnings</b> (never serious): trying to select text, short focus loss, allowed copies and pastes.
                    </p>
                  )}
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {RULE_GROUPS.find((g) => g.title === settingsPart)?.rules.map((r) => {
                    const offNote = modeOffNote(sMode, r.key); // this exam type can't use it
                    return (
                      <label key={r.key} title={offNote ? `Not available: ${offNote}` : undefined}
                        className={`flex items-start gap-3 rounded-lg border p-3 text-sm ${offNote ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'} ${!offNote && sRules[r.key] ? 'border-blue-500/60 bg-blue-500/5 text-slate-100' : 'text-slate-300'}`}>
                        <input type="checkbox" className="mt-0.5" disabled={!!offNote} checked={!offNote && sRules[r.key]}
                          onChange={(e) => setSRules({ ...sRules, [r.key]: e.target.checked })} />
                        <span>{r.label}{offNote && <span className="ml-1 text-xs text-slate-500">({offNote})</span>}
                          {r.note && !offNote && <span className="rule-note">💡 {r.note}</span>}</span>
                      </label>
                    );
                  })}
                  {/* open book: the files students can open inside the exam */}
                  {settingsPart === 'Materials' && sRules.allowFiles && !modeOffNote(sMode, 'allowFiles') && <OpenBookFiles examId={id} canEdit={exam.status !== 'closed'} />}
                  {/* late hand-in: how long after the time is up; then the exam closes by itself and open papers are handed in */}
                  {RULE_GROUPS.find((g) => g.title === settingsPart)?.rules.some((r) => r.key === 'allowLateSubmit') && sRules.allowLateSubmit && !modeOffNote(sMode, 'allowLateSubmit') && (
                    <div className="rounded-lg border border-blue-500/40 p-3 text-sm sm:col-span-2" style={{ background: 'rgb(59 130 246 / 0.05)' }}>
                      <span className="block text-slate-200">Late hand-in period (after the time is up)</span>
                      <DurationInput label="Late hand-in period" minutes={sRules.lateSubmitMinutes} max={10080}
                        onChange={(m) => setSRules({ ...sRules, lateSubmitMinutes: m })} />
                      <span className="mt-1 block text-xs text-slate-400">
                        Students can still hand in for {durationText(sRules.lateSubmitMinutes)} (marked late), up to 7 days. Then the exam closes by itself and every paper still open is handed in. You can also close it earlier from Results.
                      </span>
                    </div>
                  )}
                  {settingsPart === 'Exam flow' && (
                    <div className="grid gap-3 rounded-lg border p-3 text-sm sm:col-span-2 sm:grid-cols-3">
                      <label><span className="text-slate-400">Students see their score</span>
                        <select className="auth-input" value={sRules.showScore} onChange={(e) => setSRules({ ...sRules, showScore: e.target.value as ShowScore })}>
                          {(Object.keys(SHOW_SCORE_LABEL) as ShowScore[]).map((k) => <option key={k} value={k}>{SHOW_SCORE_LABEL[k]}</option>)}
                        </select>
                      </label>
                      <label><span className="text-slate-400">No submitting in the first … minutes</span>
                        <input type="number" min={0} max={600} className="auth-input" value={sRules.minMinutesBeforeSubmit}
                          onChange={(e) => setSRules({ ...sRules, minMinutesBeforeSubmit: Math.max(0, Math.min(600, Math.round(Number(e.target.value) || 0))) })} />
                        <span className="text-xs text-slate-500">0 = any time</span>
                      </label>
                      <label><span className="text-slate-400">Exam code works for … minutes after the start</span>
                        <input type="number" min={1} max={60} className="auth-input" value={sRules.codeMinutes}
                          onChange={(e) => setSRules({ ...sRules, codeMinutes: Math.max(1, Math.min(60, Math.round(Number(e.target.value) || 10))) })} />
                        <span className="text-xs text-slate-500">later students need late entry</span>
                      </label>
                    </div>
                  )}
                  {settingsPart === 'Exam flow' && (
                    <div className="rounded-lg border p-3 text-sm sm:col-span-2">
                      <p className="font-semibold text-slate-100">What counts as cheating (students read this before they start)</p>
                      <p className="mt-1 text-xs text-slate-400">From this exam&apos;s switches, students are told:</p>
                      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-slate-300">
                        {cheatingList(sRules as unknown as Record<string, unknown>).map((t) => <li key={t}>{t}</li>)}
                      </ul>
                      <label className="mt-3 block"><span className="text-slate-400">Your note to students (optional)</span>
                        <textarea className="auth-input min-h-20" maxLength={1000} value={sRules.cheatingNote ?? ''}
                          placeholder="e.g. Notes, books and websites are not allowed. Talking to anyone during the exam counts as cheating."
                          onChange={(e) => setSRules({ ...sRules, cheatingNote: e.target.value })} />
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3" style={{ background: 'var(--surface-2)' }}>
            <span className="text-xs text-slate-400">Changes in every part are saved together.</span>
            <span className="flex items-center gap-3">
              {saveState === 'saved' && <span className="save-ok" role="status">✓ Saved</span>}
              {saveState === 'failed' && <span className="text-sm font-semibold text-red-400" role="alert">✕ Not saved</span>}
              <button type="button" onClick={saveSettings} disabled={saveState === 'saving'} className="auth-button mt-0 w-auto px-6">
                {saveState === 'saving' ? 'Saving…' : 'Save settings'}</button>
            </span>
          </div>
          {saveState === 'saved' && <div className="save-toast" role="status">✓ Settings saved</div>}
        </section>
      ) : (
        <section className="card text-sm">
          <p className="mb-2">
            {exam.course ? `${exam.course.code} – ${exam.course.name}` : 'No course'} · {MODE_LABEL[exam.mode]} · {labels.length} set(s) ·
            questions {exam.shuffle_questions ? 'shuffled' : 'fixed'} · options {exam.shuffle_options ? 'shuffled' : 'fixed'}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {RULE_GROUPS.map((g) => (
              <div key={g.title} className="rounded-lg border p-3">
                <p className="mb-1 font-semibold">{g.title}</p>
                <p className="text-slate-400">{g.rules.filter((r) => exam.rules[r.key]).map((r) => r.label).join(' · ') || 'nothing on'}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-slate-400">
            Score shown: {SHOW_SCORE_LABEL[exam.rules.showScore] ?? '—'} · exam code works {exam.rules.codeMinutes} min
            {exam.rules.minMinutesBeforeSubmit > 0 ? ` · no submitting in the first ${exam.rules.minMinutesBeforeSubmit} min` : ''}
            {exam.rules.allowLateSubmit ? ` · late hand-in for ${durationText(exam.rules.lateSubmitMinutes)}, then it closes` : ''}
          </p>
          <p className="mt-3 text-slate-500">Settings can only be changed while the exam is a draft.</p>
        </section>
      ))}

      {/* ===================== DETAILS & NOTES ===================== */}
      {pageTab === 'details' && (
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <form onSubmit={saveDetails} className="card grid gap-3 sm:grid-cols-2">
            <h2 className="font-semibold sm:col-span-2">Title and time</h2>
            <label className="sm:col-span-2"><span className="text-sm text-slate-400">Title</span>
              <input className="auth-input" value={eTitle} onChange={(e) => setETitle(e.target.value)} required maxLength={255} disabled={!canEditDetails} />
            </label>
            <label><span className="text-sm text-slate-400">Duration (minutes)</span>
              <input className="auth-input" type="number" min={1} max={600} value={eDuration} onChange={(e) => { setEEnd(followEnd({ start: eStart, duration: eDuration, end: eEnd }, { start: eStart, duration: e.target.value })); setEDuration(e.target.value); }} required disabled={!canEditDetails} />
            </label>
            <div />
            <label><span className="text-sm text-slate-400">Opens</span>
              <input className="auth-input" type="datetime-local" value={eStart} onChange={(e) => { setEEnd(followEnd({ start: eStart, duration: eDuration, end: eEnd }, { start: e.target.value, duration: eDuration })); setEStart(e.target.value); }} disabled={!canEditDetails} />
            </label>
            <label><span className="text-sm text-slate-400">Closes <span className="text-slate-500">(opens + duration, or later for a time window)</span></span>
              <input className="auth-input" type="datetime-local" value={eEnd} min={eStart || undefined} onChange={(e) => setEEnd(e.target.value)} disabled={!canEditDetails} />
            </label>
            <label className="sm:col-span-2"><span className="text-sm text-slate-400">Message to students (shown on the ready page before they start)</span>
              <textarea className="auth-input min-h-24" maxLength={2000} value={eDesc} onChange={(e) => setEDesc(e.target.value)} disabled={!canEditDetails}
                placeholder="For example: Chapters 1–4. Calculators are not allowed. Write your working on the scratch paper." />
            </label>
            {canEditDetails
              ? <button className="auth-button sm:col-span-2">Save details</button>
              : <p className="text-sm text-slate-500 sm:col-span-2">The exam has started, so its details are locked.</p>}
          </form>

          <div className="space-y-5">
            {finished ? (
              <p className="rounded-xl border p-5 text-sm text-slate-400">This exam is finished and kept as a record, so it can&apos;t be deleted.</p>
            ) : (
              <section className="rounded-xl border border-red-500/40 p-5">
                <h2 className="font-semibold text-red-300">Danger zone</h2>
                <p className="mt-1 text-sm text-slate-400">Deletes the exam and all its questions. This cannot be undone.</p>
                <button onClick={deleteExam} className="btn btn-danger mt-3">Delete exam</button>
              </section>
            )}
          </div>
        </div>
      )}
      {delQ && (() => {
        const n = shown.findIndex((q) => q.id === delQ.id) + 1;
        const fromSet = setFilter && !delQ.question_set && labels.length > 1;
        const inOtherSecs = (delQ.section_ids?.length ? delQ.section_ids : secs.map((x) => x.id)).filter((x) => x !== secFilter).length > 0;
        const fromSection = secFilter && secs.length > 1 && inOtherSecs;
        const where = [delQ.question_set ? `Set ${delQ.question_set} only` : labels.length > 1 ? 'every set' : '',
          secs.length > 1 ? (delQ.section_ids?.length ? `Section ${delQ.section_ids.map(secName).join(', ')} only` : 'every section') : '']
          .filter(Boolean).join(' · ');
        return (
          <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="del-title"
            onClick={(e) => { if (e.target === e.currentTarget && !deleting) setDelQ(null); }}>
            <div className="w-full max-w-md rounded-xl border p-5 shadow-2xl" style={{ background: 'var(--surface)' }}>
              <h2 id="del-title" className="text-lg font-semibold">Delete question{n ? ` ${n}` : ''}?</h2>
              <p className="mt-2 line-clamp-3 text-sm text-slate-300">{delQ.question_text}</p>
              {where && <p className="mt-2 text-xs text-slate-400">It is in: {where}</p>}
              <div className="mt-4 space-y-2">
                {fromSet && (
                  <button disabled={deleting} onClick={() => removeQuestion(delQ, 'set')} className="btn w-full flex-col items-start gap-0 py-2 text-left">
                    <b>Remove from Set {setFilter} only</b>
                    <span className="block text-xs text-slate-400">The other set{labels.length > 2 ? 's' : ''} keep{labels.length > 2 ? '' : 's'} it</span>
                  </button>
                )}
                {fromSection && (
                  <button disabled={deleting} onClick={() => removeQuestion(delQ, 'section')} className="btn w-full flex-col items-start gap-0 py-2 text-left">
                    <b>Remove from Section {secName(secFilter)} only</b>
                    <span className="block text-xs text-slate-400">The other sections keep it</span>
                  </button>
                )}
                <button disabled={deleting} onClick={() => removeQuestion(delQ, 'all')} className="btn btn-danger w-full flex-col items-start gap-0 py-2 text-left">
                  <b>{fromSet || fromSection ? 'Delete from everywhere' : 'Delete'}</b>
                  <span className="block text-xs opacity-80">{fromSet || fromSection ? 'Every set and every section lose it' : 'This cannot be undone'}</span>
                </button>
                <button disabled={deleting} onClick={() => setDelQ(null)} className="btn w-full">{deleting ? 'Working…' : 'Cancel'}</button>
              </div>
            </div>
          </div>
        );
      })()}
      {askProctors && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="proctor-title">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border p-5 shadow-2xl" style={{ background: 'var(--surface)' }}>
            <p className="text-sm text-green-300">✓ {askProctors}</p>
            <h2 id="proctor-title" className="mt-2 text-lg font-semibold">Add proctor links? <span className="font-normal text-slate-400">(optional)</span></h2>
            <p className="mb-3 text-sm text-slate-400">
              Helpers in the exam room open the link on a phone, no account needed. From the waiting room (30 minutes before)
              they see who is waiting, then read out the exam code, let late students in, approve rejoins and give reconnect
              codes. Make one for all sections, some, or one per section. You can also do this later on the exam&apos;s live page.
            </p>
            <ProctorLinks examId={id} bare />
            <div className="mt-4 flex justify-end gap-2">
              <button className="btn" onClick={() => setAskProctors(null)}>Skip</button>
              <button className="auth-button mt-0 w-auto px-5" onClick={() => setAskProctors(null)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

// ---- questions from my past exams: pick an exam, then drag questions onto the paper (or tick them and add) ----
const DRAG_TYPE = 'application/x-wasabi-questions';
type PastExam = { id: string; title: string; status: string; start_time: string | null; course_code: string | null; is_practice: number };
function PastQuestions({ examId, labels, secs, toSet, setToSet, toSec, setToSec, busy, onCopy }: {
  examId: string; labels: string[]; secs: { id: string; name: string }[];
  toSet: string; setToSet: (v: string) => void; toSec: string; setToSec: (v: string) => void;
  busy: boolean; onCopy: (fromExamId: string, ids: string[]) => void;
}) {
  const [exams, setExams] = useState<PastExam[] | null>(null);
  const [q, setQ] = useState('');
  const [from, setFrom] = useState<PastExam | null>(null);
  const [qs, setQs] = useState<Question[] | null>(null);
  const [sets, setSets] = useState(1);
  const [onlySet, setOnlySet] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [err, setErr] = useState('');

  useEffect(() => {
    fetch('/api/teacher/exams', { cache: 'no-store' }).then((r) => r.json()).then((d) => {
      setExams((Array.isArray(d) ? d : []).filter((x: PastExam) => x.id !== examId && !Number(x.is_practice)));
    }).catch(() => setExams([]));
  }, [examId]);
  const openExam = useCallback(async (x: PastExam) => {
    setFrom(x); setQs(null); setPicked([]); setOnlySet(''); setErr('');
    const r = await fetch(`/api/teacher/exams/${x.id}`, { cache: 'no-store' }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) { setErr(d.error ?? 'Could not open that exam'); setQs([]); return; }
    setQs(d.questions ?? []); setSets(Number(d.set_count ?? 1));
  }, []);

  const targets = (labels.length > 1 || secs.length > 1) && (
    <div className="grid grid-cols-2 gap-2">
      {labels.length > 1 && (
        <select className="auth-input mt-0" value={toSet} onChange={(e) => setToSet(e.target.value)} aria-label="Add into which set">
          <option value="">Into every set</option>
          {labels.map((l) => <option key={l} value={l}>Into Set {l} only</option>)}
        </select>
      )}
      {secs.length > 1 && (
        <select className="auth-input mt-0" value={toSec} onChange={(e) => setToSec(e.target.value)} aria-label="Add for which section">
          <option value="">For every section</option>
          {secs.map((x) => <option key={x.id} value={x.id}>For Section {x.name} only</option>)}
        </select>
      )}
    </div>
  );

  // step 1: which exam
  if (!from) {
    const shown = (exams ?? []).filter((x) => `${x.title} ${x.course_code ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
      .sort((a, b) => (b.start_time ?? '').localeCompare(a.start_time ?? ''));
    return (
      <div className="space-y-3 p-4">
        <label className="search-field">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input placeholder="Search your exams (title or course)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search exams" />
        </label>
        {exams === null ? <p className="text-sm text-slate-400">Loading…</p> : shown.length === 0 ? (
          <p className="text-sm text-slate-400">{exams.length ? 'No exam matches.' : 'No other exams yet.'}</p>
        ) : (
          <ul className="space-y-1.5">
            {shown.map((x) => (
              <li key={x.id}>
                <button type="button" onClick={() => openExam(x)} className="past-exam-pick">
                  <span className="min-w-0 flex-1 text-left">
                    <b className="block truncate text-sm text-slate-100">{x.title}</b>
                    <span className="block text-xs text-slate-400">{x.course_code ?? '—'} · {x.start_time ? new Date(x.start_time).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : 'no date'}{x.status === 'draft' ? ' · draft' : ''}</span>
                  </span>
                  <span className="text-blue-300">›</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  // step 2: its questions — drag them onto the paper, or tick and add
  const setNames = setLabels(sets);
  const list = (qs ?? []).filter((x) => !onlySet || !x.question_set || x.question_set === onlySet);
  const drag = (e: React.DragEvent, ids: string[]) => {
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ from: from.id, ids }));
    e.dataTransfer.effectAllowed = 'copy';
  };
  return (
    <div className="space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={() => setFrom(null)} className="text-sm text-slate-400 hover:text-slate-200">← All exams</button>
        <span className="truncate text-xs text-slate-400">{from.course_code} · {from.title}</span>
      </div>
      {targets}
      <p className="text-xs text-slate-400">Drag a question onto your paper on the left, or tick some and press Add. They are copied: “{from.title}” does not change.</p>
      {setNames.length > 1 && (
        <div className="seg" role="group" aria-label="Show set">
          <button type="button" aria-pressed={!onlySet} onClick={() => setOnlySet('')}>All sets</button>
          {setNames.map((l) => <button key={l} type="button" aria-pressed={onlySet === l} onClick={() => setOnlySet(l)}>Set {l}</button>)}
        </div>
      )}
      {err && <p className="text-sm text-red-400">{err}</p>}
      {qs === null ? <p className="text-sm text-slate-400">Loading questions…</p> : list.length === 0 ? <p className="text-sm text-slate-400">No questions here.</p> : (
        <>
          <div className="flex items-center justify-between gap-2 text-xs">
            <label className="flex items-center gap-2 text-slate-300">
              <input type="checkbox" checked={list.every((x) => picked.includes(x.id))} onChange={(e) => setPicked(e.target.checked ? list.map((x) => x.id) : [])} />
              Tick all ({list.length})
            </label>
            {picked.length > 1 && (
              <span draggable onDragStart={(e) => drag(e, picked)} className="drag-chip" title="Drag all ticked questions at once">⠿ Drag {picked.length} ticked</span>
            )}
          </div>
          <ul className="space-y-1.5">
            {list.map((x, i) => (
              <li key={x.id} draggable onDragStart={(e) => drag(e, picked.includes(x.id) && picked.length > 1 ? picked : [x.id])}
                className={`past-q ${picked.includes(x.id) ? 'past-q-on' : ''}`} title="Drag onto your paper">
                <span className="past-q-grip" aria-hidden>⠿</span>
                <input type="checkbox" className="mt-0.5" checked={picked.includes(x.id)} aria-label={`Tick question ${i + 1}`}
                  onChange={(e) => setPicked(e.target.checked ? [...picked, x.id] : picked.filter((y) => y !== x.id))} />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-sm text-slate-100">{i + 1}. {x.question_text}</span>
                  <span className="mt-0.5 flex flex-wrap gap-1 text-[11px]">
                    <span className={`badge ${TYPE_BADGE[x.type]}`}>{TYPE_LABEL[x.type]}</span>
                    <span className="badge">{Number(x.points)} pt</span>
                    {x.question_set && <span className="badge">Set {x.question_set}</span>}
                    {Boolean(x.needs_review) && <span className="badge badge-warn">unfinished</span>}
                  </span>
                </span>
                <button type="button" onClick={() => onCopy(from.id, [x.id])} disabled={busy} className="btn px-2 py-0.5 text-xs" title="Add this one">+</button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => { onCopy(from.id, picked); setPicked([]); }} disabled={busy || picked.length === 0} className="auth-button w-full">
            {busy ? 'Adding…' : picked.length ? `Add ${picked.length} ticked question${picked.length === 1 ? '' : 's'}` : 'Tick questions to add them'}
          </button>
        </>
      )}
    </div>
  );
}
