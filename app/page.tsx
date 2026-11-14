import Link from 'next/link';

export default function Home() {
  return (
    <main className="auth-page">
      <div className="auth-card text-center">
        <h1 className="auth-title">WASABI</h1>
        <p className="mb-6 text-sm opacity-70">AI-proctored online exams</p>
        <div className="flex flex-col gap-3">
          <Link href="/login" className="auth-button">Log in</Link>
          <Link href="/signup" className="auth-link">Create an account</Link>
        </div>
      </div>
    </main>
  );
}