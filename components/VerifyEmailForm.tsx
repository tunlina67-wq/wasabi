"use client";
// components/VerifyEmailForm.tsx   — NEW file
// The "enter the 6-digit code" step, shown after sign-up and when an unverified account tries to log in.
import { useEffect, useState } from "react";
import Link from "next/link";

// where to go after login: back to the page the user was sent away from (?next=), else their dashboard
export function afterLogin(role: string) {
  const next = new URLSearchParams(window.location.search).get("next");
  if (next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") && !next.startsWith("/signup")) return next;
  return dashboardFor(role);
}

export function dashboardFor(role: string) {
  if (role === "admin") return "/admin";
  if (role === "teacher") return "/teacher/dashboard";
  return "/student/dashboard";
}

const COOLDOWN = 60;

export default function VerifyEmailForm({
  email,
  notice,
  onVerified,
  onBack,
}: {
  email: string;
  notice?: string;
  onVerified: (role: string) => void;
  onBack: (message?: string) => void;
}) {
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(true); // "Remember this device": no code on this browser for 30 days
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(notice ?? `We sent a 6-digit code to ${email}.`);
  const [wait, setWait] = useState(COOLDOWN);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, remember }),
      });
      const data = await res.json();
      if (data.restart) { onBack(data.error); return; }
      if (!res.ok) throw new Error(data.error || "Verification failed");
      if (data.pendingApproval) { setDone(data.message); return; }
      onVerified(data.role);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/verify-email/resend", {
        method: "POST",
      });
      const data = await res.json();
      if (data.restart) { onBack(data.error); return; }
      if (!res.ok) {
        if (data.retryAfter) setWait(Number(data.retryAfter));
        throw new Error(data.error || "Could not send a new code");
      }
      setCode("");
      setInfo(`A new code was sent to ${email}.`);
      setWait(COOLDOWN);
    } catch (err: any) {
      setError(err.message);
    }
  };

  if (done) {
    return (
      <div>
        <h1 className="auth-title">Waiting for approval</h1>
        <p className="text-gray-300 text-sm mb-4">{done}</p>
        <Link href="/" className="auth-link text-sm">Back to the start page</Link>
      </div>
    );
  }

  return (
    <div>
      <h1 className="auth-title">Enter your code</h1>
      {info && <p className="text-gray-300 text-sm mb-4">{info}</p>}
      <form onSubmit={verify} className="space-y-4">
        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          placeholder="6-digit code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          required
          autoFocus
          className="auth-input tracking-widest text-center"
        />
        <label className="flex items-start gap-2 text-left text-sm text-slate-300">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="mt-0.5" />
          <span>Remember this device for 30 days<span className="block text-xs text-slate-500">Next time only your password is needed here. Don’t tick this on a shared computer.</span></span>
        </label>
        <button type="submit" disabled={loading || code.length !== 6} className="auth-button">
          {loading ? "Verifying..." : "Verify"}
        </button>
      </form>
      {error && <p className="text-red-500 text-sm mt-4">{error}</p>}
      <div className="flex justify-between text-sm mt-4">
        <button type="button" onClick={() => onBack()} className="auth-link">
          Use a different email
        </button>
        <button type="button" onClick={resend} disabled={wait > 0} className="auth-link disabled:opacity-50">
          {wait > 0 ? `Send a new code (${wait}s)` : "Send a new code"}
        </button>
      </div>
    </div>
  );
}
