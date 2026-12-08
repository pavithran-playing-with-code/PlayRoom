// scripts/check-newgames.mjs — Sum Pop and Copy Cat, the rules alone.
//   node scripts/check-newgames.mjs
// Copy Cat: every pattern has the squares and colours its level says, and a
// bot that taps each square the right number of times copies it.
// Sum Pop: a bot that always pops the tiles the target was made of never gets stuck.
import { makePattern, blank, paintCell, wrong, rulesFor as patRules, levelOf } from "../src/components/games/patternBoard.js";
import { newGrid, pickTarget, refill, sumOf, rulesFor, POPS_PER_LEVEL } from "../src/components/games/sumBoard.js";

let bad = 0;
const fail = (m) => { bad++; console.log("FAIL", m); };

for (let seed = 1; seed <= 40; seed++) for (let round = 0; round < 40; round++) {
  const P = makePattern(seed * 7919, round), R = patRules(levelOf(round));
  if (P.cells.length !== R.n * R.n) fail(`pattern size ${seed}/${round}`);
  if (P.cells.filter(Boolean).length !== R.fill) fail(`squares filled ${seed}/${round}`);
  if (P.cells.some((v) => v < 0 || v > R.colours)) fail(`colour out of range ${seed}/${round}`);
  let mine = blank(P.n);
  if (wrong(P.cells, mine) !== R.fill) fail(`an empty grid should be ${R.fill} wrong (${seed}/${round})`);
  P.cells.forEach((v, k) => { if (v) mine = paintCell(mine, k, v); });
  if (wrong(P.cells, mine) !== 0) fail(`painting it doesn't copy it (${seed}/${round})`);
  // a slip is one tap to put right: the same colour again empties it, another colour replaces it
  const k0 = P.cells.findIndex((v) => v === 0);
  if (k0 >= 0 && wrong(P.cells, paintCell(paintCell(mine, k0, 1), k0, 1)) !== 0) fail(`a second tap should empty the square (${seed}/${round})`);
}

for (let seed = 1; seed <= 40; seed++) {
  let level = 1, round = 0, pops = 0, cells = newGrid(seed, level);
  for (let i = 0; i < 80; i++) {
    const { target, of } = pickTarget(seed, level, round, cells);
    const { cols, rows, max } = rulesFor(level);
    if (cells.length !== cols * rows) fail(`grid size ${seed}/${level}`);
    if (cells.some((v) => v < 1 || v > max)) fail(`number out of range ${seed}/${level}`);
    if (sumOf(cells, of) !== target || of.length < 2) fail(`target has no answer ${seed}/${level}/${round}`);
    cells = refill(seed, level, round, cells, of);
    round++; pops++;
    if (pops % POPS_PER_LEVEL === 0) { level++; round = 0; cells = newGrid(seed, level); }
  }
}
console.log(bad ? `${bad} FAILED` : "all good");
process.exit(bad ? 1 : 0);
