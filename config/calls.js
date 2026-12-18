// config/calls.js — video calls between friends (up to 4 in a call).
//
// The video and the sound go phone to phone (WebRTC); none of it passes
// through here. This only does what the phones can't do for themselves:
//   • ring a friend, on every tab and device they have open, and stop the
//     ringing everywhere once they answer, decline, or it times out
//   • keep who's in which call, so a friend already on a call shows as busy
//   • pass the phones' connection details to each other (call:signal) until
//     they're talking directly
//
// A Movie Night room (slug "movie") has a call of its own, `r-<code>`:
// anyone seated in the room joins it (call:room) without ringing and
// without being friends; it stays open with one person in it, and ends when
// the last one leaves. While it has anyone, the room is kept fresh, so it
// stays on the open-rooms list and the sweep leaves it alone through a film.
//
// A friend who isn't in the app can still be rung, if a phone of theirs has
// call notifications on (config/push.js): the call starts, a notification
// goes to their phone, and it rings for PUSH_RING_MS instead of RING_MS —
// opening the app takes a moment. When they open it, their phone asks
// (call:mine) and is told about the call still ringing. A call that stops
// ringing unanswered leaves "Missed call" in place of the notification.
//
// Muted (they muted this caller, or everybody: call_mutes): they are not
// rung and get no notification. The caller isn't told — it rings and then
// says "No answer", as if they hadn't picked up.
//
// Otherwise only accepted friends can be called. The sender of everything is their
// verified token, never the payload. Calls live in memory: a restart ends
// them, and the phones see the socket drop and hang up.
//
// A member's socket can drop for a moment (a phone changing networks) while
// the call itself carries on phone to phone. They have GRACE_MS to come back
// (call:rejoin) before the others are told they left.
const presence = require("./presence");
const db = require("./db");
const push = require("./push");
const { step: watchStep } = require("./callWatch");

const MAX = 4;
const CHAT_MAX = 500;
// (overridable so scripts/check-calls.js doesn't wait half a minute)
const RING_MS = Number(process.env.CALL_RING_MS) || 35000;
// rung by notification: longer, the app has to be opened first
const PUSH_RING_MS = Number(process.env.CALL_PUSH_RING_MS) || 55000;
// Two minutes: long enough for a phone call to come in and be answered —
// the phone takes the mic, the browser may pause PlayRoom and drop its
// socket — without the PlayRoom call ending under you ("on hold" meanwhile).
const GRACE_MS = Number(process.env.CALL_GRACE_MS) || 120000;
// A description from Chrome lists every codec it has: 4-5 KB a video
// section, and a call with a screen shared has several. 20 KB dropped a
// second share's offer, and the share never arrived.
const SIGNAL_MAX = 100000;

const calls = new Map();           // id -> { id, members: Map<uid, {sid, name, gone}>, invited: Map<uid, {by, timer}> }
const inCall = new Map();          // uid -> call id
let seq = 0;

const userChannel = (uid) => `user:${Number(uid)}`;

// STUN finds a phone's public address. TURN relays the call for the phones
// that can't reach each other directly — common on Indian mobile networks,
// which put many phones behind one shared address. Without it those calls
// sit on "Connecting…" for good.
//
// TURN comes from the environment, never the repository, one of two ways:
//   • Cloudflare Realtime TURN: CF_TURN_KEY_ID + CF_TURN_KEY_TOKEN. Short-lived
//     credentials are fetched from Cloudflare and shared by every call for a
//     few hours.
//   • any other TURN service: TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL.
const STUN = { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] };
const CF_TTL_S = 24 * 3600;
let cfCache = { servers: null, until: 0 };
async function cloudflareTurn() {
  const id = process.env.CF_TURN_KEY_ID, token = process.env.CF_TURN_KEY_TOKEN;
  if (!id || !token) return [];
  if (cfCache.servers && Date.now() < cfCache.until) return cfCache.servers;
  const ask = (path) => fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl: CF_TTL_S }),
    signal: AbortSignal.timeout(4000),
  });
  try {
    let res = await ask("generate-ice-servers");
    if (res.status === 404) res = await ask("generate");          // the older address
    if (!res.ok) throw new Error(`Cloudflare TURN ${res.status}`);
    const data = await res.json();
    // port 53 addresses are refused or hang in some browsers: leave them out
    const list = [].concat(data.iceServers || []).filter((x) => x && x.urls)
      .map((x) => ({ ...x, urls: [].concat(x.urls).filter((u) => !/:53(\?|$)/.test(u)) }))
      .filter((x) => x.urls.length);
    if (!list.length) throw new Error("Cloudflare TURN: no servers in the reply");
    cfCache = { servers: list, until: Date.now() + (CF_TTL_S / 2) * 1000 };   // renew well before they expire
    return list;
  } catch (err) {
    console.warn("⚠️  Calls: couldn't get TURN credentials —", err.message);
    return cfCache.servers || [];
  }
}
async function iceServers() {
  const list = [STUN];
  const urls = (process.env.TURN_URLS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (urls.length) list.push({ urls, username: process.env.TURN_USERNAME || "", credential: process.env.TURN_CREDENTIAL || "" });
  list.push(...(await cloudflareTurn()));
  return list;
}

function view(c) {
  return {
    callId: c.id,
    room: c.room || null,                                          // a Movie Night room's call
    members: [...c.members].map(([id, m]) => ({ id, name: m.name, away: !!m.gone })),
    invited: [...c.invited.keys()],
    watch: c.watch ? { ...c.watch, now: Date.now() } : null,     // a video being watched together (callWatch.js)
  };
}

// which device a socket is (src/utils/deviceId.js); an old app without one: the socket itself
const deviceOf = (socket) => { const d = socket.handshake && socket.handshake.auth && socket.handshake.auth.device; return typeof d === "string" && d ? d.slice(0, 64) : socket.id; };

function attach(io) {
  const toMembers = (c, event, payload, exceptUid = null) => {
    for (const [id, m] of c.members) if (id !== exceptUid && m.sid) io.to(m.sid).emit(event, payload);
  };
  // Every device of mine hears which call my account is in, and on which
  // device (sid; null while that device's connection is down). The others
  // show "In a call on your other device" and can take it over (call:move).
  const tellMine = (uid) => {
    const c = calls.get(inCall.get(uid));
    const m = c && c.members.get(uid);
    io.to(userChannel(uid)).emit("call:mine", m
      ? { callId: c.id, sid: m.sid, device: m.device, with: [...c.members].filter(([id]) => id !== uid).map(([, x]) => x.name) }
      : { callId: null });
  };
  const tellState = (c) => {
    toMembers(c, "call:state", view(c));
    for (const id of c.members.keys()) tellMine(id);
  };

  // why: "answered" (they took it, or said no) or "missed" (it rang out, or the caller gave up)
  function stopRinging(c, uid, why = "missed") {
    const inv = c.invited.get(uid);
    if (!inv) return;
    clearTimeout(inv.timer);
    c.invited.delete(uid);
    io.to(userChannel(uid)).emit("call:ring-stop", { callId: c.id });
    // rung by notification and never answered: "Missed call" takes the notification's place
    // (only then: a push has to show something, so there's none just to take one down)
    if (inv.pushed && why === "missed") module.exports._push.sendTo(uid, { kind: "call-end", callId: c.id, name: inv.name }, { ttl: 6 * 3600 }).catch(() => {});
  }
  function end(c, reason) {
    for (const uid of [...c.invited.keys()]) stopRinging(c, uid);
    toMembers(c, "call:ended", { callId: c.id, reason });
    for (const [id, m] of c.members) { clearTimeout(m.gone); if (inCall.get(id) === c.id) inCall.delete(id); }
    calls.delete(c.id);
    for (const id of c.members.keys()) tellMine(id);
  }
  // nobody left to talk to: end it
  function settle(c, reason) {
    if (!calls.has(c.id)) return;
    if (c.members.size === 0 || (!c.room && c.members.size === 1 && c.invited.size === 0)) end(c, reason);
    else tellState(c);
  }
  function leave(c, uid, reason) {
    const m = c.members.get(uid);
    if (!m) return;
    clearTimeout(m.gone);
    c.members.delete(uid);
    if (inCall.get(uid) === c.id) inCall.delete(uid);
    toMembers(c, "call:left", { callId: c.id, id: uid, reason });
    tellMine(uid);
    settle(c, reason);
  }

  // a room with a call going stays fresh (listed, not swept) for as long as it has one
  const keepFresh = setInterval(() => {
    const codes = [...calls.values()].filter((c) => c.room && c.members.size).map((c) => c.room);
    if (!codes.length) return;
    db.execute(`UPDATE rooms SET last_activity_at = NOW() WHERE status = 'waiting' AND room_code IN (${codes.map(() => "?").join(",")})`, codes)
      .catch(() => {});
  }, 4 * 60 * 1000);
  if (keepFresh.unref) keepFresh.unref();

  io.on("connection", (socket) => {
    const uid = Number(socket.user.id);
    const name = socket.user.username || "Friend";
    const device = deviceOf(socket);

    // Ring a friend. Starts a call, or (in one already) adds them to it.
    socket.on("call:start", async (msg, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const to = Number(msg && msg.to);
      if (!Number.isInteger(to) || to === uid) return reply({ ok: false, why: "bad" });
      let friends;
      try { friends = await presence.friendIdsOf(uid); } catch { return reply({ ok: false, why: "error" }); }
      if (!friends.includes(to)) return reply({ ok: false, why: "not-friends" });
      const P = module.exports._push;
      const online = presence.isOnline(to);
      let quiet = false, viaPush = false;
      try {
        quiet = await P.muted(to, uid);                               // they've muted calls from me, or from everybody
        viaPush = !online && !quiet && await P.has(to);               // not in the app, but a phone of theirs takes notifications
      } catch { quiet = false; viaPush = false; }
      if (!online && !viaPush) return reply({ ok: false, why: quiet || !P.ready() ? "offline" : "offline-nopush" });
      let c = calls.get(inCall.get(uid));
      if (c && !c.members.has(uid)) c = null;
      // In a call on another device: that call carries on, and this one
      // doesn't start (that device can add people, or this one can take the
      // call over). From a connection that dropped (this phone before it
      // reconnected): that one's over, this is a new call.
      if (c && c.members.get(uid).sid !== socket.id) {
        const m = c.members.get(uid);
        if (m.sid && m.device !== device) return reply({ ok: false, why: "elsewhere" });
        // this same device on a new socket (its connection blipped): still me in the call
        if (m.sid) { clearTimeout(m.gone); m.gone = null; m.sid = socket.id; }
        else { leave(c, uid, "switched"); c = null; }
      }
      if (inCall.has(to) && (!c || inCall.get(to) !== c.id)) return reply({ ok: false, why: "busy" });
      if (c && (c.members.has(to) || c.invited.has(to))) return reply({ ok: true, callId: c.id, iceServers: await iceServers() });
      if (c && c.members.size + c.invited.size >= MAX) return reply({ ok: false, why: "full" });
      if (!c) {
        c = { id: `c${Date.now().toString(36)}${(++seq).toString(36)}`, members: new Map(), invited: new Map() };
        c.members.set(uid, { sid: socket.id, device, name, gone: null });
        calls.set(c.id, c);
        inCall.set(uid, c.id);
      }
      const timer = setTimeout(() => {
        if (!c.invited.has(to)) return;
        stopRinging(c, to);
        toMembers(c, "call:missed", { callId: c.id, id: to });
        settle(c, "no-answer");
      }, viaPush ? PUSH_RING_MS : RING_MS);
      c.invited.set(to, { by: uid, timer, name, quiet, pushed: viaPush });
      if (!quiet) io.to(userChannel(to)).emit("call:ring", { callId: c.id, from: { id: uid, name }, members: view(c).members });
      if (viaPush) P.sendTo(to, { kind: "call", callId: c.id, name }, { ttl: Math.round(PUSH_RING_MS / 1000) }).catch(() => {});
      reply({ ok: true, callId: c.id, iceServers: await iceServers(), via: viaPush ? "push" : "app" });
      tellState(c);
    });

    // Join my Movie Night room's call (making it, if I'm first). Only
    // someone seated in that room, and it's still open.
    socket.on("call:room", async (msg, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const code = typeof (msg && msg.code) === "string" ? msg.code.toUpperCase().slice(0, 8) : "";
      if (!/^[A-Z0-9]{4,8}$/.test(code)) return reply({ ok: false, why: "bad" });
      let seated;
      try { seated = await module.exports._seatedIn(code, uid); } catch { return reply({ ok: false, why: "error" }); }
      if (!seated) return reply({ ok: false, why: "not-in-room" });
      const id = `r-${code}`;
      let c = calls.get(id);
      const old = calls.get(inCall.get(uid));
      if (old && old !== c) leave(old, uid, "switched");
      if (c && !c.members.has(uid) && c.members.size >= MAX) return reply({ ok: false, why: "full" });
      if (!c) {
        c = { id, room: code, members: new Map(), invited: new Map() };
        calls.set(id, c);
      }
      const m = c.members.get(uid);
      if (m && m.sid && m.sid !== socket.id && m.device !== device) return reply({ ok: false, why: "elsewhere" });
      if (m) { clearTimeout(m.gone); m.gone = null; m.sid = socket.id; m.device = device; }
      else c.members.set(uid, { sid: socket.id, device, name, gone: null });
      inCall.set(uid, c.id);
      reply({ ok: true, room: code, iceServers: await iceServers(), ...view(c) });
      tellState(c);
    });

    // Answer: this socket joins (leaving any call it was in), every other
    // tab of mine stops ringing.
    socket.on("call:accept", async (msg, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const c = calls.get(msg && msg.callId);
      if (!c || !c.invited.has(uid)) return reply({ ok: false, why: "gone" });
      const old = calls.get(inCall.get(uid));
      if (old && old !== c) leave(old, uid, "switched");
      stopRinging(c, uid, "answered");
      c.members.set(uid, { sid: socket.id, device, name, gone: null });
      inCall.set(uid, c.id);
      const ice = await iceServers();
      reply({ ok: true, iceServers: ice, ...view(c) });
      tellState(c);
    });

    socket.on("call:decline", (msg) => {
      const c = calls.get(msg && msg.callId);
      if (!c || !c.invited.has(uid)) return;
      stopRinging(c, uid, "answered");
      toMembers(c, "call:declined", { callId: c.id, id: uid });
      settle(c, "declined");
    });

    // Hang up (or, still ringing them, cancel).
    socket.on("call:leave", (msg) => {
      const c = calls.get(msg && msg.callId);
      if (c && c.members.has(uid) && c.members.get(uid).sid === socket.id) leave(c, uid, "left");
    });

    // Take my call over from my other device ("Move here"): this device
    // becomes me in the call. The other device is told it moved, and the
    // others drop their connection to it and make a new one to this device.
    socket.on("call:move", async (msg, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const c = calls.get(inCall.get(uid));
      const m = c && c.members.get(uid);
      if (!m || !msg || msg.callId !== c.id) return reply({ ok: false, why: "gone" });
      const old = m.sid;
      clearTimeout(m.gone); m.gone = null; m.sid = socket.id; m.device = device;
      if (old && old !== socket.id) {
        io.to(old).emit("call:moved", { callId: c.id });
        toMembers(c, "call:left", { callId: c.id, id: uid, reason: "moved" }, uid);
      }
      reply({ ok: true, iceServers: await iceServers(), ...view(c) });
      tellState(c);
    });

    // Back after a dropped socket: the call goes on.
    socket.on("call:rejoin", async (msg, ack) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const c = calls.get(msg && msg.callId);
      const m = c && c.members.get(uid);
      if (!m) return reply({ ok: false });
      clearTimeout(m.gone); m.gone = null; m.sid = socket.id; m.device = device;
      reply({ ok: true, iceServers: await iceServers(), ...view(c) });
      tellState(c);
    });

    // Connection details, phone to phone, only between members of one call.
    socket.on("call:signal", (msg) => {
      const c = calls.get(msg && msg.callId);
      if (!c || !c.members.has(uid) || c.members.get(uid).sid !== socket.id) return;
      const to = c.members.get(Number(msg.to));
      if (!to || !to.sid || msg.data === undefined) return;
      let size = 0;
      try { size = JSON.stringify(msg.data).length; } catch { return; }
      if (size > SIGNAL_MAX) return;
      io.to(to.sid).emit("call:signal", { callId: c.id, from: uid, data: msg.data });
    });

    // Mic and camera on or off, and which of my streams is a shared screen
    // (its id, as the phones see it), so the others can show it.
    socket.on("call:media", (msg) => {
      const c = calls.get(msg && msg.callId);
      if (!c || !c.members.has(uid) || c.members.get(uid).sid !== socket.id) return;
      const screen = typeof msg.screen === "string" && /^[\w{}-]{1,100}$/.test(msg.screen) ? msg.screen : null;
      toMembers(c, "call:media", { callId: c.id, id: uid, mic: !!msg.mic, cam: !!msg.cam, screen, hold: !!msg.hold,
        turn: [90, -90, 180].includes(msg.turn) ? msg.turn : 0,
        film: typeof msg.film === "string" && screen ? msg.film.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 100) : null }, uid);   // a camera turned a quarter (a sideways game); a video they're playing to the call
    });

    // Chat in the call: passed to the others in it, never stored. A message
    // is a line of text (emoji welcome), at most CHAT_MAX characters; a few a
    // second at most, so nobody can flood the others' screens.
    let chatTimes = [];
    socket.on("call:chat", (msg) => {
      const c = calls.get(msg && msg.callId);
      if (!c || !c.members.has(uid) || c.members.get(uid).sid !== socket.id) return;
      const text = typeof msg.text === "string" ? msg.text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, CHAT_MAX) : "";
      if (!text) return;
      const now = Date.now();
      chatTimes = chatTimes.filter((t) => now - t < 5000);
      if (chatTimes.length >= 8) return;
      chatTimes.push(now);
      const key = typeof msg.key === "string" ? msg.key.slice(0, 40) : String(now);
      toMembers(c, "call:chat", { callId: c.id, id: uid, name, text, at: now, key }, uid);
    });

    // Watching a video together: everyone plays their own copy; this keeps
    // what's on and where (callWatch.js) and tells the whole call, me too,
    // stamped with the server's time. call:watch-time lets a phone set its
    // clock against the server's.
    let watchTimes = [];
    socket.on("call:watch", (msg) => {
      const c = calls.get(msg && msg.callId);
      if (!c || !c.members.has(uid) || c.members.get(uid).sid !== socket.id) return;
      const now = Date.now();
      watchTimes = watchTimes.filter((t) => now - t < 2000);
      if (watchTimes.length >= 10) return;
      watchTimes.push(now);
      const next = watchStep(c.watch || null, msg, uid, now);
      if (next === undefined) return;
      c.watch = next;
      toMembers(c, "call:watch", { callId: c.id, watch: next ? { ...next, now } : null, by: uid, name });
    });
    socket.on("call:watch-time", (msg, ack) => { if (typeof ack === "function") ack(Date.now()); });

    socket.on("disconnect", () => {
      const c = calls.get(inCall.get(uid));
      const m = c && c.members.get(uid);
      if (!m || m.sid !== socket.id) return;
      m.sid = null;
      m.gone = setTimeout(() => leave(c, uid, "dropped"), GRACE_MS);
      tellState(c);
    });

    // a device that comes online while my account is in a call hears about it
    // (and can ask, once it's listening)
    if (inCall.has(uid)) tellMine(uid);
    // …and about a call still ringing for me: a phone that has just been
    // opened from the call's notification wasn't here when it began
    const ringAgain = () => {
      for (const c of calls.values()) {
        const inv = c.invited.get(uid);
        if (inv && !inv.quiet) io.to(socket.id).emit("call:ring", { callId: c.id, from: { id: inv.by, name: inv.name }, members: view(c).members });
      }
    };
    socket.on("call:mine", () => { tellMine(uid); ringAgain(); });
  });
}

// seated (not watching) in an open Movie Night room; replaceable in tests
async function seatedIn(code, uid) {
  const [rows] = await db.execute(
    `SELECT 1 FROM room_players rp
       JOIN rooms r ON r.id = rp.room_id
       JOIN game_types gt ON gt.id = r.game_type_id
      WHERE r.room_code = ? AND rp.user_id = ? AND gt.slug = 'movie' AND r.status = 'waiting' LIMIT 1`, [code, uid]);
  return rows.length > 0;
}

module.exports = { attach, MAX, _calls: calls, _seatedIn: seatedIn, _push: push };      // _push: replaceable in tests
