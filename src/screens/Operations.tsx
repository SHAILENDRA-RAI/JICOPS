import { useCallback, useEffect, useState } from "react";
import { Check, CheckCircle2, RefreshCw, Shield, X } from "lucide-react";
import { Eyebrow, SectionTitle } from "../components/ui";
import { useAuth } from "../contexts/AuthContext";
import { listPendingRegistrations, setRegistrationStatus, type PendingRegistration } from "../lib/supabase/registration";

function formatDate(value: string) {
  return new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

export function Operations() {
  const { membership } = useAuth();
  const [pending, setPending] = useState<PendingRegistration[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const isAdmin = membership?.role === "admin" || membership?.role === "super_admin";

  const refresh = useCallback(async () => {
    if (!membership?.group_id || !isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      setPending(await listPendingRegistrations(membership.group_id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Registration queue could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [membership?.group_id, isAdmin]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function updateStatus(row: PendingRegistration, status: "active" | "removed") {
    if (!membership?.group_id) return;
    setBusyId(row.profile_id); setError(null); setNotice(null);
    try {
      await setRegistrationStatus(membership.group_id, row.profile_id, status);
      setNotice(status === "active" ? `${row.full_name || row.email || row.phone || "Member"} approved.` : "Registration removed.");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Registration could not be updated.");
    } finally {
      setBusyId(null);
    }
  }

  if (!isAdmin) {
    return <div className="page admin-denied"><Shield /><Eyebrow>Restricted operation</Eyebrow><h1>Mission Control<br />clearance required.</h1><p>This area is available to authorised administrators only.</p></div>;
  }

  return (
    <div className="page operations-page">
      <header className="page-heading">
        <div><Eyebrow>Admin operations</Eyebrow><h1>mission <em>control.</em></h1><p>Manage JICOPS registrations and authorised crew access.</p></div>
      </header>

      <section className="approval-tool" style={{ padding: 24, marginBottom: 20 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <SectionTitle eyebrow="Membership access" title={`${pending.length} pending registration${pending.length === 1 ? "" : "s"}`} />
          <button onClick={() => void refresh()} disabled={loading} style={{ display: "inline-flex", alignItems: "center", gap: 7, padding: "10px 14px", border: "1px solid var(--line)", borderRadius: 100, fontSize: 9, textTransform: "uppercase" }}>
            <RefreshCw size={14} className={loading ? "spin" : ""} /> Refresh
          </button>
        </div>
        <p style={{ color: "var(--muted)", fontSize: 9, marginTop: 12 }}>New users register directly with Google, phone OTP or email. Verified registrations appear here automatically. No invitation codes are required.</p>
        {error && <div className="auth-error">{error}</div>}
        {notice && <div className="auth-notice">{notice}</div>}
        {loading ? <div className="data-message">Loading registrations…</div> : pending.length === 0 ? (
          <div style={{ padding: "30px 10px", textAlign: "center", color: "var(--muted)" }}><CheckCircle2 size={25} /><p>No verified registrations are waiting for approval.</p></div>
        ) : pending.map((member) => {
          const verified = member.email_verified || member.phone_verified;
          return (
            <article className="approval-row" key={member.profile_id} style={{ gridTemplateColumns: "minmax(0,1fr) auto auto", gap: 12, padding: "18px 0" }}>
              <div style={{ minWidth: 0 }}>
                <b style={{ fontSize: 12 }}>{member.full_name || "Name not provided"}</b>
                <span>{member.email || member.phone || "No contact identifier"}</span>
                <span>{[member.college, member.department].filter(Boolean).join(" · ") || "Education details not provided"}</span>
                <span>Registered: {formatDate(member.registered_at)}</span>
                <span style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 5 }}>
                  <small style={{ color: member.email_verified ? "var(--green)" : "var(--muted)" }}>Email {member.email_verified ? "verified" : "not verified"}</small>
                  <small style={{ color: member.phone_verified ? "var(--green)" : "var(--muted)" }}>Phone {member.phone_verified ? "verified" : "not verified"}</small>
                  <small style={{ color: member.onboarding_completed_at ? "var(--green)" : "var(--muted)" }}>Profile {member.onboarding_completed_at ? "complete" : member.onboarding_skipped_at ? "skipped" : "incomplete"}</small>
                </span>
                {member.bio && <span style={{ whiteSpace: "normal", lineHeight: 1.5 }}>{member.bio}</span>}
              </div>
              <button disabled={busyId === member.profile_id || !verified} onClick={() => void updateStatus(member, "active")} style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "9px 11px", border: "1px solid #285b46", borderRadius: 9, color: "var(--green)", fontSize: 8, textTransform: "uppercase" }}>
                {busyId === member.profile_id ? <RefreshCw size={13} className="spin" /> : <Check size={13} />} Approve
              </button>
              <button disabled={busyId === member.profile_id} onClick={() => void updateStatus(member, "removed")} style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "9px 11px", border: "1px solid #633036", borderRadius: 9, color: "#ff9a9a", fontSize: 8, textTransform: "uppercase" }}>
                <X size={13} /> Remove
              </button>
            </article>
          );
        })}
      </section>

      <section className="admin-grid">
        <div className="admin-activity" style={{ display: "block" }}>
          <SectionTitle eyebrow="Registration policy" title="open registration" />
          <p style={{ color: "var(--sub)", fontSize: 10, lineHeight: 1.7, marginTop: 18 }}>Anyone can create an authenticated JICOPS account. A verified email or phone is required before an administrator can approve the account. New registrations receive the member role only.</p>
        </div>
        <div className="bugle-feature" style={{ minHeight: 230 }}>
          <Eyebrow>Access control</Eyebrow>
          <h2>Authentication confirms identity. Mission Control approves membership.</h2>
          <p>Members control their profile and location-sharing preferences.</p>
        </div>
      </section>
    </div>
  );
}
