// Настройки внешнего вида, звука и вибрации (хранятся в localStorage).
const KEY = 'chess_manager_settings_v1';

export const BOARDS = {
  brown: ['Классика', '#ead9b6', '#b08a5f'],
  green: ['Зелёная', '#eeeed2', '#769656'],
  blue: ['Синяя', '#dee3e6', '#8ca2ad'],
  gray: ['Серая', '#d9d9d9', '#8a8a8a'],
  purple: ['Фиолетовая', '#e8dff0', '#8b6bb0'],
  night: ['Ночная', '#5d6b7a', '#2f3b4a'],
  coral: ['Коралл', '#f6e3d3', '#d9825b'],
};

export const PIECES = {
  classic: ['Классика', '#ffffff', '#151515', 'solid'],
  gold: ['Золото и эбен', '#f4d36b', '#3a2a1a', 'solid'],
  duel: ['Синие и красные', '#69c0ff', '#ff6b6b', 'solid'],
  neon: ['Неон', '#7dffb0', '#c77dff', 'solid'],
  hollow: ['Контурные', '#ffffff', '#151515', 'hollow'],
};

const DEF = {
  board: 'brown', light: '#ead9b6', dark: '#b08a5f',
  pieces: 'classic', pw: '#ffffff', pb: '#151515', shape: 'solid', scale: 78,
  coords: true, hl: '#ffe13c',
  sound: true, vol: 0.7, vibrate: true,
  bookAuto: true, bookArrows: false,
};

export const settings = (() => {
  try { return { ...DEF, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEF }; }
})();

const lum = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
};
const outline = (hex) => (lum(hex) > 140 ? '#000' : '#fff');

let onChange = () => {};
export const onSettingsChange = (fn) => { onChange = fn; };

export function applySettings() {
  const r = document.documentElement.style;
  r.setProperty('--light', settings.light);
  r.setProperty('--dark', settings.dark);
  r.setProperty('--pw', settings.pw);
  r.setProperty('--pb', settings.pb);
  r.setProperty('--pwo', outline(settings.pw));
  r.setProperty('--pbo', outline(settings.pb));
  r.setProperty('--pscale', settings.scale / 100);
  r.setProperty('--hl', settings.hl);
  document.body.classList.toggle('no-coords', !settings.coords);
}

export function saveSettings() { save(); }
function save() {
  localStorage.setItem(KEY, JSON.stringify(settings));
  applySettings();
  onChange();
}

export function initSettingsUI() {
  const $ = (id) => document.getElementById(id);
  const dlg = $('settings');
  $('btnSettings').onclick = () => (dlg.open ? dlg.close() : dlg.show());
  $('btnSettingsClose').onclick = () => dlg.close();

  // Пресеты досок
  const bw = $('boardPresets'); bw.innerHTML = '';
  for (const [id, [name, l, d]] of Object.entries(BOARDS)) {
    const b = document.createElement('button');
    b.className = 'swatch'; b.dataset.id = id; b.title = name;
    b.innerHTML = `<i style="background:${l}"></i><i style="background:${d}"></i><span>${name}</span>`;
    b.onclick = () => { Object.assign(settings, { board: id, light: l, dark: d }); sync(); save(); };
    bw.appendChild(b);
  }
  $('colLight').oninput = (e) => { Object.assign(settings, { board: 'custom', light: e.target.value }); sync(); save(); };
  $('colDark').oninput = (e) => { Object.assign(settings, { board: 'custom', dark: e.target.value }); sync(); save(); };
  $('colHl').oninput = (e) => { settings.hl = e.target.value; save(); };

  // Пресеты фигур
  const pw = $('piecePresets'); pw.innerHTML = '';
  for (const [id, [name, w, b, shape]] of Object.entries(PIECES)) {
    const el = document.createElement('button');
    el.className = 'swatch piece'; el.dataset.id = id; el.title = name;
    const g = shape === 'hollow' ? '♘' : '♞';
    el.innerHTML = `<b style="color:${w};text-shadow:0 0 2px ${outline(w)},0 0 2px ${outline(w)}">${g}︎</b><b style="color:${b};text-shadow:0 0 2px ${outline(b)}">♞︎</b><span>${name}</span>`;
    el.onclick = () => { Object.assign(settings, { pieces: id, pw: w, pb: b, shape }); sync(); save(); };
    pw.appendChild(el);
  }
  $('colPw').oninput = (e) => { Object.assign(settings, { pieces: 'custom', pw: e.target.value }); sync(); save(); };
  $('colPb').oninput = (e) => { Object.assign(settings, { pieces: 'custom', pb: e.target.value }); sync(); save(); };
  $('optShape').onchange = (e) => { settings.shape = e.target.checked ? 'hollow' : 'solid'; settings.pieces = 'custom'; sync(); save(); };
  $('optScale').oninput = (e) => { settings.scale = +e.target.value; save(); };
  $('optCoords').onchange = (e) => { settings.coords = e.target.checked; save(); };

  // Звук и вибрация
  $('optSound').onchange = (e) => { settings.sound = e.target.checked; save(); };
  $('optVol').oninput = (e) => { settings.vol = +e.target.value / 100; save(); };
  $('optVibe').onchange = (e) => { settings.vibrate = e.target.checked; save(); if (e.target.checked && navigator.vibrate) navigator.vibrate(60); };
  if (!navigator.vibrate) $('vibeNote').hidden = false;
  $('btnReset').onclick = () => { Object.assign(settings, DEF); sync(); save(); };

  function sync() {
    for (const b of bw.children) b.classList.toggle('on', b.dataset.id === settings.board);
    for (const b of pw.children) b.classList.toggle('on', b.dataset.id === settings.pieces);
    $('colLight').value = settings.light; $('colDark').value = settings.dark; $('colHl').value = settings.hl;
    $('colPw').value = settings.pw; $('colPb').value = settings.pb;
    $('optShape').checked = settings.shape === 'hollow';
    $('optScale').value = settings.scale; $('optCoords').checked = settings.coords;
    $('optSound').checked = settings.sound; $('optVol').value = Math.round(settings.vol * 100);
    $('optVibe').checked = settings.vibrate;
  }
  sync();
}
