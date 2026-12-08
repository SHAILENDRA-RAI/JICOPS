import { useState } from "react";
import { CheckCircle2, CloudOff, RefreshCw, Radio, Satellite, X } from "lucide-react";
import { useOffline } from "../contexts/OfflineContext";
import { useTracking } from "../contexts/TrackingContext";
import { connectionLabels, deriveConnectionState } from "../lib/connectivity/state";

export function OfflineIndicator() {
  const {
    mode,
    networkOnline,
    supabaseOnline,
    pendingCount,
    lastSync,
    syncError,
    syncNow,
  } = useOffline();
  const tracking = useTracking();
  const [open, setOpen] = useState(false);
  const gpsEnabled = tracking.sharing;
  const connectionState = deriveConnectionState({
    networkTransport: networkOnline,
    backendVerified: supabaseOnline,
    syncing: mode === "syncing",
    gpsActive: tracking.sharing,
    meshEnabled: false,
    meshSearching: false,
    authenticatedPeers: 0,
  });
  const label = connectionLabels[connectionState];

  return (
    <div className={`connection-indicator ${mode}`}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span />{label}{pendingCount > 0 && <b>{pendingCount}</b>}
      </button>
      {open && (
        <aside className="connection-panel">
          <header>
            <div>
              {mode === "online" ? <CheckCircle2 /> : mode === "syncing" ? <RefreshCw className="spin" /> : <CloudOff />}
              <span><small>JICOPS connection</small><b>{label}</b></span>
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close connection panel"><X /></button>
          </header>
          <div className="connection-facts">
            <div><Radio /><span><b>Internet connection</b><small>{networkOnline ? "Available" : "Unavailable"}</small></span></div>
            <div><Satellite /><span><b>Supabase signal</b><small>{supabaseOnline ? "Realtime connected" : "Cloud unavailable or unverified"}</small></span></div>
            <div><span className={`gps-pulse ${gpsEnabled ? "active" : ""}`} /><span><b>Personal GPS</b><small>{tracking.background ? `Native background · ${tracking.nativeState}` : gpsEnabled ? "Recording in foreground" : "Location sharing is off"}</small></span></div>
          </div>
          <div className="connection-summary">
            <span>Pending updates <b>{pendingCount}</b></span>
            <span>Last successful sync <b>{lastSync ? new Date(lastSync).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "Not yet synced"}</b></span>
          </div>
          {mode === "offline" && <p>Other crew locations are last-known signals, not live positions. Queued updates remain on this device until cloud access returns.</p>}
          {syncError && <p className="auth-error" role="alert">{syncError}</p>}
          <button
            type="button"
            className="sync-button"
            onClick={() => void syncNow(true)}
            disabled={!networkOnline || mode === "syncing" || pendingCount === 0}
          >
            <RefreshCw /> {pendingCount > 0 ? "Retry queued updates" : "No queued updates"}
          </button>
        </aside>
      )}
    </div>
  );
}
