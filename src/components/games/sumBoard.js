// src/components/games/sumBoard.js
// Sum Pop's rules: a grid of numbers and a target. Tap tiles that add up to
// the target and they pop; new numbers drop in and a new target is set. No
// React in here, so a script can play it.
//
// Fair for a room: the first grid of a level, the numbers that drop in and
// the target are all drawn from the room's seed, the level and how many pops
// you have made — two players who pop the same tiles see the same game.
// A target is always the sum of tiles that are on the grid, so there is
// always an answer.
import { seededRand } from "./seededRand.js";

export const PER_TILE = 4;              // points for each tile in a pop
export const BUST = -3;                 // going over the target
export const POPS_PER_LEVEL = 5;
export const levelBonus = (level) => 10 + 5 * level;

// Grid, the biggest number on a tile, and how many tiles a target is made of.
export function rulesFor(level) {
  const L = Math.max(1, level);
  if (L === 1) return { cols: 3, rows: 3, max: 9, need: [2, 2] };
  if (L === 2) return { cols: 4, rows: 3, max: 9, need: [2, 3] };
  if (L === 3) return { cols: 4, rows: 4, max: 9, need: [2, 3] };
  if (L === 4) return { cols: 4, rows: 4, max: 12, need: [3, 3] };
  if (L === 5) return { cols: 5, rows: 4, max: 12, need: [3, 4] };
  return { cols: 5, rows: 5, max: 15, need: [3, 4] };
}

const rng = (seed, level, round, salt) => {
  const r = seededRand((Number(seed) || 1) * 7919 + level * 104729 + round * 1299709 + salt * 15485863 + 11);
  for (let i = 0; i < 5; i++) r();
  return r;
};

// the grid a level starts on
export function newGrid(seed, level) {
  const { cols, rows, max } = rulesFor(level);
  const r = rng(seed, level, 0, 1);
  return Array.from({ length: cols * rows }, () => 1 + Math.floor(r() * max));
}

// The target for this grid: the sum of `need` tiles picked from it. Returns
// { target, of } — `of` is one set of tiles that makes it (for a hint, a bot).
export function pickTarget(seed, level, round, cells) {
  const { need } = rulesFor(level);
  const r = rng(seed, level, round, 2);
  const k = Math.min(cells.length, need[0] + Math.floor(r() * (need[1] - need[0] + 1)));
  const idx = cells.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  const of = idx.slice(0, k).sort((a, b) => a - b);
  return { target: of.reduce((s, i) => s + cells[i], 0), of };
}

// the grid after these tiles popped: new numbers in their places
export function refill(seed, level, round, cells, popped) {
  const { max } = rulesFor(level);
  const r = rng(seed, level, round, 3);
  const next = cells.slice();
  for (const i of popped.slice().sort((a, b) => a - b)) next[i] = 1 + Math.floor(r() * max);
  return next;
}

export const sumOf = (cells, sel) => sel.reduce((s, i) => s + (cells[i] || 0), 0);
