import Link from 'next/link';

// The start page: what WASABI is, and one way in for each kind of user.
// Student / teacher open sign-up with that role chosen. Organizations go to the enquiry form (/contact):
// schools are checked and set up by the WASABI team, not by self sign-up.

const FEATURES = [
  {
    title: 'Online exams, graded for you',
    text: 'Teachers create courses and exams; students join with a course code and take them in the browser. Answers are marked automatically.',
  },
  {
    title: 'AI proctoring',
    text: 'The camera and microphone watch for a missing or extra face and for talking, and leaving fullscreen pauses the exam until the teacher allows it to continue.',
  },
  {
    title: 'Live monitoring and evidence',
    text: 'Teachers follow every student live during the exam and afterwards review a clear report with time-stamped events and snapshots.',
  },
];

const JOIN = [
  {
    href: '/signup?role=student',
    role: 'student',
    label: 'Join as Student',
    text: 'Join your courses and take exams.',
    primary: true,
  },
  {
    href: '/signup?role=teacher',
    role: 'teacher',
    label: 'Join as Teacher',
    text: 'Verify once, start free with light tests, and upgrade to Pro for full AI proctoring.',
    primary: false,
  },
  {
    href: '/contact',
    role: 'organization',
    label: 'Join as an Organization',
    text: 'Your whole school on one plan (1, 2 or 3 years). Contact our team and we set it up with you.',
    primary: false,
  },
];

export default function Home() {
  return (
    <main className="min-h-screen bg-gray-950 text-gray-100">
      <div className="mx-auto flex max-w-5xl flex-col items-center px-4 py-16 sm:py-24">
        {/* name + one-line summary */}
        <h1 className="text-5xl font-extrabold tracking-tight text-blue-500 sm:text-6xl">WASABI</h1>
        <p className="mt-3 text-lg text-gray-300 sm:text-xl">AI-proctored online exams</p>
        <p className="mt-4 max-w-2xl text-center text-gray-400">
          A complete exam system for schools and training centres: build exams, let students take them securely from
          anywhere, and get fair, evidence-backed results without watching every screen yourself.
        </p>

        {/* what it does */}
        <ul className="mt-12 grid w-full gap-4 sm:grid-cols-3">
          {FEATURES.map((f) => (
            <li key={f.title} className="rounded-xl border border-gray-800 bg-gray-900 p-5">
              <h2 className="font-semibold text-white">{f.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-gray-400">{f.text}</p>
            </li>
          ))}
        </ul>

        {/* the three ways in */}
        <h2 className="mt-14 text-xl font-semibold text-white">Get started</h2>
        <div className="mt-5 grid w-full gap-4 sm:grid-cols-3">
          {JOIN.map((j) => (
            <Link
              key={j.role}
              href={j.href}
              className={`group flex flex-col rounded-xl border p-5 transition focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                j.primary
                  ? 'border-blue-600 bg-blue-600 hover:bg-blue-700'
                  : 'border-gray-700 bg-gray-900 hover:border-blue-500'
              }`}
            >
              <span className="text-lg font-semibold text-white">
                {j.label} <span aria-hidden className="inline-block transition group-hover:translate-x-1">→</span>
              </span>
              <span className={`mt-1 text-sm ${j.primary ? 'text-blue-100' : 'text-gray-400'}`}>{j.text}</span>
            </Link>
          ))}
        </div>

        <p className="mt-8 text-sm text-gray-400">
          Already have an account?{' '}
          <Link href="/login" className="auth-link">Log in</Link>
        </p>
      </div>
    </main>
  );
}
