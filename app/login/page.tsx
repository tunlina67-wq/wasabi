"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import VerifyEmailForm, { afterLogin } from "@/components/VerifyEmailForm";
import PasswordInput from '@/components/PasswordInput';

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verify, setVerify] = useState<{ email: string; notice?: string } | null>(null);
  const router = useRouter();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });

      const data = await res.json();

      if (data.twoStep) {
        setVerify({ email: data.email, notice: data.notice });
        return;
      }
      if (!res.ok) {
        throw new Error(data.error || 'Login failed');
      }
      router.replace(afterLogin(data.role));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  if (verify) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <VerifyEmailForm
            email={verify.email}
            notice={verify.notice}
            onVerified={(role) => router.replace(afterLogin(role))}
            onBack={(msg) => { setVerify(null); setPassword(""); if (msg) setError(msg); }}
          />
        </div>
      </div>
    );
  }

  return (
  <div className="auth-page">
    <div className="auth-card">

      <h1 className="auth-title">Login</h1>
      <form onSubmit={handleSubmit} className="space-y-4">
        <input
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          className="auth-input"
        />
        <PasswordInput
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          className="auth-input"
          autoComplete="current-password"
        />
        <button type="submit" disabled={loading} className="auth-button">
          {loading ? "Logging in..." : "Login"}
        </button>
      </form>
      {error && <p className="text-red-500 text-sm mt-4">{error}</p>}
      <p className="text-gray-400 text-sm mt-4 text-center">
        Don&apos;t have an account yet?{" "}
        <Link href="/signup" className="auth-link">Sign up here</Link>
      </p>
    </div>
  </div>
);
}