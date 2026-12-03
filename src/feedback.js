// Звуки (синтез через Web Audio, без файлов) и вибрация.
import { settings } from './settings.js';

let ctx = null;
let master = null;
let noiseBuf = null;

function ac() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
    master = ctx.createGain();
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.3, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
  master.gain.value = settings.vol;
  return ctx;
}

// «Деревянный» стук: короткий шум через полосовой фильтр + низкий «тум»
function knock(t0, { freq = 1700, q = 1.1, dur = 0.06, noise = 0.6, thump = 0.7, low = 190 } = {}) {
  const n = ctx.createBufferSource(); n.buffer = noiseBuf;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = q;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(noise, t0);
  ng.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  n.connect(bp); bp.connect(ng); ng.connect(master);
  n.start(t0); n.stop(t0 + dur + 0.02);

  const o = ctx.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(low, t0);
  o.frequency.exponentialRampToValueAtTime(low * 0.45, t0 + dur * 1.6);
  const og = ctx.createGain();
  og.gain.setValueAtTime(thump, t0);
  og.gain.exponentialRampToValueAtTime(0.001, t0 + dur * 1.8);
  o.connect(og); og.connect(master);
  o.start(t0); o.stop(t0 + dur * 2);
}

function tone(t0, f, dur, { type = 'sine', gain = 0.25, slide = 0 } = {}) {
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(f * slide, t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(master);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

const SOUNDS = {
  move: (t) => knock(t),
  capture: (t) => { knock(t, { freq: 1100, dur: 0.1, noise: 1, thump: 0.95, low: 150 }); knock(t + 0.055, { freq: 2300, dur: 0.05, noise: 0.45, thump: 0.3, low: 240 }); },
  castle: (t) => { knock(t); knock(t + 0.11, { freq: 1500, thump: 0.8, low: 170 }); },
  check: (t) => { knock(t); tone(t + 0.04, 880, 0.14, { gain: 0.18 }); tone(t + 0.11, 1175, 0.2, { gain: 0.16 }); },
  promote: (t) => { knock(t); [523, 659, 784, 1047].forEach((f, i) => tone(t + 0.07 + i * 0.075, f, 0.22, { type: 'triangle', gain: 0.2 })); },
  win: (t) => [392, 523, 659, 784].forEach((f, i) => tone(t + i * 0.1, f, 0.35, { type: 'triangle', gain: 0.22 })),
  lose: (t) => [392, 349, 311, 262].forEach((f, i) => tone(t + i * 0.14, f, 0.4, { type: 'sine', gain: 0.22 })),
  draw: (t) => { tone(t, 440, 0.3, { type: 'triangle', gain: 0.2 }); tone(t + 0.16, 440, 0.4, { type: 'triangle', gain: 0.2 }); },
  start: (t) => { knock(t, { freq: 2200, dur: 0.04, noise: 0.35, thump: 0.3, low: 260 }); knock(t + 0.1, { freq: 2200, dur: 0.04, noise: 0.35, thump: 0.3, low: 260 }); },
  error: (t) => tone(t, 150, 0.16, { type: 'sawtooth', gain: 0.12, slide: 0.7 }),
  notify: (t) => tone(t, 1000, 0.12, { gain: 0.15 }),
};

export function play(name) {
  if (!settings.sound) return;
  const c = ac(); if (!c || !SOUNDS[name]) return;
  SOUNDS[name](c.currentTime + 0.005);
}

export function vibrate(pattern) {
  if (settings.vibrate && navigator.vibrate) navigator.vibrate(pattern);
}

// Разблокировать звук первым касанием (требование браузеров)
window.addEventListener('pointerdown', () => ac(), { once: true });

/**
 * Реакция на ход (объект из chess.js). byBot — ход сделал соперник-бот.
 * result: 'win' | 'lose' | 'draw' | null — итог партии с точки зрения игрока.
 */
export function moveFeedback(mv, { byBot = false, over = false, result = null } = {}) {
  const mate = mv.san.endsWith('#');
  const check = mv.san.endsWith('+');
  if (mate) { play(mv.captured ? 'capture' : 'move'); setTimeout(() => play(result || 'win'), 260); vibrate([60, 50, 120]); return; }
  if (over) { play(mv.captured ? 'capture' : 'move'); setTimeout(() => play(result || 'draw'), 260); vibrate(mv.captured ? 50 : 0); return; }
  if (mv.promotion) play('promote');
  else if (check) play('check');
  else if (mv.captured) play('capture');
  else if (mv.flags.includes('k') || mv.flags.includes('q')) play('castle');
  else play('move');
  if (mv.captured) vibrate(byBot ? [70] : [40]);
  else if (check) vibrate([25, 40, 25]);
}
