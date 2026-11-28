import { Navigate } from "react-router";
import { AppShell } from "./AppShell";
import { Registration } from "../screens/Registration";
import { useAuth } from "../contexts/AuthContext";

export function ProtectedApp() {
  const { session, membership, loading } = useAuth();
  if (loading) {
    return <div className="auth-loading"><img src="/brand/jicops-official.png" alt="JICOPS" /><span>Establishing secure signal…</span></div>;
  }
  if (!session) return <Navigate to="/login" replace />;
  if (!membership || membership.status !== "active") return <Registration />;
  return <AppShell />;
}
