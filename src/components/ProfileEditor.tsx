import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { Check, RefreshCw, UserRound } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import {
  getRegistrationProfile,
  getProfileSaveError,
  saveRegistrationProfile,
  type ProfileFields,
} from "../lib/supabase/registration";

const emptyFields: ProfileFields = {
  full_name: "", phone: "", college: "", department: "", bio: "",
  instagram_url: "", linkedin_url: "", github_url: "", portfolio_url: "",
};

const inputStyle: CSSProperties = {
  width: "100%", minHeight: 44, padding: "0 12px", border: "1px solid #34343c",
  borderRadius: 9, background: "#0b0b0f", color: "#fff", outline: "none", fontSize: 11,
};

const fields: Array<{ key: keyof ProfileFields; label: string; placeholder: string; multiline?: boolean; required?: boolean }> = [
  { key: "full_name", label: "Full name *", placeholder: "Your full name", required: true },
  { key: "phone", label: "Contact number *", placeholder: "+91 98765 43210", required: true },
  { key: "college", label: "College", placeholder: "College / organisation" },
  { key: "department", label: "Department", placeholder: "Department / team" },
  { key: "bio", label: "About", placeholder: "A short public introduction", multiline: true },
  { key: "instagram_url", label: "Instagram profile", placeholder: "https://instagram.com/username" },
  { key: "linkedin_url", label: "LinkedIn profile", placeholder: "https://linkedin.com/in/username" },
  { key: "github_url", label: "GitHub profile", placeholder: "https://github.com/username" },
  { key: "portfolio_url", label: "Portfolio / website", placeholder: "https://yourwebsite.com" },
];

export function ProfileEditor({ onSaved }: { onSaved?: () => void }) {
  const { user } = useAuth();
  const [values, setValues] = useState<ProfileFields>(emptyFields);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    if (!user) { setLoading(false); return; }
    setLoading(true);
    void getRegistrationProfile(user.id)
      .then((profile) => {
        if (!active) return;
        if (!profile) {
          setError("Your JICOPS profile record is missing. Sign out and sign in again to initialise it.");
          return;
        }
        setValues({
          full_name: profile.full_name || String(user.user_metadata?.full_name || user.user_metadata?.name || ""),
          phone: profile.phone || "",
          college: profile.college || "",
          department: profile.department || "",
          bio: profile.bio || "",
          instagram_url: profile.instagram_url || "",
          linkedin_url: profile.linkedin_url || "",
          github_url: profile.github_url || "",
          portfolio_url: profile.portfolio_url || "",
        });
      })
      .catch((reason) => { if (active) setError(getProfileSaveError(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user?.id]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!user || busy) return;
    setBusy(true); setError(null); setSaved(false);
    try {
      await saveRegistrationProfile(user.id, values);
      setSaved(true);
      onSaved?.();
    } catch (reason) {
      setError(getProfileSaveError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="settings-card profile-editor" style={{ marginBottom: 18 }}>
      <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}><UserRound size={17} /> Public profile</h2>
      <p style={{ color: "var(--muted)", fontSize: 9, margin: "8px 0 16px" }}>
        These details are visible to authorised JICOPS crew members. A contact number is required so crew members can call you.
      </p>
      {loading ? <div className="data-message">Loading profile…</div> : (
        <form onSubmit={(event) => void save(event)} style={{ display: "grid", gap: 10 }}>
          {fields.map(({ key, label, placeholder, multiline, required }) => (
            <label key={key} style={{ display: "grid", gap: 6, color: "var(--muted)", fontSize: 8, textTransform: "uppercase", letterSpacing: ".08em" }}>
              {label}
              {multiline ? (
                <textarea value={values[key]} onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))} placeholder={placeholder} maxLength={400} style={{ ...inputStyle, height: 88, padding: 11, resize: "vertical" }} />
              ) : (
                <input required={required} type={key === "phone" ? "tel" : "text"}
                  inputMode={key === "phone" ? "tel" : undefined}
                  autoComplete={key === "phone" ? "tel" : key === "full_name" ? "name" : "url"}
                  maxLength={key === "full_name" ? 100 : key === "phone" ? 20 : 240}
                  value={values[key]}
                  onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
                  placeholder={placeholder} style={inputStyle} />
              )}
            </label>
          ))}
          {error && <div className="auth-error" role="alert">{error}</div>}
          {saved && <div className="auth-notice" role="status">Public profile saved.</div>}
          <button type="submit" disabled={busy || loading} style={{ minHeight: 42, padding: "0 16px", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 100, background: "linear-gradient(100deg,var(--blue),var(--purple),var(--orange))", fontSize: 9, textTransform: "uppercase", fontWeight: 700 }}>
            {busy ? <RefreshCw size={14} className="spin" /> : <Check size={14} />} Save profile
          </button>
        </form>
      )}
    </section>
  );
}
