// utils/photoRetention.ts
// Photos are removed from WASABI 1 day after the teacher downloaded them in a result zip (only the downloaded ones).
// The row stays (time, camera / screen, reason), so reports still say a picture was taken and when it was removed.
// There is no scheduler: the clean-up runs a little at a time whenever results are opened or downloaded.

export const KEEP_AFTER_DOWNLOAD_HOURS = 24;

// a zip with these photos finished downloading (the first download starts the clock; later ones don't reset it)
export async function markDownloaded(conn: any, ids: number[]) {
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    await conn.execute(
      `UPDATE snapshots SET downloaded_at = ? WHERE downloaded_at IS NULL AND id IN (${part.map(() => '?').join(',')})`,
      [new Date(), ...part]);
  }
}

// remove the pictures whose day after download is over (a batch at a time, so a page load stays quick)
export async function purgeDownloadedPhotos(conn: any) {
  try {
    const due = new Date(Date.now() - KEEP_AFTER_DOWNLOAD_HOURS * 3600_000);
    await conn.execute(
      `UPDATE snapshots SET image = '', purged_at = ? WHERE downloaded_at IS NOT NULL AND downloaded_at < ? AND purged_at IS NULL LIMIT 200`,
      [new Date(), due]);
  } catch { /* clean-up must never break the page it runs on */ }
}

// when a downloaded photo will be (or was) removed
export const purgeDueAt = (downloadedAt: string | Date | null) =>
  downloadedAt ? new Date(new Date(downloadedAt).getTime() + KEEP_AFTER_DOWNLOAD_HOURS * 3600_000) : null;
