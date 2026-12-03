import { parsePgnGames, aggregate } from '../src/stats.js';
const pgn = `[Event "x"]
[Site "https://lichess.org/abc"]
[White "Vlad"]
[Black "Bob"]
[Result "1-0"]
[UTCDate "2026.01.02"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 1-0

[Event "y"]
[Site "https://lichess.org/def"]
[White "Bob"]
[Black "Vlad"]
[Result "1-0"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 1-0

[Event "z"]
[Site "https://lichess.org/ghi"]
[White "Vlad"]
[Black "Eve"]
[Result "0-1"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 0-1`;
const { games, skipped } = parsePgnGames(pgn, 'vlad');
console.log(games.length, skipped, games.map((g) => g.color + g.result));
const a = aggregate(games, 'w'); console.log(a.total, a.fams.map((f) => `${f.name}:${f.n}`));
const b = aggregate(games, 'b'); console.log(b.fams.map((f) => `${f.name}:${[...f.vars.keys()]}`));
