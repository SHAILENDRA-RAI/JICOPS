import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Link, Navigate } from "react-router";
import { useAuth } from "../contexts/AuthContext";
import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";
import { supabase } from "../lib/supabase/client";
import { authErrorMessage, isValidEmail } from "../lib/validation";

type EmailMode = "signin" | "signup";

const redirectUrl = () =>
  Capacitor.isNativePlatform()
    ? "jicops://auth/callback"
    : `${window.location.origin}/app/hq`;

export function Auth() {
  const { session } = useAuth();

  const [emailMode, setEmailMode] = useState<EmailMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const recoveryMode =
    new URLSearchParams(window.location.search).get("mode") === "recovery";

  if (session && !recoveryMode) {
    return <Navigate to="/app/hq" replace />;
  }

  async function signInWithGoogle() {
    setBusy(true);
    setError(null);
    setNotice(null);

    const native = Capacitor.isNativePlatform();

    try {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: redirectUrl(),
          skipBrowserRedirect: native,
        },
      });

      if (error) throw error;

      if (native && data.url) {
        await Browser.open({ url: data.url });
      }
    } catch (reason) {
      setError(
        authErrorMessage(
          reason instanceof Error ? reason.message : "Google sign-in failed."
        )
      );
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
        const { data, error } = await supabase.auth.signUp({
          email: email.trim().toLowerCase(),
          password,
          options: { emailRedirectTo: redirectUrl() },
        });

        if (error) throw error;

        if (data.session) {
          setNotice("Account created. Opening JICOPS registration...");
        } else {
          setNotice(
            "Verification email sent. Confirm your email once, then sign in using your email and password."
          );
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });

        if (error) throw error;
      }
    } catch (reason) {
      setError(
        authErrorMessage(
          reason instanceof Error ? reason.message : "Authentication failed."
        )
      );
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

      const { error } = await supabase.auth.resetPasswordForEmail(
        email.trim().toLowerCase(),
        { redirectTo: target }
      );

      if (error) throw error;

      setNotice("Password reset email sent. Open the link to choose a new password.");
    } catch (reason) {
      setError(
        authErrorMessage(
          reason instanceof Error ? reason.message : "Password reset failed."
        )
      );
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
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (error) throw error;

      window.location.replace("/app/hq");
    } catch (reason) {
      setError(
        authErrorMessage(
          reason instanceof Error ? reason.message : "Password update failed."
        )
      );
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-orb" />
      <div className="auth-web" />

      <header>
        <Link to="/">
          <ArrowLeft /> Back
        </Link>
        <img src="/brand/jicops-official.png" alt="JICOPS" />
      </header>

      <section className="auth-card">
        <div className="auth-copy">
          <span>
            <ShieldCheck /> Open registration · Admin approval required
          </span>

          <h1>
            your crew.
            <br />
            <em>your mission.</em>
          </h1>

          <p>
            Register using Google or email. Complete your identity now or
            later. Mission Control approves access to the private JICOPS crew.
          </p>

          <div>
            <Lock /> Secure sessions · Private group · Member-controlled location
          </div>
        </div>

        <div className="auth-form">
          <div className="auth-step">JICOPS / SECURE ACCESS</div>

          {recoveryMode ? (
            <>
              <h2>Set a new password</h2>
              <p>Choose a password for your JICOPS email account.</p>

              {!session && (
                <div className="auth-error">
                  Open the password-reset link from your email on this device.
                </div>
              )}

              <label className="phone-field">
                <span>New password</span>
                <div>
                  <Lock />
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 characters"
                  />
                </div>
              </label>

              {error && <div className="auth-error">{error}</div>}
              {notice && <div className="auth-notice">{notice}</div>}

              <button
                className="auth-submit"
                onClick={() => void saveRecoveredPassword()}
                disabled={busy || !session}
              >
                {busy ? <RefreshCw className="spin" /> : <Check />}
                Save password <ArrowRight />
              </button>
            </>
          ) : (
            <>
              <h2>Enter JICOPS</h2>
              <p>Choose your preferred secure sign-in method.</p>

              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                disabled={busy}
                className="google-login-button"
              >
                <svg width="20" height="20" viewBox="0 0 48 48">
                  <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11c-.5 2.5-2 4.6-4.2 6l6.8 5.3c4-3.7 6-9.1 6-15Z" />
                  <path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.8-5.3c-1.9 1.3-4.2 2-6.7 2-5.2 0-9.6-3.5-11.2-8.2l-7 5.4C9.2 39.9 16.1 44 24 44Z" />
                  <path fill="#FBBC05" d="M12.8 27.6a12 12 0 0 1 0-7.2l-7-5.4a20 20 0 0 0 0 18Z" />
                  <path fill="#EA4335" d="M24 12.2c3 0 5.7 1 7.8 3l5.8-5.8C34.1 6 29.5 4 24 4 16.1 4 9.2 8.1 5.8 15l7 5.4c1.6-4.7 6-8.2 11.2-8.2Z" />
                </svg>
                {busy ? "Connecting..." : "Continue with Google"}
              </button>

              <div className="auth-divider">OR CONTINUE WITH EMAIL</div>

              <div className="auth-tabs email-mode-tabs">
                <button
                  className={emailMode === "signin" ? "active" : ""}
                  onClick={() => {
                    setEmailMode("signin");
                    setError(null);
                    setNotice(null);
                  }}
                >
                  Sign in
                </button>

                <button
                  className={emailMode === "signup" ? "active" : ""}
                  onClick={() => {
                    setEmailMode("signup");
                    setError(null);
                    setNotice(null);
                  }}
                >
                  Create account
                </button>
              </div>

              <label className="phone-field">
                <span>Email address</span>
                <div>
                  <Mail />
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="hero@example.com"
                  />
                </div>
              </label>

              <label className="phone-field password-field">
                <span>Password</span>
                <div>
                  <Lock />
                  <input
                    type="password"
                    autoComplete={
                      emailMode === "signup" ? "new-password" : "current-password"
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 8 characters"
                  />
                </div>
              </label>

              {error && <div className="auth-error">{error}</div>}
              {notice && <div className="auth-notice">{notice}</div>}

              <button
                className="auth-submit"
                onClick={() => void submitEmail()}
                disabled={busy}
              >
                {busy ? <RefreshCw className="spin" /> : <KeyRound />}
                {emailMode === "signup"
                  ? "Create account & verify email"
                  : "Sign in with email"}
                <ArrowRight />
              </button>

              {emailMode === "signin" && (
                <button
                  className="resend-button"
                  onClick={() => void sendPasswordReset()}
                  disabled={busy}
                >
                  Forgot password / set password
                </button>
              )}
            </>
          )}

          <small>
            By continuing, you agree to JICOPS group rules. Location sharing
            remains optional and under your control.
          </small>
        </div>
      </section>
    </main>
  );
}
