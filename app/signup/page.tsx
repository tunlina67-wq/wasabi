"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import VerifyEmailForm, { afterLogin } from "@/components/VerifyEmailForm";
import PasswordInput from '@/components/PasswordInput';

const ROLE_TITLE: Record<string, string> = {
  student: "Join as Student",
  teacher: "Join as Teacher",
};

const ROLE_HINT: Record<string, string> = {
  student: "Take exams in your courses and schools.",
  teacher: "Create courses and exams for your students.",
};


// useSearchParams needs a Suspense boundary on a statically built page
export default function SignupPage() {
  return (
    <Suspense>
      <SignupForm />
    </Suspense>
  );
}

function SignupForm() {
  // the start page links here as /signup?role=student|teacher (prototype: no admin sign-up, see scripts/seed.js)
  const roleParam = useSearchParams().get("role") ?? "";
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    password: "",
    studentNo: "",
    role: roleParam in ROLE_TITLE ? roleParam : "student",
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const [verify, setVerify] = useState<{ email: string; notice?: string } | null>(null);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...formData, studentNo: formData.role === "student" ? formData.studentNo : undefined }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Signup failed');
      }

      // the account is created unverified: show the code step, no login until the code is entered
      setVerify({ email: data.email, notice: data.notice });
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
            onBack={(msg) => { setVerify(null); if (msg) setError(msg); }}
          />
        </div>
      </div>
    );
  }

  return (
  <div className="auth-page">
    <div className="auth-card">
      <h1 className="auth-title">{ROLE_TITLE[formData.role] ?? "Sign Up"}</h1>
      <p className="mb-4 text-center text-sm text-gray-400">{ROLE_HINT[formData.role]}</p>
      <form onSubmit={handleSubmit} className="space-y-4">
        <input
          type="text"
          name="name"
          placeholder="Name"
          value={formData.name}
          onChange={handleChange}
          required
          className="auth-input"
        />
        <input
          type="email"
          name="email"
          placeholder="Email"
          value={formData.email}
          onChange={handleChange}
          required
          className="auth-input"
        />
        <PasswordInput
          name="password"
          placeholder="Password"
          value={formData.password}
          onChange={handleChange}
          required
          minLength={8}
          className="auth-input"
          autoComplete="new-password"
        />
        <select name="role" value={formData.role} onChange={handleChange} className="auth-input" aria-label="Account type">
          <option value="student">Student</option>
          <option value="teacher">Individual teacher</option>
        </select>
        {formData.role === "student" && (
          <input
            type="text"
            name="studentNo"
            placeholder="Student ID"
            aria-label="Student ID (required)"
            value={formData.studentNo}
            onChange={handleChange}
            required
            maxLength={30}
            className="auth-input"
          />
        )}
        <button type="submit" disabled={loading} className="auth-button">
          {loading ? "Signing up..." : "Sign Up"}
        </button>
      </form>
      {error && <p className="text-red-500 text-sm mt-4">{error}</p>}
      <p className="text-gray-400 text-sm mt-4 text-center">
        Already have an account?{" "}
        <Link href="/login" className="auth-link">Login here</Link>
      </p>
    </div>
  </div>
);
}