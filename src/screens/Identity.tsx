import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { Navigate } from "react-router";
import { CheckCircle2, Clock3, LogOut, RefreshCw, ShieldCheck, UserRound } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import {
  ensureJicopsRegistration,
  getRegistrationProfile,
  saveOnboardingProfile,
  skipRegistrationProfile,
  type ProfileFields,
  type RegistrationProfile,
} from "../lib/supabase/registration";

const fieldStyle: CSSProperties = {
  width: "100%", height: 46, padding: "0 13px", border: "1px solid #34343c",
  borderRadius: 10, background: "#0b0b0f", color: "#fff", outline: "none", textTransform: "none",
  letterSpacing: "normal", fontSize: 13,
};
const labelStyle: CSSProperties = {
  display: "flex", flexDirection: "column", gap: 7, marginTop: 16,
  color: "#a6a6b0", textAlign: "left", fontSize: 9, textTransform: "uppercase", letterSpacing: ".1em",
};

const emptyFields: ProfileFields = {
  full_name: "",
  phone: "",
  college: "",
  department: "",
  bio: "",
  instagram_url: "",
  linkedin_url: "",
  github_url: "",
  portfolio_url: "",
};

function fieldsFromProfile(profile: RegistrationProfile | null, userName?: unknown): ProfileFields {
  return {
    full_name: profile?.full_name || String(userName || ""),
    phone: profile?.phone || "",
    college: profile?.college || "",
    department: profile?.department || "",
    bio: profile?.bio || "",
    instagram_url: profile?.instagram_url || "",
    linkedin_url: profile?.linkedin_url || "",
    github_url: profile?.github_url || "",
    portfolio_url: profile?.portfolio_url || "",
  };
}

export function Registration() {
  const { user, membership, loading: authLoading, refreshMembership, signOut } = useAuth();
  const [profile, setProfile] = useState<RegistrationProfile | null>(null);
  const [fields, setFields] = useState<ProfileFields>(emptyFields);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function loadProfile() {
    if (!user) return;
    const result = await getRegistrationProfile(user.id);
    setProfile(result);
    setFields(fieldsFromProfile(result, user.user_metadata?.full_name || user.user_metadata?.name));
  }

  useEffect(() => {
    let active = true;

    async function initialise() {
      if (!user) return;
      setLoading(true);
      setError(null);
      try {
        if (!membership) await ensureJicopsRegistration();
        const result = await getRegistrationProfile(user.id);
        if (!active) return;
        setProfile(result);
        setFields(fieldsFromProfile(result, user.user_metadata?.full_name || user.user_metadata?.name));
        if (!membership) await refreshMembership();
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "JICOPS registration could not be started.");
      } finally {
        if (active) setLoading(false);
      }
    }

    void initialise();
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    if (!user || membership?.status !== "pending") return;
    const timer = window.setInterval(() => void refreshMembership(), 15000);
    return () => window.clearInterval(timer);
  }, [user?.id, membership?.status, refreshMembership]);

  if (membership?.status === "active") return <Navigate to="/app/hq" replace />;

  async function completeProfile(event: FormEvent) {
    event.preventDefault();
    if (!user) return;
    setBusy(true); setError(null); setInfo(null);
    try {
      await saveOnboardingProfile(user.id, fields);
      await loadProfile();
      setInfo("Profile saved. Your registration is now waiting for Mission Control approval.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Profile could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function skipProfile() {
    if (!user) return;
    setBusy(true); setError(null); setInfo(null);
    try {
      await skipRegistrationProfile(user.id);
      await loadProfile();
      setInfo("Profile setup skipped. You can complete it later from My Identity after approval.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not skip profile setup.");
    } finally {
      setBusy(false);
    }
  }

  async function checkApproval() {
    setBusy(true); setError(null);
    try { await refreshMembership(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not refresh approval status."); }
    finally { setBusy(false); }
  }

  if (authLoading || loading) {
    return <main className="access-page"><img src="/brand/jicops-official.png" alt="JICOPS" /><span>Preparing your registration…</span></main>;
  }

  if (membership?.status === "suspended" || membership?.status === "removed") {
    return <main className="access-page"><img src="/brand/jicops-official.png" alt="JICOPS" /><section>
      <ShieldCheck /><div className="eyebrow">Registration status</div><h1>access unavailable.</h1>
      <p>{membership.status === "suspended" ? "Your JICOPS membership is suspended. Contact a group administrator." : "Your JICOPS membership has been removed. Contact a group administrator if you believe this is incorrect."}</p>
      <button className="gate-signout" onClick={() => void signOut()}><LogOut /> Sign out</button>
    </section></main>;
  }

  const onboardingFinished = Boolean(profile?.onboarding_completed_at || profile?.onboarding_skipped_at);

  return (
    <main className="access-page registration-page">
      <img src="/brand/jicops-official.png" alt="JICOPS" />
      <section style={{ width: "min(560px,100%)", textAlign: "left" }}>
        {!onboardingFinished ? (
          <>
            <UserRound size={28} />
            <div className="eyebrow" style={{ marginTop: 12 }}>New crew registration · 01 / 02</div>
            <h1 style={{ textAlign: "left" }}>complete your<br /><em>identity.</em></h1>
            <p>Tell the crew who you are. You can save the details now or skip and finish your profile later. Your contact number is collected after membership approval.</p>
            <div style={{ marginTop: 18, color: "#a6a6b0", fontSize: 10, lineHeight: 1.8 }}>
              <div>Account: <b style={{ color: "#fff" }}>{user?.email || "Verified account"}</b></div>
              <div>Membership: <b style={{ color: "#f3b36b" }}>Awaiting admin approval</b></div>
            </div>
            <form onSubmit={(event) => void completeProfile(event)}>
              <label style={labelStyle}>Full name *
                <input style={fieldStyle} value={fields.full_name} onChange={(e) => setFields((v) => ({ ...v, full_name: e.target.value }))} placeholder="Your full name" maxLength={100} autoComplete="name" required />
              </label>
              <label style={labelStyle}>College
                <input style={fieldStyle} value={fields.college} onChange={(e) => setFields((v) => ({ ...v, college: e.target.value }))} placeholder="College / institution" maxLength={120} />
              </label>
              <label style={labelStyle}>Department
                <input style={fieldStyle} value={fields.department} onChange={(e) => setFields((v) => ({ ...v, department: e.target.value }))} placeholder="Department / course" maxLength={120} />
              </label>
              <label style={labelStyle}>Short bio
                <textarea style={{ ...fieldStyle, height: 88, padding: 12, resize: "vertical" }} value={fields.bio} onChange={(e) => setFields((v) => ({ ...v, bio: e.target.value }))} placeholder="A short introduction (optional)" maxLength={300} />
              </label>
              {error && <div className="auth-error">{error}</div>}
              {info && <div className="auth-notice">{info}</div>}
              <button type="submit" disabled={busy} style={{ width: "100%", minHeight: 50, marginTop: 20, borderRadius: 100, background: "linear-gradient(100deg,var(--blue),var(--purple),var(--orange))", fontSize: 10, fontWeight: 700, textTransform: "uppercase" }}>
                {busy ? <RefreshCw className="spin" /> : <CheckCircle2 />} Save & continue
              </button>
            </form>
            <button onClick={() => void skipProfile()} disabled={busy} style={{ width: "100%", marginTop: 16, color: "#a6a6b0", fontSize: 9, textTransform: "uppercase", letterSpacing: ".1em" }}>
              I'll do this later
            </button>
          </>
        ) : (
          <>
            <Clock3 size={30} style={{ color: "var(--green)" }} />
            <div className="eyebrow" style={{ marginTop: 12 }}>New crew registration · 02 / 02</div>
            <h1 style={{ textAlign: "left" }}>awaiting<br /><em>clearance.</em></h1>
            <p>Your JICOPS account is registered. Mission Control must approve your membership before the private crew dashboard becomes available.</p>
            <div style={{ marginTop: 20, padding: 16, border: "1px solid #34343c", borderRadius: 14, background: "#0b0b0f" }}>
              <b style={{ display: "block", fontSize: 12 }}>{profile?.full_name || user?.user_metadata?.full_name || user?.email || "New member"}</b>
              <span style={{ display: "block", marginTop: 6, color: "#a6a6b0", fontSize: 9 }}>{user?.email || "Verified account"}</span>
              <span style={{ display: "block", marginTop: 10, color: "#f3b36b", fontSize: 8, textTransform: "uppercase", letterSpacing: ".1em" }}>Registration submitted · Approval pending</span>
            </div>
            {error && <div className="auth-error">{error}</div>}
            {info && <div className="auth-notice">{info}</div>}
            <button onClick={() => void checkApproval()} disabled={busy} style={{ width: "100%", minHeight: 50, marginTop: 22, borderRadius: 100, background: "linear-gradient(100deg,var(--blue),var(--purple),var(--orange))", fontSize: 10, fontWeight: 700, textTransform: "uppercase" }}>
              {busy ? <RefreshCw className="spin" /> : <RefreshCw />} Check approval status
            </button>
            <p style={{ marginTop: 15, fontSize: 8 }}>This page checks for approval automatically. You can also sign out and return later.</p>
          </>
        )}
        <button className="gate-signout" onClick={() => void signOut()}><LogOut size={13} /> Sign out</button>
      </section>
    </main>
  );
}
