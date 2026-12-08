// src/components/games/IceSlide.jsx
// Ice Slide: a puck on a sheet of ice. Swipe (or the arrows) and it slides
// until a rock or the edge stops it — it can't stop on its own. Bring it to
// rest on the star. Fewer pushes, more points; each sheet is bigger and
// takes more thinking. Stuck? Back to start costs nothing, Skip a few points.
// Rules in iceBoard.js; the same sheets for everyone in the room.
import React, { useEffect, useMemo, useRef, useState } from "react";
import GameFrame from "./GameFrame";
import GameOver from "./GameOver";
import useGameEngine from "./useGameEngine";
import useSpectate from "./useSpectate";
import { makeLevel, slide, clearPoints, PERFECT, NEAT, SKIP } from "./iceBoard";

const STEP_MS = 55;        // a square of sliding
const DONE_MS = 750;       // on the star, before the next sheet
const KEYS = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", w: "up", s: "down", a: "left", d: "right" };

export default function IceSlide(props) {
  const { roomCode, seed, players, currentUser, onGameEnd, durationSeconds = 120,
    startedAt, serverNow, isSpectator = false, spectatorWatching = null,
    spectatorState = null } = props;

  // Pushes act on this, not on rendered state: two quick swipes must each see the other.
  const live = useRef(null);
  if (!live.current) { const L = makeLevel(seed, 1); live.current = { level: 1, x: L.sx, y: L.sy, moves: 0, busy: false, cleared: 0 }; }
  const [level, setLevel] = useState(1);
  const [pos, setPos] = useState(() => ({ x: live.current.x, y: live.current.y, ms: 0 }));
  const [moves, setMoves] = useState(0);
  const [won, setWon] = useState(false);
  const [bump, setBump] = useState(0);
  const [msg, setMsg] = useState(null);
  const L = useMemo(() => makeLevel(seed, level), [seed, level]);

  const spectate = useSpectate({
    isSpectator, spectatorState,
    snapshot: () => { const s = live.current; return { level: s.level, x: s.x, y: s.y, moves: s.moves }; },
    apply: (st) => {
      if (!st) return;
      const s = live.current;
      s.level = st.level || 1; s.x = st.x | 0; s.y = st.y | 0; s.moves = st.moves | 0;
      setLevel(s.level); setPos({ x: s.x, y: s.y, ms: 180 }); setMoves(s.moves);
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
    later(() => setMsg((m) => (uid.current === n ? null : m)), 1200);
  }

  const canPlay = () => !eng.gameOver && !isSpectator && !live.current.busy;

  function goTo(lv) {
    const s = live.current, N = makeLevel(seed, lv);
    s.level = lv; s.x = N.sx; s.y = N.sy; s.moves = 0; s.busy = false;
    setLevel(lv); setPos({ x: N.sx, y: N.sy, ms: 0 }); setMoves(0); setWon(false);
  }

  function push(dir) {
    if (!canPlay()) return;
    const s = live.current, here = makeLevel(seed, s.level);
    const e = slide(here, s.x, s.y, dir);
    if (!e.steps) { setBump((n) => n + 1); return; }                  // a rock or the edge right there
    s.x = e.x; s.y = e.y; s.moves += 1; s.busy = true;
    eng.addMove();
    const ms = 70 + e.steps * STEP_MS;
    setPos({ x: e.x, y: e.y, ms }); setMoves(s.moves);
    later(() => {
      if (e.x !== here.gx || e.y !== here.gy) { s.busy = false; return; }
      const extra = s.moves <= here.par ? PERFECT : s.moves <= here.par + 2 ? NEAT : 0;
      const pts = clearPoints(s.level) + extra;
      eng.addScore(pts);
      s.cleared += 1;
      setWon(true);
      say(extra === PERFECT ? `Perfect! +${pts}` : `On the star! +${pts}`, "success");
      later(() => goTo(s.level + 1), DONE_MS);
    }, ms);
  }
  function restart() {
    if (!canPlay()) return;
    const s = live.current, here = makeLevel(seed, s.level);
    s.x = here.sx; s.y = here.sy;                                     // the pushes so far still count
    setPos({ x: here.sx, y: here.sy, ms: 160 });
  }
  function skip() {
    if (!canPlay()) return;
    eng.addScore(SKIP);
    say(`Skipped (${SKIP})`, "info");
    goTo(live.current.level + 1);
  }

  // keyboard
  useEffect(() => {
    const key = (e) => { const d = KEYS[e.key]; if (d) { e.preventDefault(); push(d); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  // a swipe anywhere on the sheet
  const drag = useRef(null);
  const down = (e) => { drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }; };
  const up = (e) => {
    const d = drag.current; drag.current = null;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
    push(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up"));
  };

  const oppList = Object.values(eng.opponents);
  const stats = [
    { label: "Score", value: Number(isSpectator ? (spectatorWatching?.score ?? 0) : eng.score).toLocaleString() },
    { label: "Sheet", value: level },
    { label: "Pushes", value: `${moves}/${L.par}` },
  ];

  const controls = !isSpectator ? (
    <div className="ice-pad">
      <button type="button" className="press p-white sm" onClick={restart} aria-label="Back to the start">↺ Start</button>
      <button type="button" className="press p-sky ice-arrow" onClick={() => push("left")} aria-label="Push left">←</button>
      <button type="button" className="press p-sky ice-arrow" onClick={() => push("up")} aria-label="Push up">↑</button>
      <button type="button" className="press p-sky ice-arrow" onClick={() => push("down")} aria-label="Push down">↓</button>
      <button type="button" className="press p-sky ice-arrow" onClick={() => push("right")} aria-label="Push right">→</button>
      <button type="button" className="press p-white sm" onClick={skip} aria-label="Skip this sheet">Skip</button>
    </div>
  ) : null;

  return (
    <>
      <GameFrame
        gameName="Ice Slide" badge="🧊 ICE SLIDE"
        isSpectator={isSpectator} spectatorName={spectatorWatching?.username}
        stats={stats}
        timer={{ value: eng.timeLeft, max: durationSeconds }}
        opponents={oppList}
        teams={eng.teams}
        message={msg}
        controls={controls}
        onQuit={eng.endMatch}
      >
        {({ w, h }) => {
          const n = L.n;
          const cell = Math.floor(Math.max(24, Math.min(76, (Math.min(w, h - 30) - 12) / n)));
          const size = cell * n;
          return (
            <div style={{ textAlign: "center" }}>
              <div className="ice-sheet" style={{ width: size, height: size }} onPointerDown={down} onPointerUp={up} onPointerCancel={() => { drag.current = null; }}>
                {L.rock.map((r, k) => {
                  const x = k % n, y = Math.floor(k / n), star = x === L.gx && y === L.gy;
                  return (
                    <span key={k} className={`ice-cell${r ? " rock" : ""}${star ? " star" : ""}${(x + y) % 2 ? " alt" : ""}`}
                      style={{ left: x * cell, top: y * cell, width: cell, height: cell, fontSize: Math.round(cell * 0.6) }}>
                      {star ? "⭐" : ""}
                    </span>
                  );
                })}
                <span className={`ice-puck${won ? " won" : ""}`}
                  style={{ left: pos.x * cell, top: pos.y * cell, width: cell, height: cell, transitionDuration: `${pos.ms}ms` }}>
                  <i key={bump} className={bump ? "bump" : ""} />
                </span>
              </div>
              <div className="muted ice-help">Swipe to push. It slides until something stops it — stop on the ⭐.</div>
            </div>
          );
        }}
      </GameFrame>

      {eng.gameOver && !isSpectator && <GameOver eng={eng} me={currentUser} extra={`Sheets cleared: ${live.current.cleared}`} />}
    </>
  );
}
