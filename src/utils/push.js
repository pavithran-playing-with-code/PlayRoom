// src/utils/push.js — call notifications for this phone: on, off, and how
// they stand. (The server's side is config/push.js; what shows them is
// public/sw.js.)
//
// Turning them on asks the phone's own permission once — it has to come from
// a tap — and then tells the server this phone's address for notifications.
// Works in Chrome on Android and on a computer; on an iPhone only once
// PlayRoom is on the Home Screen (Safari gives a web page no notifications).
const BASE = process.env.REACT_APP_API_URL || "";

const call = (path, body, token = localStorage.getItem("pr_token")) => fetch(BASE + path, {
  method: body === undefined ? "GET" : "POST",
  headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
}).then((r) => r.json());

const keyBytes = (s) => {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
};

export const pushSupported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
// an iPhone or iPad in Safari, not yet on the Home Screen: no notifications until it is
export const needsInstall = () => {
  if (typeof navigator === "undefined") return false;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const installed = window.navigator.standalone === true || (window.matchMedia && window.matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches);
  return ios && !installed;
};

const worker = async () => {
  const reg = await navigator.serviceWorker.register(`${process.env.PUBLIC_URL || ""}/sw.js`);
  await navigator.serviceWorker.ready;
  return reg;
};
const current = async () => {
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
};

// "on" | "off" | "blocked" (refused in the phone's settings) | "unsupported"
export async function pushStatus() {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  if (Notification.permission !== "granted") return "off";
  try { return (await current()) ? "on" : "off"; } catch { return "off"; }
}

// { ok } or { ok: false, why: "unsupported" | "server" | "blocked" | "dismissed" | "error" }
export async function enablePush() {
  if (!pushSupported()) return { ok: false, why: "unsupported" };
  try {
    const { key } = await call("/api/push/key");
    if (!key) return { ok: false, why: "server" };
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return { ok: false, why: perm === "denied" ? "blocked" : "dismissed" };
    const reg = await worker();
    let sub = await reg.pushManager.getSubscription();
    const make = () => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    if (!sub) {
      try { sub = await make(); }
      catch { const old = await reg.pushManager.getSubscription(); if (old) await old.unsubscribe(); sub = await make(); }   // an old one made with another key
    }
    const res = await call("/api/push/subscribe", sub.toJSON());
    if (!res.success) { try { await sub.unsubscribe(); } catch { /* fine */ } return { ok: false, why: "server" }; }
    return { ok: true };
  } catch { return { ok: false, why: "error" }; }
}

// Off for this phone. `token`: the account to take it off (read before a
// log-out clears it).
export async function disablePush(token = localStorage.getItem("pr_token")) {
  if (!pushSupported()) return;
  try {
    const sub = await current();
    if (!sub) return;
    try { await call("/api/push/unsubscribe", { endpoint: sub.endpoint }, token); } catch { /* the phone's side still goes */ }
    await sub.unsubscribe();
  } catch { /* nothing to turn off */ }
}

// Signed in with notifications already on: make sure the server has this
// phone under this account (a different account may have used it before).
export async function syncPush() {
  if (!pushSupported() || Notification.permission !== "granted" || !localStorage.getItem("pr_token")) return;
  try { const sub = await current(); if (sub) await call("/api/push/subscribe", sub.toJSON()); } catch { /* next time */ }
}

// ── muting calls ──
// [{ id (0: everybody), until (ms, or null: until undone) }]
export const getMutes = () => call("/api/push/mutes").then((r) => (r && r.mutes) || []).catch(() => []);
export const muteCalls = (id, hours) => call("/api/push/mute", { id, hours }).then((r) => (r && r.success ? r.mutes : null)).catch(() => null);
export const unmuteCalls = (id) => call("/api/push/unmute", { id }).then((r) => (r && r.mutes) || []).catch(() => null);
