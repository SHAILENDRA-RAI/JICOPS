import { useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  CircleUserRound,
  LayoutDashboard,
  Map,
  Radio,
  Shield,
  UsersRound,
} from "lucide-react";
import { NavLink, Outlet, useLocation } from "react-router";
import { useAuth } from "../contexts/AuthContext";
import { useTracking } from "../contexts/TrackingContext";
import { initializeOfflineStore, offlineStore } from "../lib/offline/store";
import { NotificationCenter } from "./NotificationCenter";
import { OfflineIndicator } from "./OfflineIndicator";

const nav = [
  { to: "/app/hq", label: "HQ", icon: LayoutDashboard },
  { to: "/app/spider-sense", label: "Spider-Sense", icon: Radio },
  { to: "/app/crew", label: "The Crew", icon: UsersRound },
  { to: "/app/activity", label: "Activity", icon: Map },
  { to: "/app/identity", label: "My Identity", icon: CircleUserRound },
];

const mobileNav = [...nav, { to: "/app/operations", label: "Control", icon: Shield }];

/**
 * New active members default to location sharing ON. The operating system
 * still asks the user to grant foreground-location permission. The per-user
 * device flag prevents repeated prompts; a manual Stop stores "false" and is
 * respected on later visits.
 */
function DefaultLocationSharing() {
  const { user, membership } = useAuth();
  const tracking = useTracking();

  useEffect(() => {
    if (!user || membership?.status !== "active" || !membership.group_id) return;
    let active = true;

    async function applyDefault() {
      try {
        await initializeOfflineStore();
        const handledKey = `locationDefaultHandled:${user!.id}`;
        if (await offlineStore.getMeta(handledKey) === "true") return;

        const existingPreference = await offlineStore.getMeta("locationSharing");
        await offlineStore.setMeta(handledKey, "true");

        // Existing explicit ON/OFF choices are never overwritten.
        if (existingPreference === undefined || existingPreference === null) {
          if (active && !tracking.sharing && !tracking.busy) await tracking.start();
        }
      } catch (reason) {
        console.warn("JICOPS default location setup did not complete:", reason);
      }
    }

    void applyDefault();
    return () => { active = false; };
  }, [user?.id, membership?.group_id, membership?.status, tracking.sharing, tracking.busy, tracking.start]);

  return null;
}

export function AppShell() {
  const location = useLocation();
  const { user } = useAuth();

  const displayName =
    user?.user_metadata?.full_name ||
    user?.phone ||
    user?.email ||
    "Crew member";

  const avatar = user?.user_metadata?.avatar_url;

  return (
    <div className="app-frame">
      <DefaultLocationSharing />
      <aside className="sidebar">
        <NavLink to="/" className="side-logo">
          <img src="/brand/jicops-official.png" alt="JICOPS" />
        </NavLink>

        <nav>
          {nav.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to}>
              <Icon size={19} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="side-notifications">
          <NotificationCenter />
          <span>Mission signals</span>
        </div>

        <NavLink to="/app/operations" className="mission-link">
          <Shield size={19} />
          <span>Mission control</span>
        </NavLink>

        <div className="side-profile">
          <NavLink to="/app/identity" className="avatar sm" aria-label="Open my profile">
            {avatar ? <img src={avatar} alt="" /> : displayName.slice(0, 2).toUpperCase()}
          </NavLink>
          <div>
            <b>{displayName}</b>
            <span>Authorised member</span>
          </div>
        </div>
      </aside>

      <div className="app-main">
        <OfflineIndicator />
        <header className="mobile-header">
          <NavLink to="/" className="mobile-logo">
            <img src="/brand/jicops-official.png" alt="JICOPS" />
          </NavLink>
          <div>
            <NotificationCenter />
            <NavLink to="/app/identity" className="avatar sm" aria-label="Open my profile">
              {avatar ? <img src={avatar} alt="" /> : displayName.slice(0, 2).toUpperCase()}
            </NavLink>
          </div>
        </header>

        <AnimatePresence mode="wait">
          <motion.main
            key={location.pathname}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.28 }}
          >
            <Outlet />
          </motion.main>
        </AnimatePresence>
      </div>

      <nav className="bottom-nav" aria-label="Primary navigation">
        {mobileNav.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to}>
            <Icon size={20} />
            <span>
              {label === "Spider-Sense" ? "Sense" : label === "The Crew" ? "Crew" : label === "My Identity" ? "Identity" : label}
            </span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
