// utils/connectionWatch.ts   — NEW FILE
// The connection-loss rules, with no React in it so they can be tested on their own.
//  • A "ping" goes to the server every 2 s. A failed ping (or the browser saying "offline") starts an outage.
//  • After 5 s of outage, or at once when the browser says offline, the banner is shown.
//  • The timer is NOT paused: the exam clock keeps running.
//  • Outages less than 10 s apart count as one. When the connection has been stable for 10 s,
//    ONE record is written: start, end, duration. Only outages the student actually saw (banner) are recorded.
//  • A record that could not be sent (still offline) is kept and sent later.

export type Outage = { start: number; end: number; reason: 'offline' | 'heartbeat' };

export type WatchDeps = {
  ping: () => Promise<boolean>;                    // true = the server answered
  isOnline: () => boolean;                         // navigator.onLine
  send: (o: Outage) => Promise<boolean>;           // true = stored on the server (or refused for good)
  load: () => Promise<Outage[]>;                   // outages kept from an earlier page load
  save: (list: Outage[]) => void;                  // keep the unsent list (IndexedDB)
  onChange: (s: { offline: boolean; backOnline: boolean }) => void;
};

export const HEARTBEAT_MS = 2000;
export const BANNER_MS = 5000;
export const SETTLE_MS = 10000;

export class ConnectionWatch {
  private since = 0;          // start of the current outage (0 = none)
  private ended = 0;          // first successful ping after it (0 = still down)
  private reason: Outage['reason'] = 'heartbeat';
  private shown = false;      // banner on screen now
  private wasShown = false;   // banner was shown at some point in this outage
  private unsent: Outage[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private busy = false;
  private stopped = false;

  constructor(private deps: WatchDeps) {}

  async run() {
    try { this.unsent = await this.deps.load(); } catch { this.unsent = []; }
    if (this.stopped) return;
    this.timer = setInterval(() => { void this.tick(); }, HEARTBEAT_MS);
    void this.tick();
  }

  halt() { this.stopped = true; clearInterval(this.timer); }

  async tick(now = Date.now()) {
    if (this.busy || this.stopped) return;
    this.busy = true;
    try {
      const ok = await this.deps.ping();
      if (this.stopped) return;
      if (ok) { this.up(now); await this.sendUnsent(); } else this.down(now);
    } finally { this.busy = false; }
  }

  /** The browser says it is offline, or a ping failed. */
  down(now = Date.now()) {
    if (this.stopped) return;
    if (!this.since) { this.since = now; this.reason = this.deps.isOnline() ? 'heartbeat' : 'offline'; }
    this.ended = 0; // still down: a short recovery before does not end the outage
    if (!this.shown && (!this.deps.isOnline() || now - this.since >= BANNER_MS)) {
      this.shown = true; this.wasShown = true;
      this.deps.onChange({ offline: true, backOnline: false });
    }
  }

  private up(now: number) {
    if (!this.since) return;
    if (!this.ended) this.ended = now;
    if (this.shown) { this.shown = false; this.deps.onChange({ offline: false, backOnline: true }); }
    if (now - this.ended >= SETTLE_MS) this.finish();
  }

  private finish() {
    if (this.wasShown) {
      this.unsent.push({ start: this.since, end: this.ended, reason: this.reason });
      this.deps.save(this.unsent);
    }
    this.since = 0; this.ended = 0; this.shown = false; this.wasShown = false;
  }

  private async sendUnsent() {
    while (this.unsent.length && !this.stopped) {
      let ok = false;
      try { ok = await this.deps.send(this.unsent[0]); } catch { ok = false; }
      if (!ok) break;
      this.unsent.shift();
      this.deps.save(this.unsent);
    }
  }
}
