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
import { SOSAlertRuntime } from "./SOSAlertRuntime";
import { JICOPS_TRAVEL_GROUP_ID, TravelProfileLinker } from "../features/travel";
import { supabase } from "../lib/supabase/client";

const nav = [
  { to: "/app/hq", label: "HQ", icon: LayoutDashboard },
  { to: "/app/spider-sense", label: "Spider-Sense", icon: Radio },
  { to: "/app/crew", label: "The Crew", icon: UsersRound },
  { to: "/app/activity", label: "Activity", icon: Map },
  { to: "/app/identity", label: "My Identity", icon: CircleUserRound },
];

const mobileNav = [...nav, { to: "/app/operations", label: "Control", icon: Shield }];

/**
 * New active members default to location sharing ON only on a device with no
 * legacy preference. Preferences are scoped to the signed-in profile so one
 * member's explicit OFF choice cannot silently carry into another account.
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
        const preferenceKey = `locationSharing:${user!.id}`;
        if (await offlineStore.getMeta(handledKey) === "true") return;

        const existingPreference = await offlineStore.getMeta(preferenceKey);
        if (existingPreference !== undefined && existingPreference !== null) {
          await offlineStore.setMeta(handledKey, "true");
          return;
        }

        // The previous app version stored one device-global preference. It
        // cannot be safely attributed to the currently signed-in member, so
        // migrate conservatively to OFF and require that member to opt in.
        const legacyPreference = await offlineStore.getMeta("locationSharing");
        if (legacyPreference !== undefined && legacyPreference !== null) {
          await offlineStore.setMeta(preferenceKey, "false");
          await offlineStore.setMeta(handledKey, "true");
          return;
        }

        await offlineStore.setMeta(handledKey, "true");
        if (active && !tracking.sharing && !tracking.busy) await tracking.start();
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
  const { user, membership } = useAuth();
  const isChatRoute = location.pathname.startsWith("/app/chat");

  const displayName =
    user?.user_metadata?.full_name ||
    user?.phone ||
    user?.email ||
    "Crew member";

  const avatar = user?.user_metadata?.avatar_url;

  return (
    <div className={`app-frame${isChatRoute ? " chat-mode" : ""}`}>
      <DefaultLocationSharing />
      <SOSAlertRuntime />
      {membership?.status === "active" && membership.group_id === JICOPS_TRAVEL_GROUP_ID && (
        <TravelProfileLinker supabase={supabase} userId={user?.id} mode="auto" />
      )}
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
