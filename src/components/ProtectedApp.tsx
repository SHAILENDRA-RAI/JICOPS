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
  const { session, membership, loading } = useAuth();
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

  if (loading) {
    return <div className="auth-loading"><img src="/brand/jicops-official.png" alt="JICOPS" /><span>Establishing secure signal…</span></div>;
  }
  if (!session) return <Navigate to="/login" replace />;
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
