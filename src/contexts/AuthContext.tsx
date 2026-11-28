import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useCallback,
  useRef,
  type PropsWithChildren,
} from "react";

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
  const [authReady, setAuthReady] = useState(false);

  const requestRef = useRef(0);
  const userId = session?.user.id;

  // Restore the saved session and listen for authentication changes.
  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAuthReady(true);
    });

    return () => subscription.unsubscribe();
  }, []);

  // Load group membership separately from the auth callback.
  useEffect(() => {
    if (!authReady) return;

    let active = true;
    const requestId = ++requestRef.current;

    if (!userId) {
      setMembership(null);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);

    void getMembership(userId)
      .then((result) => {
        if (active && requestId === requestRef.current) {
          setMembership(result);
          setError(null);
        }
      })
      .catch((reason) => {
        if (active && requestId === requestRef.current) {
          setMembership(null);
          setError(
            reason instanceof Error
              ? reason.message
              : "Unable to verify group access."
          );
        }
      })
      .finally(() => {
        if (active && requestId === requestRef.current) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [authReady, userId]);

  const refreshMembership = useCallback(async () => {
    if (!userId) {
      setMembership(null);
      return;
    }

    const requestId = ++requestRef.current;
    setLoading(true);

    try {
      const result = await getMembership(userId);

      if (requestId === requestRef.current) {
        setMembership(result);
        setError(null);
      }
    } catch (reason) {
      if (requestId === requestRef.current) {
        setError(
          reason instanceof Error
            ? reason.message
            : "Unable to verify group access."
        );
      }
    } finally {
      if (requestId === requestRef.current) {
        setLoading(false);
      }
    }
  }, [userId]);

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      session,
      user: session?.user ?? null,
      membership,
      loading,
      error,
      refreshMembership,
      signOut,
    }),
    [session, membership, loading, error, refreshMembership, signOut]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider");
  }

  return context;
}
