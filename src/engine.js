// Обёртка над Stockfish (WASM, один поток — не требует особых заголовков сервера).
const ENGINE_URL = `${import.meta.env.BASE_URL}engine/stockfish-nnue-16-single.js`;

export class Engine {
  constructor() {
    this.worker = new Worker(ENGINE_URL);
    this.task = null;
    this.pending = null;
    this.ready = new Promise((r) => (this._ready = r));
    this.worker.onmessage = (e) => this._line(String(e.data));
    this.send('uci');
  }

  send(cmd) { this.worker.postMessage(cmd); }

  setOptions(opts) {
    for (const [k, v] of Object.entries(opts)) this.send(`setoption name ${k} value ${v}`);
  }

  _line(l) {
    if (l === 'uciok') this.send('isready');
    else if (l === 'readyok') this._ready();
    else if (l.startsWith('info ')) this._info(l);
    else if (l.startsWith('bestmove')) {
      const t = this.task;
      this.task = null;
      if (t) t.resolve({ ...t.last, best: l.split(' ')[1] });
      if (this.pending) { const p = this.pending; this.pending = null; this._start(p); }
    }
  }

  _info(l) {
    const t = this.task;
    if (!t || l.includes('bound')) return;
    const w = l.split(' ');
    const si = w.indexOf('score');
    const pi = w.indexOf('pv');
    if (si < 0 || pi < 0) return;
    const sign = t.fen.split(' ')[1] === 'w' ? 1 : -1; // оценка — с точки зрения белых
    const kind = w[si + 1];
    const val = parseInt(w[si + 2], 10);
    let cp, mate = null;
    if (kind === 'mate') {
      mate = sign * val;
      cp = sign * (val > 0 ? 10000 - val : -10000 - val);
    } else cp = sign * val;
    t.last = { cp, mate, depth: parseInt(w[w.indexOf('depth') + 1], 10), pv: w.slice(pi + 1), best: w[pi + 1] };
  }

  _start(t) {
    this.task = t;
    this.send(`position fen ${t.fen}`);
    this.send(t.depth ? `go depth ${t.depth}` : `go movetime ${t.movetime || 500}`);
  }

  /** Анализ позиции. Новый запрос прерывает текущий (тот вернёт то, что успел посчитать). */
  async analyze(fen, { depth, movetime } = {}) {
    await this.ready;
    return new Promise((resolve) => {
      const t = { fen, depth, movetime, resolve, last: { cp: 0, mate: null, depth: 0, pv: [], best: null } };
      if (this.pending) this.pending.resolve(null);
      if (this.task) { this.pending = t; this.send('stop'); } else this._start(t);
    });
  }

  newGame() { this.send('ucinewgame'); }
}

/** Вероятность выигрыша белых (0..100) по оценке в сотых пешки (формула lichess). */
export function winPct(cp) {
  const c = Math.max(-1500, Math.min(1500, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

export function fmtEval(r) {
  if (!r) return '—';
  if (r.mate != null) return (r.mate > 0 ? '+M' : '−M') + Math.abs(r.mate);
  const v = r.cp / 100;
  return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1);
}

// Пороги потери шансов на победу (в процентных пунктах)
export const T = { good: 3, inacc: 8, mistake: 15, blunder: 25 };

export function classify(loss, isBest) {
  if (isBest || loss < 1) return 'best';
  if (loss < T.good) return 'good';
  if (loss < T.inacc) return 'inacc';
  if (loss < T.mistake) return 'mistake';
  return 'blunder';
}

/** Потеря шансов (в п.п.) ходом цвета color между оценками до/после (cp — с точки зрения белых). */
export function winLoss(color, cpBefore, cpAfter) {
  const wb = winPct(cpBefore); const wa = winPct(cpAfter);
  return Math.max(0, color === 'w' ? wb - wa : wa - wb);
}

/** Точность одного хода (формула lichess), 0..100 */
export const moveAccuracy = (loss) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
