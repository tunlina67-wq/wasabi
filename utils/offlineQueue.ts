// utils/offlineQueue.ts   — NEW FILE
// Keeps small lists (events not yet sent, outages not yet reported) in IndexedDB, so a reload or a
// lost connection does not lose them. If IndexedDB is blocked (private window) it falls back to
// localStorage. Never throws: the exam must go on even when the browser refuses to store.

const DB_NAME = 'wasabi_offline';
const STORE = 'lists';

let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('no indexedDB'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

const lsKey = (key: string) => `wasabi_q_${key}`;
let chain: Promise<unknown> = Promise.resolve(); // writes go one after the other, in order

export function saveList(key: string, items: unknown[]): Promise<void> {
  const copy = JSON.parse(JSON.stringify(items)); // snapshot now: the caller keeps changing its array
  const job = async () => {
    try {
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        if (copy.length) tx.objectStore(STORE).put(copy, key); else tx.objectStore(STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } catch {
      try {
        if (copy.length) localStorage.setItem(lsKey(key), JSON.stringify(copy)); else localStorage.removeItem(lsKey(key));
      } catch { /* storage blocked: nothing more we can do */ }
    }
  };
  const next = chain.then(job, job);
  chain = next;
  return next;
}

export async function loadList<T = unknown>(key: string): Promise<T[]> {
  try {
    const db = await openDb();
    const value = await new Promise<unknown>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (Array.isArray(value)) return value as T[];
  } catch { /* try localStorage */ }
  try {
    const raw = localStorage.getItem(lsKey(key));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch { return []; }
}