// src/pages/Login.jsx
// The one front door: logging in AND making an account, on one page, with
// nothing to choose. (There were two pages, "Log in" and "Join" — people,
// the owner included, kept stopping to work out which they were.)
//
//   who    type your username (or email)            → the server says if it has an account
//   pass   it has: "Welcome back, <name>" and the password
//   new    it hasn't: "Nice to meet you" — badge, email, password — and a
//          clear way back, in case the name was only mistyped
//
// /register comes here too (pages/Register.jsx).
//
// And, if you've forgotten your password, getting back in: your
// username or email, a 6-digit code mailed to the account's address, a new
// password, and you're logged in (routes/auth.js, /forgot/*).
import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../utils/api";
import { useAuth } from "../utils/AuthContext";
import Detective, { useDetective } from "../components/characters/Detective";
import { useToast, PasswordInput } from "../components/ui";

const CODE_RE = /^\d{6}$/;

// Forgotten password: three steps on the same card.
//   who   your username or email  → a code is mailed
//   code  the 6 digits            → a ticket, good for 10 minutes
//   pass  a new password, twice   → saved, and you're logged in
function Forgot({ startWho, onBack, onDone, det, toast }) {
  const [step, setStep] = useState("who");
  const [who, setWho] = useState(startWho || "");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [ticket, setTicket] = useState(null);
  const [pw, setPw] = useState({ next: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const timer = useRef(null);
  useEffect(() => () => clearInterval(timer.current), []);
  const countdown = (secs) => {
    clearInterval(timer.current);
    setWait(secs);
    timer.current = setInterval(() => setWait((w) => { if (w <= 1) { clearInterval(timer.current); return 0; } return w - 1; }), 1000);
  };
  const post = async (path, body) => {
    const res = await api.post(path, body);
    return res.json();
  };

  async function sendCode(e) {
    if (e) e.preventDefault();
    if (!who.trim()) { det.setMood("oops", 1800); toast.error("Your username or email, please"); return; }
    if (busy || wait) return;
    setBusy(true);
    try {
      const data = await post("/api/auth/forgot/code", { who: who.trim() });
      if (data.wait) countdown(data.wait);
      if (!data.success) { det.setMood("oops", 2200); toast.error(data.message || "Couldn't send the code."); return; }
      setEmail(data.email);
      countdown(data.resend || 60);
      setStep("code");
      toast.success(`Code sent to ${data.email}. Check your inbox (and spam).`);
    } catch { toast.error("Couldn't reach the server."); }
    finally { setBusy(false); }
  }

  async function checkCode(e) {
    e.preventDefault();
    if (!CODE_RE.test(code)) { det.setMood("oops", 1800); toast.error("Enter the 6-digit code from the email."); return; }
    setBusy(true);
    try {
      const data = await post("/api/auth/forgot/verify", { who: who.trim(), code });
      if (!data.success) { det.setMood("oops", 2200); toast.error(data.message || "That code didn't work."); return; }
      setTicket(data.ticket);
      setStep("pass");
    } catch { toast.error("Couldn't reach the server."); }
    finally { setBusy(false); }
  }

  async function save(e) {
    e.preventDefault();
    if (pw.next.length < 6) { det.setMood("oops", 1800); toast.error("At least 6 characters, please."); return; }
    if (pw.next !== pw.confirm) { det.setMood("oops", 1800); toast.error("Those two don't match."); return; }
    setBusy(true);
    try {
      const data = await post("/api/auth/forgot/reset", { ticket, new_password: pw.next });
      if (!data.success) {
        det.setMood("oops", 2200);
        toast.error(data.message || "Couldn't save it.");
        if (data.expired) { setStep("who"); setCode(""); setTicket(null); }
        return;
      }
      onDone(data);
    } catch { toast.error("Couldn't reach the server."); }
    finally { setBusy(false); }
  }

  const dots = ["who", "code", "pass"].indexOf(step);
  return (
    <>
      <h1 style={{ fontSize: "2rem", marginBottom: 6 }}>Forgot it? 🔑</h1>
      <p className="muted" style={{ marginBottom: 14 }}>
        {step === "who" && "We'll email a 6-digit code to your account's address."}
        {step === "code" && <>We sent a code to <b>{email}</b>. It works for 10 minutes.</>}
        {step === "pass" && "Last step: pick a new password."}
      </p>
      <div className="lg-steps" aria-hidden="true">{[0, 1, 2].map((i) => <i key={i} className={i <= dots ? "on" : ""} />)}</div>

      {step === "who" && (
        <form onSubmit={sendCode}>
          <div className="field">
            <label htmlFor="fg-who">Username or email</label>
            <input id="fg-who" type="text" placeholder="your username" autoComplete="username"
              value={who} onChange={(e) => setWho(e.target.value)} autoFocus />
          </div>
          <button type="submit" className="press p-coral lg full" style={{ marginTop: 6 }} disabled={busy || !!wait}>
            {busy ? "Sending…" : wait ? `Send again in ${wait}s` : "📧 Email me a code"}
          </button>
        </form>
      )}

      {step === "code" && (
        <form onSubmit={checkCode}>
          <div className="field">
            <label htmlFor="fg-code">Code from your email</label>
            <div className="pf-coderow">
              <input id="fg-code" className="pf-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                placeholder="123456" value={code} autoFocus
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
              <button type="button" className="press p-white" onClick={() => sendCode()} disabled={busy || !!wait}>
                {wait ? `Resend in ${wait}s` : "Send again"}
              </button>
            </div>
          </div>
          <button type="submit" className="press p-coral lg full" style={{ marginTop: 6 }} disabled={busy || code.length !== 6}>
            {busy ? "Checking…" : "Next →"}
          </button>
          <button type="button" className="lg-linkbtn" onClick={() => { setStep("who"); setCode(""); }}>Wrong account? Change it</button>
        </form>
      )}

      {step === "pass" && (
        <form onSubmit={save}>
          <div className="field">
            <label htmlFor="fg-new">New password</label>
            <PasswordInput id="fg-new" placeholder="at least 6 characters" autoComplete="new-password"
              value={pw.next} onChange={(e) => setPw((p) => ({ ...p, next: e.target.value }))} {...det.secretProps} />
          </div>
          <div className="field">
            <label htmlFor="fg-confirm">New password again</label>
            <PasswordInput id="fg-confirm" placeholder="the same again" autoComplete="new-password"
              value={pw.confirm} onChange={(e) => setPw((p) => ({ ...p, confirm: e.target.value }))} {...det.secretProps} />
          </div>
          <button type="submit" className="press p-coral lg full" style={{ marginTop: 6 }} disabled={busy}>
            {busy ? "Saving…" : "💾 Save and log in"}
          </button>
        </form>
      )}

      <div className="row" style={{ justifyContent: "center", marginTop: 18 }}>
        <button type="button" className="press p-white sm" onClick={onBack}>← Back to log in</button>
      </div>
    </>
  );
}

const AVATARS = ["🎮", "🦊", "🐸", "🐙", "🐱", "🐲", "🐼", "🐾", "🀄", "🃏", "🎯", "🌟"];
const NAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;

export default function Login() {
  const [step, setStep] = useState("who");            // who | pass | new
  const [who, setWho] = useState("");                 // what they typed at the door
  const [known, setKnown] = useState(null);           // { username, avatar } when found by username
  const [password, setPassword] = useState("");
  const [fresh, setFresh] = useState({ username: "", email: "", avatar: "🎮" });
  const [loading, setLoading] = useState(false);
  const [forgot, setForgot] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const det = useDetective(step === "new");
  const oops = (text, ms = 2000) => { det.stopPeeking(); det.setMood("oops", ms); toast.error(text); };
  const inside = (data, hello) => {
    det.stopPeeking();
    det.setMood("cheer");
    login(data.user, data.token);
    toast.success(hello);
    navigate("/lobby");
  };
  const back = () => { det.stopPeeking(); setStep("who"); setPassword(""); setKnown(null); };

  // the door: who are you? — the server says whether that's an account
  async function next(e) {
    e.preventDefault();
    const name = who.trim();
    if (!name) { oops("Type your username first"); return; }
    setLoading(true);
    try {
      const res = await api.post("/api/auth/check", { who: name });
      const data = await res.json();
      if (!data.success) { oops(data.message || "Couldn't check that name."); return; }
      if (data.exists) {
        setKnown(data.username ? { username: data.username, avatar: data.avatar } : null);
        setPassword("");
        setStep("pass");
      } else {
        const isMail = name.includes("@");
        setFresh((f) => ({ ...f, username: isMail ? "" : name, email: isMail ? name : f.email }));
        setPassword("");
        setStep("new");
      }
    } catch { oops("Couldn't reach PlayRoom. Check your internet and try again.", 2400); }
    finally { setLoading(false); }
  }

  async function logIn(e) {
    e.preventDefault();
    if (!password) { oops("Password, please"); return; }
    setLoading(true);
    try {
      const res = await api.post("/api/auth/login", { username: who.trim(), password });
      const data = await res.json();
      if (!data.success) {
        oops(res.status === 401 ? "That password isn't right. Try again, or tap “Forgot password?”" : (data.message || "Couldn't log in."), 2400);
        return;
      }
      inside(data, `Welcome back, ${data.user.username}!`);
    } catch { oops("Couldn't reach PlayRoom. Check your internet and try again.", 2400); }
    finally { setLoading(false); }
  }

  async function create(e) {
    e.preventDefault();
    const username = fresh.username.trim();
    if (!NAME_RE.test(username)) { oops("A username is 3 to 32 letters or numbers (no spaces)."); return; }
    if (!fresh.email.trim()) { oops("Your email, please — it's how you get back in if you forget your password."); return; }
    if (password.length < 6) { oops("A password of at least 6 characters, please."); return; }
    setLoading(true);
    try {
      const res = await api.post("/api/auth/register", { username, email: fresh.email.trim(), password, avatar: fresh.avatar });
      const data = await res.json();
      if (!data.success) {
        oops(res.status === 409 ? "That username or email already has an account. Go back and log in with it." : (data.message || "Couldn't make the account."), 2600);
        return;
      }
      inside(data, `Welcome aboard, ${data.user.username}!`);
    } catch { oops("Couldn't reach PlayRoom. Check your internet and try again.", 2400); }
    finally { setLoading(false); }
  }

  return (
    <div className="wrap">
      <div className="authwrap">
        <div className="authart">
          <Detective mood={det.mood} size={300} />
          <div className="bubble" style={{ marginTop: 22, maxWidth: 340, textAlign: "left" }}>
            {det.line}
          </div>
        </div>

        <div className="pop" style={{ padding: 30 }}>
          {forgot ? (
            <Forgot startWho={who} det={det} toast={toast}
              onBack={() => { det.stopPeeking(); setForgot(false); }}
              onDone={(data) => inside(data, `Password changed — welcome back, ${data.user.username}!`)} />
          ) : step === "who" ? (
            <>
              <h1 style={{ fontSize: "2rem", marginBottom: 6 }}>Hello! 👋</h1>
              <p className="muted" style={{ marginBottom: 22 }}>
                Type your username. <b>New here?</b> Type the name you'd like — we'll set you up.
              </p>
              <form onSubmit={next}>
                <div className="field">
                  <label htmlFor="lg-user">Your username</label>
                  <input id="lg-user" type="text" placeholder="for example: alex_07" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                    value={who} onChange={(e) => setWho(e.target.value)} autoFocus {...det.nameProps} />
                  <small className="muted" style={{ display: "block", marginTop: 6, fontSize: ".8rem" }}>Have an account already? Your email works here too.</small>
                </div>
                <button type="submit" className="press p-coral lg full" style={{ marginTop: 6 }} disabled={loading}>
                  {loading ? "Looking you up…" : "Next →"}
                </button>
              </form>
            </>
          ) : step === "pass" ? (
            <>
              <div className="lg-hello">
                {known && <span className="lg-face" aria-hidden="true">{known.avatar || "🎮"}</span>}
                <span>
                  <small>Welcome back</small>
                  <b>{known ? known.username : who.trim()}</b>
                </span>
              </div>
              <p className="muted" style={{ marginBottom: 18 }}>You have an account. Type your password to come in.</p>
              <form onSubmit={logIn}>
                {/* (kept for password managers: the name this password belongs to) */}
                <input type="text" name="username" autoComplete="username" value={who.trim()} readOnly hidden />
                <div className="field">
                  <label htmlFor="lg-pass">Password</label>
                  <PasswordInput id="lg-pass" placeholder="••••••••" autoComplete="current-password" autoFocus
                    value={password} onChange={(e) => setPassword(e.target.value)} {...det.secretProps} />
                  <button type="button" className="lg-forgot" onClick={() => { det.stopPeeking(); setForgot(true); }}>
                    Forgot password?
                  </button>
                </div>
                <button type="submit" className="press p-coral lg full" style={{ marginTop: 6 }} disabled={loading}>
                  {loading ? "Checking your papers…" : "🚪 Let me in"}
                </button>
              </form>
              <button type="button" className="lg-linkbtn" onClick={back}>Not you? Use another name</button>
            </>
          ) : (
            <>
              <h1 style={{ fontSize: "2rem", marginBottom: 6 }}>Nice to meet you! 🎉</h1>
              <p className="muted" style={{ marginBottom: 10 }}>
                There's no account called <b>{who.trim()}</b> yet, so let's make yours. It takes about twenty seconds.
              </p>
              <div className="lg-note">
                Already have an account? The name may be spelled differently.
                <button type="button" onClick={back}>← Go back and try again</button>
              </div>
              <form onSubmit={create}>
                <div className="field">
                  <label htmlFor="rg-user">Your username</label>
                  <input id="rg-user" type="text" placeholder="pick something fun" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                    maxLength={32} value={fresh.username} autoFocus={!fresh.username}
                    onChange={(e) => setFresh((f) => ({ ...f, username: e.target.value }))} {...det.nameProps} />
                </div>
                <div className="field">
                  <label>Pick your badge</label>
                  <div className="avpick">
                    {AVATARS.map((av) => (
                      <button type="button" key={av} aria-pressed={fresh.avatar === av}
                        onClick={() => { setFresh((f) => ({ ...f, avatar: av })); det.setMood("watch", 1200); }}>
                        {av}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="rg-mail">Email</label>
                  <input id="rg-mail" type="email" placeholder="your@email.com" autoComplete="email"
                    value={fresh.email} onChange={(e) => setFresh((f) => ({ ...f, email: e.target.value }))} {...det.nameProps} />
                  <small className="muted" style={{ display: "block", marginTop: 6, fontSize: ".8rem" }}>Only used to get you back in if you forget your password.</small>
                </div>
                <div className="field">
                  <label htmlFor="rg-pass">Choose a password</label>
                  <PasswordInput id="rg-pass" placeholder="at least 6 characters" autoComplete="new-password"
                    value={password} onChange={(e) => setPassword(e.target.value)} {...det.secretProps} />
                </div>
                <button type="submit" className="press p-mint lg full" style={{ marginTop: 6 }} disabled={loading}>
                  {loading ? "Filing your paperwork…" : "🎉 Create my account"}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
