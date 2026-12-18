// scripts/check-calls.js — the rules of video calls (config/calls.js), with a
// fake socket hub and fake presence: no browser, no database, a second to run.
//
//   node scripts/check-calls.js
//
// The phones' side (cameras, the connection itself) is tested in a real
// browser — see CLAUDE.md, "Video calls".
process.env.CALL_RING_MS = "150";
process.env.CALL_GRACE_MS = "150";
process.env.CALL_PUSH_RING_MS = "150";
// a pretend Cloudflare: TURN credentials, counted, so we see they're cached
process.env.CF_TURN_KEY_ID = "test-key";
process.env.CF_TURN_KEY_TOKEN = "test-token";
let cfAsked = 0;
global.fetch = async (url, opts) => {
  cfAsked++;
  const ok = /rtc\.live\.cloudflare\.com\/v1\/turn\/keys\/test-key\/credentials\/generate-ice-servers/.test(url) && /test-token/.test(opts.headers.Authorization);
  return { ok, status: ok ? 201 : 401, json: async () => ({ iceServers: [
    { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:53"] },
    { urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turn:turn.cloudflare.com:53?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"], username: "u", credential: "p" },
  ] }) };
};
const path = require("path");

// who is friends with whom, and who is online
const FRIENDS = { 11: [12, 13], 12: [11], 13: [11], 1: [2, 3, 4, 5, 6], 2: [1, 3], 3: [1, 2], 4: [1], 5: [1], 6: [1], 7: [8, 10], 8: [7], 9: [], 10: [7] };
const ONLINE = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
const presencePath = require.resolve(path.join(__dirname, "..", "config", "presence"));
require.cache[presencePath] = {
  id: presencePath, filename: presencePath, loaded: true,
  exports: { friendIdsOf: async (u) => FRIENDS[u] || [], isOnline: (u) => ONLINE.has(Number(u)) },
};
const dbPath = require.resolve(path.join(__dirname, "..", "config", "db"));
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { execute: async () => [[]] } };
const calls = require(path.join(__dirname, "..", "config", "calls"));
// who is seated in which Movie Night room
const SEATED = { ABCD: [21, 22, 23, 24, 25] };
calls._seatedIn = async (code, uid) => (SEATED[code] || []).includes(Number(uid));

// a socket.io stand-in: rooms are a socket's id and "user:<id>"
const sockets = new Map();
const onConnect = [];
const io = {
  on(ev, fn) { if (ev === "connection") onConnect.push(fn); },
  to(target) {
    return { emit(ev, payload) { for (const s of sockets.values()) if (s.id === target || target === `user:${s.user.id}`) s.inbox.push([ev, payload]); } };
  },
};
calls.attach(io);
let n = 0;
function connect(uid, device) {
  const h = {};
  const s = {
    id: `s${++n}`, handshake: device ? { auth: { device } } : {}, user: { id: uid, username: `u${uid}` }, inbox: [],
    on(ev, fn) { h[ev] = fn; },
    send(ev, msg) {
      return new Promise((res) => { h[ev](msg, res); setTimeout(() => res(undefined), 30); });
    },
    drop() { sockets.delete(s.id); if (h.disconnect) h.disconnect(); },
    got(ev) { return s.inbox.filter(([e]) => e === ev).map(([, p]) => p); },
    clear() { s.inbox.length = 0; },
  };
  sockets.set(s.id, s);
  onConnect.forEach((f) => f(s));
  return s;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); };

(async () => {
  const A = connect(1), B1 = connect(2), B2 = connect(2), C = connect(3), D = connect(4), E = connect(5), F = connect(6), X = connect(9);

  // ── who can call ──
  check("a stranger can't call you", (await X.send("call:start", { to: 1 })).why === "not-friends");
  ONLINE.delete(4);
  check("an offline friend: told so", (await A.send("call:start", { to: 4 })).why === "offline");
  ONLINE.add(4);
  check("nobody calls themselves", (await A.send("call:start", { to: 1 })).why === "bad");

  // ── ring, answer ──
  const r = await A.send("call:start", { to: 2 });
  check("a call starts and comes with the connection servers", r.ok && r.callId && Array.isArray(r.iceServers) && r.iceServers.length > 0);
  const turn = r.iceServers.find((x) => x.username === "u");
  check("...including the relay, from Cloudflare (for phones that can't reach each other)", !!turn && turn.credential === "p" && turn.urls.some((u) => u.startsWith("turns:")), JSON.stringify(r.iceServers));
  check("...without the port 53 addresses browsers refuse", !JSON.stringify(r.iceServers).includes(":53"));
  check("it rings on every tab they have open", B1.got("call:ring").length === 1 && B2.got("call:ring").length === 1);
  const acc = await B1.send("call:accept", { callId: r.callId });
  check("the one answering gets the relay too", acc.iceServers.some((x) => x.username === "u"));
  check("...and Cloudflare is asked once, not every call", cfAsked === 1, `${cfAsked} times`);
  check("answered on one tab", acc.ok && acc.members.length === 2);
  check("...the other tab stops ringing", B2.got("call:ring-stop").length === 1);
  check("...and the caller sees them join", A.got("call:state").some((st) => st.members.length === 2));

  // ── signals only between members, only to the tab in the call ──
  A.clear(); B1.clear(); B2.clear();
  await A.send("call:signal", { callId: r.callId, to: 2, data: { description: { type: "offer", sdp: "x" } } });
  check("connection details reach the tab in the call", B1.got("call:signal").length === 1 && B2.got("call:signal").length === 0);
  check("...from the right person (the token, not the payload)", B1.got("call:signal")[0].from === 1);
  await X.send("call:signal", { callId: r.callId, to: 2, data: { candidate: "x" } });
  check("someone outside the call can't send into it", B1.got("call:signal").length === 1);
  // a call with a screen shared sends offers of 20 KB and more (a 20 KB
  // limit once dropped a second share's offer)
  await A.send("call:signal", { callId: r.callId, to: 2, data: { description: { type: "offer", sdp: "x".repeat(22000) } } });
  check("a big real offer (a screen shared) gets through", B1.got("call:signal").length === 2);
  await A.send("call:signal", { callId: r.callId, to: 2, data: { blob: "x".repeat(120000) } });
  check("an oversized message is dropped", B1.got("call:signal").length === 2);

  // ── busy ──
  check("someone on a call is busy to others", (await C.send("call:start", { to: 2 })).why === "busy");

  // ── four at most ──
  const add3 = await A.send("call:start", { to: 3 });
  const add4 = await A.send("call:start", { to: 4 });
  check("add friends into the call", add3.ok && add4.ok && add3.callId === r.callId);
  check("the fifth is turned away", (await A.send("call:start", { to: 5 })).why === "full");
  await C.send("call:decline", { callId: r.callId });
  check("one declines: the call goes on for the others", B1.got("call:ended").length === 0 && A.got("call:declined").length === 1);
  check("...and a seat is free again", (await A.send("call:start", { to: 5 })).ok);
  await D.send("call:accept", { callId: r.callId });
  await sleep(220);
  check("not answered in time: it stops ringing and says so", E.got("call:ring-stop").length === 1 && A.got("call:missed").some((m) => m.id === 5));

  // ── leaving ──
  A.clear(); D.clear();
  await B1.send("call:leave", { callId: r.callId });
  check("one leaves: the others are told, the call goes on", A.got("call:left").some((m) => m.id === 2) && A.got("call:ended").length === 0);
  await D.send("call:leave", { callId: r.callId });
  check("the last other leaves: the call ends", A.got("call:ended").length === 1);

  // ── decline / cancel a one-to-one ──
  A.clear();
  const r2 = await A.send("call:start", { to: 3 });
  await C.send("call:decline", { callId: r2.callId });
  check("declined: the caller's call ends, 'declined'", A.got("call:ended").some((e) => e.reason === "declined"));
  const r3 = await A.send("call:start", { to: 3 });
  check("...and you can call again straight away", r3.ok && r3.callId !== r2.callId);
  C.clear();
  await A.send("call:leave", { callId: r3.callId });
  check("cancel while it rings: it stops ringing for them", C.got("call:ring-stop").length === 1);

  // ── a connection drops for a moment ──
  A.clear();
  const r4 = await A.send("call:start", { to: 3 });
  await C.send("call:accept", { callId: r4.callId });
  C.drop();
  const C2 = connect(3);
  const back = await C2.send("call:rejoin", { callId: r4.callId });
  await sleep(220);
  check("back within the grace: the call goes on", back.ok && A.got("call:left").length === 0 && A.got("call:ended").length === 0);
  C2.drop();
  await sleep(220);
  check("gone for good: the others are told and it ends", A.got("call:left").some((m) => m.reason === "dropped") && A.got("call:ended").length === 1);

  // ── calling again from a new connection while the old one hangs ──
  B1.clear();
  const r5 = await A.send("call:start", { to: 2 });
  await B1.send("call:accept", { callId: r5.callId });
  A.drop();
  const A2 = connect(1);
  F.clear();
  const r6 = await A2.send("call:start", { to: 6 });
  check("the stale call is left and a new one rings", r6.ok && r6.callId !== r5.callId && F.got("call:ring").length === 1);
  check("...and the friend in the stale call isn't left hanging", B1.got("call:ended").length === 1);

  await A2.send("call:leave", { callId: r6.callId });   // (or the next call is "on your other device")

  // ── chat in a call: passed on, never kept ──
  {
    const P = connect(1), Q = connect(3), R = connect(2), Z = connect(9);
    const rc = await P.send("call:start", { to: 3 });
    await Q.send("call:accept", { callId: rc.callId });
    Q.clear(); P.clear();
    await P.send("call:chat", { callId: rc.callId, text: "  hi 😂" + String.fromCharCode(0, 7) + " ❤️ ", key: "k1" });
    const got = Q.got("call:chat");
    check("a chat message reaches the others in the call", got.length === 1 && got[0].text === "hi 😂 ❤️" && got[0].id === 1 && got[0].key === "k1", JSON.stringify(got));
    check("...not echoed back to the sender", P.got("call:chat").length === 0);
    await Z.send("call:chat", { callId: rc.callId, text: "spam" });
    await R.send("call:chat", { callId: rc.callId, text: "not in it" });
    check("someone outside the call can't post in it", Q.got("call:chat").length === 1);
    await P.send("call:chat", { callId: rc.callId, text: "x".repeat(900) });
    check("a long message is cut to 500", Q.got("call:chat")[1].text.length === 500);
    await P.send("call:chat", { callId: rc.callId, text: "   " });
    check("an empty one is dropped", Q.got("call:chat").length === 2);
    for (let i = 0; i < 12; i++) await P.send("call:chat", { callId: rc.callId, text: "m" + i });
    check("a flood is held back (8 in 5 s)", Q.got("call:chat").length === 8, String(Q.got("call:chat").length));
  }

  // ── the same phone, its connection blipped: a new socket while the old one
  // isn't noticed gone yet — still this device, never "your other device" ──
  {
    const old = connect(11, "phone-11"), K = connect(12), L = connect(13);
    const rc = await old.send("call:start", { to: 12 });
    await K.send("call:accept", { callId: rc.callId });
    const fresh = connect(11, "phone-11");                 // the old socket is still "connected"
    const mine = fresh.got("call:mine").pop();
    check("reconnected: told the call is on this same device (not another)", mine && mine.callId === rc.callId && mine.device === "phone-11", JSON.stringify(mine));
    K.clear();
    const more = await fresh.send("call:start", { to: 13 });
    check("...and can carry on in it (add a friend), not 'elsewhere'", more && more.ok && more.callId === rc.callId && L.got("call:ring").length === 1 && K.got("call:ended").length === 0, JSON.stringify(more));
    const other = connect(11, "laptop-11");
    check("a really different device is still told 'elsewhere'", (await other.send("call:start", { to: 12 })).why === "elsewhere");
    await fresh.send("call:leave", { callId: rc.callId }); await K.send("call:leave", { callId: rc.callId });
    [old, fresh, other, K, L].forEach((x) => x.drop());
  }

  // ── one account, two devices: the call stays on one, the other can take it ──
  {
    const phone = connect(7), laptop = connect(7), G = connect(8), H = connect(10);
    const rc = await phone.send("call:start", { to: 8 });
    await G.send("call:accept", { callId: rc.callId });
    const mine = laptop.got("call:mine").pop();
    check("my other device hears I'm in a call, on which device, with whom", mine && mine.callId === rc.callId && mine.sid === phone.id && mine.with.join() === "u8", JSON.stringify(mine));
    const late = connect(7);
    const lm = late.got("call:mine").pop();
    late.drop();
    check("...a device that comes online later hears it too", lm && lm.callId === rc.callId);
    phone.clear(); G.clear();
    const again = await laptop.send("call:start", { to: 10 });
    check("calling from the other device doesn't cut the call", again.why === "elsewhere" && phone.got("call:ended").length === 0 && G.got("call:left").length === 0 && H.got("call:ring").length === 0);
    const mv = await laptop.send("call:move", { callId: rc.callId });
    check("Move here: the laptop is now me in the call", mv.ok && mv.members.length === 2 && mv.iceServers.length > 0);
    check("...the phone is told it moved", phone.got("call:moved").length === 1);
    check("...the friend reconnects to the laptop (not 'left')", G.got("call:left").some((m) => m.id === 7 && m.reason === "moved") && G.got("call:ended").length === 0);
    G.clear(); laptop.clear();
    await G.send("call:signal", { callId: rc.callId, to: 7, data: { candidate: "x" } });
    check("...connection details now go to the laptop", laptop.got("call:signal").length === 1 && phone.got("call:signal").length === 0);
    await phone.send("call:leave", { callId: rc.callId });
    await phone.send("call:media", { callId: rc.callId, mic: false, cam: false });
    check("...and the phone can't hang up or change it any more", G.got("call:left").length === 0 && G.got("call:media").length === 0 && G.got("call:ended").length === 0);
    await laptop.send("call:leave", { callId: rc.callId });
    check("hanging up: every device hears I'm in no call", phone.got("call:mine").pop().callId === null);
  }
  // ── a Movie Night room's call: no friends needed, no ringing ──
  {
    const P = connect(21, "p1"), Q = connect(22, "q1"), R = connect(23), S = connect(24), T = connect(25), Out = connect(26);
    const a = await P.send("call:room", { code: "abcd" });
    check("room call: the first one in makes it, and it stays open alone", a.ok && a.callId === "r-ABCD" && a.room === "ABCD" && a.members.length === 1 && P.got("call:ended").length === 0);
    check("...someone not in the room can't join", (await Out.send("call:room", { code: "ABCD" })).why === "not-in-room");
    check("...nor a made-up code", (await Out.send("call:room", { code: "x!" })).why === "bad");
    const b = await Q.send("call:room", { code: "ABCD" });
    check("...a stranger in the room joins without ringing", b.ok && b.members.length === 2 && Q.got("call:ring").length === 0 && P.got("call:state").some((st) => st.members.length === 2));
    await R.send("call:room", { code: "ABCD" }); await S.send("call:room", { code: "ABCD" });
    check("...four at most", (await T.send("call:room", { code: "ABCD" })).why === "full");
    await Q.send("call:signal", { callId: "r-ABCD", to: 21, data: { sdp: "x" } });
    check("...connection details pass between strangers in it", P.got("call:signal").some((m) => m.from === 22));
    const Q2 = connect(22, "q1");
    const again = await Q2.send("call:room", { code: "ABCD" });
    check("...the same phone back on a new connection stays in", again.ok && again.members.length === 4);
    await R.send("call:leave", { callId: "r-ABCD" }); await S.send("call:leave", { callId: "r-ABCD" }); await Q2.send("call:leave", { callId: "r-ABCD" });
    check("...down to one, it carries on", P.got("call:ended").length === 0 && calls._calls.has("r-ABCD"));
    await P.send("call:leave", { callId: "r-ABCD" });
    check("...the last one out ends it", !calls._calls.has("r-ABCD"));
  }
  // ── a friend who isn't in the app: rung by notification; and muting ──
  {
    const sent = [];                                 // [uid, payload]
    const HAS = new Set([32]), MUTED = new Set();    // 32 has notifications on; MUTED: "callee<caller"
    calls._push = {
      ready: () => true,
      has: async (u) => HAS.has(Number(u)),
      muted: async (u, from) => MUTED.has(`${u}<${from}`),
      sendTo: async (u, payload) => { sent.push([Number(u), payload]); return 1; },
    };
    FRIENDS[31] = [32, 33]; FRIENDS[32] = [31]; FRIENDS[33] = [31];
    ONLINE.add(31); ONLINE.delete(32); ONLINE.delete(33);
    const A = connect(31);
    check("offline, no notifications on: told so", (await A.send("call:start", { to: 33 })).why === "offline-nopush");
    const r = await A.send("call:start", { to: 32 });
    check("offline, notifications on: it rings them by notification", r.ok && r.via === "push" && sent.length === 1 && sent[0][0] === 32 && sent[0][1].kind === "call" && sent[0][1].name === "u31");
    // they open the app from the notification: their phone asks, and hears about the call still ringing
    ONLINE.add(32);
    const B = connect(32);
    await B.send("call:mine");
    check("...the app opened from it is told about the call", B.got("call:ring").some((m) => m.callId === r.callId && m.from.id === 31));
    const ok = await B.send("call:accept", { callId: r.callId });
    check("...and can answer it — no \"missed call\" then", ok.ok && ok.members.length === 2 && sent.length === 1);
    await A.send("call:leave", { callId: r.callId });
    // not answered: "Missed call" takes the notification's place
    ONLINE.delete(32); B.drop(); sent.length = 0;
    const r2 = await A.send("call:start", { to: 32 });
    await A.send("call:leave", { callId: r2.callId });              // the caller gives up
    check("the caller gives up: \"missed call\" goes to their phone", sent.some(([u, x]) => u === 32 && x.kind === "call-end" && x.name === "u31"));
    // muted: not rung, no notification, and the caller isn't told
    sent.length = 0; MUTED.add("32<31");
    check("muted and offline: just \"offline\", no notification", (await A.send("call:start", { to: 32 })).why === "offline" && sent.length === 0);
    ONLINE.add(32);
    const B3 = connect(32);
    const r3 = await A.send("call:start", { to: 32 });
    check("muted and in the app: the caller rings, they hear nothing", r3.ok && B3.got("call:ring").length === 0 && sent.length === 0);
    await B3.send("call:mine");
    check("...not even when their phone asks", B3.got("call:ring").length === 0);
    await sleep(260);
    check("...and it ends as \"no answer\"", A.got("call:ended").some((m) => m.callId === r3.callId && m.reason === "no-answer"));
  }
  console.log(fails ? `\n${fails} FAILED` : "\nall passed");
  process.exit(fails ? 1 : 0);
})();
