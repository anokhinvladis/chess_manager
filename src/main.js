import { Chess } from 'chess.js';
import { Engine, winPct, fmtEval, classify, winLoss } from './engine.js';
import { OPENINGS, GROUPS, openingName, continuations, norm } from './openings.js';
import { settings, applySettings, initSettingsUI, onSettingsChange, saveSettings } from './settings.js';
import { moveFeedback, play } from './feedback.js';
import { saveAppGame, initStatsUI, renderStats } from './stats.js';
import { initReview, renderReview, drillMove, drillHint, reviewStep, reviewHint } from './review.js';

const $ = (id) => document.getElementById(id);
const FILES = 'abcdefgh';
const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const HOLLOW = { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' };
const glyph = (t, c) => (c === 'w' && settings.shape === 'hollow' ? HOLLOW[t] : GLYPH[t]) + '\uFE0E';
const PIECE_RU = { p: 'пешку', n: 'коня', b: 'слона', r: 'ладью', q: 'ферзя', k: 'короля' };

// Уровни бота
const LEVELS = [
  { skill: 0, depth: 1 },
  { skill: 4, depth: 3 },
  { elo: 1400, ms: 300 },
  { elo: 1700, ms: 400 },
  { elo: 2000, ms: 600 },
  { elo: 2400, ms: 800 },
  { max: true, ms: 1000 },
];


const analyst = new Engine(); // тренер: оценка позиций
const bot = new Engine();     // соперник
analyst.ready.then(() => ($('engineState').textContent = 'Stockfish 16 готов'));

const S = {
  game: new Chess(),
  mode: 'bot',
  orient: 'w',
  userColor: 'w',
  sel: null,
  targets: [],
  annot: [],          // по полуходам: {cls, ...}
  evals: new Map(),   // fen -> результат анализа
  arrows: [],
  botTok: 0,
  busy: false,        // идёт оценка хода тренером
  book: null,         // {op, ply, errors, hintShown}
  gameId: null,       // id текущей партии с ботом (для журнала)
  saved: false,
  drill: null,
  chosenOp: null,
};

/* ---------------- вспомогательное ---------------- */
const sqToXY = (sq) => {
  const f = FILES.indexOf(sq[0]); const r = parseInt(sq[1], 10) - 1;
  return S.orient === 'w' ? [f + 0.5, 7 - r + 0.5] : [7 - f + 0.5, r + 0.5];
};
const uciMove = (uci) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
function uciToSan(fen, uci) {
  try { const c = new Chess(fen); return c.move(uciMove(uci)).san; } catch { return uci; }
}
function uciInfo(fen, uci) {
  try { const c = new Chess(fen); return c.move(uciMove(uci)); } catch { return null; }
}
const isOver = () => S.game.isGameOver();

/* ---------------- отрисовка доски ---------------- */
function render() {
  document.body.dataset.mode = S.mode;
  const g = S.game;
  const board = g.board();
  const hist = g.history({ verbose: true });
  const last = hist[hist.length - 1];
  const lastAnn = S.annot[hist.length - 1];
  const kingInCheck = g.inCheck() ? g.turn() : null;
  let html = '';
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const row = S.orient === 'w' ? r : 7 - r;
      const col = S.orient === 'w' ? c : 7 - c;
      const sq = FILES[col] + (8 - row);
      const p = board[row][col];
      const cls = ['sq', (row + col) % 2 === 0 ? 'l' : 'd'];
      if (last && (last.from === sq || last.to === sq)) cls.push('last');
      if (S.sel === sq) cls.push('sel');
      const t = S.targets.find((m) => m.to === sq);
      if (t) cls.push(t.captured || t.flags.includes('e') ? 'cap' : 'tgt');
      if (kingInCheck && p && p.type === 'k' && p.color === kingInCheck) cls.push('check');
      let badge = '';
      if (last && last.to === sq && lastAnn && lastAnn.cls && lastAnn.cls !== 'good') {
        cls.push('hl-' + lastAnn.cls);
        badge = `<span class="badge ${lastAnn.cls}">${BADGE[lastAnn.cls]}</span>`;
      }
      const coordR = c === 0 ? `<span class="coord r">${8 - row}</span>` : '';
      const coordF = r === 7 ? `<span class="coord f">${FILES[col]}</span>` : '';
      const piece = p ? `<span class="pc ${p.color}">${GLYPH[p.type]}︎</span>` : '';
      html += `<div class="${cls.join(' ')}" data-sq="${sq}">${coordR}${coordF}${piece}${badge}</div>`;
    }
  }
  $('board').innerHTML = html;
  $('evalbar').classList.toggle('flipped', S.orient === 'b');
  renderMoves();
  renderOpening();
  drawArrows();
  renderStatus();
}
const BADGE = { best: '★', good: '✓', inacc: '?!', mistake: '?', blunder: '??' };

function nextBookMove() {
  const b = S.book; if (!b || b.ply >= b.op.moves.length) return null;
  return S.game.moves({ verbose: true }).find((m) => norm(m.san) === b.op.moves[b.ply]) || null;
}

function drawArrows() {
  const list = [...S.arrows];
  if ($('optBest').checked && S.mode !== 'book' && !isOver()) {
    const ev = S.evals.get(S.game.fen());
    if (ev && ev.best && ev.best !== '(none)' && !list.some((a) => a.id === 'best')) {
      list.push({ id: 'best', from: ev.best.slice(0, 2), to: ev.best.slice(2, 4), color: '#3fb27f' });
    }
  }
  const b = S.book;
  if (S.mode === 'book' && b && !b.done && settings.bookAuto && S.game.turn() === b.color) {
    const nm = nextBookMove();
    if (nm && !list.length) list.push({ id: 'book', from: nm.from, to: nm.to, color: '#4da3ff' });
  } else if (S.mode !== 'book' && settings.bookArrows && S.game.history().length < 20) {
    for (const c of continuations(S.game.history())) {
      const m = S.game.moves({ verbose: true }).find((x) => norm(x.san) === c.move);
      if (m) list.push({ id: 'bk' + c.move, from: m.from, to: m.to, color: '#e0a43b' });
    }
  }
  let svg = '';
  for (const a of list) {
    const [x1, y1] = sqToXY(a.from); const [x2, y2] = sqToXY(a.to);
    const dx = x2 - x1; const dy = y2 - y1; const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len; const uy = dy / len;
    const hx = x2 - ux * 0.32; const hy = y2 - uy * 0.32;
    svg += `<line x1="${x1}" y1="${y1}" x2="${hx}" y2="${hy}" stroke="${a.color}" stroke-width="0.16" stroke-linecap="round" opacity=".85"/>`;
    svg += `<polygon points="${x2},${y2} ${hx - uy * 0.2},${hy + ux * 0.2} ${hx + uy * 0.2},${hy - ux * 0.2}" fill="${a.color}" opacity=".9"/>`;
  }
  $('arrows').innerHTML = svg;
}

function renderMoves() {
  const h = S.game.history();
  let html = '';
  for (let i = 0; i < h.length; i += 2) {
    html += `<span class="n">${i / 2 + 1}.</span>`;
    for (let j = i; j < i + 2; j++) {
      if (j < h.length) {
        const a = S.annot[j];
        const sym = a && a.cls && a.cls !== 'good' && a.cls !== 'best' ? BADGE[a.cls] : '';
        html += `<span class="m ${a ? a.cls : ''}">${h[j]}${sym}</span>`;
      } else html += '<span></span>';
    }
  }
  $('moves').innerHTML = html;
  $('moves').scrollTop = 1e6;
}

function renderOpening() {
  const hist = S.game.history();
  const op = openingName(hist);
  $('openingName').textContent = hist.length === 0 ? 'Начальная позиция' : op ? `${op.name} · ${op.eco}` : 'Дебют вне базы';
  if (S.mode === 'book' && S.book) {
    const nm = !S.book.done && settings.bookAuto && S.game.turn() === S.book.color ? nextBookMove() : null;
    $('bookMoves').innerHTML = nm ? `Ход по книге: <b>${nm.san}</b>` : '';
    return;
  }
  const cont = continuations(hist);
  $('bookMoves').innerHTML = cont.length && hist.length < 20
    ? 'В базе дальше: ' + cont.slice(0, 6).map((c) => `<b>${c.move}</b>${c.names[0] ? ` (${c.names[0]})` : ''}`).join(', ')
    : '';
}

function renderStatus() {
  const g = S.game;
  let s = '';
  if (g.isCheckmate()) s = `Мат! Победили ${g.turn() === 'w' ? 'чёрные' : 'белые'}.`;
  else if (g.isStalemate()) s = 'Пат — ничья.';
  else if (g.isDraw()) s = 'Ничья.';
  else if (S.mode === 'drill') s = 'Найдите лучший ход';
  else if (S.mode === 'review') s = 'Разбор партии';
  else s = `Ход ${g.turn() === 'w' ? 'белых' : 'чёрных'}${g.inCheck() ? ' (шах)' : ''}`;
  if (S.thinking) s += ' · бот думает…';
  $('status').textContent = s;
}

function updateEvalBar(r) {
  if (!r) return;
  $('evalfill').style.height = winPct(r.cp) + '%';
  $('evalText').textContent = fmtEval(r);
}

/* ---------------- обратная связь тренера ---------------- */
function feed(cls, title, body = '', actions = []) {
  const d = document.createElement('div');
  d.className = 'fb ' + cls;
  d.innerHTML = `<b class="t">${title}</b><div class="bd">${body}</div>`;
  if (actions.length) {
    const a = document.createElement('div'); a.className = 'acts';
    for (const [label, fn] of actions) {
      const b = document.createElement('button'); b.textContent = label;
      b.onclick = () => { fn(); };
      a.appendChild(b);
    }
    d.appendChild(a);
  }
  $('feed').prepend(d);
  const sm = $('stripMsg'); sm.hidden = false; sm.className = 'msg ' + cls;
  sm.innerHTML = `<b>${title}</b> ${body}`;
  if (actions.length) {
    const a = document.createElement('div'); a.className = 'acts';
    for (const [label, fn] of actions) { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; a.appendChild(b); }
    sm.appendChild(a);
  }
  while ($('feed').children.length > 30) $('feed').lastChild.remove();
}

function terminalEval(chess) {
  if (chess.isCheckmate()) { const w = chess.turn() === 'b'; return { cp: w ? 10000 : -10000, mate: 0, best: null, pv: [] }; }
  return { cp: 0, mate: null, best: null, pv: [] };
}

async function coachMove(fenBefore, mv, ply) {
  S.busy = true;
  try {
    const after = new Chess(mv.after);
    let before = S.evals.get(fenBefore);
    if (!before || before.depth < 8) {
      const b = await analyst.analyze(fenBefore, { movetime: 600 });
      if (b) { before = b; S.evals.set(fenBefore, b); }
    }
    let aft;
    if (after.isGameOver()) aft = terminalEval(after);
    else {
      aft = await analyst.analyze(mv.after, { movetime: 700 });
      if (aft) S.evals.set(mv.after, aft);
    }
    if (!before || !aft || S.game.history().length < ply + 1 || S.game.history({ verbose: true })[ply].after !== mv.after) return;

    const loss = winLoss(mv.color, before.cp, aft.cp);
    const uci = mv.from + mv.to + (mv.promotion || '');
    const isBest = before.best === uci;
    const cls = classify(loss, isBest);
    const bestSan = before.best ? uciToSan(fenBefore, before.best) : '';
    const ann = { cls, loss, bestSan };
    S.annot[ply] = ann;

    const who = S.mode === 'bot' || mv.color === S.userColor ? 'Ваш ход' : `Ход ${mv.color === 'w' ? 'белых' : 'чёрных'}`;
    const num = `${Math.floor(ply / 2) + 1}${mv.color === 'w' ? '.' : '...'} ${mv.san}`;
    const evs = `<div class="muted small">Оценка: ${fmtEval(before)} → ${fmtEval(aft)}</div>`;
    const moverLost = (aft.mate != null && aft.mate !== 0 && (mv.color === 'w' ? aft.mate < 0 : aft.mate > 0));
    let reply = '';
    if (aft.best && cls !== 'best' && cls !== 'good') {
      const ri = uciInfo(mv.after, aft.best);
      if (ri) {
        reply = `Теперь соперник может сыграть <b>${ri.san}</b>`;
        if (ri.captured) reply += ` и выиграть ${PIECE_RU[ri.captured]}`;
        if (moverLost) reply += ' — это ведёт к мату';
        reply += '.';
      }
    }
    const showBest = () => {
      S.arrows = before.best ? [{ id: 'best', from: before.best.slice(0, 2), to: before.best.slice(2, 4), color: '#3fb27f' }] : [];
      drawArrows();
    };
    const takeback = () => takeBackTo(ply);

    if (cls === 'best') feed('best', `${num} — лучший ход ★`, `${who}. Так держать!` + evs);
    else if (cls === 'good') feed('good', `${num} — хороший ход`, `Почти равноценен лучшему (<b>${bestSan}</b>).` + evs);
    else {
      const names = { inacc: 'Неточность', mistake: 'Ошибка', blunder: 'Грубая ошибка!' };
      feed(cls, `${num} — ${names[cls]}`,
        `Лучше было <b>${bestSan}</b>. ${reply}` + evs,
        [['Показать лучший ход', showBest], ['Взять ход назад', takeback]]);
      if (cls === 'mistake' || cls === 'blunder') showBest();
    }
    render();
    updateEvalBar(aft);
  } finally {
    S.busy = false;
  }
}

function takeBackTo(ply) {
  // откатываем партию так, чтобы снова ходил игрок, сделавший полуход ply
  S.botTok++;
  while (S.game.history().length > ply) { S.game.undo(); S.annot.length = S.game.history().length; }
  S.arrows = []; S.sel = null; S.targets = [];
  render();
  analyzeCurrent();
  maybeBotMove();
}

async function analyzeCurrent() {
  const fen = S.game.fen();
  if (isOver()) { updateEvalBar(terminalEval(S.game)); return; }
  const r = await analyst.analyze(fen, { movetime: 1500 });
  if (!r || S.game.fen() !== fen) return;
  S.evals.set(fen, r);
  updateEvalBar(r);
  drawArrows();
}

/* ---------------- ходы ---------------- */
function canUserMove() {
  if (S.mode === 'review') return false;
  if (S.mode === 'drill') return !!S.drill && !S.drill.done && !S.drill.checking && S.game.turn() === S.drill.cur.color;
  if (isOver() || S.thinking) return false;
  if (S.mode === 'bot') return S.game.turn() === S.userColor;
  if (S.mode === 'book') return S.book && S.game.turn() === S.book.color && !S.book.done;
  return true;
}

async function userMove(from, to) {
  const piece = S.game.get(from);
  let promotion;
  if (piece && piece.type === 'p' && (to[1] === '8' || to[1] === '1')) promotion = await askPromo(piece.color);
  const legal = S.game.moves({ square: from, verbose: true }).find((m) => m.to === to && (m.promotion || undefined) === promotion);
  if (!legal) return;
  if (S.mode === 'drill') return drillMove(legal);
  if (S.mode === 'book' && S.book && !S.book.done) return bookUserMove(legal);
  await playMove(legal, true);
}

async function playMove(m, byUser) {
  const fenBefore = S.game.fen();
  const ply = S.game.history().length;
  const mv = S.game.move({ from: m.from, to: m.to, promotion: m.promotion });
  S.sel = null; S.targets = []; S.arrows = [];
  render();
  soundFor(mv, !byUser && S.mode === 'bot');
  if (S.mode !== 'book' || !S.book || S.book.done) {
    if (byUser || S.mode === 'free') {
      await coachMove(fenBefore, mv, ply);
    }
  }
  if (isOver()) {
    updateEvalBar(terminalEval(S.game));
    saveCurrentGame();
    if (S.mode === 'bot') feed('info', 'Партия окончена', 'Нажмите «Новая партия», чтобы сыграть ещё.');
    return;
  }
  if (byUser || S.mode === 'free') analyzeCurrent();
  maybeBotMove();
}

function soundFor(mv, byBot) {
  const g = S.game; let result = null;
  if (g.isCheckmate()) result = S.mode === 'bot' ? (mv.color === S.userColor ? 'win' : 'lose') : 'win';
  else if (g.isGameOver()) result = 'draw';
  moveFeedback(mv, { byBot, over: g.isGameOver(), result });
}

async function maybeBotMove() {
  if (S.mode !== 'bot' || isOver() || S.game.turn() === S.userColor) return;
  const tok = ++S.botTok;
  const fen = S.game.fen();
  S.thinking = true; renderStatus();
  // пока бот думает, ждём окончания оценки хода тренером (чтобы не мешать ему)
  while (S.busy) await new Promise((r) => setTimeout(r, 50));
  const lv = LEVELS[parseInt($('botLevel').value, 10)];
  bot.setOptions(lv.max
    ? { UCI_LimitStrength: false, 'Skill Level': 20 }
    : lv.elo ? { UCI_LimitStrength: true, UCI_Elo: lv.elo, 'Skill Level': 20 }
      : { UCI_LimitStrength: false, 'Skill Level': lv.skill });
  const t0 = Date.now();
  const r = await bot.analyze(fen, lv.depth ? { depth: lv.depth } : { movetime: lv.ms });
  const wait = 450 - (Date.now() - t0);
  if (wait > 0) await new Promise((r2) => setTimeout(r2, wait));
  S.thinking = false;
  if (tok !== S.botTok || S.game.fen() !== fen || !r || !r.best || r.best === '(none)') { renderStatus(); return; }
  await playMove(uciMove(r.best), false);
  analyzeCurrent();
}

/* ---------------- ввод: клики и перетаскивание ---------------- */
let drag = null;
$('board').addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.sq'); if (!el) return;
  const sq = el.dataset.sq;
  if (!canUserMove()) return;
  if (S.sel && S.targets.some((m) => m.to === sq)) { userMove(S.sel, sq); return; }
  const p = S.game.get(sq);
  if (p && p.color === S.game.turn() && (S.mode === 'free' || p.color === (S.mode === 'book' ? S.book && S.book.color : S.userColor))) {
    S.sel = sq;
    S.targets = S.game.moves({ square: sq, verbose: true });
    render();
    const g = document.createElement('div');
    g.className = 'ghost pc ' + p.color; g.textContent = GLYPH[p.type] + '︎';
    drag = { from: sq, ghost: g, moved: false, x: e.clientX, y: e.clientY };
  } else { S.sel = null; S.targets = []; render(); }
});
window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) { drag.moved = true; document.body.appendChild(drag.ghost); }
  if (drag.moved) { drag.ghost.style.left = e.clientX + 'px'; drag.ghost.style.top = e.clientY + 'px'; }
});
window.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const d = drag; drag = null; d.ghost.remove();
  if (!d.moved) return;
  const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.sq');
  if (el && el.dataset.sq !== d.from && S.targets.some((m) => m.to === el.dataset.sq)) userMove(d.from, el.dataset.sq);
});

function askPromo(color) {
  return new Promise((res) => {
    const box = $('promo'); box.hidden = false; box.innerHTML = '';
    for (const t of ['q', 'r', 'b', 'n']) {
      const b = document.createElement('button');
      b.innerHTML = `<span class="pc ${color}" style="font-size:52px;text-shadow:${color === 'w' ? '0 0 3px #000,0 0 3px #000' : 'none'}">${GLYPH[t]}︎</span>`;
      b.onclick = () => { box.hidden = true; res(t); };
      box.appendChild(b);
    }
  });
}

/* ---------------- новая партия / режимы ---------------- */
function saveCurrentGame() {
  if (S.mode !== 'bot' || S.saved || !S.gameId) return;
  const g = S.game; const moves = g.history();
  if (moves.length < 6) return;
  let result = '*';
  if (g.isCheckmate()) result = g.turn() === S.userColor ? 'L' : 'W';
  else if (g.isGameOver()) result = 'D';
  saveAppGame({ id: S.gameId, color: S.userColor, result, moves, level: $('botLevel').value });
  S.saved = true;
}
window.addEventListener('pagehide', saveCurrentGame);

function resetGame(fen) {
  saveCurrentGame();
  S.gameId = S.mode === 'bot' ? 'app_' + Date.now() : null; S.saved = false;
  S.botTok++; S.thinking = false;
  S.game = fen ? new Chess(fen) : new Chess();
  S.annot = []; S.arrows = []; S.sel = null; S.targets = []; S.book = null;
  $('feed').innerHTML = '';
  analyst.newGame(); bot.newGame();
}

function newBotGame() {
  resetGame(); play('start'); closeSheet();
  const c = $('botColor').value;
  S.userColor = c === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : c;
  S.orient = S.userColor;
  render(); updateEvalBar({ cp: 0, mate: null });
  feed('info', 'Новая партия', `Вы играете ${S.userColor === 'w' ? 'белыми' : 'чёрными'}. Тренер подсветит каждую неточность.`);
  analyzeCurrent();
  maybeBotMove();
}

function newFreeGame() {
  closeSheet(); resetGame(); S.orient = 'w'; render(); updateEvalBar({ cp: 0, mate: null });
  feed('info', 'Свободная игра', 'Ходите за обе стороны — тренер оценит каждый ход.');
  analyzeCurrent();
}

const MODES = ['bot', 'free', 'book'];
const VIEWS = ['bot', 'free', 'book', 'stats', 'review'];
let view = 'bot';

function showView(v) {
  view = v;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
  for (const k of VIEWS) $('panel-' + k).hidden = k !== v;
  syncBar();
}

/** Нижняя «шторка» на телефоне (на компьютере aside виден всегда). */
function openSheet() { document.body.classList.add('sheet-open'); syncBar(); }
function closeSheet() { document.body.classList.remove('sheet-open'); syncBar(); }
function syncBar() {
  const open = document.body.classList.contains('sheet-open');
  document.querySelectorAll('#bottombar button').forEach((b) => b.classList.toggle('on', b.dataset.bar === 'board' ? !open : open && b.dataset.bar === view));
}

function setMode(m) {
  saveCurrentGame();
  S.drill = null;
  S.mode = m;
  showView(m);
  $('btnHint').disabled = false;
  if (m === 'bot') newBotGame();
  else if (m === 'free') newFreeGame();
  else { resetGame(); S.orient = 'w'; render(); updateEvalBar({ cp: 0, mate: null }); renderBookList(); }
}

/** Переключение вкладки: режимы с партией (бот/свободная/дебюты) начинают новую игру, только если режим сменился. */
function goView(v) {
  if (MODES.includes(v) && S.mode !== v) { setMode(v); openSheet(); return; }
  showView(v);
  if (v === 'stats') renderStats();
  if (v === 'review') renderReview();
}
document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => goView(b.dataset.view)));
document.querySelectorAll('#bottombar button').forEach((b) => (b.onclick = () => {
  const t = b.dataset.bar;
  if (t === 'board') return closeSheet();
  if (document.body.classList.contains('sheet-open') && view === t) return closeSheet();
  goView(t); openSheet();
}));
$('strip').onclick = (e) => { if (!e.target.closest('button') && matchMedia('(max-width: 900px)').matches) { showView(view); openSheet(); } };
$('btnNewBot').onclick = newBotGame;
$('btnNewFree').onclick = newFreeGame;
$('btnGoFree').onclick = () => { setMode('free'); closeSheet(); };

/* ---------------- управление ---------------- */
$('btnFlip').onclick = () => { S.orient = S.orient === 'w' ? 'b' : 'w'; render(); };
$('optBest').onchange = drawArrows;
$('btnUndo').onclick = () => {
  if (S.mode === 'review') return reviewStep(-1);
  if (S.mode === 'drill') return;
  if (S.busy || S.thinking) return;
  const n = S.game.history().length;
  if (!n) return;
  if (S.mode === 'book') { restartBook(); return; }
  if (S.mode === 'bot') {
    let target = n - 1;
    while (target > 0 && (target % 2 === 0 ? 'w' : 'b') !== S.userColor) target--; // ply, который сделал игрок
    if ((target % 2 === 0 ? 'w' : 'b') !== S.userColor) target = 0;
    return takeBackTo(Math.max(0, target));
  }
  takeBackTo(n - 1);
};
$('btnHint').onclick = async () => {
  if (S.mode === 'review') return reviewHint();
  if (S.mode === 'drill') return drillHint();
  if (isOver()) return;
  if (S.mode === 'book' && S.book) return bookHint();
  const fen = S.game.fen();
  let r = S.evals.get(fen);
  if (!r || !r.best) r = await analyst.analyze(fen, { movetime: 800 });
  if (!r || !r.best || S.game.fen() !== fen) return;
  S.evals.set(fen, r);
  S.arrows = [{ id: 'hint', from: r.best.slice(0, 2), to: r.best.slice(2, 4), color: '#4da3ff' }];
  drawArrows();
  feed('info', 'Подсказка', `Сильнейший ход: <b>${uciToSan(fen, r.best)}</b> (оценка ${fmtEval(r)}).`);
};
$('btnPgn').onclick = async () => {
  const pgn = S.game.pgn();
  try { await navigator.clipboard.writeText(pgn); feed('info', 'PGN скопирован', 'Вставьте в lichess.org/paste, чтобы разобрать партию подробнее.'); }
  catch { prompt('PGN партии:', pgn); }
};

/* ---------------- база дебютов и тренировка ---------------- */
const bf = $('bookFilter');
bf.innerHTML = '<option value="all">Все группы</option>' + GROUPS.map((g) => `<option>${g}</option>`).join('');
bf.onchange = renderBookList; $('bookColor').onchange = renderBookList;

function renderBookList() {
  const grp = bf.value; const col = $('bookColor').value;
  const list = OPENINGS.filter((o) => !o.hide && (grp === 'all' || o.group === grp) && (col === 'all' || o.color === col));
  $('bookList').innerHTML = '';
  for (const op of list) {
    const b = document.createElement('button');
    b.className = 'op' + (S.chosenOp === op ? ' on' : '');
    b.innerHTML = `<span>${op.name}</span><small>${op.eco} · ${op.color === 'w' ? '⚪' : '⚫'} · <span class="lvl">${'★'.repeat(op.level)}</span></small>`;
    b.onclick = () => { S.chosenOp = op; renderBookList(); renderBookInfo(); };
    $('bookList').appendChild(b);
  }
}

function renderBookInfo() {
  const op = S.chosenOp; const box = $('bookInfo');
  if (!op) { box.hidden = true; return; }
  box.hidden = false;
  let line = '';
  op.moves.forEach((m, i) => { line += (i % 2 === 0 ? `${i / 2 + 1}. ` : '') + m + ' '; });
  box.innerHTML = `<div>${op.idea}</div><div class="line">${line}</div>
    <div class="row"><button class="primary" id="bkTrain">🎯 Тренировать за ${op.color === 'w' ? 'белых' : 'чёрных'}</button>
    <button id="bkShow">👁 Показать на доске</button></div>`;
  $('bkTrain').onclick = () => startBook(op);
  $('bkShow').onclick = () => showOpening(op);
}

function showOpening(op) {
  closeSheet(); resetGame();
  for (const m of op.moves) S.game.move(m);
  S.orient = op.color; S.annot = [];
  render(); analyzeCurrent();
  feed('info', op.name, op.idea);
}

function startBook(op) {
  closeSheet(); resetGame();
  S.book = { op, ply: 0, color: op.color, errors: 0, wrong: 0, done: false };
  S.orient = op.color; S.userColor = op.color;
  render(); updateEvalBar({ cp: 0, mate: null });
  feed('info', `Тренировка: ${op.name}`, `${op.idea}<br>Играйте ходы по книге за ${op.color === 'w' ? 'белых' : 'чёрных'}. Подсказка поможет, если забыли.`);
  bookAdvance();
}
const restartBook = () => S.book && startBook(S.book.op);

async function bookAdvance() {
  const b = S.book; if (!b) return;
  if (b.ply >= b.op.moves.length) return bookFinish();
  const turn = S.game.turn();
  if (turn === b.color) { S.arrows = []; render(); return; }
  await new Promise((r) => setTimeout(r, 550));
  if (S.book !== b) return;
  const m = S.game.move(b.op.moves[b.ply]);
  soundFor(m, true);
  b.ply++;
  S.arrows = []; render();
  bookAdvance();
}

function bookUserMove(m) {
  const b = S.book;
  const expect = b.op.moves[b.ply];
  if (norm(m.san) === expect) {
    const done = S.game.move({ from: m.from, to: m.to, promotion: m.promotion });
    soundFor(done, false);
    b.ply++; b.wrong = 0;
    S.sel = null; S.targets = []; S.arrows = [];
    render();
    bookAdvance();
    return;
  }
  b.errors++; b.wrong++; play('error');
  S.sel = null; S.targets = []; render();
  // не раскрываем ответ сразу
  const alt = continuations(S.game.history()).find((c) => c.move === norm(m.san));
  const msg = alt
    ? `<b>${m.san}</b> тоже встречается${alt.names[0] ? ` (${alt.names[0]})` : ''}, но в этой линии по книге другой ход.`
    : `<b>${m.san}</b> — не ход из этой линии.`;
  feed('mistake', 'Не по книге', msg + (b.wrong >= 2 ? ' Нажмите «Подсказка».' : ' Попробуйте ещё раз.'));
}

function bookHint() {
  const b = S.book; if (!b || b.done) return;
  const san = b.op.moves[b.ply];
  const mv = S.game.moves({ verbose: true }).find((m) => norm(m.san) === san);
  if (!mv) return;
  b.errors++;
  S.arrows = [{ id: 'hint', from: mv.from, to: mv.to, color: '#4da3ff' }];
  drawArrows();
  feed('info', 'Подсказка', `По книге: <b>${san}</b>`);
}

function bookFinish() {
  const b = S.book; b.done = true;
  const stars = b.errors === 0 ? 'Идеально, без единой ошибки! 🏆' : `Ошибок и подсказок: ${b.errors}. Повторите линию, чтобы запомнить.`;
  feed('best', 'Линия пройдена ✓', `${b.op.name}. ${stars}`, [
    ['Ещё раз', restartBook],
    ['Играть дальше с ботом', continueWithBot],
  ]);
  renderStatus();
}

function continueWithBot() {
  const fen = S.game.fen(); const color = S.book ? S.book.color : 'w';
  S.mode = 'bot'; showView('bot'); closeSheet();
  const hist = S.game.history();
  resetGame(); // начинаем заново, но воспроизводим ходы, чтобы сохранить историю
  for (const m of hist) S.game.move(m);
  S.userColor = color; S.orient = color;
  $('botColor').value = color;
  render(); updateEvalBar({ cp: 0, mate: null });
  feed('info', 'Партия продолжается', 'Дебют сыгран — теперь играйте против бота, тренер следит за каждым ходом.');
  analyzeCurrent(); maybeBotMove();
}

/* ---------------- опции, PWA, полный экран ---------------- */
$('optBookAuto').checked = settings.bookAuto;
$('optBookArrows').checked = settings.bookArrows;
$('optBookAuto').onchange = (e) => { settings.bookAuto = e.target.checked; saveSettings(); };
$('optBookArrows').onchange = (e) => { settings.bookArrows = e.target.checked; saveSettings(); };

const isApp = matchMedia('(display-mode: fullscreen)').matches || matchMedia('(display-mode: standalone)').matches || navigator.standalone;
$('btnFull').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch { alert('Этот браузер не поддерживает полноэкранный режим. На iPhone: «Поделиться» → «На экран Домой» — приложение откроется без панелей браузера.'); }
};
if (!document.documentElement.requestFullscreen) $('btnFull').title = 'Полный экран недоступен: добавьте на экран Домой';
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; if (!isApp) $('btnInstall').hidden = false; });
$('btnInstall').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('btnInstall').hidden = true; };
window.addEventListener('appinstalled', () => ($('btnInstall').hidden = true));
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});

/* На компьютере кнопки действий живут в шапке, на телефоне — под доской */
const mqDesktop = matchMedia('(min-width: 901px)');
function placeQuick() {
  const q = $('quick');
  if (mqDesktop.matches) document.querySelector('header').appendChild(q);
  else document.querySelector('.left').appendChild(q);
}
mqDesktop.addEventListener('change', placeQuick);
placeQuick();

/* ---------------- старт ---------------- */
initStatsUI({ train: (op) => { S.chosenOp = op; setMode('book'); renderBookList(); renderBookInfo(); startBook(op); } });
initReview({ S, render, analyst, updateEvalBar, feed, closeSheet, openSheet, drawArrows, saveGame: saveCurrentGame });
applySettings();
initSettingsUI();
onSettingsChange(render);
setMode('bot'); closeSheet();
if (window.visualViewport) window.addEventListener('resize', () => {});
