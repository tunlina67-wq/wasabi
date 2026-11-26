import Link from 'next/link';
import ParticleIntro from '@/components/ParticleIntro';

// The start page: an opening animation, what WASABI is, and one way in for each kind of user.
// Student / teacher open sign-up with that role chosen.

const FEATURES = [
  {
    icon: '📝',
    title: 'Online exams, graded for you',
    text: 'Teachers create courses and exams; students join with a course code and take them in the browser. Answers are marked automatically.',
  },
  {
    icon: '🛡️',
    title: 'Secure, fair proctoring',
    text: 'Camera, microphone and browser checks flag a missing or extra face, talking and tab switching. Leaving fullscreen pauses the exam until the teacher lets it continue.',
  },
  {
    icon: '📡',
    title: 'Live monitoring and evidence',
    text: 'Teachers follow every student live and decide every warning. Afterwards they review a clear report with time-stamped events and snapshots.',
  },
];

// one way in per kind of user: the same card, each in its own colour (globals.css .join-card)
const JOIN = [
  { href: '/signup?role=student', role: 'student', icon: '🎓', label: 'Join as Student', text: 'Join your courses and take your exams from anywhere.', h: 217 },
  { href: '/signup?role=teacher', role: 'teacher', icon: '🧑‍🏫', label: 'Join as Teacher', text: 'Create courses and exams, watch them live and review the evidence.', h: 271 },
];

export default function Home() {
  return (
    <main className="min-h-screen bg-gray-950 text-gray-100">
      {/* the opening: the laptop picture made of particles, blowing away (components/ParticleIntro.tsx) */}
      <ParticleIntro />
      <div id="start" className="mx-auto flex max-w-5xl scroll-mt-4 flex-col items-center px-4 py-16 sm:py-24">
        {/* name + one-line summary */}
        <h2 className="text-5xl font-extrabold tracking-tight text-blue-500 sm:text-6xl">WASABI</h2>
        <p className="mt-3 text-lg text-gray-300 sm:text-xl">Web Assessment with Secure Anti-cheating Browser Integrity</p>
        <p className="mt-4 max-w-2xl text-center text-gray-400">
          A complete exam system for teachers and their classes: build exams, let students take them securely from
          anywhere, and get fair, evidence-backed results without watching every screen yourself.
        </p>

        {/* what it does */}
        <ul className="mt-12 grid w-full gap-4 sm:grid-cols-3">
          {FEATURES.map((f) => (
            <li key={f.title} className="home-feature">
              <span className="home-feature-icon" aria-hidden>{f.icon}</span>
              <h2 className="home-feature-title">{f.title}</h2>
              <p className="home-feature-text">{f.text}</p>
            </li>
          ))}
        </ul>

        {/* the ways in */}
        <h2 className="mt-14 text-xl font-semibold text-white">Get started</h2>
        <div className="mt-5 grid w-full max-w-2xl gap-4 sm:grid-cols-2">
          {JOIN.map((j) => (
            <Link key={j.role} href={j.href} className="join-card" style={{ '--h': j.h } as React.CSSProperties}>
              <span className="join-card-icon" aria-hidden>{j.icon}</span>
              <span className="join-card-label">{j.label} <span aria-hidden className="join-card-go">→</span></span>
              <span className="join-card-text">{j.text}</span>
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
