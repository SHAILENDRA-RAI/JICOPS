import { useEffect, useState } from "react";
import { Navigate } from "react-router";
import { AppShell } from "./AppShell";
import { Registration } from "../screens/Registration";
import { ContactRequired } from "../screens/ContactRequired";
import { useAuth } from "../contexts/AuthContext";
import { getRegistrationProfile } from "../lib/supabase/registration";

function hasValidContactNumber(value?: string | null) {
  const digits = (value || "").replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

export function ProtectedApp() {
  const { session, membership, loading, error, refreshMembership, signOut } = useAuth();
  const [retrying, setRetrying] = useState(false);
  const [contactCheck, setContactCheck] = useState<{
    userId: string | null;
    checked: boolean;
    valid: boolean;
    error: string | null;
  }>({ userId: null, checked: false, valid: false, error: null });

  useEffect(() => {
    if (!session?.user.id || membership?.status !== "active") return;
    let active = true;
    const userId = session.user.id;
    setContactCheck({ userId, checked: false, valid: false, error: null });

    void getRegistrationProfile(userId)
      .then((profile) => {
        if (!active) return;
        setContactCheck({
          userId,
          checked: true,
          valid: hasValidContactNumber(profile?.phone),
          error: null,
        });
      })
      .catch((reason) => {
        if (!active) return;
        setContactCheck({
          userId,
          checked: true,
          valid: false,
          error: reason instanceof Error ? reason.message : "Your contact details could not be checked.",
        });
      });

    return () => { active = false; };
  }, [session?.user.id, membership?.status]);

  async function retryAccessCheck() {
    if (retrying) return;
    setRetrying(true);
    try {
      await refreshMembership();
    } finally {
      setRetrying(false);
    }
  }

  if (loading) {
    return <div className="auth-loading"><img src="/brand/jicops-official.png" alt="JICOPS" /><span>Establishing secure signal…</span></div>;
  }
  if (!session) return <Navigate to="/login" replace />;

  // A failed membership read must never be mistaken for a new registration.
  // Doing so could send an existing member through the onboarding RPC again.
  if (error && !membership) {
    return (
      <main className="access-page">
        <img src="/brand/jicops-official.png" alt="JICOPS" />
        <section>
          <div className="eyebrow">Secure access check</div>
          <h1>could not verify<br /><em>your membership.</em></h1>
          <p>{error}</p>
          <button className="auth-submit" type="button" onClick={() => void retryAccessCheck()} disabled={retrying}>
            {retrying ? "Checking…" : "Retry access check"}
          </button>
          <button className="gate-signout" type="button" onClick={() => void signOut()}>Sign out</button>
        </section>
      </main>
    );
  }

  if (!membership || membership.status !== "active") return <Registration />;

  if (contactCheck.userId !== session.user.id || !contactCheck.checked) {
    return <div className="auth-loading"><img src="/brand/jicops-official.png" alt="JICOPS" /><span>Verifying crew contact details…</span></div>;
  }

  if (!contactCheck.valid) {
    return (
      <ContactRequired
        error={contactCheck.error}
        onSaved={() => setContactCheck({ userId: session.user.id, checked: true, valid: true, error: null })}
      />
    );
  }

  return <AppShell />;
}
