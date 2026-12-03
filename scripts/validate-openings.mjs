import { Chess } from 'chess.js';
import { OPENINGS } from '../src/openings.js';

let bad = 0;
for (const op of OPENINGS) {
  const g = new Chess();
  for (const m of op.moves) {
    try { g.move(m); } catch { console.log(`✗ ${op.name}: нелегальный ход "${m}" после ${g.history().join(' ')}`); bad++; break; }
  }
}
console.log(bad ? `Ошибок: ${bad}` : `OK: ${OPENINGS.length} дебютов, все линии легальны`);
process.exit(bad ? 1 : 0);
