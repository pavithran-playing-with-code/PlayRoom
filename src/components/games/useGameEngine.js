// src/components/games/useGameEngine.js
// Shared engine for every PlayRoom game. It owns the time-boxed match model:
//   • the clock: a deadline anchored to the server's start time, so everyone
//     in a room sees the same time left, and a phone in a pocket or a
//     throttled background tab can't make it drift
//   • score sync to the backend every 2s (online play), plus any extra state
//     a game wants stored (Memory and Mahjong send their pairs and board)
//   • opponents' live scores, and the server's word on when the match is over
//   • one final sync the moment the match ends, so the stored score is current
//
// A game owns its play logic and calls addScore()/addMove()/finish(); the
// engine owns time, sync and who-won.

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { api } from "../../utils/api";
import { useSocket } from "../../utils/SocketContext";
import { finalSync } from "./finalSync";

const SYNC_MS = 2000;
const LIVE_TRUST_MS = 4000;     // a score heard over the socket this recently beats a polled one

function opponentsFrom(list, myId) {
  const out = {};
  (list || []).forEach((p) => {
    const id = Number(p.user_id);
    if (!Number.isFinite(id) || id === myId || p.is_spectator) return;
    out[id] = { user_id: id, username: p.username, avatar: p.avatar, score: Number(p.score) || 0 };
  });
  return out;
}

// what timeLeft reads in an unlimited match: no clock, but a time bonus still has a size
export const UNLIMITED_LEFT = 60;

export default function useGameEngine({
  roomCode,
  players = [],
  currentUser,
  durationSeconds = 120,
  startedAt = null,
  serverNow = null,
  isSpectator = false,
  onGameEnd,
  extraState = null,          // () => ({ pairs_matched, game_state, … }) merged into every sync
}) {
  const isOnline = !!roomCode;
  const myId = Number(currentUser?.id);

  // When the match ends, in local wall-clock ms. If the server told us when it
  // started, the time already gone is taken off, so a late joiner or a reload
  // mid-match sees the real time left instead of a fresh full clock.
  //
  // An unlimited match (durationSeconds 0) has no deadline: it ends when the
  // players leave (or the room says it's over). Its timeLeft holds still at
  // UNLIMITED_LEFT — the games that add the time left as a bonus (Memory,
  // Mahjong) still give one — and `elapsed` counts the time played.
  const unlimited = durationSeconds === 0;
  const [started] = useState(() => {
    let gone = 0;
    if (startedAt && serverNow) {
      const g = (new Date(serverNow).getTime() - new Date(startedAt).getTime()) / 1000;
      if (Number.isFinite(g)) gone = Math.max(0, g);
    }
    return Date.now() - gone * 1000;
  });
  const deadline = unlimited ? Infinity : started + durationSeconds * 1000;
  const secondsLeft = useCallback(() => (unlimited ? UNLIMITED_LEFT : Math.max(0, Math.ceil((deadline - Date.now()) / 1000))), [deadline, unlimited]);
  const secondsGone = useCallback(() => Math.max(0, Math.floor((Date.now() - started) / 1000)), [started]);

  const [timeLeft, setTimeLeft] = useState(secondsLeft);
  const [elapsed, setElapsed] = useState(secondsGone);
  const [score, setScore] = useState(0);
  const [moves, setMoves] = useState(0);
  const [gameOver, setGameOver] = useState(false);
  const [finished, setFinished] = useState(false); // objective completed early
  const [closed, setClosed] = useState(false);     // room shut mid-match (host left)
  // Seeded from the room's seat list so the opponent strip is there from the
  // first frame, instead of popping in (and shrinking the board) 2s later.
  const [opponents, setOpponents] = useState(() => (isOnline ? opponentsFrom(players, myId) : {}));

  const live = useRef({ score: 0, moves: 0 });
  useEffect(() => { live.current = { score, moves }; }, [score, moves]);
  const extraRef = useRef(extraState);
  useEffect(() => { extraRef.current = extraState; });
  const overRef = useRef(false);
  useEffect(() => { overRef.current = gameOver; }, [gameOver]);

  // each opponent's score as last heard over the socket, and when: { id: { score, at } }
  const liveSeen = useRef({});
  const payload = useCallback(() => ({
    score: live.current.score,
    moves: live.current.moves,
    ...(extraRef.current ? extraRef.current() : {}),
  }), []);

  // ── Clock ── recomputed from the deadline on every tick, never counted down.
  // Spectators see it too; only players get sent to the results screen by it.
  useEffect(() => {
    if (gameOver) return undefined;
    const tick = () => {
      const s = secondsLeft();
      setTimeLeft(s);
      setElapsed(secondsGone());
      if (s <= 0 && !isSpectator) setGameOver(true);
    };
    tick();
    const t = setInterval(tick, 500);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [gameOver, isSpectator, secondsLeft, secondsGone]);

  // ── Score sync + opponent poll (online players only) ──
  // Scores stop being written once the match is over, but the poll keeps
  // going, so the results screen's standings fill in as others finish.
  // A self-scheduling timeout rather than setInterval, so a slow network can't
  // stack requests on top of each other.
  useEffect(() => {
    if (!isOnline || isSpectator) return undefined;
    let alive = true;
    let timer;
    const loop = async () => {
      try {
        if (!overRef.current) {
          const put = await api.patch(`/api/rooms/${roomCode}/score`, payload());
          // The server owns the deadline. If it says the match is over, believe it.
          if (put.status === 409) setGameOver(true);
        }
        const res = await api.get(`/api/rooms/${roomCode}/poll`);
        const data = await res.json();
        if (alive && data.success) {
          if (data.status === "abandoned") { setClosed(true); setGameOver(true); }
          else if (data.status === "finished") setGameOver(true);
          // A number that came over the socket a moment ago is newer than
          // this answer (which is what the database held when it was asked):
          // keep it, or the score at the top steps back and then forward again.
          const fresh = opponentsFrom(data.players, myId), now = Date.now();
          for (const id of Object.keys(fresh)) {
            const L = liveSeen.current[id];
            if (L && now - L.at < LIVE_TRUST_MS) fresh[id] = { ...fresh[id], score: L.score };
          }
          setOpponents(fresh);
        }
      } catch { /* network blip: the next round retries */ }
      if (alive) timer = setTimeout(loop, SYNC_MS);
    };
    timer = setTimeout(loop, SYNC_MS);
    return () => { alive = false; clearTimeout(timer); };
  }, [isOnline, isSpectator, roomCode, myId, payload]);

  // ── Opponents' scores, live ──
  // The poll above is the fallback. Each player's own sync broadcasts to the
  // room, so a score lands here as soon as it is written rather than waiting
  // for this client's next poll — two polls apart, an opponent's number could
  // be four seconds behind, which reads as wrong rather than late.
  //
  // Room.jsx owns the room:join, and it stays mounted while the game renders,
  // so this only has to listen.
  // useSocket() hands back { socket, connected } — destructure it. Taking the
  // context object itself passes the truthiness guard below and then throws
  // "socket.on is not a function" the moment a match starts.
  //
  // And faster still: every player's phone says its score to the room the
  // moment it changes (room:live, below — it was only read by people
  // watching). The top of the screen listens to that too, so a friend's
  // points move as they score them, not up to two seconds later at their next
  // save. That lag is what read as "the points at the top aren't right".
  const { socket } = useSocket() || {};
  useEffect(() => {
    if (!socket || !isOnline || !roomCode) return undefined;
    const onScore = (p) => {
      const id = Number(p?.user_id);
      if (!Number.isFinite(id) || id === myId) return;
      liveSeen.current[id] = { score: Number(p.score) || 0, at: Date.now() };
      setOpponents((prev) => {
        const had = prev[id];
        if (!had) return prev;                    // not a seat we're showing
        const score = Number(p.score) || 0;
        if (had.score === score) return prev;     // no change, no re-render
        return { ...prev, [id]: { ...had, score } };
      });
    };
    socket.on("room:score", onScore);
    socket.on("room:live", onScore);
    return () => { socket.off("room:score", onScore); socket.off("room:live", onScore); };
  }, [socket, isOnline, roomCode, myId]);

  // ── The moment the match ends, push the final numbers once ──
  // The server decides the result from stored scores, so they must be current.
  const finalRef = useRef(null);
  useEffect(() => {
    if (!gameOver || !isOnline || isSpectator || finalRef.current) return;
    finalRef.current = finalSync(roomCode, payload());
  }, [gameOver, isOnline, isSpectator, roomCode, payload]);

  // ── Game API exposed to the specific game ──
  const addScore = useCallback((delta) => setScore((s) => Math.max(0, s + delta)), []);
  const addMove = useCallback(() => setMoves((m) => m + 1), []);

  // Call when the player completes the objective early (clears the board…).
  const finish = useCallback((bonus = 0) => {
    if (overRef.current) return;
    overRef.current = true;
    if (bonus) setScore((s) => s + bonus);
    setFinished(true);
    setGameOver(true);
  }, []);

  // ── Broadcast my board as it changes, for anyone watching ──
  // The 2s sync above is what the database and the result are built from; this
  // is only so a spectator sees a move when it happens instead of up to four
  // seconds later, once their poll catches up with my sync. Nothing is stored,
  // so the cost of being wrong is one stale frame.
  //
  // Throttled: a fast tapper can fire several moves a second and a spectator
  // cannot see the difference.
  // A change inside the gap isn't dropped: it goes when the gap is up, so the
  // last letter of a burst of taps still reaches the watcher.
  const lastLive = useRef(0);
  const liveTimer = useRef(null);
  useEffect(() => () => clearTimeout(liveTimer.current), []);
  useEffect(() => {
    if (!socket || !isOnline || !roomCode || isSpectator || overRef.current) return;
    const send = () => {
      if (overRef.current) return;
      lastLive.current = Date.now();
      const p = payload();
      socket.emit("room:live", {
        code: roomCode,
        score: p.score,
        pairs_matched: p.pairs_matched ?? 0,
        moves: p.moves,
        game_state: typeof p.game_state === "string" ? p.game_state : null,
      });
    };
    clearTimeout(liveTimer.current);
    const wait = 180 - (Date.now() - lastLive.current);
    if (wait <= 0) send();
    else liveTimer.current = setTimeout(send, wait);
  }, [socket, isOnline, roomCode, isSpectator, score, moves, extraState, payload]);

  // ── Team standings ──
  // Only in a room playing as sides. Built from the same numbers as the
  // opponent strip — my own live score plus whatever the others last synced —
  // so the two can never disagree on screen.
  //
  // Sides are ranked on the straight total, which does favour a bigger side.
  // That is the rule this mode is played by; the waiting room shows sizes so
  // it is visible rather than mysterious.
  const teams = useMemo(() => {
    const seats = (players || []).filter((p) => !p.is_spectator);
    if (!seats.some((p) => p.team != null)) return null;
    const scoreOf = (id) => (Number(id) === myId ? score : Number(opponents[Number(id)]?.score) || 0);
    const rows = new Map();
    for (const p of seats) {
      if (p.team == null) continue;
      const n = Number(p.team);
      const row = rows.get(n) || { team: n, total: 0, members: 0, mine: false };
      row.total += scoreOf(p.user_id);
      row.members += 1;
      if (Number(p.user_id) === myId) row.mine = true;
      rows.set(n, row);
    }
    return [...rows.values()].sort((a, b) => b.total - a.total || a.team - b.team);
  }, [players, opponents, score, myId]);

  // ── Outcome, for DISPLAY ONLY ──
  // The authoritative result is computed by the server in
  // POST /api/leaderboard/update from the stored scores.
  const oppScores = Object.values(opponents).map((o) => Number(o.score) || 0);
  const maxOpp = oppScores.length ? Math.max(...oppScores) : -1;
  // Strictly greater: matching the top score is a draw, not a win.
  const won = oppScores.length ? score > maxOpp : finished;
  const draw = oppScores.length > 0 && score === maxOpp;
  const rank = oppScores.length ? 1 + oppScores.filter((s) => s > score).length : 1;
  const wonRef = useRef(won);
  useEffect(() => { wonRef.current = won; }, [won]);

  // Leave: make sure the final score has landed, then hand off. Room.jsx asks
  // the server for the official result from there.
  const endingRef = useRef(false);
  // The final score, saved — without leaving. "Play again" waits on this.
  const flush = useCallback(async () => {
    if (!isOnline || isSpectator) return;
    if (!finalRef.current) finalRef.current = finalSync(roomCode, payload());
    await finalRef.current;
  }, [isOnline, isSpectator, roomCode, payload]);

  const endMatch = useCallback(async () => {
    if (endingRef.current) return;      // double-click / quit-then-timeout
    endingRef.current = true;
    const p = payload();
    if (isOnline && !isSpectator) {
      // Quit while the clock is still running: save and go, no pause (it made
      // every Quit take two seconds). A match that has ended waits as before.
      if (!finalRef.current) finalRef.current = finalSync(roomCode, p, overRef.current);
      await finalRef.current;
    }
    onGameEnd && onGameEnd(p.score, p.pairs_matched || 0, p.moves, wonRef.current);
  }, [isOnline, isSpectator, roomCode, payload, onGameEnd]);

  const fmt = (sec) =>
    `${Math.floor(sec / 60).toString().padStart(2, "0")}:${(sec % 60).toString().padStart(2, "0")}`;

  return {
    isOnline,
    timeLeft, durationSeconds, fmt, unlimited, elapsed,
    score, setScore, addScore,
    moves, addMove,
    gameOver, finished, closed, finish,
    opponents, oppScores, won, draw, rank,
    teams,
    endMatch, flush,
  };
}
