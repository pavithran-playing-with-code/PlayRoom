// src/components/games/iceBoard.js
// Ice Slide's rules: a puck on a sheet of ice. Push it and it slides until a
// rock or the edge stops it; get it to stop on the star. No React in here, so
// a script can check every level has a way through.
//
// A level is made from the room's seed and its number — the same for everyone
// in the room. Rocks are scattered, every place the puck can come to rest is
// found (a search over resting places), and the star goes on one that takes
// the most pushes to reach. `par` is the fewest pushes that get there.
import { seededRand } from "./seededRand.js";

export const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
export const clearPoints = (level) => 50 + 10 * level;
export const PERFECT = 30;              // done in par
export const NEAT = 10;                 // within two of par
export const SKIP = -15;

export function sizeFor(level) {
  return Math.min(9, 5 + Math.floor((Math.max(1, level) + 1) / 2));      // 6, 6, 7, 7, 8, 8, 9…
}

const at = (n, x, y) => y * n + x;

// where a push from (x, y) ends: { x, y, steps }
export function slide(L, x, y, dir) {
  const [dx, dy] = DIRS[dir] || [0, 0];
  let steps = 0;
  if (!dx && !dy) return { x, y, steps };
  for (;;) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= L.n || ny >= L.n || L.rock[at(L.n, nx, ny)]) break;
    x = nx; y = ny; steps++;
  }
  return { x, y, steps };
}

// fewest pushes from (sx, sy) to every resting place: Map(index -> pushes)
function reach(L, sx, sy) {
  const seen = new Map([[at(L.n, sx, sy), 0]]);
  const queue = [[sx, sy]];
  for (let q = 0; q < queue.length; q++) {
    const [x, y] = queue[q], d = seen.get(at(L.n, x, y));
    for (const dir of Object.keys(DIRS)) {
      const e = slide(L, x, y, dir);
      if (!e.steps) continue;
      const k = at(L.n, e.x, e.y);
      if (!seen.has(k)) { seen.set(k, d + 1); queue.push([e.x, e.y]); }
    }
  }
  return seen;
}

export function makeLevel(seed, level) {
  const n = sizeFor(level);
  const want = Math.min(7, 2 + Math.floor((level + 1) / 2));           // pushes the star should take: 3, 3, 4, 4, 5…
  let best = null;
  for (let tryN = 0; tryN < 80; tryN++) {
    const r = seededRand((Number(seed) || 1) * 9973 + level * 611953 + tryN * 2750159 + 3);
    for (let i = 0; i < 5; i++) r();
    const rock = new Array(n * n).fill(false);
    const count = Math.round(n * n * (0.1 + r() * 0.07));
    for (let i = 0; i < count; i++) rock[Math.floor(r() * n * n)] = true;
    let sx = Math.floor(r() * n), sy = Math.floor(r() * n);
    if (rock[at(n, sx, sy)]) rock[at(n, sx, sy)] = false;
    const L = { n, rock, sx, sy };
    const seen = reach(L, sx, sy);
    // the furthest resting place (ties: the first found, so it is the same for everyone)
    let far = -1, fk = -1;
    for (const [k, d] of seen) if (d > far) { far = d; fk = k; }
    if (far < 1) continue;
    // not harder than asked: a resting place exactly `want` pushes away, if there is one
    let gk = fk, par = far;
    if (far > want) { for (const [k, d] of seen) if (d === want) { gk = k; par = d; break; } }
    const made = { n, rock, sx, sy, gx: gk % n, gy: Math.floor(gk / n), par, level };
    if (par >= want) return made;
    if (!best || par > best.par) best = made;
  }
  return best;      // (never null in practice: some try always has a place to slide to)
}

// the shortest way through, as a list of pushes (for a hint, a bot, the check)
export function solve(L) {
  const start = at(L.n, L.sx, L.sy), goal = at(L.n, L.gx, L.gy);
  const from = new Map([[start, null]]);
  const queue = [[L.sx, L.sy]];
  for (let q = 0; q < queue.length; q++) {
    const [x, y] = queue[q], k0 = at(L.n, x, y);
    if (k0 === goal) break;
    for (const dir of Object.keys(DIRS)) {
      const e = slide(L, x, y, dir);
      if (!e.steps) continue;
      const k = at(L.n, e.x, e.y);
      if (!from.has(k)) { from.set(k, [k0, dir]); queue.push([e.x, e.y]); }
    }
  }
  if (!from.has(goal)) return null;
  const path = [];
  for (let k = goal; from.get(k); k = from.get(k)[0]) path.unshift(from.get(k)[1]);
  return path;
}
