// src/pages/Room.jsx
import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useParams, useNavigate, useSearchParams, Link } from "react-router-dom";
import MovieRoom from "./MovieRoom";
import { api } from "../utils/api";
import { useAuth } from "../utils/AuthContext";
import { useSocket } from "../utils/SocketContext";
import { getGameComponent, GAME_MAP, preloadGame } from "../components/games/registry";
import { PlayAgainContext } from "../components/games/PlayAgain";
import { Avatar, Modal } from "../components/ui";
import { usePresence } from "../utils/PresenceContext";
import { presenceLabel } from "../utils/timeAgo";
import GameIcon from "../components/games/GameIcon";
import HowTo from "../components/games/HowTo";

// Team play. Four sides at most, two players each at least — the server
// enforces the same numbers on start.
const MAX_TEAMS = 4;
const MIN_PER_TEAM = 2;
const TEAM_NAMES  = ["Red", "Yellow", "Blue", "Green"];
const TEAM_COLOURS = ["var(--coral)", "var(--sun)", "var(--sky)", "var(--mint)"];

// Keyed by the room code, so going straight from one room to another (an
// invite accepted from inside a room) starts clean instead of inheriting the
// old room's status, seed and players.
export default function RoomPage() {
  const { code } = useParams();
  return <Room key={code} />;
}

function Room() {
  const { code } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { socket } = useSocket() || {};

  const [room,      setRoom]      = useState(null);
  const [players,   setPlayers]   = useState([]);
  // Who a spectator is watching. Seeded from ?watch=<id> when you arrive from
  // a friend's Watch button, then whatever they pick from the switcher.
  const [search] = useSearchParams();
  const watchId = search.get("watch");
  const [watching, setWatching] = useState(null);
  const [status,    setStatus]    = useState("waiting");
  const [seed,      setSeed]      = useState(null);
  // Has the room's status come back yet? Until it has, we don't know whether
  // the match has started, and must not guess "waiting".
  const [polled,    setPolled]    = useState(false);
  const [duration,  setDuration]  = useState(null);
  const [startedAt, setStartedAt] = useState(null);
  const [serverNow, setServerNow] = useState(null);
  const [chat,      setChat]      = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [error,     setError]     = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [starting,  setStarting]  = useState(false);
  const [confirmStart, setConfirmStart] = useState(false);
  const [teamBusy, setTeamBusy] = useState(false);
  const [joiningWatch, setJoiningWatch] = useState(false);
  const spectatingRef = useRef(false);
  // The poll carries the mode too, so the team picker survives a refresh
  // before the slower room fetch comes back.
  const [roomMode, setRoomMode] = useState(null);
  const [copied,    setCopied]    = useState(false);

  const { friends } = usePresence();
  const [played,         setPlayed]         = useState(false);
  const [showInvite,     setShowInvite]     = useState(false);
  const [inviteToast,    setInviteToast]    = useState("");
  const [invitedIds,     setInvitedIds]     = useState(new Set());
  const [notFound,       setNotFound]       = useState(false);
  const [redirectIn,     setRedirectIn]     = useState(4);

  const chatRef    = useRef(null);
  const pollRef    = useRef(null);
  const leftRef    = useRef(false);     // make sure we only call /leave once
  const inviteRef  = useRef(null);

  // Derived up here because the polling effect below needs isSpectator.
  const me          = players.find(p => p.user_id === user?.id);
  const isSpectator = !!me?.is_spectator;
  // Being a player means the room says so. Absence is not a seat: before the
  // first poll answers, and for anyone who simply opened a live room's URL,
  // `me` is undefined — and treating that as "player" handed them a playable
  // board in somebody else's match and started posting scores the server then
  // rejected. Nobody plays until the room has confirmed who they are.
  const isPlayer    = !!me && !me.is_spectator;

  // One account on two devices: only one plays a match (both would post
  // scores for the same seat). The server's room:play decides — "here", or
  // "elsewhere", where this device can watch, or take over if the other one
  // lets go. "ask" until it answers.
  const [device, setDevice] = useState("ask");
  const [deviceFree, setDeviceFree] = useState(false);   // the other device let go
  const [watchSelf, setWatchSelf] = useState(false);
  const deviceRef = useRef(device);
  deviceRef.current = device;
  const sockRef = useRef(socket);
  sockRef.current = socket;
  const wantsGame = status === "in_progress" && seed !== null && isPlayer;
  const claim = useCallback(() => {
    if (!socket) { setDevice("here"); return; }
    let done = false;
    const ask = () => socket.emit("room:play", code, (r) => settle(r && r.ok === false ? "elsewhere" : "here"));
    // no answer (an old server, no connection): play, as before
    const t = setTimeout(() => settle("here"), 4000);
    function settle(where) {
      if (done) return;
      done = true; clearTimeout(t); socket.off("connect", ask);
      setDevice(where);
      if (where === "here") setWatchSelf(false); else setDeviceFree(false);
    }
    if (socket.connected) ask(); else socket.once("connect", ask);
  }, [socket, code]);
  useEffect(() => { if (wantsGame && device === "ask") claim(); }, [wantsGame, device, claim]);
  useEffect(() => {
    if (!socket) return undefined;
    // back after a dropped connection: hold the match again (the server let go)
    const onConnect = () => { if (deviceRef.current === "here") claim(); };
    const onFree = (m) => { if (m && m.code === code && deviceRef.current === "elsewhere") setDeviceFree(true); };
    socket.on("connect", onConnect);
    socket.on("room:play-free", onFree);
    return () => { socket.off("connect", onConnect); socket.off("room:play-free", onFree); };
  }, [socket, code, claim]);
  useEffect(() => {
    if (device !== "here" || !socket) return undefined;
    socket.emit("room:play", code);                     // (again, after React's dev double-run let go)
    return () => socket.emit("room:unplay", code);
  }, [device, socket, code]);
  const watchingSelf = isPlayer && device === "elsewhere" && watchSelf && status === "in_progress" && seed !== null;
  useEffect(() => { spectatingRef.current = isSpectator || watchingSelf; }, [isSpectator, watchingSelf]);

  // Pause the room poll while we're actually playing — the game component runs
  // its own score/opponent sync loop, so a second timer is pure duplicate load.
  // Spectators keep polling: their whole view is rendered from poll data.
  const pausePolling = notFound || played || (status === "in_progress" && isPlayer);

  const fetchRoom = useCallback(async () => {
    try {
      const res  = await api.get(`/api/rooms/${code}`);
      const data = await res.json();
      if (!data.success) { setNotFound(true); setError(data.message || "Room not found."); return; }
      setRoom(data.room);
      setPlayers(data.room.players || []);
      if (data.room.duration_seconds != null) setDuration(Number(data.room.duration_seconds));      // 0: unlimited
    } catch { setError("Could not load room."); }
  }, [code]);
  // The host changes the match while it waits: its length, or Together.
  const changeSettings = useCallback(async (patch) => {
    setSavingSettings(true); setError("");
    try {
      const data = await (await api.patch(`/api/rooms/${code}/settings`, patch)).json();
      if (!data.success) setError(data.message || "Couldn't change the match.");
      else { setDuration(Number(data.duration_seconds)); setRoomMode(data.mode); await fetchRoom(); }
    } catch { setError("Couldn't reach the server."); }
    setSavingSettings(false);
  }, [code, fetchRoom]);

  const poll = useCallback(async () => {
    try {
      const res  = await api.get(`/api/rooms/${code}/poll`);
      const data = await res.json();
      if (!data.success) {
        if (res.status === 404) setNotFound(true);
        setPolled(true);
        return;
      }
      setStatus(data.status);
      setSeed(data.seed);
      if (data.mode) setRoomMode(data.mode);
      if (data.duration_seconds != null) setDuration(Number(data.duration_seconds));
      setStartedAt(data.started_at || null);
      setServerNow(data.server_now || null);
      setPlayers(data.players || []);
      setChat(data.chat || []);
      setPolled(true);
    } catch { setPolled(true); /* silent: show what we have */ }
  }, [code]);

  // the game's code, fetched as soon as the room says which game it is
  const slugNow = room?.game_slug;
  useEffect(() => { if (slugNow) preloadGame(slugNow); }, [slugNow]);

  // Single leave helper — idempotent, used on tab close + explicit Quit/Back.
  const leaveRoom = useCallback(() => {
    if (leftRef.current) return;
    leftRef.current = true;
    // keepalive lets the request complete even if the tab is closing.
    try {
      const token = localStorage.getItem("pr_token");
      fetch(`/api/rooms/${code}/leave`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ sid: sockRef.current ? sockRef.current.id : null }),   // which of my devices is going
        keepalive: true,
      });
    } catch { /* silent */ }
  }, [code]);

  const exitToLobby = useCallback(() => {
    leaveRoom();
    navigate("/lobby");
  }, [leaveRoom, navigate]);

  // Play again, together: tapping it says you're ready (record this match
  // first, as Back to lobby does). The results card shows who in the room is
  // ready; when everyone still here is, the server makes the next match with
  // all of you and starts it, and room:again-go brings everyone straight into
  // it — no waiting room. (Alone, or with teams that no longer work, it's made
  // but left waiting.) start() returns an error message, or null.
  const [again, setAgain] = useState(null);               // { members: [{ id, name, ready }] }
  const goNext = useCallback((next) => { leaveRoom(); navigate(`/room/${next}`); }, [leaveRoom, navigate]);
  const goNextRef = useRef(goNext);
  goNextRef.current = goNext;
  const sayReady = useCallback(async (ready) => {
    try { await api.post("/api/leaderboard/update", { room_code: code }); } catch { /* silent */ }
    try {
      // the room's clock may be a moment behind the results screen: try again shortly
      for (let i = 0; i < 6; i++) {
        const res = await api.post(`/api/rooms/${code}/again`, { ready });
        const data = await res.json();
        if (res.status === 409 && /isn't over/.test(data.message || "")) { await new Promise((r) => setTimeout(r, 1000)); continue; }
        if (!data.success) return data.message || "Couldn't start a new game.";
        if (data.members) setAgain({ members: data.members });
        if (data.next) goNext(data.next);
        return null;
      }
      return "The match is still finishing — try again in a moment.";
    } catch { return "Couldn't reach the server."; }
  }, [code, goNext]);
  const playAgain = useCallback(() => sayReady(true), [sayReady]);
  const notReady = useCallback(() => sayReady(false), [sayReady]);
  const loadAgain = useCallback(async () => {
    try {
      const data = await (await api.get(`/api/rooms/${code}/again`)).json();
      if (data.success) { setAgain({ members: data.members || [] }); if (data.next) goNext(data.next); }
    } catch { /* the socket keeps it current */ }
  }, [code, goNext]);
  const playAgainValue = useMemo(() => ({ start: playAgain, notReady, load: loadAgain, again }), [playAgain, notReady, loadAgain, again]);

  // Countdown + auto-redirect when the room doesn't exist.
  // (Polling has already stopped — `pausePolling` covers notFound.)
  useEffect(() => {
    if (!notFound) return;
    setRedirectIn(4);
    const t = setInterval(() => {
      setRedirectIn(n => {
        if (n <= 1) { clearInterval(t); navigate("/lobby"); return 0; }
        return n - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [notFound, navigate]);

  // Leave on tab close. Kept in its own effect so it stays armed even while
  // polling is paused mid-game.
  // NOTE: do NOT call leaveRoom() in the cleanup — React 18 StrictMode
  // double-invokes effects in dev (mount → unmount → mount), which would mark
  // the room abandoned the instant it's created. Leave fires only on explicit
  // user intent (back button, quit) and on tab close.
  useEffect(() => {
    const onUnload = () => leaveRoom();
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [leaveRoom]);

  // Real-time: subscribe to this room's channel and refresh the instant the
  // server says something changed. Polling below stays as a safety net for
  // dropped sockets, but at a much slower cadence now that it isn't the only
  // way to learn about a join, a chat line or the host pressing Start.
  useEffect(() => {
    if (!socket || notFound) return;
    const refresh = () => poll();
    // A join changes who's here AND the seat count, so refresh both.
    const joined = () => { poll(); fetchRoom(); };
    // A watched player's board, as it happens. Only a spectator needs it: for
    // anyone playing, this state drives the waiting room rather than the game,
    // and re-rendering the page under a live board would cost frames for
    // nothing.
    const onLive = (p) => {
      if (!spectatingRef.current) return;
      const id = Number(p?.user_id);
      if (!Number.isFinite(id)) return;
      setPlayers((prev) => prev.map((x) => (Number(x.user_id) === id
        ? { ...x, score: p.score, pairs_matched: p.pairs_matched, moves: p.moves,
            game_state: p.game_state ?? x.game_state }
        : x)));
    };
    // who's ready to play again, and — everyone ready — the next match to go into
    const onAgain = (m) => { if (m && m.code === code) setAgain({ members: m.members || [] }); };
    const onAgainGo = (m) => { if (m && m.code === code && m.next) goNextRef.current(m.next); };
    socket.emit("room:join", code);
    socket.on("room:again", onAgain);
    socket.on("room:again-go", onAgainGo);
    socket.on("room:live", onLive);
    socket.on("room:players", joined);
    socket.on("room:started", refresh);
    socket.on("room:chat", refresh);
    socket.on("room:ended", refresh);
    socket.on("room:settings", joined);       // the host changed the length or Together
    return () => {
      socket.off("room:settings", joined);
      socket.emit("room:leave", code);
      socket.off("room:again", onAgain);
      socket.off("room:again-go", onAgainGo);
      socket.off("room:live", onLive);
      socket.off("room:players", joined);
      socket.off("room:started", refresh);
      socket.off("room:chat", refresh);
      socket.off("room:ended", refresh);
    };
  }, [socket, code, poll, fetchRoom, notFound]);

  useEffect(() => {
    if (pausePolling) return;
    fetchRoom();
    poll();
    // The socket channel above delivers changes the moment they happen; this
    // is the safety net for when it's down. In the waiting room it has to be
    // quick, or the host stares at "Waiting for 1 more player…" long after
    // their friend arrived.
    pollRef.current = setInterval(poll, 2500);
    // Coming back to the tab shouldn't wait for the next tick either.
    const onWake = () => { if (document.visibilityState === "visible") { poll(); fetchRoom(); } };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    return () => {
      clearInterval(pollRef.current);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
    };
  }, [fetchRoom, poll, pausePolling]);

  useEffect(() => {
    if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight;
  }, [chat]);

  // Once I'm in the game, stay in it until I leave. When the match ends (the
  // clock, or the host walked out) the game shows its own results screen and
  // records the score. Swapping to the "Game finished" card here used to pull
  // that screen away, and the result was never saved.
  useEffect(() => {
    if (status === "in_progress" && seed !== null && isPlayer && device === "here") setPlayed(true);
  }, [status, seed, isPlayer, device]);

  // Close invite popover on outside click / escape.
  useEffect(() => {
    if (!showInvite) return;
    const onClick = (e) => { if (inviteRef.current && !inviteRef.current.contains(e.target)) setShowInvite(false); };
    const onKey   = (e) => { if (e.key === "Escape") setShowInvite(false); };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [showInvite]);

  async function sendInvite(friendId) {
    setInviteToast("");
    try {
      const res  = await api.post(`/api/rooms/${code}/invite`, { user_id: friendId });
      const data = await res.json();
      if (data.success) {
        setInvitedIds(prev => new Set(prev).add(friendId));
        setInviteToast("Invite sent!");
      } else {
        setInviteToast(data.message || "Could not send invite.");
      }
    } catch { setInviteToast("Invite failed."); }
  }

  async function handleStart(confirmed = false) {
    if (!confirmed && seatsLeft > 0 && !isSolo) { setConfirmStart(true); return; }
    setConfirmStart(false);
    setStarting(true);
    try {
      const res  = await api.patch(`/api/rooms/${code}/start`, {});
      const data = await res.json();
      if (!data.success) setError(data.message);
    } catch { setError("Failed to start game."); }
    finally { setStarting(false); }
  }

  async function sendChat() {
    if (!chatInput.trim()) return;
    const msg = chatInput.trim();
    setChatInput("");
    try { await api.post(`/api/rooms/${code}/chat`, { message: msg }); } catch { /* silent */ }
  }

  function copyCode() {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true); setTimeout(() => setCopied(false), 2000);
    });
  }

  const isHost       = !!me?.is_host;
  const seatedPlayers    = players.filter(p => !p.is_spectator);
  const watchingPlayers  = players.filter(p =>  p.is_spectator);
  const canStart     = isHost && seatedPlayers.length >= 1 && status === "waiting";

  // A 1-seat room is a solo run: nobody else can join it (the API rejects joins
  // and hides it from the open-room list), so every "get people in here" affordance
  // — room code, invites, chat, empty seats — is noise and stays hidden.
  const isSolo       = (room?.max_players || 0) === 1;
  const seatsLeft    = room ? Math.max(0, (room.max_players || 1) - seatedPlayers.length) : 1;
  // The last seat just filled: there's nobody left to invite into it, so the
  // friend list folds itself away rather than sitting open over the room.
  useEffect(() => {
    if (room && seatsLeft === 0) setShowInvite(false);
  }, [room, seatsLeft]);
  // Solo needs nobody; any other room needs one other person. Empty seats are
  // fine, but the host is asked first, so nobody starts a 5-player match by
  // accident while two friends are still typing in the code.
  const tooFewToStart = !isSolo && seatedPlayers.length < 2;

  // ── Teams ────────────────────────────────────────────────────────────────
  const isTeams      = room?.mode === "teams" || roomMode === "teams";
  const myTeam       = me?.team ?? null;
  const teamCount    = Math.min(MAX_TEAMS, Math.max(2, Math.floor((room?.max_players || 4) / MIN_PER_TEAM)));
  const teamNos      = Array.from({ length: teamCount }, (_, i) => i + 1);
  const membersOf    = (n) => seatedPlayers.filter((p) => Number(p.team) === n);
  const unplaced     = seatedPlayers.filter((p) => p.team == null);
  const usedTeams    = teamNos.filter((n) => membersOf(n).length > 0);
  const shortTeam    = usedTeams.find((n) => membersOf(n).length < MIN_PER_TEAM);
  // Same rule the server enforces on start, so the button explains itself
  // rather than failing with a message after the fact.
  const teamsNotReady = isTeams && (
    unplaced.length > 0 || usedTeams.length < 2 || shortTeam !== undefined
  );
  const teamProblem = !isTeams ? null
    : unplaced.length ? `${unplaced.length} player${unplaced.length > 1 ? "s haven't" : " hasn't"} picked a team`
    : usedTeams.length < 2 ? "A team match needs at least two teams"
    : shortTeam !== undefined ? `${TEAM_NAMES[shortTeam - 1]} needs at least ${MIN_PER_TEAM} players`
    : null;

  // Arriving at a live room you are not in: the only way in is as a spectator.
  async function watchThis() {
    if (joiningWatch) return;
    setJoiningWatch(true);
    try {
      const res = await api.post("/api/rooms/join", { room_code: code });
      const data = await res.json();
      if (data.success) { await fetchRoom(); await poll(); }
    } catch { /* the button stays; they can try again */ }
    finally { setJoiningWatch(false); }
  }

  async function pickTeam(n) {
    if (!isTeams || status !== "waiting" || teamBusy) return;
    setTeamBusy(true);
    try {
      const res = await api.patch(`/api/rooms/${code}/team`, { team: n === myTeam ? null : n });
      const data = await res.json();
      if (data.success) fetchRoom();
    } catch { /* the next poll will show the truth */ }
    finally { setTeamBusy(false); }
  }

  // ── Room not found ────────────────────────────────────────────────────────
  if (notFound) {
    return (
      <Notice emoji="🔍" title="Room not found">
        <p className="muted" style={{ marginBottom: 6 }}>
          No room with the code <span className="display" style={{ letterSpacing: ".16em" }}>{code}</span>.
        </p>
        <p className="muted" style={{ fontSize: ".9rem", marginBottom: 22 }}>
          Double-check it. Heading back to the lobby in <strong>{redirectIn}s</strong>…
        </p>
        <button className="press p-sun full" onClick={() => navigate("/lobby")}>← Back to lobby</button>
      </Notice>
    );
  }

  // ── Room ended ────────────────────────────────────────────────────────────
  if ((status === "abandoned" || status === "finished") && !played) {
    return (
      <Notice emoji={status === "abandoned" ? "🚪" : isSpectator ? "👋" : "🏁"}
        title={status === "abandoned" ? "Room closed"
          : isSpectator ? "That's the end of the match" : "Game finished"}>
        <p className="muted" style={{ marginBottom: 22 }}>
          {status === "abandoned" ? "The host left or the room was abandoned."
            : isSpectator ? "The clock ran out, so you've stopped watching."
            : "This room's game has ended."}
        </p>
        <button className="press p-sun full" onClick={exitToLobby}>← Back to lobby</button>
      </Notice>
    );
  }

  // ── In-game ───────────────────────────────────────────────────────────────
  if ((played || status === "in_progress") && seed !== null && isPlayer && !watchingSelf) {
    if (device === "elsewhere") {
      const canWatch = !GAME_MAP[room?.game_slug]?.ownsSpectating;
      return (
        <Notice emoji="📱" title="You're playing on your other device">
          <p className="muted" style={{ marginBottom: 20 }}>
            {deviceFree
              ? "Your other device has left this match. You can carry on here."
              : "This match is being played on another device signed in as you. One device plays at a time, so your score stays right."}
          </p>
          {deviceFree && <button className="press p-sun full" style={{ marginBottom: 10 }} onClick={claim}>🎮 Play here instead</button>}
          {canWatch && !deviceFree && <button className="press p-sun full" style={{ marginBottom: 10 }} onClick={() => setWatchSelf(true)}>👀 Watch it here</button>}
          <button className="press p-white full" onClick={() => navigate("/lobby")}>← Back to lobby</button>
        </Notice>
      );
    }
    if (device === "ask" && !played) {
      return <Notice emoji={<GameIcon icon={room?.game_icon} slug={room?.game_slug} />} title="Opening the game…" />;
    }
    const GameComponent = getGameComponent(room?.game_slug);
    return (
      <PlayAgainContext.Provider value={playAgainValue}>
        <GameComponent
          roomCode={code}
          seed={seed}
          players={seatedPlayers}
          currentUser={user}
          mode={room?.mode}
          durationSeconds={duration ?? 120}
          startedAt={startedAt}
          serverNow={serverNow}
          onGameEnd={async () => {
            // The server reads the validated score from room_players AND decides
            // the outcome from it — nothing about the result is sent from here.
            try { await api.post("/api/leaderboard/update", { room_code: code }); } catch { /* silent */ }
            exitToLobby();
          }}
        />
      </PlayAgainContext.Provider>
    );
  }

  // ── Not in this room, and it has already started ──────────────────────────
  // Reached by opening a live room's link without joining it. Offer the only
  // thing that is still possible — watching — instead of a board they would
  // have been quietly playing on their own.
  if (status === "in_progress" && !me) {
    return (
      <Notice emoji="👀" title="This match is under way">
        <p className="muted" style={{ marginBottom: 20 }}>
          You're not in this room, and seats close when a match starts. You can
          still watch it.
        </p>
        <button className="press p-sun full" onClick={watchThis} disabled={joiningWatch}>
          {joiningWatch ? "Joining…" : "👀 Watch this match"}
        </button>
        <button className="press p-white full" style={{ marginTop: 10 }} onClick={() => navigate("/lobby")}>
          ← Back to lobby
        </button>
      </Notice>
    );
  }

  // ── Spectator view (game in progress, I'm watching) ───────────────────────
  if (status === "in_progress" && (isSpectator || watchingSelf) && seed !== null) {
    // Whoever you came to watch. Arriving from a friend's Watch button carries
    // ?watch=<their id>; otherwise start on the host. You can switch below.
    const wantId = Number(watchId) || null;
    const watched = watchingSelf ? me :
      seatedPlayers.find(p => Number(p.user_id) === Number(watching ?? wantId))
      || seatedPlayers.find(p => p.is_host)
      || seatedPlayers[0];
    let parsedState = null;
    try { parsedState = watched?.game_state ? JSON.parse(watched.game_state) : null; } catch { parsedState = null; }

    if (!watched) {
      return (
        <Notice emoji="👀" title="Nobody to watch yet">
          <p className="muted" style={{ marginBottom: 22 }}>Waiting for a player to join the board…</p>
          <button className="press p-white full" onClick={exitToLobby}>← Leave spectator mode</button>
        </Notice>
      );
    }

    const GameComponent = getGameComponent(room?.game_slug);
    return (
      <>
        <GameComponent
          roomCode={code}
          seed={seed}
          players={seatedPlayers}
          currentUser={user}
          mode={room?.mode}
          durationSeconds={duration ?? 120}
          startedAt={startedAt}
          serverNow={serverNow}
          isSpectator
          spectatorState={parsedState}
          spectatorWatching={watched}
          onGameEnd={watchingSelf ? () => navigate("/lobby") : exitToLobby}
        />
        {watchingSelf && (
          <div className="spec-switch" role="group" aria-label="Watching your other device">
            <span className="chip c-sun">📱 Your other device is playing</span>
            {deviceFree && <button type="button" className="press sm p-sun" onClick={claim}>🎮 Play here</button>}
          </div>
        )}
        {/* Hop between players without leaving. Only worth showing when there
            is somebody else to hop to, and when the game doesn't draw its own. */}
        {!watchingSelf && seatedPlayers.length > 1 && !GAME_MAP[room?.game_slug]?.ownsSpectating && (
          <div className="spec-switch" role="group" aria-label="Choose who to watch">
            {seatedPlayers.map((p) => (
              <button key={p.user_id} type="button"
                className={`press sm ${Number(p.user_id) === Number(watched.user_id) ? "p-sun" : "p-white"}`}
                onClick={() => setWatching(Number(p.user_id))}
                aria-pressed={Number(p.user_id) === Number(watched.user_id)}>
                {p.avatar || "🎮"} {p.username}
              </button>
            ))}
          </div>
        )}
      </>
    );
  }


  // ── Still loading ─────────────────────────────────────────────────────────
  // Until the room AND its status have both come back we don't know what it
  // is — a solo run already started, a team match, a room to wait in — so
  // draw none of the waiting room yet. The room's details and its status are
  // two requests; when the details came first, a started solo run flashed
  // its waiting screen (Start button, "Ready to go") until the status caught up.
  if (!room || !polled) {
    const g = room ? GAME_MAP[room.game_slug] : null;
    return (
      <div className="wrap room-loading" style={{ "--c": g?.col || "var(--sun)" }}>
        <div className="room-loading-card pop">
          <span className="room-loading-icon">{room ? <GameIcon icon={room.game_icon} slug={room.game_slug} /> : "🎮"}</span>
          <b>{room ? `Starting ${room.game_name || g?.name || "the game"}` : "Getting the room ready"}</b>
          <span className="room-loading-dots" aria-hidden="true"><i /><i /><i /></span>
        </div>
      </div>
    );
  }

  // ── Movie Night: no match, just the room's call and a film ────────────────
  if (room.game_slug === "movie") {
    return <MovieRoom code={code} room={room} players={seatedPlayers} user={user} onLeave={exitToLobby} />;
  }

  // ── Waiting lobby ─────────────────────────────────────────────────────────
  const mins = duration ? Math.round(duration / 60) : null;
  const gm = GAME_MAP[room?.game_slug];
  const canTogether = (gm?.coopMax || 0) > 0 && (room?.max_players || 2) >= 2 && (room?.max_players || 2) <= gm.coopMax;
  const seats = room?.max_players || 2;
  const g = GAME_MAP[room?.game_slug];
  const col = g?.col || "var(--mint)";

  return (
    <div className="wrap">
      <div style={{ maxWidth: 820, margin: "0 auto" }}>

        <div className="row" style={{ justifyContent: "space-between", marginBottom: 22, flexWrap: "wrap", gap: 10 }}>
          <button className="press p-white sm" onClick={exitToLobby}>← Leave</button>
          <span className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <span className="chip c-sun"><GameIcon icon={room?.game_icon} slug={room?.game_slug} /> {room?.game_name || "Loading…"}</span>
            {mins ? <span className="chip c-sky">⏱️ {mins} min match</span> : duration === 0 && !gm?.endless && <span className="chip c-sky">♾️ No time limit</span>}
            {isSolo && <span className="chip c-coral">🧍 Solo run</span>}
            {room?.mode === "coop" && <span className="chip c-grape">🤝 Together</span>}
          </span>
        </div>

        {error && (
          <div className="note" style={{ background: "var(--coral)", color: "#fff", marginBottom: 18 }}>{error}</div>
        )}

        {/* The host can still change the match after making the room: its length,
            and whether it's played together. Everyone sees the chips above change. */}
        {isHost && status === "waiting" && !isSolo && (!gm?.endless || canTogether) && (
          <div className="pop room-settings">
            {/* an endless game (Sunshard Jump, Emberfall) has no length to change */}
            {!gm?.endless && <div className="rs-row">
              <span className="rs-label">⏱️ Match length</span>
              <span className="rs-opts">
                {[[120, "2 min"], [300, "5 min"], [0, "♾️"]].map(([sec, label]) => (
                  <button key={sec} type="button" className="press dur p-white" aria-pressed={duration === sec}
                    aria-label={sec === 0 ? "Unlimited" : undefined} title={sec === 0 ? "Unlimited" : undefined}
                    disabled={savingSettings} onClick={() => duration !== sec && changeSettings({ duration_seconds: sec })}>{label}</button>
                ))}
              </span>
            </div>}
            {canTogether && room?.mode !== "teams" && (
              <label className={`opt rs-together${room?.mode === "coop" ? " on" : ""}`}>
                <span className="opt-ico" aria-hidden="true">🤝</span>
                <span className="opt-txt">Play as a team{gm?.coopLabel && <small>{gm.coopLabel}</small>}</span>
                <input type="checkbox" className="switch" checked={room?.mode === "coop"} disabled={savingSettings}
                  onChange={(e) => changeSettings({ mode: e.target.checked ? "coop" : "free" })} />
              </label>
            )}
          </div>
        )}

        {/* Room code — only useful when someone else can actually join. Held back
            until `room` loads so a solo run never flashes a code. */}
        {!room ? null : isSolo ? (
          <div className="pop" style={{ padding: 30, textAlign: "center", marginBottom: 22, background: col }}>
            <div style={{ fontSize: "3rem", marginBottom: 8 }}>🎯</div>
            <div style={{ fontSize: "1.05rem" }}>Just you and the clock — beat your own best score.</div>
          </div>
        ) : (
          <div className="pop" style={{ padding: 30, textAlign: "center", marginBottom: 22, background: col }}>
            <div className="eyebrow" style={{ marginBottom: 14 }}>Room code — send it to a friend</div>
            <div className="code" style={{ justifyContent: "center", marginBottom: 18 }}>
              {code.split("").map((ch, i) => <span key={i}>{ch}</span>)}
            </div>
            <button className="press p-white sm" onClick={copyCode}>
              {copied ? "✅ Copied!" : "📋 Copy code"}
            </button>
          </div>
        )}

        <div className="pop" style={{ padding: 26 }}>
          <h3 style={{ fontSize: "1.25rem", marginBottom: 16 }}>
            {isSolo ? "Ready to go" : `Who's here (${seatedPlayers.length} of ${seats})`}
          </h3>

          <div className="row" style={{ gap: 14, flexWrap: "wrap", marginBottom: 24 }}>
            {Array.from({ length: seats }).map((_, i) => {
              const p = seatedPlayers[i];
              return p ? (
                <div key={i} className="slot filled">
                  <div style={{ marginBottom: 10 }}>
                    <Avatar emoji={p.avatar} size={56} seed={p.user_id} />
                  </div>
                  <div style={{ fontSize: "1rem" }}>{p.username}</div>
                  {/* "Host" is meaningless when you're the only player. */}
                  {!!p.is_host && !isSolo && <div style={{ fontSize: ".8rem", marginTop: 3 }}>👑 Host</div>}
                  {p.user_id === user?.id && <div className="muted" style={{ fontSize: ".8rem" }}>that's you</div>}
                </div>
              ) : (
                <div key={i} className="slot">
                  <div className="slot-empty">?</div>
                  <div className="muted" style={{ fontSize: ".92rem" }}>empty seat</div>
                </div>
              );
            })}
          </div>

          {/* Pick a side. Sizes are shown on purpose: a team match is scored on
              the straight total, so a bigger side has the advantage and people
              should be able to see that and even it up themselves. */}
          {isTeams && status === "waiting" && (
            <>
              <div className="muted eyebrow">⚔️ Teams — tap one to join, tap again to leave</div>
              <div className="teampick">
                {teamNos.map((n) => {
                  const members = membersOf(n);
                  const mine = myTeam === n;
                  return (
                    <div key={n} className={`pop teamcol${mine ? " mine" : ""}`}
                      style={{ borderColor: mine ? "var(--ink)" : undefined }}>
                      <div className="teamhead" style={{ background: TEAM_COLOURS[n - 1] }}>
                        <span>{TEAM_NAMES[n - 1]}</span>
                        <span className={members.length < MIN_PER_TEAM ? "teamshort" : "teamok"}>
                          {members.length}
                        </span>
                      </div>
                      <div className="teamlist">
                        {members.length === 0
                          ? <span className="muted" style={{ fontSize: ".8rem" }}>empty</span>
                          : members.map((p) => (
                              <span key={p.user_id} className="chip" style={{ fontSize: ".78rem" }}>
                                {p.avatar} {p.username}{p.user_id === user?.id && " (you)"}
                              </span>
                            ))}
                      </div>
                      {!isSpectator && (
                        <button className={`press sm full ${mine ? "p-white" : "p-sun"}`}
                          onClick={() => pickTeam(n)} disabled={teamBusy}>
                          {mine ? "Leave" : "Join"}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {unplaced.length > 0 && (
                <div className="note" style={{ background: "var(--paper2)", marginBottom: 20 }}>
                  ⏳ Still choosing: {unplaced.map((p) => p.username).join(", ")}
                </div>
              )}
            </>
          )}

          {/* Spectators */}
          {watchingPlayers.length > 0 && (
            <>
              <div className="muted eyebrow">👀 Watching ({watchingPlayers.length})</div>
              <div className="row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 20 }}>
                {watchingPlayers.map((p) => (
                  <span key={p.user_id} className="chip">
                    {p.avatar} {p.username}{p.user_id === user?.id && " (you)"}
                  </span>
                ))}
              </div>
            </>
          )}

          <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
            {/* While waiting: watch something. Going to the player keeps the seat; its Back comes here. */}
            {status === "waiting" && me && (
              <button className="press p-white" style={{ flex: 1, minWidth: 180 }} onClick={() => navigate("/watch")}>
                🎬 Video player
              </button>
            )}
            {/* Invite friends — never in a solo run, there's no seat to fill. */}
            {status === "waiting" && me && !isSolo && (
              <span ref={inviteRef} style={{ position: "relative", flex: 1, minWidth: 180 }}>
                <button className="press p-white full" onClick={() => setShowInvite((s) => !s)}>
                  👥 Invite friends
                </button>
                {showInvite && (
                  <div className="menu" style={{ left: 0, right: 0, maxHeight: 260, overflowY: "auto" }}>
                    {friends.length === 0 ? (
                      <div className="muted" style={{ padding: 14, textAlign: "center", fontSize: ".9rem" }}>
                        No friends yet. <Link to="/friends" style={{ textDecoration: "underline" }}>Find some →</Link>
                      </div>
                    ) : friends.map((f) => {
                      const inRoom = players.some((p) => p.user_id === f.id);
                      const sent = invitedIds.has(f.id);
                      return (
                        <div key={f.id} className="row" style={{ gap: 10, padding: "8px 10px" }}>
                          <Avatar emoji={f.avatar} size={32} seed={f.id} online={f.online} />
                          <span style={{ flex: 1, minWidth: 0, lineHeight: 1.2 }}>
                            <span style={{ display: "block", fontSize: ".92rem" }}>{f.username}</span>
                            <span className="muted" style={{ fontSize: ".74rem" }}>{presenceLabel(f)}</span>
                          </span>
                          {inRoom ? <span className="muted" style={{ fontSize: ".78rem" }}>In room</span>
                            : sent ? <span className="chip c-lime" style={{ fontSize: ".72rem" }}>✓ Invited</span>
                            : <button className="press p-lime sm" onClick={() => sendInvite(f.id)}>Invite</button>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </span>
            )}

            {canStart && (
              <button className="press p-coral lg" style={{ flex: 2, minWidth: 220 }}
                onClick={() => handleStart()} disabled={starting || tooFewToStart || teamsNotReady}>
                {starting ? "Starting…"
                  : tooFewToStart ? "⏳ Waiting for someone to join…"
                  : teamsNotReady ? "⚔️ Teams aren't ready"
                  : isSolo ? "🎯 Start solo run!"
                  : seatsLeft > 0 ? `🚀 Start with ${seatedPlayers.length} of ${seats}`
                  : "🚀 Start the game!"}
              </button>
            )}
          </div>

          {canStart && teamsNotReady && !tooFewToStart && (
            <div className="note" style={{ background: "var(--paper2)", marginTop: 16 }}>
              ⚔️ {teamProblem}.
            </div>
          )}

          {canStart && tooFewToStart && (
            <div className="note" style={{ background: "var(--paper2)", marginTop: 16 }}>
              👥 Send the code or invite a friend — a match needs at least two players.
              (Want to play on your own? Start a solo run from the lobby.)
            </div>
          )}

          {/* Starting with empty seats: say who's actually playing first. */}
          <Modal open={confirmStart} onClose={() => setConfirmStart(false)} title="Start without a full room?">
            <p style={{ marginBottom: 8 }}>
              {seatedPlayers.length} of {seats} seats are taken, so this match is between{" "}
              <strong>{seatedPlayers.map((p) => p.username).join(" and ")}</strong>.
            </p>
            <p className="muted" style={{ fontSize: ".9rem", marginBottom: 20 }}>
              The {seatsLeft} empty seat{seatsLeft > 1 ? "s" : ""} stay{seatsLeft > 1 ? "" : "s"} empty, and the
              result counts for the players who are here. Anyone who arrives later can still watch.
            </p>
            <div className="inline">
              <button className="press p-white" style={{ flex: 1 }} onClick={() => setConfirmStart(false)}>
                ⏳ Keep waiting
              </button>
              <button className="press p-coral" style={{ flex: 1 }} onClick={() => handleStart(true)}>
                🚀 Start with {seatedPlayers.length}
              </button>
            </div>
          </Modal>

          {inviteToast && <div className="muted" style={{ marginTop: 10, fontSize: ".82rem" }}>{inviteToast}</div>}

          {isSpectator && status === "waiting" && (
            <div className="note" style={{ background: "var(--sky)", marginTop: 20 }}>
              👀 You're spectating — you'll see live scores when the game begins.
            </div>
          )}
          {room?.mode === "coop" && status === "waiting" && (
            <div className="note" style={{ background: "var(--berry)", marginTop: 20 }}>
              🤝 {GAME_MAP[room?.game_slug]?.coopNote || "You're all on one side, against the game."}
            </div>
          )}
          {!isHost && !isSpectator && status === "waiting" && (
            <div className="note" style={{ background: "var(--paper2)", marginTop: 20 }}>
              ⏳ Waiting for the host to start the game…
            </div>
          )}
          {status === "waiting" && room?.game_slug && (
            <details className="howto-box" style={{ marginTop: 20 }}>
              <summary>📖 How to play {GAME_MAP[room.game_slug]?.name || "this game"}</summary>
              <HowTo game={room.game_slug} title={false} />
            </details>
          )}

          {/* Chat — hidden in a solo run; there's nobody to talk to. */}
          {!isSolo && (
            <div className="note" style={{ background: "var(--paper2)", marginTop: 24, boxShadow: "none" }}>
              <div className="muted eyebrow">💬 Chat</div>
              <div ref={chatRef} className="stack" style={{ gap: 10, marginBottom: 14, maxHeight: 210, overflowY: "auto" }}>
                {chat.length === 0 ? (
                  <div className="muted" style={{ fontSize: ".9rem", padding: "6px 0" }}>No messages yet — say hi!</div>
                ) : chat.map((m, i) => (
                  <div key={i} className="row" style={{ gap: 10, alignItems: "flex-start" }}>
                    <Avatar emoji={m.avatar} size={34} seed={m.username} />
                    <span style={{ fontSize: ".95rem" }}>
                      <strong>{m.username}</strong> <span className="muted">{m.message}</span>
                    </span>
                  </div>
                ))}
              </div>
              <div className="inline">
                <input className="press p-white" style={{ justifyContent: "flex-start", fontFamily: "Nunito", fontWeight: 700 }}
                  placeholder="Say something nice…" value={chatInput} maxLength={200}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && sendChat()} />
                <button className="press p-sun" onClick={sendChat}>Send</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// Full-page message card — "room not found", "room closed" and the empty
// spectator state are otherwise three copies of the same layout.
function Notice({ emoji, title, children }) {
  return (
    <div className="wrap" style={{ display: "flex", alignItems: "center", minHeight: "100vh" }}>
      <div className="pop" style={{ maxWidth: 440, margin: "0 auto", padding: 30, textAlign: "center" }}>
        <div style={{ fontSize: "3.4rem", marginBottom: 10 }}>{emoji}</div>
        <h1 style={{ fontSize: "1.7rem", marginBottom: 8 }}>{title}</h1>
        {children}
      </div>
    </div>
  );
}
