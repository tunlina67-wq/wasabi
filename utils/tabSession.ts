// utils/tabSession.ts   — NEW file (browser only)
// Gives this tab its own id (sessionStorage is per tab: a link pasted into a new tab does NOT get it)
// and adds it as the X-Tab-Id header to every same-origin fetch, so the server can find this tab's session.
// If an API answers 401 (no session in this tab, server restarted, session expired) the user is sent to the login page.

export const TAB_HEADER = 'x-tab-id';
const KEY = 'wasabi.tabId';
const PUBLIC_API = ['/api/login', '/api/signup', '/api/verify-email', '/api/logout'];
export const PROTECTED_PAGES = ['/student', '/teacher', '/admin', '/profile'];

let memoryTabId: string | null = null; // if sessionStorage is blocked, the id lives as long as the page

function newId() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b); // works on plain http too, unlike crypto.randomUUID
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

// "Duplicate tab" (and some tab restores) COPY sessionStorage, so two open tabs would share one id and therefore one login:
// signing in as someone else in the copy would silently switch the original too. Each open page therefore claims its id
// in localStorage (shared by all tabs) and keeps the claim fresh. A page that finds its id claimed by another open page
// is the copy: it takes a new id (so it has no login yet and asks for one, like a pasted link).
// A reload frees the claim on the way out (pagehide), so a reloaded tab keeps its id and its login.
const OWNER = (id: string) => `wasabi.tabOwner.${id}`;
const HEARTBEAT_MS = 20_000;
const STALE_MS = 90_000; // a background tab's timers may run only once a minute
const instance = typeof window === 'undefined' ? '' : newId().slice(0, 12); // this page load
let checkedId: string | null = null;

function claim(id: string) {
  try { localStorage.setItem(OWNER(id), JSON.stringify({ inst: instance, at: Date.now() })); } catch { /* storage blocked */ }
}
function claimedByOther(id: string) {
  try {
    const raw = localStorage.getItem(OWNER(id));
    if (!raw) return false;
    const o = JSON.parse(raw) as { inst: string; at: number };
    return o.inst !== instance && Date.now() - o.at < STALE_MS;
  } catch { return false; }
}
function startClaim(id: string) {
  claim(id);
  if ((window as any).__wasabiTabClaim) return;
  (window as any).__wasabiTabClaim = true;
  setInterval(() => { const cur = checkedId; if (cur) claim(cur); }, HEARTBEAT_MS);
  window.addEventListener('pagehide', () => {
    try {
      const cur = checkedId;
      const raw = cur && localStorage.getItem(OWNER(cur));
      if (cur && raw && JSON.parse(raw).inst === instance) localStorage.removeItem(OWNER(cur));
    } catch { /* ignore */ }
  });
  window.addEventListener('pageshow', (e) => { if ((e as PageTransitionEvent).persisted && checkedId) claim(checkedId); }); // back / forward cache
}

export function getTabId(): string {
  try {
    let id = sessionStorage.getItem(KEY);
    if (id && id !== checkedId && claimedByOther(id)) id = null; // a copied tab: get a fresh id (and log in again)
    if (!id) { id = newId(); sessionStorage.setItem(KEY, id); }
    if (id !== checkedId) { checkedId = id; startClaim(id); }
    return id;
  } catch {
    return (memoryTabId ??= newId());
  }
}

// After logout: forget the id, so the next login in this tab starts from a clean slate.
export function resetTabId() {
  try {
    const id = sessionStorage.getItem(KEY);
    if (id) localStorage.removeItem(OWNER(id));
    sessionStorage.removeItem(KEY);
  } catch {}
  memoryTabId = null;
  checkedId = null;
}

export function loginUrl() {
  const next = window.location.pathname + window.location.search;
  return `/login?next=${encodeURIComponent(next)}`;
}

export const isProtectedPath = (path: string) => PROTECTED_PAGES.some((p) => path === p || path.startsWith(`${p}/`));

let redirecting = false;

export function installTabFetch() {
  if (typeof window === 'undefined' || (window as any).__wasabiTabFetch) return;
  (window as any).__wasabiTabFetch = true;
  const original = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.origin !== window.location.origin) return original(input, init);

    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set(TAB_HEADER, getTabId());
    const res = await original(input, { ...init, headers });

    // refused (403): maybe this tab's login changed under the page (another account signed in here): let AuthGate check
    if (res.status === 403 && url.pathname.startsWith('/api/') && url.pathname !== '/api/me' && isProtectedPath(window.location.pathname)) {
      window.dispatchEvent(new Event('wasabi:session-check'));
    }
    if (res.status === 401 && url.pathname.startsWith('/api/') && !PUBLIC_API.some((p) => url.pathname.startsWith(p))
        && isProtectedPath(window.location.pathname) && !redirecting) {
      redirecting = true;
      window.location.replace(loginUrl());
    }
    return res;
  };
}
