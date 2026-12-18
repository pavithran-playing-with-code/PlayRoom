// config/push.js — notifications to a phone that doesn't have PlayRoom open
// (Web Push), so a friend can be rung when they're not in the app.
//
// The keys come from the environment, never the repository:
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY   a pair made once with
//                                         `npx web-push generate-vapid-keys`
//   VAPID_SUBJECT                         "mailto:you@example.com": who the
//                                         push services may write to
// Without them (or before the tables exist — sql/playroom-schema.sql) nothing
// here throws: nobody has notifications, and a call to someone offline is
// refused as it always was.
//
// A phone's subscription is one row of push_subscriptions (it turned
// notifications on: src/utils/push.js). One the push service says is gone
// (404 / 410: the app was uninstalled, notifications switched off) is deleted.
//
// Muting (call_mutes): a row says user_id doesn't want to be rung by muted_id
// (0: by anybody), until until_at (NULL: until they undo it).
const crypto = require("crypto");
const db = require("./db");

let webpush = null;
try { webpush = require("web-push"); } catch { webpush = null; }
const PUBLIC = process.env.VAPID_PUBLIC_KEY || "";
const PRIVATE = process.env.VAPID_PRIVATE_KEY || "";
let ready = false;
if (webpush && PUBLIC && PRIVATE) {
  try { webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:playroom@localhost", PUBLIC, PRIVATE); ready = true; }
  catch (err) { console.warn("⚠️  Push: the VAPID keys were refused —", err.message); }
}

const hashOf = (endpoint) => crypto.createHash("sha256").update(String(endpoint)).digest("hex");

async function save(uid, sub) {
  const endpoint = sub && typeof sub.endpoint === "string" ? sub.endpoint : "";
  const p256dh = sub && sub.keys && typeof sub.keys.p256dh === "string" ? sub.keys.p256dh : "";
  const auth = sub && sub.keys && typeof sub.keys.auth === "string" ? sub.keys.auth : "";
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || p256dh.length > 200 || !auth || auth.length > 100) return false;
  // this phone, whoever was signed in on it before, now belongs to this account
  await db.execute(
    `INSERT INTO push_subscriptions (user_id, endpoint, endpoint_hash, p256dh, auth) VALUES (?,?,?,?,?)
     ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh), auth = VALUES(auth)`,
    [uid, endpoint, hashOf(endpoint), p256dh, auth]);
  return true;
}
async function remove(uid, endpoint) {
  if (typeof endpoint !== "string" || !endpoint) return;
  await db.execute("DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint_hash = ?", [uid, hashOf(endpoint)]);
}
async function subsOf(uid) {
  if (!ready) return [];
  try {
    const [rows] = await db.execute("SELECT endpoint, endpoint_hash, p256dh, auth FROM push_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 6", [uid]);
    return rows;
  } catch { return []; }                 // the table isn't there yet
}
// can this person be reached with PlayRoom closed?
async function has(uid) { return (await subsOf(uid)).length > 0; }

// Send to every phone of theirs. Resolves with how many took it.
// `ttl`: seconds the push service keeps it for a phone that's off the network —
// a call that stopped ringing isn't worth delivering late.
async function sendTo(uid, payload, { ttl = 40 } = {}) {
  const subs = await subsOf(uid);
  if (!subs.length) return 0;
  const body = JSON.stringify(payload);
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: ttl, urgency: "high" });
      sent++;
    } catch (err) {
      const code = err && err.statusCode;
      if (code === 404 || code === 410) db.execute("DELETE FROM push_subscriptions WHERE endpoint_hash = ?", [s.endpoint_hash]).catch(() => {});
      else console.warn("⚠️  Push: not delivered —", code || (err && err.message));
    }
  }));
  return sent;
}

// ── muting ──
// has `uid` muted calls from `from` (or from everybody), as of now?
async function muted(uid, from) {
  try {
    const [rows] = await db.execute(
      "SELECT 1 FROM call_mutes WHERE user_id = ? AND muted_id IN (0, ?) AND (until_at IS NULL OR until_at > NOW()) LIMIT 1", [uid, from]);
    return rows.length > 0;
  } catch { return false; }              // the table isn't there yet
}
async function mutesOf(uid) {
  try {
    const [rows] = await db.execute(
      "SELECT muted_id, until_at FROM call_mutes WHERE user_id = ? AND (until_at IS NULL OR until_at > NOW())", [uid]);
    return rows.map((r) => ({ id: Number(r.muted_id), until: r.until_at ? new Date(r.until_at).getTime() : null }));
  } catch { return []; }
}
// hours: how long for; null: until undone
async function mute(uid, who, hours) {
  const h = Number(hours);
  const until = Number.isFinite(h) && h > 0 ? new Date(Date.now() + Math.min(h, 24 * 365) * 3600 * 1000) : null;
  await db.execute(
    "INSERT INTO call_mutes (user_id, muted_id, until_at) VALUES (?,?,?) ON DUPLICATE KEY UPDATE until_at = VALUES(until_at)", [uid, who, until]);
}
async function unmute(uid, who) {
  await db.execute("DELETE FROM call_mutes WHERE user_id = ? AND muted_id = ?", [uid, who]);
}

module.exports = { ready: () => ready, publicKey: () => (ready ? PUBLIC : null), save, remove, has, sendTo, muted, mutesOf, mute, unmute };
