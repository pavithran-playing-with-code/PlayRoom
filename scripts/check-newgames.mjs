// scripts/check-newgames.mjs — Sum Pop and Copy Cat, the rules alone.
//   node scripts/check-newgames.mjs
// Copy Cat: every pattern has the squares and colours its level says, and a
// bot that taps each square the right number of times copies it.
// Sum Pop: a bot that always pops the tiles the target was made of never gets stuck.
import { makePattern, blank, tapCell, penFor, wrong, rulesFor as patRules, levelOf } from "../src/components/games/patternBoard.js";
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
  // a player who taps the squares of the colour they're told, colour after colour (with a slip put right on the way)
  const k0 = P.cells.findIndex((v) => v === 0);
  for (let guard = 0; guard < 200 && wrong(P.cells, mine) > 0; guard++) {
    const pen = penFor(P.cells, mine, P.colours);
    if (guard === 1 && k0 >= 0) { mine = tapCell(P.cells, mine, k0, P.colours); mine = tapCell(P.cells, mine, k0, P.colours); continue; }   // a wrong square, and the one tap that undoes it
    const k = P.cells.findIndex((v, q) => v === pen && mine[q] !== pen);
    if (k < 0) { fail(`told to do colour ${pen} but none is left (${seed}/${round})`); break; }
    mine = tapCell(P.cells, mine, k, P.colours);
    if (mine[k] !== pen) fail(`a tap didn't paint the colour it said (${seed}/${round})`);
  }
  if (wrong(P.cells, mine) !== 0) fail(`doing each colour in turn doesn't copy it (${seed}/${round})`);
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
