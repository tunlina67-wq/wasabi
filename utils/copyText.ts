// utils/copyText.ts   (browser side)
// Copy text to the clipboard. The clipboard API only works on HTTPS (and localhost); on a plain-http address or when it is
// blocked, an older copy method is tried, and as a last resort the text is shown so it can be copied by hand.
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* blocked: try the older way */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (ok) return true;
  } catch { /* not supported */ }
  window.prompt('Copy this:', text);
  return false;
}
