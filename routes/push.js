// routes/push.js — turning call notifications on and off for this phone, and
// muting calls (config/push.js does the work).
//   GET  /api/push/key            the key a phone subscribes with (null: not set up on this server)
//   POST /api/push/subscribe      { endpoint, keys: { p256dh, auth } }   this phone wants them
//   POST /api/push/unsubscribe    { endpoint }                           this phone doesn't
//   GET  /api/push/mutes          who I've muted: [{ id (0: everybody), until (ms, or null: until undone) }]
//   POST /api/push/mute           { id, hours }   hours null: until undone
//   POST /api/push/unmute         { id }
const router = require("express").Router();
const { verifyToken } = require("../middleware/auth");
const push = require("../config/push");

const NOT_READY = "Notifications aren't set up on this server yet.";
const idOf = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 0 ? n : null; };

router.get("/key", verifyToken, (req, res) => {
  res.json({ success: true, key: push.publicKey() });
});

router.post("/subscribe", verifyToken, async (req, res) => {
  if (!push.ready()) return res.status(503).json({ success: false, message: NOT_READY });
  try {
    const ok = await push.save(Number(req.user.id), req.body);
    if (!ok) return res.status(400).json({ success: false, message: "That isn't a notification subscription." });
    res.json({ success: true });
  } catch { res.status(503).json({ success: false, message: NOT_READY }); }      // (the table isn't there yet)
});

router.post("/unsubscribe", verifyToken, async (req, res) => {
  try { await push.remove(Number(req.user.id), req.body && req.body.endpoint); } catch { /* nothing to remove */ }
  res.json({ success: true });
});

router.get("/mutes", verifyToken, async (req, res) => {
  res.json({ success: true, mutes: await push.mutesOf(Number(req.user.id)) });
});

router.post("/mute", verifyToken, async (req, res) => {
  const who = idOf(req.body && req.body.id);
  if (who === null || who === Number(req.user.id)) return res.status(400).json({ success: false, message: "Who?" });
  try {
    await push.mute(Number(req.user.id), who, req.body.hours);
    res.json({ success: true, mutes: await push.mutesOf(Number(req.user.id)) });
  } catch { res.status(503).json({ success: false, message: "Muting isn't set up on this server yet." }); }
});

router.post("/unmute", verifyToken, async (req, res) => {
  const who = idOf(req.body && req.body.id);
  if (who === null) return res.status(400).json({ success: false, message: "Who?" });
  try { await push.unmute(Number(req.user.id), who); } catch { /* nothing to undo */ }
  res.json({ success: true, mutes: await push.mutesOf(Number(req.user.id)) });
});

module.exports = router;
