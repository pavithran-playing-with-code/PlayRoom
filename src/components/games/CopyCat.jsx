// src/components/games/CopyCat.jsx
// Copy Cat: a small pattern of coloured squares at the top, your own empty
// grid under it. Tap your squares until yours looks the same. Later levels
// have two and three colours: pick the colour to paint with from the row
// under the grid, then tap. A square tapped with the colour it already has
// is emptied, so a slip is one tap to fix. Copy it fast for a bonus. Every three
// patterns the next level: a bigger grid, more squares, more colours.
// Rules in patternBoard.js; the same patterns for everyone in the room.
import React, { useEffect, useMemo, useRef, useState } from "react";
import GameFrame from "./GameFrame";
import GameOver from "./GameOver";
import useGameEngine from "./useGameEngine";
import useSpectate from "./useSpectate";
import { makePattern, blank, paintCell, wrong, points, quickIn, levelOf, QUICK, ROUNDS_PER_LEVEL } from "./patternBoard";

const DONE_MS = 520;       // a copied pattern, before the next
const COLS = [null, "var(--sky)", "var(--sun)", "var(--bubble)"];

export default function CopyCat(props) {
  const { roomCode, seed, players, currentUser, onGameEnd, durationSeconds = 120,
    startedAt, serverNow, isSpectator = false, spectatorWatching = null,
    spectatorState = null } = props;

  // Taps act on this, not on rendered state: two fast taps in one tick must
  // each see the other.
  const live = useRef(null);
  if (!live.current) live.current = { round: 0, mine: blank(makePattern(seed, 0).n), busy: false, t0: 0, pen: 1 };
  const [pen, setPen] = useState(1);               // the colour you're painting with
  const [round, setRound] = useState(0);
  const [mine, setMine] = useState(() => live.current.mine.slice());
  const [done, setDone] = useState(false);
  const [msg, setMsg] = useState(null);
  const pat = useMemo(() => makePattern(seed, round), [seed, round]);

  const spectate = useSpectate({
    isSpectator, spectatorState,
    snapshot: () => ({ round: live.current.round, mine: live.current.mine }),
    apply: (st) => {
      if (!st || !Array.isArray(st.mine)) return;
      live.current.round = st.round | 0; live.current.mine = st.mine.slice();
      setRound(live.current.round); setMine(st.mine.slice());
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
  useEffect(() => { live.current.t0 = performance.now(); }, [round]);

  function tap(i) {
    if (eng.gameOver || isSpectator) return;
    const s = live.current;
    if (s.busy) return;
    const P = makePattern(seed, s.round);
    if (s.pen > P.colours) { s.pen = 1; setPen(1); }
    s.mine = paintCell(s.mine, i, s.pen);
    setMine(s.mine.slice());
    eng.addMove();
    if (wrong(P.cells, s.mine) > 0) return;
    s.busy = true;
    const level = levelOf(s.round), secs = (performance.now() - s.t0) / 1000;
    const fast = secs <= quickIn(P.fill, P.colours);
    const pts = points(level, P.fill) + (fast ? QUICK : 0);
    eng.addScore(pts);
    setDone(true);
    const nextLevel = levelOf(s.round + 1) > level;
    say(nextLevel ? `Level ${level + 1}! +${pts}` : fast ? `Quick! +${pts}` : `Copied! +${pts}`, "success");
    later(() => {
      s.round += 1;
      s.mine = blank(makePattern(seed, s.round).n);
      s.busy = false;
      setRound(s.round); setMine(s.mine.slice()); setDone(false);
    }, DONE_MS);
  }
  function clear() {
    if (eng.gameOver || isSpectator || live.current.busy) return;
    live.current.mine = blank(pat.n);
    setMine(live.current.mine.slice());
  }

  const oppList = Object.values(eng.opponents);
  const level = levelOf(round), left = wrong(pat.cells, mine);
  const stats = [
    { label: "Score", value: Number(isSpectator ? (spectatorWatching?.score ?? 0) : eng.score).toLocaleString() },
    { label: "Level", value: level },
    { label: "Copied", value: round },
  ];
  const pick = (c) => { live.current.pen = c; setPen(c); };
  // the paints (once there is more than one colour), and Clear
  const controls = !isSpectator ? (
    <div className="cpy-pens">
      {pat.colours > 1 && Array.from({ length: pat.colours }, (_, k) => k + 1).map((c) => (
        <button key={c} type="button" className={`press cpy-pen${pen === c ? " on" : ""}`} style={{ backgroundColor: COLS[c] }}
          aria-pressed={pen === c} aria-label={`Paint with colour ${c}`} onClick={() => pick(c)}>{pen === c ? "🖌️" : ""}</button>
      ))}
      <button type="button" className="press p-white sm" onClick={clear}>🧽 Clear</button>
    </div>
  ) : null;

  return (
    <>
      <GameFrame
        gameName="Copy Cat" badge="🐱 COPY CAT"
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
          const n = pat.n;
          const small = Math.floor(Math.max(16, Math.min(30, (h * 0.2) / n)));
          const gap = Math.round(Math.max(5, Math.min(10, Math.min(w, h) * 0.018)));
          const top = small * n + 3 * (n - 1) + 86;        // the pattern, its card, the lines of text
          const cell = Math.floor(Math.max(34, Math.min(92, (w - gap * (n - 1)) / n, (h - top - gap * (n - 1)) / n)));
          return (
            <div style={{ textAlign: "center" }}>
              <div className="cpy-top">
                <div className="cpy-card">
                  <small>Copy this</small>
                  <div className="cpy-mini" style={{ gridTemplateColumns: `repeat(${n}, ${small}px)`, gridAutoRows: `${small}px` }}>
                    {pat.cells.map((v, i) => <i key={i} style={{ background: v ? COLS[v] : undefined }} className={v ? "on" : ""} />)}
                  </div>
                </div>
                <div className={`cpy-left${left === 0 ? " ok" : ""}`}>{left === 0 ? "✓" : left}<small>{left === 0 ? "done" : "to go"}</small></div>
              </div>
              <div className={`cpy-grid${done ? " done" : ""}`} style={{ gridTemplateColumns: `repeat(${n}, ${cell}px)`, gridAutoRows: `${cell}px`, gap }}>
                {mine.map((v, i) => (
                  <button key={i} type="button" className={`press cpy-cell${v ? " on" : ""}`}
                    style={{ backgroundColor: v ? COLS[v] : undefined }}
                    aria-label={v ? `square ${i + 1}, colour ${v}` : `square ${i + 1}, empty`}
                    onClick={() => tap(i)} />
                ))}
              </div>
              <div className="muted cpy-help">
                {pat.colours > 1 ? "Pick a colour below, then tap squares. Tap a square again to empty it." : "Tap the squares to make yours look the same. Tap again to empty one."}
                {" "}{ROUNDS_PER_LEVEL - (round % ROUNDS_PER_LEVEL)} more to level {level + 1}.
              </div>
            </div>
          );
        }}
      </GameFrame>

      {eng.gameOver && !isSpectator && <GameOver eng={eng} me={currentUser} extra={`Level ${level} · Patterns copied: ${round}`} />}
    </>
  );
}
