// utils/pdfPages.ts   (browser only)
// Open-book files are shown to students as pictures inside the exam page (a PDF viewer would take focus away from the
// exam, which counts as leaving it). So the teacher's browser turns a PDF into one picture per page before uploading,
// and makes big photos smaller. pdf.js runs its worker from /pdfjs/pdf.worker.min.mjs (copied from pdfjs-dist).

const MAX_BYTES = 3.8 * 1024 * 1024; // the server takes up to 4 MB per picture
const MAX_WIDTH = 1600;               // sharp enough to read, small enough to load fast

export type Picture = { name: string; dataUrl: string };

const bytesOf = (dataUrl: string) => Math.ceil((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75);

// a canvas as a JPEG under the size limit
function canvasToPicture(canvas: HTMLCanvasElement): string {
  for (const q of [0.88, 0.78, 0.66, 0.55]) {
    const url = canvas.toDataURL('image/jpeg', q);
    if (bytesOf(url) <= MAX_BYTES) return url;
  }
  throw new Error('This page is too large even after shrinking it');
}

// a photo / scan: kept as it is when small, otherwise shrunk to MAX_WIDTH
export async function imageToPicture(file: File): Promise<Picture> {
  const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(file); });
  if (file.size <= MAX_BYTES && /^data:image\/(png|jpeg|webp);/.test(url)) return { name: file.name, dataUrl: url };
  const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Not a picture')); i.src = url; });
  const scale = Math.min(1, MAX_WIDTH / img.naturalWidth);
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return { name: file.name.replace(/\.\w+$/, '') + '.jpg', dataUrl: canvasToPicture(c) };
}

// a PDF: one picture per page (at most maxPages), with progress
export async function pdfToPictures(file: File, maxPages: number, onPage?: (done: number, total: number) => void): Promise<Picture[]> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const total = Math.min(doc.numPages, maxPages);
  const base = file.name.replace(/\.pdf$/i, '');
  const out: Picture[] = [];
  for (let n = 1; n <= total; n++) {
    const page = await doc.getPage(n);
    const v1 = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(2.5, MAX_WIDTH / v1.width) });
    const c = document.createElement('canvas');
    c.width = Math.floor(viewport.width); c.height = Math.floor(viewport.height);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    out.push({ name: `${base} — page ${n}${doc.numPages > 1 ? ` of ${doc.numPages}` : ''}.jpg`, dataUrl: canvasToPicture(c) });
    page.cleanup();
    onPage?.(n, total);
  }
  await doc.destroy();
  return out;
}

// a Word .docx or a .txt: kept as text (simple HTML), so it stays sharp and searchable and students can scroll it.
// (An old .doc cannot be read in the browser: save it as .docx or PDF.)
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const htmlDataUrl = (html: string) => {
  const bytes = new TextEncoder().encode(html);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:text/html;base64,${btoa(bin)}`;
};
export async function docToPicture(file: File): Promise<Picture> {
  let html: string;
  if (/\.docx$/i.test(file.name)) {
    const mammoth = await import('mammoth/mammoth.browser');
    html = (await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() })).value;
  } else if (/\.(txt|md|csv)$/i.test(file.name) || file.type.startsWith('text/')) {
    html = `<pre>${esc(await file.text())}</pre>`;
  } else throw new Error('not a .docx or .txt');
  if (!html.trim()) throw new Error('the document is empty');
  const dataUrl = htmlDataUrl(html);
  if (bytesOf(dataUrl) > MAX_BYTES) throw new Error('larger than 4 MB with its pictures: save it as a PDF instead');
  return { name: file.name, dataUrl };
}
