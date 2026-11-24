// utils/siteUrl.ts   (browser side)
// The site address used in links people copy and share (teacher profile, invite links, proctor links).
// On the real website this is the website's own address automatically (the page's origin, e.g. https://exam.example.com);
// set NEXT_PUBLIC_SITE_URL to force one address (for example when the site is reachable under several names).
// Emailed links are made on the server with APP_URL instead (utils/invites.ts).
export function siteUrl(): string {
  const fixed = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, '');
  if (fixed) return fixed;
  return typeof window === 'undefined' ? '' : window.location.origin;
}

// a teacher's public profile link: by their teacher ID (never the internal account id)
export const profileUrl = (teacherCode: string) => `${siteUrl()}/t/${encodeURIComponent(teacherCode)}`;
