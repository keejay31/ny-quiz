export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const num = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
export const secs = ms => (ms / 1000).toFixed(1).replace('.', ',') + '\u00a0с';
export function plural(n, one, few, many) {
  const a = n % 10, b = n % 100;
  const w = a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
  return `${n}\u00a0${w}`;
}

// Четыре варианта ответа: мандарин, ёлка, шар, звезда. Цвет поля задаёт класс c0…c3.
const segment = a => `<path transform="rotate(${a} 50 50)" d="M50 46 38.500 20Q50 13 61.500 20Z"/>`;
const SHAPES = [
  `<circle cx="50" cy="50" r="47"/><circle cx="50" cy="50" r="41" fill="var(--field)"/>${[0, 45, 90, 135, 180, 225, 270, 315].map(segment).join('')}`,
  '<path d="M50 2 74 32H63l20 27H69l23 30H56v10H44V89H8l23-30H17l20-27H26z"/>',
  '<path d="M42 3h16v12H42z"/><circle cx="50" cy="56" r="42"/><path fill="var(--field)" d="M8.500 50h83q1 6 0 12h-83q-1-6 0-12z"/>',
  '<path d="m50 3 14 31 34 4-25 23 7 34-30-17-30 17 7-34L2 38l34-4z"/>',
];
export const ornament = i => `<svg class="ornament" viewBox="0 0 100 100" aria-hidden="true">${SHAPES[i % 4]}</svg>`;

// Мандарин с наклейкой: внутрь наклейки кладётся QR-код или год
export const mandarin = sticker => `<div class="mandarin"><svg viewBox="0 0 200 200" aria-hidden="true">
  <ellipse cx="100" cy="106" rx="96" ry="90" fill="#FF8A1F"/>
  <path d="M100 20C104 2 128-12 158-6 152 14 126 26 100 20z" fill="#0B5D3B"/><path d="M96 24q0-12 6-20" stroke="#0B5D3B" stroke-width="5" fill="none"/>
  <g fill="#E86F0A">${[[30, 70], [22, 104], [34, 140], [60, 170], [100, 184], [142, 172], [168, 142], [180, 106], [172, 72], [58, 40], [142, 42], [46, 108], [156, 118], [100, 38]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.800"/>`).join('')}</g></svg>
  <div class="sticker">${sticker}</div></div>`;

// Уменьшает шрифт, пока слова не помещаются целиком по ширине, а текст по высоте родителя
export function fit(root) {
  const run = () => root.querySelectorAll('[data-fit]').forEach(el => {
    el.style.fontSize = '';
    let size = parseFloat(getComputedStyle(el).fontSize);
    const share = Number(el.dataset.fit) || 0;
    for (let i = 0; i < 40; i++) {
      const tall = share && el.offsetHeight > el.parentElement.clientHeight * share;
      if (el.scrollWidth <= el.clientWidth + 1 && !tall) break;
      size *= .95;
      el.style.fontSize = size + 'px';
    }
  });
  run();
  document.fonts?.load('900 40px "Sofia Sans Extra Condensed"', 'Жя').then(run, () => {});
}

// Экран не гаснет, пока страница открыта
export function keepAwake() {
  let lock = null;
  const ask = async () => {
    if (document.visibilityState !== 'visible' || !navigator.wakeLock || (lock && !lock.released)) return;
    try { lock = await navigator.wakeLock.request('screen'); } catch {}
  };
  document.addEventListener('visibilitychange', ask);
  document.addEventListener('pointerdown', ask);
  ask();
}
