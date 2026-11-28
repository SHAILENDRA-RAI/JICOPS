import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase/client";
import { getMembership, type Membership } from "../lib/supabase/api";

type AuthState = {
  session: Session | null;
  user: User | null;
  membership: Membership | null;
  loading: boolean;
  error: string | null;
  refreshMembership: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [membership, setMembership] = useState<Membership | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadMembership(userId?: string) {
    if (!userId) { setMembership(null); return; }
    try { setMembership(await getMembership(userId)); setError(null); }
    catch (reason) { setMembership(null); setError(reason instanceof Error ? reason.message : "Unable to verify group access."); }
  }

  useEffect(() => {
    void supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      await loadMembership(data.session?.user.id);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      void loadMembership(next?.user.id);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const value = useMemo<AuthState>(() => ({
    session,
    user: session?.user ?? null,
    membership,
    loading,
    error,
    refreshMembership: () => loadMembership(session?.user.id),
    signOut: async () => { await supabase.auth.signOut(); setMembership(null); },
  }), [session, membership, loading, error]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
