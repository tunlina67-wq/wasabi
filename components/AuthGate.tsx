"use client";
// components/AuthGate.tsx   — NEW file
// Wraps every page (app/layout.tsx). On /student, /teacher and /admin pages nothing is shown until this tab's
// session is confirmed by /api/me; without one the user goes to the login page (and comes back here afterwards).
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { installTabFetch, isProtectedPath, loginUrl } from "@/utils/tabSession";
import AppHeader from "@/components/AppHeader";

// must run before any page component fetches anything, so it runs when this module loads
installTabFetch();

const homeFor = (role: string) =>
  role === "admin" ? "/admin" : role === "teacher" ? "/teacher/dashboard" : "/student/dashboard";

function allowed(path: string, role: string) {
  if (path.startsWith("/admin")) return role === "admin";
  // admins may open any course, exam, result or school page, but have no teacher dashboard or teacher account of their own
  if (path.startsWith("/teacher/dashboard") || path.startsWith("/teacher/account")) return role === "teacher";
  if (path.startsWith("/teacher")) return role === "teacher" || role === "admin";
  if (path.startsWith("/student")) return role === "student";
  return true;
}

export default function AuthGate({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const guarded = isProtectedPath(path);
  const [role, setRole] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [viewAs, setViewAs] = useState<{ adminName: string } | null>(null);
  const [master, setMaster] = useState(false);
  const [needsId, setNeedsId] = useState(false);
  const [needsApproval, setNeedsApproval] = useState(false); // a teacher not approved by an admin yet

  useEffect(() => {
    if (!guarded || role) return;
    let cancelled = false;
    fetch("/api/me", { cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) { window.location.replace(loginUrl()); return; }
        const me = await res.json();
        setName(me.name ?? "");
        setViewAs(me.viewAs ?? null);
        setMaster(!!me.master);
        // a student must have a student ID (not checked in an admin's "View as" test session)
        setNeedsId(me.role === "student" && !me.studentNo && !me.viewAs);
        // a teacher works only once a platform admin has approved them (their teaching certificate): until then, the verification page
        setNeedsApproval(me.role === "teacher" && me.teacherApproved === false);
        setRole(me.role);
      })
      .catch(() => { if (!cancelled) window.location.replace(loginUrl()); });
    return () => { cancelled = true; };
  }, [guarded, role]);

  // ...so everything else waits until it is on their profile (the profile page reloads after saving it)
  const toProfile = guarded && needsId && !path.startsWith("/profile");
  useEffect(() => {
    if (toProfile) router.replace("/profile?need=studentNo");
  }, [toProfile, router]);
  const toVerify = guarded && needsApproval && !path.startsWith("/teacher/account") && !path.startsWith("/profile");
  useEffect(() => {
    if (toVerify) router.replace("/teacher/account");
  }, [toVerify, router]);
  // approved while the verification page is open: it reloads, and the dashboard opens
  useEffect(() => {
    if (!needsApproval || !path.startsWith("/teacher/account")) return;
    const t = setInterval(async () => {
      const r = await fetch("/api/me", { cache: "no-store" }).catch(() => null);
      const me = r?.ok ? await r.json().catch(() => null) : null;
      if (me?.teacherApproved) window.location.assign("/teacher/dashboard");
    }, 20000);
    return () => clearInterval(t);
  }, [needsApproval, path]);

  // a request was refused: if this tab is now signed in as someone else, reload so the page shows the real account
  useEffect(() => {
    if (!guarded || !role) return;
    let busy = false;
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const res = await fetch("/api/me", { cache: "no-store" });
        if (res.ok) {
          const me = await res.json();
          if (me.role !== role || (me.name ?? "") !== name) window.location.reload();
        }
      } catch { /* offline: nothing to do */ }
      finally { setTimeout(() => { busy = false; }, 3000); }
    };
    window.addEventListener("wasabi:session-check", check);
    return () => window.removeEventListener("wasabi:session-check", check);
  }, [guarded, role, name]);

  const wrongRole = guarded && role !== null && !allowed(path, role);
  useEffect(() => {
    if (wrongRole && role) router.replace(homeFor(role));
  }, [wrongRole, role, router]);

  if (!guarded) return <>{children}</>;
  if (!role || wrongRole || toProfile || toVerify) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-sm text-slate-400">
        <span className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-600 border-t-blue-500" />
        Checking your login…
      </div>
    );
  }
  // the exam-taking screen stays bare: nothing to click away to, nothing over the fullscreen paper
  if (/^\/student\/exams\/[^/]+\/take/.test(path)) return <>{children}</>;
  return (
    <>
      <AppHeader role={role} name={name} viewAs={viewAs} master={master} />
      <div className="flex flex-1 flex-col">{children}</div>
    </>
  );
}
