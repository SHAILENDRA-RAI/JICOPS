import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { Check, RefreshCw, UserRound } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { getRegistrationProfile, saveRegistrationProfile, type ProfileFields } from "../lib/supabase/registration";

const inputStyle: CSSProperties = {
  width: "100%", minHeight: 44, padding: "0 12px", border: "1px solid #34343c",
  borderRadius: 9, background: "#0b0b0f", color: "#fff", outline: "none", fontSize: 11,
};

export function ProfileEditor() {
  const { user } = useAuth();
  const [fields, setFields] = useState<ProfileFields>({ full_name: "", college: "", department: "", bio: "" });
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    if (!user) return;
    void getRegistrationProfile(user.id).then((profile) => {
      if (!active || !profile) return;
      setFields({ full_name: profile.full_name || "", college: profile.college || "", department: profile.department || "", bio: profile.bio || "" });
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : "Profile details could not be loaded.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user?.id]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!user) return;
    setBusy(true); setError(null); setSaved(false);
    try {
      await saveRegistrationProfile(user.id, fields);
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Profile could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="settings-card profile-editor" style={{ marginBottom: 18 }}>
      <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}><UserRound size={17} /> Personal details</h2>
      <p style={{ color: "var(--muted)", fontSize: 9, margin: "8px 0 16px" }}>Complete or update your profile. Changes are saved to your JICOPS identity.</p>
      {loading ? <div className="data-message">Loading profile…</div> : (
        <form onSubmit={(event) => void save(event)} style={{ display: "grid", gap: 10 }}>
          {(["full_name", "college", "department", "bio"] as const).map((key) => (
            <label key={key} style={{ display: "grid", gap: 6, color: "var(--muted)", fontSize: 8, textTransform: "uppercase", letterSpacing: ".08em" }}>
              {key === "full_name" ? "Full name *" : key === "bio" ? "Short bio" : key}
              {key === "bio" ? (
                <textarea value={fields[key]} onChange={(e) => setFields((v) => ({ ...v, [key]: e.target.value }))} maxLength={300} style={{ ...inputStyle, height: 78, padding: 11, resize: "vertical" }} />
              ) : (
                <input required={key === "full_name"} maxLength={key === "full_name" ? 100 : 120} value={fields[key]} onChange={(e) => setFields((v) => ({ ...v, [key]: e.target.value }))} style={inputStyle} />
              )}
            </label>
          ))}
          {error && <div className="auth-error">{error}</div>}
          {saved && <div className="auth-notice">Profile saved.</div>}
          <button type="submit" disabled={busy} style={{ minHeight: 42, padding: "0 16px", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 100, background: "linear-gradient(100deg,var(--blue),var(--purple),var(--orange))", fontSize: 9, textTransform: "uppercase", fontWeight: 700 }}>
            {busy ? <RefreshCw size={14} className="spin" /> : <Check size={14} />} Save profile
          </button>
        </form>
      )}
    </section>
  );
}
