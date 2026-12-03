// Журнал партий и анализатор «какие дебюты я играю».
import { Chess } from 'chess.js';
import { statsOpening, OPENINGS } from './openings.js';

const KEY = 'chess_manager_games_v1';
const NICK = 'chess_manager_nick';
const $ = (id) => document.getElementById(id);

/* ---------- хранилище ---------- */
export function loadGames() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
}
function storeGames(list) { localStorage.setItem(KEY, JSON.stringify(list.slice(-3000))); }

/** Добавить партии (без дублей по id). Возвращает число новых. */
export function addGames(items) {
  const all = loadGames();
  const ids = new Set(all.map((g) => g.id));
  let n = 0;
  for (const g of items) { if (!ids.has(g.id)) { all.push(g); ids.add(g.id); n++; } }
  storeGames(all);
  return n;
}

/** Сохранить партию против бота. result: 'W'|'L'|'D'|'*' */
export function saveAppGame({ id, color, result, moves, level }) {
  if (moves.length < 6) return;
  addGames([{ id, src: 'app', date: Date.now(), color, result, moves, level }]);
}

/* ---------- импорт ---------- */
function resultFor(color, winner) { // winner: 'white' | 'black' | undefined(draw)
  if (!winner) return 'D';
  return (winner === 'white') === (color === 'w') ? 'W' : 'L';
}

export async function importLichess(user, max = 300) {
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=${max}&moves=true&opening=true&finished=true`;
  const res = await fetch(url, { headers: { Accept: 'application/x-ndjson' } });
  if (!res.ok) throw new Error(`lichess ответил ${res.status}`);
  const text = await res.text();
  const out = [];
  const u = user.toLowerCase();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let g; try { g = JSON.parse(line); } catch { continue; }
    if (g.variant && g.variant !== 'standard') continue;
    const wn = g.players?.white?.user?.name?.toLowerCase();
    const bn = g.players?.black?.user?.name?.toLowerCase();
    const color = wn === u ? 'w' : bn === u ? 'b' : null;
    const moves = (g.moves || '').split(' ').filter(Boolean);
    if (!color || moves.length < 4) continue;
    out.push({ id: 'li_' + g.id, src: 'lichess', date: g.createdAt, color, result: resultFor(color, g.winner), moves, extName: g.opening?.name });
  }
  return out;
}

export function parsePgnGames(text, nick) {
  const chunks = text.replace(/\r/g, '').split(/\n\s*\n(?=\[Event )/);
  const n = nick.toLowerCase();
  const out = [];
  let skipped = 0;
  for (const c of chunks) {
    const h = (tag) => (c.match(new RegExp(`\\[${tag} "([^"]*)"\\]`)) || [])[1] || '';
    const w = h('White').toLowerCase(); const b = h('Black').toLowerCase();
    const color = w === n ? 'w' : b === n ? 'b' : null;
    if (!color) { skipped++; continue; }
    const r = h('Result');
    const result = r === '1-0' ? resultFor(color, 'white') : r === '0-1' ? resultFor(color, 'black') : r === '1/2-1/2' ? 'D' : '*';
    try {
      const g = new Chess(); g.loadPgn(c);
      const moves = g.history();
      if (moves.length < 4) continue;
      const site = h('Site'); const date = Date.parse((h('UTCDate') || h('Date')).replace(/\./g, '-')) || Date.now();
      out.push({ id: 'pgn_' + (site || `${w}-${b}-${date}`) + '_' + moves.length, src: 'pgn', date, color, result, moves });
    } catch { skipped++; }
  }
  return { games: out, skipped };
}

/* ---------- агрегирование ---------- */
const family = (name) => name.split(/[:(]/)[0].trim();
const famKey = (name) => family(name).replace(/ (партия|защита)$/, '');

function classify(g) {
  const op = statsOpening(g.moves);
  if (op) return { fam: famKey(op.name), disp: family(op.name), name: op.name, op };
  if (g.extName) return { fam: famKey(g.extName) + ' *', disp: family(g.extName) + ' *', name: g.extName + ' *', op: null };
  const o = `Другое (1.${g.moves[0]})`;
  return { fam: o, disp: o, name: o, op: null };
}

const blank = () => ({ n: 0, w: 0, d: 0, l: 0 });
function bump(s, r) { s.n++; if (r === 'W') s.w++; else if (r === 'D') s.d++; else if (r === 'L') s.l++; }
const decided = (s) => s.w + s.d + s.l;
const score = (s) => (decided(s) ? (s.w + s.d / 2) / decided(s) : null);

export function aggregate(games, color) {
  const fams = new Map();
  const mine = games.filter((g) => g.color === color);
  for (const g of mine) {
    const c = classify(g);
    if (!fams.has(c.fam)) fams.set(c.fam, { ...blank(), name: c.disp, vars: new Map() });
    const f = fams.get(c.fam); bump(f, g.result);
    if (!f.vars.has(c.name)) f.vars.set(c.name, { ...blank(), name: c.name, op: c.op });
    bump(f.vars.get(c.name), g.result);
  }
  return { total: mine.length, fams: [...fams.values()].sort((a, b) => b.n - a.n) };
}

/* ---------- интерфейс ---------- */
let onTrain = () => {};
let filter = { src: 'all', color: 'all' };
const pct = (x) => Math.round(x * 100);
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

export function initStatsUI({ train }) {
  onTrain = train;
  $('panel-stats').innerHTML = `
    <div class="muted small">Здесь собирается статистика ваших дебютов: партии с ботом сохраняются сами, остальные можно загрузить.</div>
    <div class="row"><input id="stUser" placeholder="Ник на lichess" />
      <button id="stLichess" class="primary">Загрузить с lichess</button></div>
    <details><summary>Импорт из PGN-файла</summary>
      <div class="muted small">На lichess: профиль → «Скачать/Экспорт партий». Ник выше должен совпадать с ником в PGN.</div>
      <input type="file" id="stFile" accept=".pgn,text/plain" />
      <textarea id="stPgn" rows="4" placeholder="…или вставьте PGN сюда"></textarea>
      <button id="stPgnBtn">Импортировать PGN</button></details>
    <div class="row">
      <select id="stSrc"><option value="all">Все источники</option><option value="app">Партии с ботом</option><option value="lichess">lichess</option><option value="pgn">PGN</option></select>
      <select id="stColor"><option value="all">Оба цвета</option><option value="w">Белые</option><option value="b">Чёрные</option></select>
      <button id="stClear" title="Удалить все сохранённые партии">Очистить</button>
    </div>
    <div id="stMsg" class="muted small"></div>
    <div id="stOut"></div>`;
  $('stUser').value = localStorage.getItem(NICK) || '';
  const msg = (t) => ($('stMsg').textContent = t);
  const nick = () => { const v = $('stUser').value.trim(); if (v) localStorage.setItem(NICK, v); return v; };

  $('stLichess').onclick = async () => {
    const u = nick(); if (!u) return msg('Введите ник на lichess.');
    msg('Загружаю партии…'); $('stLichess').disabled = true;
    try {
      const games = await importLichess(u);
      const n = addGames(games);
      msg(games.length ? `Загружено партий: ${games.length}, новых: ${n}.` : 'Подходящих партий не найдено (нужны завершённые обычные партии).');
    } catch (e) {
      msg(`Не удалось загрузить с lichess (${e.message}). Скачайте партии файлом PGN и импортируйте ниже.`);
    }
    $('stLichess').disabled = false; renderStats();
  };
  const doPgn = (text) => {
    const u = nick(); if (!u) return msg('Введите ваш ник (как в PGN) — по нему определяется ваш цвет.');
    const { games, skipped } = parsePgnGames(text, u);
    const n = addGames(games);
    msg(`PGN: найдено ваших партий ${games.length}, новых ${n}${skipped ? `, пропущено чужих/битых: ${skipped}` : ''}.`);
    renderStats();
  };
  $('stPgnBtn').onclick = () => doPgn($('stPgn').value);
  $('stFile').onchange = async (e) => { const f = e.target.files[0]; if (f) doPgn(await f.text()); e.target.value = ''; };
  $('stSrc').onchange = (e) => { filter.src = e.target.value; renderStats(); };
  $('stColor').onchange = (e) => { filter.color = e.target.value; renderStats(); };
  $('stClear').onclick = () => { if (confirm('Удалить все сохранённые партии и статистику?')) { storeGames([]); msg('Журнал очищен.'); renderStats(); } };
}

function bar(s) {
  const t = s.w + s.d + s.l || 1;
  return `<span class="wdl"><i class="w" style="width:${(s.w / t) * 100}%"></i><i class="d" style="width:${(s.d / t) * 100}%"></i><i class="l" style="width:${(s.l / t) * 100}%"></i></span>`;
}

export function renderStats() {
  const out = $('stOut'); if (!out) return;
  const games = loadGames().filter((g) => filter.src === 'all' || g.src === filter.src);
  if (!games.length) {
    out.innerHTML = '<div class="fb info"><b class="t">Пока пусто</b><div class="bd">Сыграйте партию с ботом (она сохранится сама) или загрузите свои партии с lichess.</div></div>';
    return;
  }
  const colors = filter.color === 'all' ? ['w', 'b'] : [filter.color];
  let html = `<div class="muted small">Партий в журнале: ${games.length}</div>`;
  const insights = [];
  for (const c of colors) {
    const a = aggregate(games, c);
    if (!a.total) continue;
    const top = a.fams[0];
    const cname = c === 'w' ? 'Белыми' : 'Чёрными';
    insights.push(`${cname} вы чаще всего играете <b>${esc(top.name)}</b> — ${top.n} из ${a.total} партий (${pct(top.n / a.total)}%).`);
    const ranked = a.fams.filter((f) => decided(f) >= 3 && !f.name.startsWith('Другое'));
    if (ranked.length >= 2) {
      const best = [...ranked].sort((x, y) => score(y) - score(x))[0];
      const worst = [...ranked].sort((x, y) => score(x) - score(y))[0];
      if (best !== worst) insights.push(`${cname}: лучше всего идёт «${esc(best.name)}» (${pct(score(best))}% очков), хуже всего — «${esc(worst.name)}» (${pct(score(worst))}%) — стоит подучить.`);
    }
    html += `<h4>${c === 'w' ? '⚪ За белых' : '⚫ За чёрных'} · ${a.total}</h4>`;
    for (const f of a.fams.slice(0, 12)) {
      const sc = score(f);
      html += `<details class="fam"><summary><span class="fn">${esc(f.name)}</span><span class="fc">${f.n} · ${pct(f.n / a.total)}%</span>
        ${bar(f)}<span class="muted small">${sc == null ? 'нет итогов' : `${pct(sc)}% очков (+${f.w} =${f.d} −${f.l})`}</span></summary>`;
      for (const v of [...f.vars.values()].sort((x, y) => y.n - x.n)) {
        const can = v.op && !v.op.hide;
        html += `<div class="var"><span>${esc(v.name)}</span><span class="muted small">${v.n} · +${v.w} =${v.d} −${v.l}</span>${can ? `<button data-op="${OPENINGS.indexOf(v.op)}">🎯</button>` : ''}</div>`;
      }
      html += '</details>';
    }
  }
  out.innerHTML = (insights.length ? `<div class="fb best"><b class="t">Ваш стиль</b><div class="bd">${insights.join('<br>')}</div></div>` : '') + html;
  out.querySelectorAll('button[data-op]').forEach((b) => { b.onclick = () => onTrain(OPENINGS[+b.dataset.op]); });
}
