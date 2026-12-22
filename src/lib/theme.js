// 화면 테마: 기기마다 고른 것을 기억한다(서버에 저장하지 않는다). 색·질감은 src/themes/themes.css.
export const THEMES = [
  ['vault', '은행 금고', '#2a2f36', '#e6b93f'],
  ['shop', '은행 간판', '#f6ecd4', '#22346a'],
  ['navy', '남색 칠판', '#1c2b50', '#f4cf5c'],
  ['clay', '클레이 은행', '#f4e8d2', '#f2c22e'],
  ['chalk', '색분필 칠판', '#25282a', '#f29bb5'],
];
const KEY = 'economyTheme';
// 손글씨·둥근 글꼴은 그 테마를 쓸 때만 받는다
const FONTS = { navy: 'Gamja+Flower', chalk: 'Gamja+Flower', clay: 'Jua' };

export function currentTheme() {
  const id = document.documentElement.dataset.theme;
  return THEMES.some(([t]) => t === id) ? id : 'vault';
}

export function applyTheme(id) {
  document.documentElement.dataset.theme = id;
  const family = FONTS[id];
  if (family && !document.getElementById(`font-${family}`)) {
    const link = document.createElement('link');
    link.id = `font-${family}`;
    link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?family=${family}&display=swap`;
    document.head.appendChild(link);
  }
}

export function setTheme(id) {
  try { localStorage.setItem(KEY, id); } catch { /* 저장이 막힌 브라우저에서는 이번에만 바뀐다 */ }
  applyTheme(id);
}
