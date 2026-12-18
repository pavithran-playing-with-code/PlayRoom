// src/components/CallAlerts.jsx
// Calls when PlayRoom isn't open, and muting them — the Friends page's part.
//
//   useCallAlerts()      how this phone stands (notifications on / off /
//                        blocked / can't), who I've muted, and the actions
//   <CallAlertsCard />   the card at the top: turn notifications on or off,
//                        and mute every call for a while
//   <MuteMenu />         the choices for one friend: 8 hours, a week, always,
//                        or back on
//
// Muted means: they don't ring this account and no notification is sent. The
// caller isn't told; to them it rings and nobody answers.
import React, { useCallback, useEffect, useState } from "react";
import { pushStatus, enablePush, disablePush, getMutes, muteCalls, unmuteCalls, needsInstall } from "../utils/push";

const WHY = {
  unsupported: "This browser can't show notifications.",
  server: "Notifications aren't set up on PlayRoom's server yet.",
  blocked: "Notifications are blocked for PlayRoom in this phone's settings. Allow them there, then try again.",
  dismissed: "You closed the question without answering. Tap Turn on again and choose Allow.",
  error: "Couldn't turn notifications on. Try again.",
};

// "until 9:30 pm" today, "until Fri 9:30 pm" otherwise; nothing for "until I undo it"
export function untilText(ms) {
  if (!ms) return "";
  const d = new Date(ms), now = new Date();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === now.toDateString() ? `until ${time}` : `until ${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

export function useCallAlerts(toast) {
  const [status, setStatus] = useState("off");       // on | off | blocked | unsupported
  const [mutes, setMutes] = useState([]);            // [{ id, until }]
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    pushStatus().then((s) => { if (alive) setStatus(s); });
    getMutes().then((m) => { if (alive) setMutes(m); });
    return () => { alive = false; };
  }, []);

  const turnOn = useCallback(async () => {
    setBusy(true);
    const r = await enablePush();
    setBusy(false);
    setStatus(await pushStatus());
    if (r.ok) toast && toast.success("Call notifications are on for this phone.");
    else toast && toast.error(WHY[r.why] || WHY.error);
  }, [toast]);
  const turnOff = useCallback(async () => {
    setBusy(true);
    await disablePush();
    setBusy(false);
    setStatus(await pushStatus());
  }, []);
  // id 0: everybody. hours null: until undone
  const mute = useCallback(async (id, hours) => {
    const m = await muteCalls(id, hours);
    if (m) setMutes(m); else toast && toast.error("Couldn't mute. Try again.");
  }, [toast]);
  const unmute = useCallback(async (id) => {
    const m = await unmuteCalls(id);
    if (m) setMutes(m);
  }, []);
  const mutedOf = useCallback((id) => mutes.find((m) => m.id === Number(id) && (!m.until || m.until > Date.now())) || null, [mutes]);

  return { status, busy, mutes, turnOn, turnOff, mute, unmute, mutedOf };
}

export function CallAlertsCard({ A }) {
  const [pick, setPick] = useState(false);
  const all = A.mutedOf(0);
  return (
    <div className="pop" style={{ padding: "14px 18px", marginBottom: 14 }}>
      <div className="row" style={{ gap: 12, flexWrap: "wrap", rowGap: 10 }}>
        <span style={{ flex: "1 1 180px", minWidth: 0 }}>
          <span className="display" style={{ display: "block", fontSize: "1.05rem" }}>
            {A.status === "on" ? "🔔 Call notifications are on" : "🔔 Get calls when PlayRoom is closed"}
          </span>
          <span className="muted" style={{ fontSize: ".85rem" }}>
            {A.status === "on" ? "A friend who calls reaches this phone even when the app is shut."
              : A.status === "blocked" ? WHY.blocked
              : A.status === "unsupported" ? (needsInstall() ? "On an iPhone, add PlayRoom to the Home Screen first (Share → Add to Home Screen), then turn this on there." : WHY.unsupported)
              : "A friend's call comes as a notification — tap it to answer."}
          </span>
        </span>
        {A.status === "off" && <button className="press p-sun sm" onClick={A.turnOn} disabled={A.busy}>{A.busy ? "…" : "Turn on"}</button>}
        {A.status === "on" && <button className="press p-white sm" onClick={A.turnOff} disabled={A.busy}>{A.busy ? "…" : "Turn off"}</button>}
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 12, paddingTop: 12, borderTop: "2px dashed rgba(46,33,64,.18)" }}>
        {all ? (
          <>
            <span style={{ flex: "1 1 160px", fontWeight: 700 }}>🔕 All calls are muted {untilText(all.until) || "until you turn them back on"}</span>
            <button className="press p-lime sm" onClick={() => A.unmute(0)}>Unmute</button>
          </>
        ) : pick ? (
          <>
            <span style={{ flex: "1 1 100%", fontWeight: 700 }}>Mute all calls for…</span>
            <button className="press p-white sm" onClick={() => { A.mute(0, 1); setPick(false); }}>1 hour</button>
            <button className="press p-white sm" onClick={() => { A.mute(0, 8); setPick(false); }}>8 hours</button>
            <button className="press p-white sm" onClick={() => { A.mute(0, null); setPick(false); }}>Until I turn it back on</button>
            <button className="press p-white sm" onClick={() => setPick(false)}>Cancel</button>
          </>
        ) : (
          <>
            <span className="muted" style={{ flex: "1 1 160px", fontSize: ".85rem" }}>Busy? Stop every call from ringing for a while.</span>
            <button className="press p-white sm" onClick={() => setPick(true)}>🔕 Mute all calls</button>
          </>
        )}
      </div>
    </div>
  );
}

// the choices for one friend, shown under their row
export function MuteMenu({ A, friend, onDone }) {
  const m = A.mutedOf(friend.id);
  const go = (hours) => { A.mute(friend.id, hours); onDone(); };
  return (
    <span className="row" style={{ flex: "1 1 100%", gap: 8, flexWrap: "wrap", paddingTop: 10, borderTop: "2px dashed rgba(46,33,64,.18)" }}>
      <span style={{ flex: "1 1 100%", fontWeight: 700, fontSize: ".9rem" }}>
        {m ? `🔕 Calls from ${friend.username} are muted ${untilText(m.until) || "until you turn them back on"}` : `Mute calls from ${friend.username} for…`}
      </span>
      {m && <button className="press p-lime sm" onClick={() => { A.unmute(friend.id); onDone(); }}>🔔 Unmute</button>}
      <button className="press p-white sm" onClick={() => go(8)}>8 hours</button>
      <button className="press p-white sm" onClick={() => go(24 * 7)}>1 week</button>
      <button className="press p-white sm" onClick={() => go(null)}>Always</button>
      <button className="press p-white sm" onClick={onDone}>Cancel</button>
    </span>
  );
}
