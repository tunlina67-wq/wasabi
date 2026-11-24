'use client';
// components/ShareLink.tsx
// Copy a link, or send it with an app: the device's own share menu (phones, most browsers), LINE, WhatsApp,
// Telegram or e-mail. The link and message go only to the app the teacher picks, when they pick it.
import { useState } from 'react';
import { copyText } from '@/utils/copyText';

export default function ShareLink({ url, title, text, compact = false }: { url: string; title: string; text: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const message = `${text}\n${url}`;
  const apps: { label: string; href: string }[] = [
    { label: 'LINE', href: `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}` },
    { label: 'WhatsApp', href: `https://wa.me/?text=${encodeURIComponent(message)}` },
    { label: 'Telegram', href: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}` },
    { label: 'Email', href: `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(message)}` },
  ];
  const btn = `btn ${compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs'}`;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <button type="button" className={btn}
        onClick={async () => { if (await copyText(url)) { setCopied(true); setTimeout(() => setCopied(false), 1500); } }}>
        {copied ? '✓ Copied' : '📋 Copy link'}
      </button>
      {canShare && (
        <button type="button" className={btn} onClick={() => navigator.share({ title, text, url }).catch(() => { /* closed */ })}>📤 Share…</button>
      )}
      {apps.map((a) => (
        <a key={a.label} href={a.href} target="_blank" rel="noopener noreferrer" className={btn}>{a.label}</a>
      ))}
    </span>
  );
}
