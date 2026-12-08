// src/components/games/patternBoard.js
// Copy Cat's rules: a small pattern of coloured squares is shown, and you tap
// your own empty grid until it looks the same. No React in here, so a script
// can play it. Every pattern comes from the room's seed and its number in the
// match, so it's the same for everyone in the room.
import { seededRand, shuffleInPlace } from "./seededRand.js";

export const ROUNDS_PER_LEVEL = 3;
export const QUICK = 8;                 // a bonus for copying it fast
export const levelOf = (round) => 1 + Math.floor(Math.max(0, round) / ROUNDS_PER_LEVEL);

// grid size, how many colours, and how many squares are filled
export function rulesFor(level) {
  const L = Math.max(1, level);
  if (L === 1) return { n: 3, colours: 1, fill: 3 };
  if (L === 2) return { n: 3, colours: 1, fill: 4 };
  if (L === 3) return { n: 4, colours: 1, fill: 5 };
  if (L === 4) return { n: 4, colours: 2, fill: 6 };
  if (L === 5) return { n: 4, colours: 2, fill: 7 };
  if (L === 6) return { n: 5, colours: 2, fill: 8 };
  if (L === 7) return { n: 5, colours: 3, fill: 9 };
  return { n: 5, colours: 3, fill: Math.min(14, 10 + (L - 8)) };
}

// the pattern for a round: { n, colours, fill, cells } — a cell is 0 (empty) or a colour 1…colours
export function makePattern(seed, round) {
  const { n, colours, fill } = rulesFor(levelOf(round));
  const r = seededRand((Number(seed) || 1) * 8191 + round * 131071 + 17);
  for (let i = 0; i < 5; i++) r();
  const idx = shuffleInPlace(Array.from({ length: n * n }, (_, i) => i), r).slice(0, fill);
  const cells = new Array(n * n).fill(0);
  for (const i of idx) cells[i] = 1 + Math.floor(r() * colours);
  return { n, colours, fill, cells };
}

export const blank = (n) => new Array(n * n).fill(0);
// A tap paints the square with the colour you're holding; a square already
// that colour is emptied. So any slip is one tap to put right. (It used to
// cycle empty → colour 1 → colour 2 → empty: nobody guessed a second tap
// changed the colour, and a wrong tap took three more to undo.)
export const paintCell = (mine, i, colour) => { const next = mine.slice(); next[i] = next[i] === colour ? 0 : colour; return next; };
// how many squares are still wrong
export const wrong = (target, mine) => target.reduce((k, v, i) => k + (v !== (mine[i] || 0) ? 1 : 0), 0);
export const points = (level, fill) => 10 + 2 * fill + 2 * level;
// copied in under this many seconds earns the QUICK bonus
export const quickIn = (fill, colours) => 1.5 + fill * (0.55 + 0.25 * colours);
