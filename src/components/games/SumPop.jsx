// src/components/games/SumPop.jsx
// Sum Pop: a grid of numbers and a target. Tap tiles that add up to the
// target and they pop; new numbers drop in and there's a new target. Go over
// and you bust (a few points, and your streak). Five pops and the next level:
// a bigger grid, bigger numbers, targets made of more tiles.
// Rules in sumBoard.js; the same grids and targets for everyone in the room.
import React, { useEffect, useRef, useState } from "react";
import GameFrame from "./GameFrame";
import GameOver from "./GameOver";
import useGameEngine from "./useGameEngine";
import useSpectate from "./useSpectate";
import { newGrid, pickTarget, refill, sumOf, rulesFor, PER_TILE, BUST, POPS_PER_LEVEL, levelBonus } from "./sumBoard";

const POP_MS = 260;        // popped tiles, before the new numbers drop in
const BUST_MS = 380;

const TINTS = ["var(--sun)", "var(--mint)", "var(--sky)", "var(--bubble)", "var(--lime)", "var(--peach)", "var(--ice)", "var(--berry)"];

export default function SumPop(props) {
  const { roomCode, seed, players, currentUser, onGameEnd, durationSeconds = 120,
    startedAt, serverNow, isSpectator = false, spectatorWatching = null,
    spectatorState = null } = props;

  // Taps act on this, not on rendered state: two fast taps in one tick must
  // each see the other.
  const live = useRef(null);
  if (!live.current) {
    const cells = newGrid(seed, 1);
    live.current = { level: 1, round: 0, pops: 0, cells, target: pickTarget(seed, 1, 0, cells).target, sel: [], busy: false, streak: 0 };
  }
  const shot = () => { const s = live.current; return { level: s.level, cells: s.cells.slice(), target: s.target, sel: s.sel.slice(), streak: s.streak, pops: s.pops }; };
  const [view, setView] = useState(shot);
  const [gone, setGone] = useState([]);          // tiles popping right now
  const [bust, setBust] = useState(false);
  const [msg, setMsg] = useState(null);
  const show = () => setView(shot());

  const spectate = useSpectate({
    isSpectator, spectatorState,
    snapshot: () => { const s = live.current; return { level: s.level, round: s.round, pops: s.pops, cells: s.cells, target: s.target, sel: s.sel, streak: s.streak }; },
    apply: (st) => {
      if (!st || !Array.isArray(st.cells)) return;
      Object.assign(live.current, { level: st.level || 1, round: st.round || 0, pops: st.pops || 0, cells: st.cells.slice(), target: st.target || 0, sel: (st.sel || []).slice(), streak: st.streak || 0 });
      show();
    },
  });

  const eng = useGameEngine({ roomCode, players, currentUser, durationSeconds, startedAt, serverNow, isSpectator, onGameEnd,
    extraState: spectate.extraState });

  const timers = useRef([]);
  const uid = useRef(0);
  useEffect(() => { const t = timers.current; return () => t.forEach(clearTimeout); }, []);
  const later = (fn, ms) => timers.current.push(setTimeout(fn, ms));
  function say(text, type) {
    const n = ++uid.current;
    setMsg({ text, type });
    later(() => setMsg((m) => (uid.current === n ? null : m)), 1100);
  }

  function tap(i) {
    if (eng.gameOver || isSpectator) return;
    const s = live.current;
    if (s.busy) return;
    const at = s.sel.indexOf(i);
    if (at >= 0) { s.sel.splice(at, 1); show(); return; }       // tapped again: taken back
    s.sel.push(i);
    eng.addMove();
    const sum = sumOf(s.cells, s.sel);
    if (sum < s.target) { show(); return; }
    s.busy = true;
    if (sum === s.target) {
      const popped = s.sel.slice();
      s.streak += 1;
      const pts = PER_TILE * popped.length + Math.min(10, (s.streak - 1) * 2);
      eng.addScore(pts);
      setGone(popped);
      show();
      later(() => {
        s.cells = refill(seed, s.level, s.round, s.cells, popped);
        s.round += 1; s.pops += 1; s.sel = [];
        if (s.pops % POPS_PER_LEVEL === 0) {
          const bonus = levelBonus(s.level);
          eng.addScore(bonus);
          s.level += 1; s.round = 0;
          s.cells = newGrid(seed, s.level);
          say(`Level ${s.level}! +${bonus}`, "success");
        }
        s.target = pickTarget(seed, s.level, s.round, s.cells).target;
        s.busy = false;
        setGone([]);
        show();
      }, POP_MS);
    } else {
      eng.addScore(BUST);
      s.streak = 0;
      setBust(true);
      show();
      say(`${sum} is over ${s.target} (${BUST})`, "error");
      later(() => { s.sel = []; s.busy = false; setBust(false); show(); }, BUST_MS);
    }
  }

  const oppList = Object.values(eng.opponents);
  const sum = sumOf(view.cells, view.sel);
  const stats = [
    { label: "Score", value: Number(isSpectator ? (spectatorWatching?.score ?? 0) : eng.score).toLocaleString() },
    { label: "Level", value: view.level },
    { label: "Streak", value: view.streak },
  ];

  return (
    <>
      <GameFrame
        gameName="Sum Pop" badge="➕ SUM POP"
        isSpectator={isSpectator} spectatorName={spectatorWatching?.username}
        stats={stats}
        timer={{ value: eng.timeLeft, max: durationSeconds }}
        opponents={oppList}
        teams={eng.teams}
        message={msg}
        onQuit={eng.endMatch}
      >
        {({ w, h }) => {
          const { cols, rows } = rulesFor(view.level);
          const gap = Math.round(Math.max(6, Math.min(12, Math.min(w, h) * 0.02)));
          const top = 96;                           // the target, the running sum and the line under the grid
          const cell = Math.floor(Math.max(36, Math.min(112,
            (w - gap * (cols - 1)) / cols,
            (h - top - gap * (rows - 1)) / rows)));
          const left = POPS_PER_LEVEL - (view.pops % POPS_PER_LEVEL);
          return (
            <div style={{ textAlign: "center" }}>
              <div className="sum-top">
                <div className="sum-target">Make <strong>{view.target}</strong></div>
                <div className={`sum-now${bust ? " bust" : sum === view.target ? " hit" : ""}`} aria-label={`You have ${sum}`}>{sum}</div>
              </div>
              <div className="sum-grid" style={{ gridTemplateColumns: `repeat(${cols}, ${cell}px)`, gridAutoRows: `${cell}px`, gap }}>
                {view.cells.map((v, i) => {
                  const on = view.sel.includes(i), pop = gone.includes(i);
                  return (
                    <button key={i} type="button"
                      className={`press sum-cell${on ? " on" : ""}${pop ? " pop" : ""}${bust && on ? " bad" : ""}`}
                      style={{ backgroundColor: on || pop ? undefined : TINTS[(v + i) % TINTS.length], fontSize: Math.round(cell * 0.42) }}
                      aria-pressed={on} aria-label={`${v}`}
                      onClick={() => tap(i)}>{v}</button>
                  );
                })}
              </div>
              <div className="muted sum-help">Tap numbers that add up to {view.target}. {left} more to level {view.level + 1}.</div>
            </div>
          );
        }}
      </GameFrame>

      {eng.gameOver && !isSpectator && <GameOver eng={eng} me={currentUser} extra={`Level ${view.level} · Pops: ${view.pops}`} />}
    </>
  );
}
