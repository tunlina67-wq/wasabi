// utils/appTime.ts
// Times written by the server into emails and notifications (which can't know each reader's own time zone) are shown
// in the school's local time, never UTC. Set APP_TIME_ZONE (e.g. "Asia/Yangon"); the default is Asia/Bangkok (GMT+7).
// Pages in the browser use the viewer's own time zone instead.
const zone = (() => {
  const z = process.env.APP_TIME_ZONE || 'Asia/Bangkok';
  try { new Intl.DateTimeFormat('en-GB', { timeZone: z }); return z; } catch { return 'Asia/Bangkok'; }
})();

export function appTime(d: Date | string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(d));
}
