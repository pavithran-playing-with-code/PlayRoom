// scripts/check-newgames.mjs — Sum Pop and Ice Slide, the rules alone.
//   node scripts/check-newgames.mjs
// Ice Slide: every level of many rooms has a way through, as short as it says.
// Sum Pop: a bot that always pops the tiles the target was made of never gets stuck.
import { makeLevel, solve, slide } from "../src/components/games/iceBoard.js";
import { newGrid, pickTarget, refill, sumOf, rulesFor, POPS_PER_LEVEL } from "../src/components/games/sumBoard.js";

let bad = 0;
const fail = (m) => { bad++; console.log("FAIL", m); };

const pars = {};
for (let seed = 1; seed <= 60; seed++) for (let level = 1; level <= 14; level++) {
  const L = makeLevel(seed * 7919, level);
  if (!L) { fail(`no level ${seed}/${level}`); continue; }
  const path = solve(L);
  if (!path) { fail(`no way through ${seed}/${level}`); continue; }
  if (path.length !== L.par) fail(`par ${L.par} but shortest is ${path.length} (${seed}/${level})`);
  let x = L.sx, y = L.sy;
  for (const d of path) { const e = slide(L, x, y, d); x = e.x; y = e.y; }
  if (x !== L.gx || y !== L.gy) fail(`the way through doesn't end on the star (${seed}/${level})`);
  if (L.gx === L.sx && L.gy === L.sy) fail(`star on the start (${seed}/${level})`);
  (pars[level] = pars[level] || []).push(L.par);
}
console.log("Ice Slide pushes by level:", Object.entries(pars).map(([l, a]) => `${l}:${Math.min(...a)}-${Math.max(...a)}`).join(" "));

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
