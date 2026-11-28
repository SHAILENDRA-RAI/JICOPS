import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, KeyRound, Lock, Mail, Phone, RefreshCw, ShieldCheck } from "lucide-react";
import { Link, Navigate } from "react-router";
import { useAuth } from "../contexts/AuthContext";
import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";
import { supabase } from "../lib/supabase/client";
import { authErrorMessage, isValidEmail, isValidIndianPhone } from "../lib/validation";

type Method = "phone" | "email";
type EmailMode = "signin" | "signup";

const redirectUrl = () =>
  Capacitor.isNativePlatform()
    ? "jicops://auth/callback"
    : `${window.location.origin}/app/hq`;

export function Auth() {
  const { session } = useAuth();
  const [method, setMethod] = useState<Method>("phone");
  const [emailMode, setEmailMode] = useState<EmailMode>("signin");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"contact" | "otp">("contact");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const recoveryMode = new URLSearchParams(window.location.search).get("mode") === "recovery";

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  if (session && !recoveryMode) return <Navigate to="/app/hq" replace />;

  async function signInWithGoogle() {
    setBusy(true);
    setError(null);
    setNotice(null);
    const native = Capacitor.isNativePlatform();

    try {
      const { data, error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: redirectUrl(),
          skipBrowserRedirect: native,
        },
      });
      if (oauthError) throw oauthError;
      if (native && data.url) {
        await Browser.open({ url: data.url });
        setBusy(false);
      }
    } catch (reason) {
      setError(authErrorMessage(reason instanceof Error ? reason.message : "Google sign-in could not be started."));
      setBusy(false);
    }
  }

  async function sendPhoneOtp() {
    setError(null);
    setNotice(null);
    if (!isValidIndianPhone(phone)) {
      setError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    setBusy(true);
    try {
      const { error: otpError } = await supabase.auth.signInWithOtp({
        phone: `+91${phone}`,
        options: { shouldCreateUser: true },
      });
      if (otpError) throw otpError;
      setStep("otp");
      setCooldown(60);
      setNotice("A six-digit verification code has been sent to your phone.");
    } catch (reason) {
      setError(authErrorMessage(reason instanceof Error ? reason.message : "Could not send the SMS verification code."));
    } finally {
      setBusy(false);
    }
  }

  async function verifyPhoneOtp() {
    if (!/^\d{6}$/.test(otp)) {
      setError("Enter the complete six-digit OTP.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { error: verifyError } = await supabase.auth.verifyOtp({
        phone: `+91${phone}`,
        token: otp,
        type: "sms",
      });
      if (verifyError) throw verifyError;
    } catch (reason) {
      setError(authErrorMessage(reason instanceof Error ? reason.message : "Phone verification failed."));
    } finally {
      setBusy(false);
    }
  }

  async function submitEmail() {
    setError(null);
    setNotice(null);
    if (!isValidEmail(email)) {
      setError("Enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setError("Use a password with at least 8 characters.");
      return;
    }

    setBusy(true);
    try {
      if (emailMode === "signup") {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim().toLowerCase(),
          password,
          options: { emailRedirectTo: redirectUrl() },
        });
        if (signUpError) throw signUpError;
        if (data.session) {
          setNotice("Account created. Opening your JICOPS registration...");
        } else {
          setNotice("Verification email sent. Open the confirmation link once to verify your email. You can then sign in with your email and password.");
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });
        if (signInError) throw signInError;
      }
    } catch (reason) {
      setError(authErrorMessage(reason instanceof Error ? reason.message : "Email authentication failed."));
    } finally {
      setBusy(false);
    }
  }

  async function sendPasswordReset() {
    setError(null);
    setNotice(null);
    if (!isValidEmail(email)) {
      setError("Enter your account email address first.");
      return;
    }
    setBusy(true);
    try {
      const target = Capacitor.isNativePlatform()
        ? "jicops://auth/callback"
        : `${window.location.origin}/login?mode=recovery`;
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo: target });
      if (resetError) throw resetError;
      setNotice("Password reset email sent. Open the link and choose a new password. This is also how an existing email-link account can set its password for future logins.");
    } catch (reason) {
      setError(authErrorMessage(reason instanceof Error ? reason.message : "Password reset could not be started."));
    } finally {
      setBusy(false);
    }
  }

  async function saveRecoveredPassword() {
    if (newPassword.length < 8) {
      setError("Your new password must contain at least 8 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) throw updateError;
      window.location.replace("/app/hq");
    } catch (reason) {
      setError(authErrorMessage(reason instanceof Error ? reason.message : "Password could not be updated."));
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-orb" />
      <div className="auth-web" />
      <header>
        <Link to="/"><ArrowLeft /> Back</Link>
        <img src="/brand/jicops-official.png" alt="JICOPS" />
      </header>

      <section className="auth-card">
        <div className="auth-copy">
          <span><ShieldCheck /> Open registration · Admin approval required</span>
          <h1>your crew.<br /><em>your mission.</em></h1>
          <p>Register using Google, phone or email. Complete your identity now or later. Mission Control approves access to the private JICOPS crew.</p>
          <div><Lock /> Secure sessions · Private group · Member-controlled location</div>
        </div>

        <div className="auth-form">
          <div className="auth-step">JICOPS / SECURE ACCESS</div>

          {recoveryMode ? (
            <>
              <h2>Set a new password</h2>
              <p>Choose a password for your JICOPS email account.</p>
              {!session && <div className="auth-error">Open the password-reset link from your email on this device to continue.</div>}
              <label className="phone-field">
                <span>New password</span>
                <div><Lock /><input type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} placeholder="At least 8 characters" /></div>
              </label>
              {error && <div className="auth-error">{error}</div>}
              {notice && <div className="auth-notice">{notice}</div>}
              <button className="auth-submit" onClick={() => void saveRecoveredPassword()} disabled={busy || !session}>
                {busy ? <RefreshCw className="spin" /> : <Check />} Save password <ArrowRight />
              </button>
            </>
          ) : step === "otp" ? (
            <>
              <button className="otp-back" onClick={() => { setStep("contact"); setOtp(""); setError(null); setNotice(null); }}><ArrowLeft /> Change number</button>
              <h2>Verify your phone</h2>
              <p>Enter the six-digit code sent to +91 {phone.slice(0, 5)} {phone.slice(5)}.</p>
              <label className="otp-field"><span>One-time password</span><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, ""))} placeholder="000000" /></label>
              {error && <div className="auth-error">{error}</div>}
              {notice && <div className="auth-notice">{notice}</div>}
              <button className="auth-submit" onClick={() => void verifyPhoneOtp()} disabled={busy}>
                {busy ? <RefreshCw className="spin" /> : <Check />} Verify phone <ArrowRight />
              </button>
              <button className="resend-button" onClick={() => void sendPhoneOtp()} disabled={busy || cooldown > 0}>
                {cooldown > 0 ? `Request another code in ${cooldown}s` : "Resend OTP"}
              </button>
            </>
          ) : (
            <>
              <h2>Enter JICOPS</h2>
              <p>Choose your preferred secure sign-in method.</p>

              <button type="button" onClick={() => void signInWithGoogle()} disabled={busy} className="google-login-button">
                <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11c-.5 2.5-2 4.6-4.2 6l6.8 5.3c4-3.7 6-9.1 6-15Z" />
                  <path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.8-5.3c-1.9 1.3-4.2 2-6.7 2-5.2 0-9.6-3.5-11.2-8.2l-7 5.4C9.2 39.9 16.1 44 24 44Z" />
                  <path fill="#FBBC05" d="M12.8 27.6a12 12 0 0 1 0-7.2l-7-5.4a20 20 0 0 0 0 18Z" />
                  <path fill="#EA4335" d="M24 12.2c3 0 5.7 1 7.8 3l5.8-5.8C34.1 6 29.5 4 24 4 16.1 4 9.2 8.1 5.8 15l7 5.4c1.6-4.7 6-8.2 11.2-8.2Z" />
                </svg>
                {busy ? "Connecting..." : "Continue with Google"}
              </button>

              <div className="auth-divider">OR CONTINUE WITH</div>
              <div className="auth-tabs">
                <button className={method === "phone" ? "active" : ""} onClick={() => { setMethod("phone"); setError(null); setNotice(null); }}><Phone /> Phone OTP</button>
                <button className={method === "email" ? "active" : ""} onClick={() => { setMethod("email"); setError(null); setNotice(null); }}><Mail /> Email</button>
              </div>

              {method === "phone" ? (
                <>
                  <label className="phone-field"><span>Indian mobile number</span><div><b>IN +91</b><input inputMode="numeric" autoComplete="tel-national" maxLength={10} value={phone} onChange={(event) => setPhone(event.target.value.replace(/\D/g, ""))} placeholder="98765 43210" /></div></label>
                  {error && <div className="auth-error">{error}</div>}
                  {notice && <div className="auth-notice">{notice}</div>}
                  <button className="auth-submit" onClick={() => void sendPhoneOtp()} disabled={busy || cooldown > 0}>
                    {busy ? <RefreshCw className="spin" /> : <KeyRound />} {cooldown > 0 ? `Resend in ${cooldown}s` : "Send OTP"} <ArrowRight />
                  </button>
                </>
              ) : (
                <>
                  <div className="auth-tabs email-mode-tabs">
                    <button className={emailMode === "signin" ? "active" : ""} onClick={() => { setEmailMode("signin"); setError(null); setNotice(null); }}>Sign in</button>
                    <button className={emailMode === "signup" ? "active" : ""} onClick={() => { setEmailMode("signup"); setError(null); setNotice(null); }}>Create account</button>
                  </div>
                  <label className="phone-field"><span>Email address</span><div><Mail /><input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="hero@example.com" /></div></label>
                  <label className="phone-field password-field"><span>Password</span><div><Lock /><input type="password" autoComplete={emailMode === "signup" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" /></div></label>
                  {error && <div className="auth-error">{error}</div>}
                  {notice && <div className="auth-notice">{notice}</div>}
                  <button className="auth-submit" onClick={() => void submitEmail()} disabled={busy}>
                    {busy ? <RefreshCw className="spin" /> : <KeyRound />} {emailMode === "signup" ? "Create account & verify email" : "Sign in with email"} <ArrowRight />
                  </button>
                  {emailMode === "signin" && <button className="resend-button" onClick={() => void sendPasswordReset()} disabled={busy}>Forgot password / set password</button>}
                </>
              )}
            </>
          )}

          <small>By continuing, you agree to JICOPS group rules. Location sharing remains optional and under your control.</small>
        </div>
      </section>
    </main>
  );
}
