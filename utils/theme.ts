// utils/theme.ts — the look of WASABI, chosen per browser (localStorage). Dark is the original and the default.
// The exam screens are always "light", for every student (a calm, plain page while writing an exam).
export const THEMES = [
  { id: 'dark', label: 'Dark', icon: 'moon', hint: 'The original' },
  { id: 'light', label: 'Light', icon: 'sun', hint: 'Plain and bright' },
  { id: 'manga', label: 'Manga', icon: 'burst', hint: 'Black ink, comic panels' },
  { id: 'notebook', label: 'Notebook', icon: 'notebook', hint: 'Ruled paper, handwriting' },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];
export const THEME_KEY = 'wasabi.theme';

// the student's waiting room and exam, the practice result is not included; the teacher's test run of an exam
export const EXAM_PATH = /^\/student\/exams\/[^/]+(\/take)?\/?$|^\/teacher\/exams\/[^/]+\/test\/?/;

export function savedTheme(): ThemeId {
  try {
    const t = localStorage.getItem(THEME_KEY);
    if (THEMES.some((x) => x.id === t)) return t as ThemeId;
  } catch { /* private window: the default */ }
  return 'dark';
}

export function applyTheme(path = typeof location !== 'undefined' ? location.pathname : '/') {
  const t: ThemeId = EXAM_PATH.test(path) ? 'light' : savedTheme();
  const html = document.documentElement;
  html.dataset.theme = t;
  html.classList.toggle('light-ui', t !== 'dark');
}

export function setTheme(t: ThemeId) {
  try { localStorage.setItem(THEME_KEY, t); } catch { /* still applied for this page */ }
  applyTheme();
  window.dispatchEvent(new Event('wasabi-theme'));
}

// runs in <head> before the page paints (no flash of the wrong theme); same rules as applyTheme
export const THEME_BOOT = `(function(){try{var t=localStorage.getItem('${THEME_KEY}');if(['dark','light','manga','notebook'].indexOf(t)<0)t='dark';` +
  `if(${EXAM_PATH.toString()}.test(location.pathname))t='light';var h=document.documentElement;h.setAttribute('data-theme',t);` +
  `if(t!=='dark')h.classList.add('light-ui');}catch(e){}})();`;
