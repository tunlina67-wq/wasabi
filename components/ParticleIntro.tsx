'use client';
// components/ParticleIntro.tsx — the start page's opening: a laptop photo whose left side is the real picture and whose
// right side dissolves into thousands of coloured particles. The particles fly in, the photo fades in over them, then
// the right side keeps blowing away into drifting dust (more as you scroll, while the photo fades back to particles).
// The mouse pushes particles aside, and a few points carry small coordinate labels joined by thin lines.
// The shiny floor's reflection under the laptop is cut away. Plain <canvas>, no library.
// People who ask for less motion see the picture still, with the dust frozen.
import { useEffect, useRef, useState } from 'react';

type P = {
  hx: number; hy: number;      // home position (in the picture)
  x: number; y: number;        // where it is drawn now
  z: number;                   // depth -1..1 (parallax, size, the label numbers)
  r: number; g: number; b: number;
  when: number;                // 0 = blows away first (right side) … 1 = stays longest (left side)
  sx: number; sy: number;      // where it flies in from
  vx: number; vy: number;      // drift direction once it blows away
  ox: number; oy: number;      // pushed aside by the mouse (springs back)
  m: number;                   // how much the real photo covers this point (1 = photo, 0 = particles only)
  seed: number;
};

const LABELS = 7;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const ease = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);
const smooth = (a: number, b: number, t: number) => { const k = clamp01((t - a) / (b - a)); return k * k * (3 - 2 * k); };

// where the laptop ends at the bottom (as a share of the picture's height, for a share u of its width): its front edge
// is a V (left corner, the middle front, the right corner). Below it is the floor's reflection, which is left out.
function floorAt(u: number) {
  if (u < 0.24) return 0.79;
  if (u < 0.52) return 0.79 + ((u - 0.24) / 0.28) * 0.115;
  return Math.max(0.75, 0.905 - ((u - 0.52) / 0.32) * 0.125);
}
// how much of the real photo shows at (u, v): all of it on the left, none past ~70 % of the width, a grainy edge
function photoMask(u: number, v: number, grain: number) {
  const across = 1 - smooth(0.4, 0.7, u + grain * 0.09);
  const down = 1 - smooth(floorAt(u) - 0.025, floorAt(u) + 0.005, v);
  return across * down;
}

export default function ParticleIntro({ src = '/intro/laptop.jpg', title = 'WASABI', subtitle = 'Web Assessment with Secure Anti-cheating Browser Integrity' }:
  { src?: string; title?: string; subtitle?: string }) {
  const wrap = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [shown, setShown] = useState(false); // the title fades in once the picture is built

  useEffect(() => {
    const box = wrap.current, cv = canvas.current;
    if (!box || !cv) return;
    const ctx = cv.getContext('2d', { alpha: false });
    if (!ctx) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let W = 0, H = 0, raf = 0, alive = true;
    let parts: P[] = [];
    let labels: number[] = [];
    let img: HTMLImageElement | null = null;
    let buf: ImageData | null = null;
    let photo: HTMLCanvasElement | null = null; // the real picture, already faded out to the right and at the floor
    let photoAt = { x: 0, y: 0 };
    const mouse = { x: -9999, y: -9999 };
    let scroll = 0;
    const t0 = performance.now();

    // turn the picture into particles that fit this screen
    function build() {
      if (!img) return;
      W = box!.clientWidth; H = box!.clientHeight;
      cv!.width = W; cv!.height = H;
      buf = ctx!.createImageData(W, H);
      const ar = img.naturalWidth / img.naturalHeight;
      const dw = Math.min(W * (W < 700 ? 0.96 : 0.6), H * 0.8 * ar);
      const dh = dw / ar;
      const left = W < 700 ? (W - dw) / 2 : W * 0.56 - dw / 2;
      const top = H * (W < 700 ? 0.38 : 0.47) - dh / 2;
      const off = document.createElement('canvas');
      off.width = Math.round(dw); off.height = Math.round(dh);
      const o = off.getContext('2d', { willReadFrequently: true })!;
      o.drawImage(img, 0, 0, off.width, off.height);
      const shot = o.getImageData(0, 0, off.width, off.height);
      const px = shot.data;
      // the photo layer: the same pixels, see-through where the particles take over and below the laptop
      const masked = o.createImageData(off.width, off.height);
      for (let y = 0; y < off.height; y++) {
        for (let x = 0; x < off.width; x++) {
          const i = (y * off.width + x) * 4;
          const u = x / off.width, v = y / off.height;
          // the picture's black backdrop and its edges are see-through, so no rectangle shows against the page
          const dark = smooth(6, 30, Math.max(px[i], px[i + 1], px[i + 2]));
          const edge = smooth(0, 0.08, u) * smooth(0, 0.08, v) * smooth(0, 0.05, 1 - u);
          const m = photoMask(u, v, Math.random() - 0.5) * dark * edge;
          masked.data[i] = px[i]; masked.data[i + 1] = px[i + 1]; masked.data[i + 2] = px[i + 2];
          masked.data[i + 3] = Math.round(m * 255);
        }
      }
      photo = document.createElement('canvas');
      photo.width = off.width; photo.height = off.height;
      photo.getContext('2d')!.putImageData(masked, 0, 0);
      photoAt = { x: Math.round(left), y: Math.round(top) };

      // about 70 000 particles on a big screen, fewer on a small one
      const step = Math.max(1, Math.round(Math.sqrt((off.width * off.height) / (W < 700 ? 26000 : 70000))));
      parts = [];
      for (let y = 0; y < off.height; y += step) {
        for (let x = 0; x < off.width; x += step) {
          const i = (y * off.width + x) * 4;
          const r = px[i], g = px[i + 1], b = px[i + 2];
          const u = x / off.width, v = y / off.height;
          if (v > floorAt(u) + 0.01) continue;                          // the floor's reflection: no particles
          const lum = (r + g + b) / 3;
          if (lum < 26 && Math.random() > 0.03) continue; // the black background stays empty (a few specks of dust)
          const hx = left + x + (Math.random() - 0.5) * step;
          const hy = top + y + (Math.random() - 0.5) * step;
          const a = Math.random() * Math.PI * 2;
          parts.push({
            hx, hy, x: hx, y: hy, z: Math.random() * 2 - 1,
            // lift dark colours a little so the shape reads, and add a cool glow like a point cloud
            r: Math.min(255, r * 1.1 + 10), g: Math.min(255, g * 1.1 + 12), b: Math.min(255, b * 1.15 + 20),
            when: clamp01(1 - u + (Math.random() - 0.5) * 0.3),
            sx: hx + Math.cos(a) * (200 + Math.random() * W * 0.5), sy: hy + Math.sin(a) * (200 + Math.random() * H * 0.5),
            vx: 0.6 + Math.random() * 1.4, vy: (Math.random() - 0.62) * 0.9,
            ox: 0, oy: 0, m: photoMask(u, v, 0), seed: Math.random() * 1000,
          });
        }
      }
      // label points: bright points where the photo turns into dust, kept apart so the labels never overlap
      labels = [];
      const pool = parts.filter((p) => p.r + p.g + p.b > 300 && p.m < 0.6);
      for (let k = 0; k < LABELS && pool.length; k++) {
        const want = 0.05 + (k / (LABELS - 1)) * 0.4;
        let best = -1, bestD = Infinity;
        for (let t = 0; t < 120; t++) {
          const i = Math.floor(Math.random() * pool.length);
          const q = pool[i];
          if (labels.some((j) => Math.abs(parts[j].hy - q.hy) < 34 && Math.abs(parts[j].hx - q.hx) < 200)) continue;
          const d = Math.abs(q.when - want);
          if (d < bestD) { bestD = d; best = i; }
        }
        if (best >= 0) labels.push(parts.indexOf(pool[best]));
      }
    }

    function frame(now: number) {
      if (!alive || !buf) return;
      const t = (now - t0) / 1000;
      const data = buf.data;
      // clear to black (alpha 255)
      for (let i = 0; i < data.length; i += 4) { data[i] = 4; data[i + 1] = 5; data[i + 2] = 9; data[i + 3] = 255; }
      const build = still ? 1 : ease(t / 1.6);                              // 0 → 1 in 1.6 s: the picture assembles
      // how much of the picture (from the right) is streaming away: rises after the build to about a third, breathes
      // a little, and grows as the page scrolls. The rest keeps its shape.
      const level = still ? 0.35 : Math.min(1.1, Math.min(1, Math.max(0, (t - 1.8) / 2.2)) * 0.34 + 0.04 * Math.sin(t * 0.6) + scroll * 0.9);
      // the real photo fades in over the particles once they are home, and back out as the page scrolls
      const photoA = (still ? 1 : ease((t - 1.1) / 1.1)) * clamp01(1 - scroll * 1.6);
      const cx = W / 2, cy = H / 2;
      for (let n = 0; n < parts.length; n++) {
        const p = parts[n];
        // the dust: a particle in the eroding part keeps leaving its place, drifting right and up, and coming back
        // (a loop per particle, so the stream never runs out). Near the edge of the eroding part it barely moves.
        let x = p.hx, y = p.hy, fade = 1, gone = 0;
        if (p.when < level) {
          const k = Math.min(1, (level - p.when) * 5);                 // how far into the eroding part
          const phase = (t * (0.07 + p.vx * 0.05) + p.seed) % 1;         // 0 → 1, then again
          gone = phase * k;
          const d = gone * gone * (W * 0.75) * (0.6 + p.vx * 0.5);
          x += d + Math.sin(t * 0.9 + p.seed) * 16 * gone;
          y += p.vy * d * 0.5 + Math.cos(t * 0.8 + p.seed) * 12 * gone;
          fade = phase < 0.06 ? 0.35 + (phase / 0.06) * 0.65 : Math.max(0, 1 - (gone - 0.06) * 1.05);
        }
        // the build: from scattered to home
        x = p.sx + (x - p.sx) * build;
        y = p.sy + (y - p.sy) * build;
        // depth parallax: the dust sways gently (not under the photo, so the two stay lined up)
        const cover = p.m * photoA;
        x += p.z * Math.sin(t * 0.35) * 6 * (1 - cover);
        // the mouse pushes particles aside (they spring back)
        const dx = x + p.ox - mouse.x, dy = y + p.oy - mouse.y;
        const dd = dx * dx + dy * dy;
        if (dd < 9000) { const f = (1 - dd / 9000) * 4; const l = Math.sqrt(dd) || 1; p.ox += (dx / l) * f; p.oy += (dy / l) * f; }
        p.ox *= 0.92; p.oy *= 0.92;
        x += p.ox; y += p.oy;
        p.x = x; p.y = y;
        const ix = x | 0, iy = y | 0;
        // under the photo a particle is hidden, unless it is streaming away or the mouse knocked it out of place
        const loose = Math.max(gone * 3, Math.min(1, Math.hypot(p.ox, p.oy) / 8));
        const show = 1 - cover * (1 - Math.min(1, loose));
        if (ix < 0 || iy < 0 || ix >= W - 1 || iy >= H - 1 || fade <= 0.02 || show <= 0.02) continue;
        const a = fade * show * (0.55 + (p.z + 1) * 0.2) * build;
        // dust turns cooler and brighter as it leaves (the white haze in the reference)
        const k = Math.min(1, gone * 1.6);
        const r = p.r * (1 - k) + 210 * k, g = p.g * (1 - k) + 220 * k, b = p.b * (1 - k) + 255 * k;
        const big = p.z > 0.55; // front particles are 2×2
        for (let yy = 0; yy < (big ? 2 : 1); yy++) for (let xx = 0; xx < (big ? 2 : 1); xx++) {
          const i = ((iy + yy) * W + ix + xx) * 4;
          data[i] = Math.min(255, data[i] + r * a);
          data[i + 1] = Math.min(255, data[i + 1] + g * a);
          data[i + 2] = Math.min(255, data[i + 2] + b * a);
        }
      }
      ctx!.putImageData(buf, 0, 0);
      if (photo && photoA > 0.01) {
        ctx!.globalAlpha = photoA;
        ctx!.drawImage(photo, photoAt.x, photoAt.y);
        ctx!.globalAlpha = 1;
      }

      // the labels: corner brackets, a number and the point's position (x y z, -1…1), joined by thin lines
      if (build > 0.95 && W > 520) {
        const la = Math.min(1, (t - 1.6) * 1.5) * (still ? 1 : 1);
        ctx!.save();
        ctx!.globalAlpha = Math.max(0, la);
        ctx!.strokeStyle = 'rgba(226,232,240,0.28)';
        ctx!.lineWidth = 1;
        // only points with room for their label (not past the right or bottom edge)
        const pts = labels.map((i) => parts[i]).filter((p) => p && p.x > 20 && p.x < W - 190 && p.y > 20 && p.y < H - 20);
        ctx!.beginPath();
        for (let k = 0; k < pts.length - 1; k++) {
          if (k % 3 === 2) continue; // a few separate constellations
          ctx!.moveTo(pts[k].x, pts[k].y); ctx!.lineTo(pts[k + 1].x, pts[k + 1].y);
        }
        ctx!.stroke();
        ctx!.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx!.fillStyle = 'rgba(226,232,240,0.85)';
        ctx!.strokeStyle = 'rgba(226,232,240,0.75)';
        pts.forEach((p, k) => {
          const s = 7, g = 9;
          ctx!.beginPath();
          // four corner brackets around the point
          ctx!.moveTo(p.x - g, p.y - g + s); ctx!.lineTo(p.x - g, p.y - g); ctx!.lineTo(p.x - g + s, p.y - g);
          ctx!.moveTo(p.x + g - s, p.y - g); ctx!.lineTo(p.x + g, p.y - g); ctx!.lineTo(p.x + g, p.y - g + s);
          ctx!.moveTo(p.x - g, p.y + g - s); ctx!.lineTo(p.x - g, p.y + g); ctx!.lineTo(p.x - g + s, p.y + g);
          ctx!.moveTo(p.x + g - s, p.y + g); ctx!.lineTo(p.x + g, p.y + g); ctx!.lineTo(p.x + g, p.y + g - s);
          ctx!.stroke();
          ctx!.fillRect(p.x - 1, p.y - 1, 2, 2);
          const f = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}`;
          ctx!.fillText(`${String(k + 1).padStart(2, '0')}  ${f((p.x - cx) / cx)} ${f((p.y - cy) / -cy)} ${f(p.z)}`, p.x + g + 5, p.y + 3);
        });
        ctx!.restore();
      }
      if (!still) raf = requestAnimationFrame(frame);
    }

    const onMove = (e: PointerEvent) => { const r = cv!.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; };
    const onLeave = () => { mouse.x = -9999; mouse.y = -9999; };
    const onScroll = () => { scroll = Math.min(1, Math.max(0, window.scrollY / (H || 1))); };
    let resizeT = 0;
    const onResize = () => { clearTimeout(resizeT); resizeT = window.setTimeout(() => { build(); if (still) frame(performance.now()); }, 150); };

    img = new Image();
    img.src = src;
    img.onload = () => {
      if (!alive) return;
      build();
      if (still) frame(performance.now()); else raf = requestAnimationFrame(frame);
      window.setTimeout(() => setShown(true), still ? 0 : 1500);
    };
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerleave', onLeave);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      alive = false; cancelAnimationFrame(raf); clearTimeout(resizeT);
      cv.removeEventListener('pointermove', onMove); cv.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onResize);
    };
  }, [src]);

  return (
    <section ref={wrap} className="intro" aria-label={`${title}: ${subtitle}`}>
      <canvas ref={canvas} className="intro-canvas" aria-hidden />
      <div className={`intro-text ${shown ? 'intro-text-on' : ''}`}>
        <p className="intro-kicker">Welcome to</p>
        <h1 className="intro-title">{title}</h1>
        {/* the name spelled out: the capitals light up W·A·S·A·B·I */}
        <p className="intro-acro" aria-label={subtitle}>
          <span><b>W</b>eb</span> <span><b>A</b>ssessment</span> <span>with</span> <span><b>S</b>ecure</span>{' '}
          <span><b>A</b>nti-cheating</span> <span><b>B</b>rowser</span> <span><b>I</b>ntegrity</span>
        </p>
        <p className="intro-sub">Online exams students can sit from anywhere, and teachers can trust.</p>
        <ul className="intro-points">
          <li><span aria-hidden>🔒</span>Locked-down exam screen</li>
          <li><span aria-hidden>📷</span>Camera &amp; tab checks</li>
          <li><span aria-hidden>🧑‍🏫</span>The teacher decides every warning</li>
        </ul>
        <span className="intro-actions">
          <a href="#start" className="intro-go intro-go-main">Get started <span aria-hidden>↓</span></a>
          <a href="/login" className="intro-go">Log in</a>
        </span>
      </div>
    </section>
  );
}
