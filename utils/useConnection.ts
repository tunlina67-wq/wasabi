'use client';
// utils/useConnection.ts   — NEW FILE
// Watches the connection during the exam. Shows a banner (offline) and a short "back online" notice.
// The rules live in connectionWatch.ts.
import { useEffect, useState } from 'react';
import { ConnectionWatch, type Outage } from './connectionWatch';
import { loadList, saveList } from './offlineQueue';

const PING_TIMEOUT_MS = 4000;
const SEEN_EVERY = 5; // every 5th ping (10 s) also tells the server "still here"

export function useConnection(examId: string, active: boolean, owner?: string) {
  const [offline, setOffline] = useState(false);
  const [backOnline, setBackOnline] = useState(false);

  useEffect(() => {
    if (!active || !owner) return;
    let n = 0;
    let hide: ReturnType<typeof setTimeout> | undefined;
    const url = `/api/student/exams/${examId}/heartbeat`;
    const key = `${examId}:${owner}:outages`;

    const watch = new ConnectionWatch({
      isOnline: () => navigator.onLine,
      ping: async () => {
        const ctl = new AbortController();
        const timeout = setTimeout(() => ctl.abort(), PING_TIMEOUT_MS);
        try {
          n++;
          const res = await fetch(n % SEEN_EVERY === 0 ? `${url}?seen=1` : url, { cache: 'no-store', signal: ctl.signal });
          return res.status < 500; // 4xx = the server answered (the exam page handles login / session problems itself)
        } catch { return false; } finally { clearTimeout(timeout); }
      },
      send: async (o: Outage) => {
        const res = await fetch(url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'outage', start: new Date(o.start).toISOString(), end: new Date(o.end).toISOString(),
            duration_s: Math.round((o.end - o.start) / 1000), reason: o.reason,
          }),
        });
        return res.ok || (res.status >= 400 && res.status < 500); // a refusal will not change by trying again
      },
      load: () => loadList<Outage>(key),
      save: (list) => { void saveList(key, list); },
      onChange: (s) => {
        setOffline(s.offline);
        if (s.backOnline) { setBackOnline(true); clearTimeout(hide); hide = setTimeout(() => setBackOnline(false), 4000); }
      },
    });

    void watch.run();
    const goOffline = () => watch.down();
    const goOnline = () => { void watch.tick(); };
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      watch.halt(); clearTimeout(hide);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, [examId, active, owner]);

  return { offline, backOnline };
}