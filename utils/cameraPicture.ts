'use client';
// utils/cameraPicture.ts
// Is the camera really showing a picture? A camera can "open" and still send nothing useful: a laptop privacy
// shutter, a finger on the lens, or a virtual camera (OBS Virtual Camera…) that sends a black frame. Used before
// entering an exam (CameraConsent, IdentityPhoto) and, with the same levels, during it (useFaceWatch: camera covered).

export const DARK_LEVEL = 25;        // average brightness 0–255 below this = covered / lights off
export const FLAT_LEVEL = 7;         // picture almost one colour (a hand or paper on the lens) …
export const FLAT_MAX_BRIGHT = 110;  // … and not a bright white wall

export const isBlank = (mean: number, spread: number) =>
  mean < DARK_LEVEL || (spread < FLAT_LEVEL && mean < FLAT_MAX_BRIGHT);

// [average brightness, spread of brightness] of a tiny copy of the current frame
export function measure(video: HTMLVideoElement, ctx?: CanvasRenderingContext2D | null): [number, number] {
  const c = ctx ?? document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!c) return [255, 255];
  c.canvas.width = 32; c.canvas.height = 24;
  c.drawImage(video, 0, 0, 32, 24);
  const px = c.getImageData(0, 0, 32, 24).data;
  const n = px.length / 4;
  let sum = 0, sum2 = 0;
  for (let i = 0; i < px.length; i += 4) {
    const y = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    sum += y; sum2 += y * y;
  }
  const mean = sum / n;
  return [mean, Math.sqrt(Math.max(0, sum2 / n - mean * mean))];
}

export type PictureCheck = 'ok' | 'no_frames' | 'blank';

// Waits for the video to show frames, then looks at a few of them (cameras start dark for a moment).
// 'ok' as soon as one frame has a real picture; 'blank' if every frame is black or one flat colour.
export async function checkPicture(video: HTMLVideoElement, waitMs = 4000): Promise<PictureCheck> {
  const until = Date.now() + waitMs;
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  while (!video.videoWidth && Date.now() < until) await pause(100);
  if (!video.videoWidth) return 'no_frames';
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  do {
    const [mean, spread] = measure(video, ctx);
    if (!isBlank(mean, spread)) return 'ok';
    await pause(300);
  } while (Date.now() < until);
  return 'blank';
}

export const PICTURE_PROBLEM: Record<Exclude<PictureCheck, 'ok'>, string> = {
  no_frames: 'Your camera is not sending a picture. Close other apps that use the camera, then test again.',
  blank: 'Your camera shows only a black or empty picture. Open the camera cover or privacy switch, uncover the lens, '
    + 'turn on a light, and choose your real webcam (not a virtual camera such as OBS). Then test again.',
};
