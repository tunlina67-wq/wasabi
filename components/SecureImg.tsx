"use client";
// components/SecureImg.tsx   — NEW file
// A plain <img src="/api/..."> cannot send this tab's X-Tab-Id header, so the server would not see a session.
// These load the picture with fetch (which adds the header) and show it from a local blob: URL instead.
/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";

export default function SecureImg({ src, alt, ...rest }: React.ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  // the result remembers which src it belongs to, so a new src shows the placeholder again without resetting state
  const [loaded, setLoaded] = useState<{ src: string; url: string | null; failed: boolean } | null>(null);
  const current = loaded?.src === src ? loaded : null;
  const url = current?.url ?? null;
  const failed = current?.failed ?? false;

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    fetch(src)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(b);
        setLoaded({ src, url: objectUrl, failed: false });
      })
      .catch(() => { if (!cancelled) setLoaded({ src, url: null, failed: true }); });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);

  if (failed) return <span className={`${rest.className ?? ""} inline-flex items-center justify-center text-xs opacity-60`}>image unavailable</span>;
  if (!url) return <span className={`${rest.className ?? ""} inline-block animate-pulse bg-gray-500/20`} style={{ minWidth: 40, minHeight: 40 }} />;
  return <img src={url} alt={alt} {...rest} />;
}

// For "open in a new tab" links: the new tab has no session, so open the already-loaded picture instead.
export async function openSecure(src: string) {
  const win = window.open("", "_blank"); // opened inside the click, so popup blockers allow it
  try {
    const r = await fetch(src);
    if (!r.ok) throw new Error(String(r.status));
    const url = URL.createObjectURL(await r.blob());
    if (win) win.location.href = url; else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch {
    win?.close();
    alert("Could not open the picture.");
  }
}

// Download a file that needs this tab's login (a plain link would not send it). The file name comes from the server.
export async function downloadSecure(src: string, fallbackName: string): Promise<boolean> {
  try {
    const r = await fetch(src);
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      alert(d.error ?? 'Could not download.');
      return false;
    }
    const cd = r.headers.get('Content-Disposition') ?? '';
    const star = cd.match(/filename\*=UTF-8''([^;]+)/i);
    const name = star ? decodeURIComponent(star[1]) : fallbackName;
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch {
    alert('Could not download. Check the connection and try again.');
    return false;
  }
}
