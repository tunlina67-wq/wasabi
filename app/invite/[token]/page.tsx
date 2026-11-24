'use client';
// app/invite/[token]/page.tsx   — NEW file   (public)
// A school admin invited by the WASABI team sets their password here, then logs in normally.
import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import PasswordInput from '@/components/PasswordInput';

export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const [info, setInfo] = useState<{ name: string; email: string; school: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    fetch(`/api/invite?token=${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (r.ok) setInfo(d); else setError(d.error ?? 'This link is not valid');
      })
      .catch(() => setError('Could not reach the server'));
  }, [token]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pw !== pw2) { setError('The two passwords are not the same'); return; }
    setBusy(true);
    setError(null);
    const r = await fetch('/api/invite', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password: pw }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) setDone(true); else setError(d.error ?? 'Could not save');
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <h1 className="auth-title">Set your password</h1>
        {done ? (
          <>
            <p className="text-sm text-gray-300">Your password is set. Log in with {info?.email}; we will email you a code each time.</p>
            <Link href="/login" className="auth-button mt-4 block text-center">Go to login</Link>
          </>
        ) : info ? (
          <form onSubmit={submit} className="space-y-4">
            <p className="text-sm text-gray-300">
              Hi {info.name}. {info.school ? <>You are the admin of <b>{info.school}</b>. </> : null}Choose a password for {info.email}.
            </p>
            <PasswordInput className="auth-input" placeholder="New password (8+ characters)" value={pw}
              onChange={(e) => setPw(e.target.value)} required minLength={8} maxLength={72} autoComplete="new-password" />
            <PasswordInput className="auth-input" placeholder="Same password again" value={pw2}
              onChange={(e) => setPw2(e.target.value)} required minLength={8} maxLength={72} autoComplete="new-password" />
            {error && <p className="text-sm text-red-500">{error}</p>}
            <button disabled={busy} className="auth-button">{busy ? 'Saving…' : 'Set password'}</button>
          </form>
        ) : error ? (
          <p className="text-sm text-red-500">{error}</p>
        ) : (
          <p className="text-sm text-gray-400">Checking the link…</p>
        )}
      </div>
    </div>
  );
}
