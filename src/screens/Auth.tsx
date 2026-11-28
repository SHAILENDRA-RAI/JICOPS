import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, KeyRound, Lock, Mail, Phone, RefreshCw, ShieldCheck } from "lucide-react";
import { Link, Navigate } from "react-router";
import { useAuth } from "../contexts/AuthContext";
import { redeemInvitation } from "../lib/supabase/api";
import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";
import { supabase } from "../lib/supabase/client";
import { authErrorMessage, isValidEmail, isValidIndianPhone } from "../lib/validation";

type Method = "phone" | "email";

export function Auth() {
  const { session, membership } = useAuth();
  const [method, setMethod] = useState<Method>("phone");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"contact" | "otp">("contact");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  if (session && membership?.status === "active") return <Navigate to="/app/hq" replace />;

  async function signInWithGoogle() {
  setBusy(true);
  setError(null);

  const isNative = Capacitor.isNativePlatform();

  try {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: isNative
          ? "jicops://auth/callback"
          : `${window.location.origin}/app/hq`,
        skipBrowserRedirect: isNative,
      },
    });

    if (error) throw error;

    if (isNative && data.url) {
      await Browser.open({ url: data.url });
    }
  } catch (reason) {
    setError(
      authErrorMessage(
        reason instanceof Error
          ? reason.message
          : "Google sign-in could not be started."
      )
    );
    setBusy(false);
  }
}

  async function sendOtp() {
    setError(null);
    if (method === "phone" && !isValidIndianPhone(phone)) {
      setError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    if (method === "email" && !isValidEmail(email)) {
      setError("Enter a valid email address.");
      return;
    }
    setBusy(true);
    const result = method === "phone"
      ? await supabase.auth.signInWithOtp({ phone: `+91${phone}`, options: { shouldCreateUser: true } })
      : await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: Capacitor.isNativePlatform()
  ? "jicops://auth/callback"
  : `${window.location.origin}/app/hq` } });
    setBusy(false);
    if (result.error) { setError(authErrorMessage(result.error.message)); return; }
    if (method === "phone") setStep("otp");
    else setError("Check your email for the secure sign-in link.");
    setCooldown(60);
  }

  async function verifyOtp() {
    if (!/^\d{6}$/.test(otp)) { setError("Enter the complete six-digit OTP."); return; }
    setBusy(true); setError(null);
    const { error: verifyError } = await supabase.auth.verifyOtp({ phone: `+91${phone}`, token: otp, type: "sms" });
    setBusy(false);
    if (verifyError) setError(authErrorMessage(verifyError.message));
  }

  return <main className="auth-page">
    <div className="auth-orb" /><div className="auth-web" />
    <header><Link to="/"><ArrowLeft /> Back</Link><img src="/brand/jicops-official.png" alt="JICOPS" /></header>
    <section className="auth-card">
      <div className="auth-copy"><span><ShieldCheck /> Invitation-only access</span><h1>welcome to<br /><em>the crew.</em></h1><p>Secure access to your mission, your people and every signal across the neighbourhood.</p><div><Lock /> Password-free · Private · Encrypted</div></div>
      <div className="auth-form">
        <div className="auth-step">01 / {step === "otp" ? "02" : "01"}</div>
        {step === "contact" ? <>
          <h2>Enter Mission Control</h2><p>Phone is the primary way to access JICOPS.</p>
          <button
  type="button"
  onClick={() => void signInWithGoogle()}
  disabled={busy}
  style={{
    width: "100%",
    height: 52,
    marginTop: 22,
    marginBottom: 18,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    borderRadius: 100,
    background: "#ffffff",
    color: "#202124",
    border: "1px solid #dadce0",
    fontSize: 13,
    fontWeight: 600,
    cursor: "pointer",
  }}
>
  <svg width="20" height="20" viewBox="0 0 48 48">
    <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11c-.5 2.5-2 4.6-4.2 6l6.8 5.3c4-3.7 6-9.1 6-15Z"/>
    <path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.8-5.3c-1.9 1.3-4.2 2-6.7 2-5.2 0-9.6-3.5-11.2-8.2l-7 5.4C9.2 39.9 16.1 44 24 44Z"/>
    <path fill="#FBBC05" d="M12.8 27.6a12 12 0 0 1 0-7.2l-7-5.4a20 20 0 0 0 0 18Z"/>
    <path fill="#EA4335" d="M24 12.2c3 0 5.7 1 7.8 3l5.8-5.8C34.1 6 29.5 4 24 4 16.1 4 9.2 8.1 5.8 15l7 5.4c1.6-4.7 6-8.2 11.2-8.2Z"/>
  </svg>
  Continue with Google
</button>

<div style={{
  textAlign: "center",
  color: "var(--muted)",
  fontSize: 8,
  letterSpacing: ".12em",
  marginBottom: 18
}}>
  OR CONTINUE WITH PHONE / EMAIL
</div>
          <div className="auth-tabs"><button className={method === "phone" ? "active" : ""} onClick={() => { setMethod("phone"); setError(null); }}><Phone /> Phone</button><button className={method === "email" ? "active" : ""} onClick={() => { setMethod("email"); setError(null); }}><Mail /> Email</button></div>
          {method === "phone" ? <label className="phone-field"><span>Mobile number</span><div><b>IN +91</b><input inputMode="numeric" autoComplete="tel-national" maxLength={10} value={phone} onChange={(event) => setPhone(event.target.value.replace(/\D/g, ""))} placeholder="98765 43210" /></div></label>
            : <label className="phone-field"><span>Email address</span><div><Mail /><input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="hero@example.com" /></div></label>}
          {error && <div className="auth-error">{error}</div>}
          <button className="auth-submit" onClick={sendOtp} disabled={busy || cooldown > 0}>{busy ? <RefreshCw className="spin" /> : <KeyRound />}{cooldown ? `Resend in ${cooldown}s` : method === "phone" ? "Send OTP" : "Email secure link"}<ArrowRight /></button>
        </> : <>
          <button className="otp-back" onClick={() => { setStep("contact"); setOtp(""); setError(null); }}><ArrowLeft /> Change number</button>
          <h2>Verify your signal</h2><p>Enter the six-digit code sent to +91 {phone.slice(0, 5)} {phone.slice(5)}.</p>
          <label className="otp-field"><span>One-time password</span><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, ""))} placeholder="000000" /></label>
          {error && <div className="auth-error">{error}</div>}
          <button className="auth-submit" onClick={verifyOtp} disabled={busy}>{busy ? <RefreshCw className="spin" /> : <Check />}Verify & enter the HQ<ArrowRight /></button>
          <button className="resend-button" onClick={sendOtp} disabled={cooldown > 0}>{cooldown ? `Request another code in ${cooldown}s` : "Resend OTP"}</button>
        </>}
        <small>By continuing, you agree to share only the information you explicitly enable.</small>
      </div>
    </section>
  </main>;
}

export function AccessGate() {
  const { membership, refreshMembership, signOut, error: membershipError } = useAuth();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function redeem() {
    if (code.trim().length < 6) { setError("Enter the invitation code from Mission Control."); return; }
    setBusy(true); setError(null);
    try { await redeemInvitation(code); await refreshMembership(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Invitation could not be verified."); }
    finally { setBusy(false); }
  }
  const suspended = membership?.status === "suspended";
  return <main className="access-page"><img src="/brand/jicops-official.png" alt="JICOPS" /><section><ShieldCheck /><div className="eyebrow">Private group access</div><h1>{suspended ? "access suspended." : membership?.status === "pending" ? "approval pending." : "enter the circle."}</h1><p>{suspended ? "Your group access has been suspended. Contact Mission Control." : membership?.status === "pending" ? "Your invitation was accepted. An admin must approve your membership before HQ opens." : "Authentication confirms who you are. An invitation confirms where you belong."}</p>
    {!membership && <><label><span>Invitation code</span><input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="JIC-OPS-XXXX" /></label>{(error || membershipError) && <div className="auth-error">{error || membershipError}</div>}<button onClick={redeem} disabled={busy}>{busy ? <RefreshCw className="spin" /> : <KeyRound />} Verify invitation <ArrowRight /></button></>}
    {membership?.status === "pending" && <button onClick={() => void refreshMembership()}><RefreshCw /> Check approval status</button>}
    <button className="gate-signout" onClick={() => void signOut()}>Sign out</button>
  </section></main>;
}
