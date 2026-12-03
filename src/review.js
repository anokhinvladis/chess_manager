// Разбор партии (график оценки, точность, критические моменты) и тренировка на своих ошибках.
import { Chess } from 'chess.js';
import { winPct, fmtEval, classify, winLoss, moveAccuracy } from './engine.js';
import { loadGames } from './stats.js';
import { openingName } from './openings.js';
import { play } from './feedback.js';

const PKEY = 'chess_manager_puzzles_v1';
const DAY = 864e5;
const STEPS = [0, 1, 3, 7, 14, 30]; // интервалы повторения (дни) по «коробкам»
const SYM = { best: '★', good: '✓', inacc: '?!', mistake: '?', blunder: '??' };
const NAME = { inacc: 'Неточность', mistake: 'Ошибка', blunder: 'Грубая ошибка' };

const loadPz = () => { try { return JSON.parse(localStorage.getItem(PKEY) || '[]'); } catch { return []; } };
const savePz = (l) => localStorage.setItem(PKEY, JSON.stringify(l.slice(-500)));
const $ = (id) => document.getElementById(id);

let api = null;
let R = null;          // результат разбора
let prog = null;       // {i, n} — идёт анализ
let token = 0;

export function initReview(a) { api = a; }

const uciOf = (m) => m.from + m.to + (m.promotion || '');
const sanFrom = (fen, uci) => { try { return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san; } catch { return uci; } };
const terminal = (c) => ({ cp: c.isCheckmate() ? (c.turn() === 'b' ? 10000 : -10000) : 0, mate: null, best: null, depth: 99 });

/* ---------- анализ партии ---------- */
export async function analyzeGame({ moves, color, id }) {
  const my = ++token;
  const g = new Chess(); const fens = [g.fen()]; const verbose = [];
  try { for (const m of moves) { verbose.push(g.move(m)); fens.push(g.fen()); } } catch { api.feed('mistake', 'Партия не читается', 'Не удалось воспроизвести ходы.'); return; }
  api.saveGame();
  R = null; prog = { i: 0, n: fens.length };
  api.S.mode = 'review'; api.S.botTok++;
  renderReview();
  const evals = [];
  for (let i = 0; i < fens.length; i++) {
    const c = new Chess(fens[i]);
    evals[i] = c.isGameOver() ? terminal(c) : await api.analyst.analyze(fens[i], { movetime: 250 });
    if (my !== token) return;
    if (!evals[i]) evals[i] = { cp: 0, best: null };
    prog.i = i + 1;
    const el = $('rvProg'); if (el) { el.value = prog.i; el.max = prog.n; }
  }
  const ann = []; const acc = { w: [], b: [] }; const counts = { w: { inacc: 0, mistake: 0, blunder: 0 }, b: { inacc: 0, mistake: 0, blunder: 0 } };
  const puzzles = loadPz(); const ids = new Set(puzzles.map((p) => p.id)); let added = 0;
  for (let i = 0; i < verbose.length; i++) {
    const side = i % 2 === 0 ? 'w' : 'b';
    const b = evals[i]; const a = evals[i + 1];
    const loss = winLoss(side, b.cp, a.cp);
    const cls = classify(loss, b.best === uciOf(verbose[i]));
    const bestSan = b.best ? sanFrom(fens[i], b.best) : '';
    ann[i] = { cls, loss, bestSan, best: b.best };
    acc[side].push(moveAccuracy(loss));
    if (counts[side][cls] != null) counts[side][cls]++;
    if (color === side && (cls === 'mistake' || cls === 'blunder') && b.best && !terminal(new Chess(fens[i])).cp) {
      const pid = `${id}#${i}`;
      if (!ids.has(pid)) { puzzles.push({ id: pid, fen: fens[i], color: side, best: b.best, bestSan, played: verbose[i].san, bestCp: b.cp, box: 0, due: 0 }); added++; }
    }
  }
  savePz(puzzles);
  const avg = (l) => (l.length ? l.reduce((x, y) => x + y, 0) / l.length : null);
  R = { moves, color, id, fens, evals, ann, idx: fens.length - 1, acc: { w: avg(acc.w), b: avg(acc.b) }, counts, added, verbose };
  prog = null;
  if (color) api.S.orient = color;
  showPly(R.idx);
  api.closeSheet();
  if (added) api.feed('info', 'Ошибки сохранены', `Добавлено задач для тренировки: ${added}. Откройте «Разбор» → «Тренировать ошибки».`);
}

export function showPly(idx, { arrow = false } = {}) {
  if (!R) return;
  const S = api.S;
  R.idx = Math.max(0, Math.min(R.fens.length - 1, idx));
  S.mode = 'review';
  S.game = new Chess();
  for (let k = 0; k < R.idx; k++) S.game.move(R.moves[k]);
  S.annot = R.ann.slice(0, R.idx);
  S.arrows = []; S.sel = null; S.targets = [];
  if (arrow) {
    const e = R.evals[R.idx];
    if (e && e.best) S.arrows = [{ id: 'best', from: e.best.slice(0, 2), to: e.best.slice(2, 4), color: '#3fb27f' }];
  }
  api.updateEvalBar(R.evals[R.idx]);
  api.render();
  renderReview();
}
export const reviewStep = (d) => R && showPly(R.idx + d);
export function reviewHint() { if (R) showPly(Math.max(0, R.idx - 1), { arrow: true }); }
export const reviewActive = () => !!R;

/* ---------- интерфейс панели ---------- */
const pct = (x) => (x == null ? '—' : Math.round(x) + '%');

export function renderReview() {
  renderBar();
  const box = $('panel-review'); if (!box) return;
  if (api.S.drill) return renderDrill(box);
  if (prog) {
    box.innerHTML = `<b>Анализирую партию…</b><progress id="rvProg" value="${prog.i}" max="${prog.n}"></progress>
      <div class="muted small">Stockfish оценивает каждую позицию (~0,25 сек на ход).</div><button id="rvCancel">Отмена</button>`;
    $('rvCancel').onclick = () => { token++; prog = null; renderReview(); };
    return;
  }
  if (R) return renderResult(box);
  renderList(box);
}

function renderList(box) {
  const pz = loadPz(); const due = pz.filter((p) => p.due <= Date.now()).length;
  const cur = api.S.game.history();
  const games = loadGames().slice().reverse().slice(0, 20);
  let html = `<div class="fb info"><b class="t">Тренировка на ошибках</b><div class="bd">Задач из ваших партий: <b>${pz.length}</b>, пора повторить: <b>${due}</b>.
    Сюда попадают ходы, где вы сделали ошибку: найдите лучший ход сами.</div>
    <div class="acts"><button class="primary" id="rvDrill" ${due ? '' : 'disabled'}>▶ Тренировать ошибки</button></div></div>
    <b>Разобрать партию</b>`;
  if (cur.length >= 4) html += `<button class="op" data-cur="1"><span>Текущая партия</span><small>${cur.length} полуходов</small></button>`;
  for (const g of games) {
    const op = openingName(g.moves);
    html += `<button class="op" data-id="${g.id}"><span>${op ? op.name : 'Без названия'}</span><small>${new Date(g.date).toLocaleDateString('ru')} · ${g.color === 'w' ? '⚪' : '⚫'} · ${{ W: 'победа', L: 'поражение', D: 'ничья', '*': 'не закончена' }[g.result]}</small></button>`;
  }
  if (!games.length && cur.length < 4) html += '<div class="muted small">Пока нет партий. Сыграйте с ботом — партия появится здесь, и её можно будет разобрать.</div>';
  box.innerHTML = html;
  $('rvDrill').onclick = startDrill;
  box.querySelectorAll('button[data-id]').forEach((b) => (b.onclick = () => {
    const g = loadGames().find((x) => x.id === b.dataset.id);
    if (g) analyzeGame({ moves: g.moves, color: g.color, id: g.id });
  }));
  const cb = box.querySelector('button[data-cur]');
  if (cb) cb.onclick = () => {
    const S = api.S;
    const color = S.mode === 'bot' || S.mode === 'review' ? S.userColor : null;
    const id = 'cur_' + Date.now();
    analyzeGame({ moves: S.game.history(), color, id });
  };
}

function chart(id = 'rvChart', H = 70) {
  const n = R.evals.length; const W = 300;
  const xy = (e, i) => [(i / Math.max(1, n - 1)) * W, H * (1 - winPct(e.cp) / 100)];
  const pts = R.evals.map(xy);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  let dots = '';
  R.ann.forEach((a, i) => {
    if (a.cls === 'mistake' || a.cls === 'blunder' || a.cls === 'inacc') {
      const p = pts[i + 1];
      dots += `<circle cx="${p[0]}" cy="${p[1]}" r="${a.cls === 'inacc' ? 2 : 3.2}" fill="var(--${a.cls})" stroke="#000" stroke-width=".6"/>`;
    }
  });
  const cx = pts[R.idx][0];
  return `<svg id="${id}" class="rvchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    <rect width="${W}" height="${H}" fill="#2b2f36"/>
    <path d="${line} L${W},${H} L0,${H} Z" fill="#d8dadf"/>
    <line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}" stroke="#777" stroke-dasharray="3 3" stroke-width=".7"/>
    <path d="${line}" fill="none" stroke="#fff" stroke-width="1"/>${dots}
    <line x1="${cx}" y1="0" x2="${cx}" y2="${H}" stroke="var(--accent)" stroke-width="1.4"/></svg>`;
}

function renderResult(box) {
  const side = (c, label) => `<div class="rvside"><b>${label}</b><span class="acc">${pct(R.acc[c])}</span>
    <span class="muted small">?! ${R.counts[c].inacc} · ? ${R.counts[c].mistake} · ?? ${R.counts[c].blunder}</span></div>`;
  const you = (c) => (R.color === c ? ' (вы)' : '');
  const i = R.idx; const a = i > 0 ? R.ann[i - 1] : null;
  let info = '<div class="muted small">Листайте ходы кнопками или касанием по графику.</div>';
  if (a) {
    const mv = R.verbose[i - 1]; const num = `${Math.floor((i - 1) / 2) + 1}${(i - 1) % 2 === 0 ? '.' : '...'} ${mv.san}`;
    info = `<div class="fb ${a.cls}"><b class="t">${num} ${SYM[a.cls]} · ${a.cls === 'best' ? 'лучший ход' : a.cls === 'good' ? 'хороший ход' : NAME[a.cls]}</b>
      <div class="bd">${a.cls === 'best' || a.cls === 'good' ? '' : `Лучше было <b>${a.bestSan}</b>. `}Оценка позиции: ${fmtEval(R.evals[i])}</div>
      ${a.cls === 'best' || a.cls === 'good' ? '' : '<div class="acts"><button id="rvShow">Показать лучший ход</button></div>'}</div>`;
  }
  const key = R.ann.map((x, k) => ({ x, k })).filter(({ x, k }) => (x.cls === 'blunder' || x.cls === 'mistake') && (!R.color || (k % 2 === 0 ? 'w' : 'b') === R.color));
  const keyHtml = key.length
    ? key.slice(0, 12).map(({ x, k }) => `<button class="op" data-ply="${k + 1}"><span>${Math.floor(k / 2) + 1}${k % 2 ? '...' : '.'} ${R.verbose[k].san} ${SYM[x.cls]}</span><small>лучше ${x.bestSan}</small></button>`).join('')
    : '<div class="muted small">Серьёзных ошибок не найдено — отличная партия!</div>';
  box.innerHTML = `<div class="rvsum">${side('w', 'Белые' + you('w'))}${side('b', 'Чёрные' + you('b'))}</div>
    ${chart()}
    <div class="row nav"><button id="rvFirst">⏮</button><button id="rvPrev">◀</button><span class="muted small" style="align-self:center">ход ${i} из ${R.fens.length - 1}</span><button id="rvNext">▶</button><button id="rvLast">⏭</button></div>
    ${info}<b>Критические моменты${R.color ? ' (ваши)' : ''}</b>${keyHtml}
    <div class="row"><button id="rvBack">← К списку партий</button></div>`;
  $('rvFirst').onclick = () => showPly(0); $('rvLast').onclick = () => showPly(R.fens.length - 1);
  $('rvPrev').onclick = () => reviewStep(-1); $('rvNext').onclick = () => reviewStep(1);
  const sh = $('rvShow'); if (sh) sh.onclick = reviewHint;
  box.querySelectorAll('button[data-ply]').forEach((b) => (b.onclick = () => { showPly(+b.dataset.ply); api.closeSheet(); }));
  $('rvBack').onclick = () => { R = null; token++; renderReview(); };
  bindChart($('rvChart'));
}

function bindChart(svg) {
  if (!svg) return;
  const at = (e) => { const r = svg.getBoundingClientRect(); showPly(Math.round(((e.clientX - r.left) / r.width) * (R.fens.length - 1))); };
  svg.onpointerdown = (e) => { svg.setPointerCapture(e.pointerId); at(e); };
  svg.onpointermove = (e) => { if (e.buttons) at(e); };
}

/** Компактная панель под доской (для телефона): график + навигация. */
function renderBar() {
  const bar = $('rvbar'); if (!bar) return;
  if (!R || api.S.mode !== 'review') { bar.innerHTML = ''; return; }
  const i = R.idx; const a = i > 0 ? R.ann[i - 1] : null;
  const txt = a ? `${Math.floor((i - 1) / 2) + 1}${(i - 1) % 2 ? '...' : '.'} ${R.verbose[i - 1].san} <b class="c-${a.cls}">${SYM[a.cls]}</b>${a.cls === 'best' || a.cls === 'good' ? '' : ` · лучше ${a.bestSan}`}` : 'Начало партии';
  bar.innerHTML = `${chart('rvChart2', 40)}
    <div class="row nav"><button id="rbFirst">⏮</button><button id="rbPrev">◀</button><span class="rvtxt">${txt}</span><button id="rbNext">▶</button><button id="rbLast">⏭</button></div>
    <div class="muted small rvacc">Точность: белые ${pct(R.acc.w)} · чёрные ${pct(R.acc.b)}${a && a.cls !== 'best' && a.cls !== 'good' ? ' · <a href="#" id="rbShow">показать лучший</a>' : ''}</div>`;
  $('rbFirst').onclick = () => showPly(0); $('rbLast').onclick = () => showPly(R.fens.length - 1);
  $('rbPrev').onclick = () => reviewStep(-1); $('rbNext').onclick = () => reviewStep(1);
  const sh = $('rbShow'); if (sh) sh.onclick = (e) => { e.preventDefault(); reviewHint(); };
  bindChart($('rvChart2'));
}

window.addEventListener('keydown', (e) => {
  if (!R || api.S.mode !== 'review') return;
  if (e.key === 'ArrowLeft') reviewStep(-1); else if (e.key === 'ArrowRight') reviewStep(1);
});

/* ---------- тренировка на ошибках ---------- */
export function startDrill() {
  const due = loadPz().filter((p) => p.due <= Date.now()).sort((a, b) => a.box - b.box || a.due - b.due);
  if (!due.length) return;
  token++; R = null; prog = null;
  api.S.drill = { queue: due.map((p) => p.id), total: due.length, solved: 0, failed: 0, cur: null, tries: 0, done: false, checking: false, revealed: false };
  api.S.mode = 'drill';
  nextPuzzle();
}

function nextPuzzle() {
  const S = api.S; const d = S.drill;
  if (!d.queue.length) return endDrill();
  const p = loadPz().find((x) => x.id === d.queue[0]);
  if (!p) { d.queue.shift(); return nextPuzzle(); }
  d.cur = p; d.tries = 0; d.done = false; d.revealed = false;
  S.game = new Chess(p.fen); S.annot = []; S.arrows = []; S.sel = null; S.targets = [];
  S.orient = p.color; S.userColor = p.color;
  api.updateEvalBar({ cp: p.bestCp });
  api.render(); renderReview();
  api.closeSheet();
  api.feed('info', `Задача ${d.total - d.queue.length + 1} из ${d.total}`,
    `Вы играли ${p.color === 'w' ? 'белыми' : 'чёрными'} и сыграли <b>${p.played}</b> — это была ошибка. Найдите лучший ход.`,
    [['💡 Подсказка', drillHint], ['Пропустить', () => finish(false)]]);
}

function endDrill() {
  const S = api.S; const d = S.drill; S.drill = null; S.mode = 'review';
  api.feed('best', 'Тренировка окончена', `Решено верно: ${d.solved} из ${d.total}.`);
  renderReview();
}

export function drillHint() {
  const d = api.S.drill; if (!d || d.done) return;
  const p = d.cur;
  api.S.arrows = [{ id: 'hint', from: p.best.slice(0, 2), to: p.best.slice(2, 4), color: '#4da3ff' }];
  d.revealed = true;
  api.drawArrows();
  api.feed('info', 'Подсказка', `Лучший ход: <b>${p.bestSan}</b>. Сделайте его на доске.`);
}

function finish(ok, note = '') {
  const S = api.S; const d = S.drill; const p = d.cur;
  const all = loadPz(); const me = all.find((x) => x.id === p.id);
  if (me) {
    if (ok && !d.revealed && d.tries === 0) { me.box = Math.min(5, me.box + 1); me.due = Date.now() + STEPS[me.box] * DAY; }
    else if (ok) { me.due = Date.now() + 10 * 60 * 1000; }
    else { me.box = 0; me.due = Date.now() + 10 * 60 * 1000; }
    savePz(all);
  }
  d.queue.shift(); d.done = true;
  if (ok) d.solved++; else d.failed++;
  const next = d.queue.length ? 'Дальше ▶' : 'Завершить';
  if (!ok) {
    S.arrows = [{ id: 'best', from: p.best.slice(0, 2), to: p.best.slice(2, 4), color: '#3fb27f' }]; api.drawArrows();
    api.feed('mistake', 'Правильный ход', `Нужно было <b>${p.bestSan}</b>. Задача вернётся позже.`, [[next, nextPuzzle]]);
  } else api.feed('best', 'Верно! ✓', note, [[next, nextPuzzle]]);
  renderReview();
}

export async function drillMove(m) {
  const S = api.S; const d = S.drill; if (!d || d.done || d.checking) return;
  const p = d.cur; const uci = uciOf(m);
  if (uci === p.best) { S.game.move({ from: m.from, to: m.to, promotion: m.promotion }); S.arrows = []; S.sel = null; S.targets = []; play('move'); api.render(); return finish(true); }
  d.checking = true;
  const c = new Chess(p.fen); c.move({ from: m.from, to: m.to, promotion: m.promotion });
  const r = c.isGameOver() ? terminal(c) : await api.analyst.analyze(c.fen(), { movetime: 400 });
  d.checking = false;
  if (!r || !S.drill || S.drill.cur !== p) return;
  if (winLoss(p.color, p.bestCp, r.cp) < 4) {
    S.game.move({ from: m.from, to: m.to, promotion: m.promotion }); S.sel = null; S.targets = []; play('move'); api.render();
    return finish(true, `Тоже хороший ход, но лучший — <b>${p.bestSan}</b>.`);
  }
  d.tries++; S.sel = null; S.targets = []; play('error'); api.render();
  if (d.tries >= 2) { api.feed('mistake', 'Не то', `Это не лучший ход. Покажу решение.`); finish(false); }
  else api.feed('mistake', 'Не то', 'Подумайте ещё. Что даёт соперник? Есть вторая попытка.', [['💡 Подсказка', drillHint], ['Пропустить', () => finish(false)]]);
}

function renderDrill(box) {
  const d = api.S.drill;
  box.innerHTML = `<b>Тренировка на ошибках</b>
    <progress value="${d.total - d.queue.length}" max="${d.total}"></progress>
    <div class="muted small">Осталось: ${d.queue.length} · верно: ${d.solved} · мимо: ${d.failed}</div>
    <div class="row"><button id="drHint">💡 Подсказка</button><button id="drSkip">Пропустить</button><button id="drExit">Выйти</button></div>`;
  $('drHint').onclick = drillHint; $('drSkip').onclick = () => !d.done && finish(false);
  $('drExit').onclick = () => { api.S.drill = null; api.S.mode = 'review'; renderReview(); };
}
