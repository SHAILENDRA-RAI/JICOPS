import { useEffect, useState } from "react";
import {
  ArrowLeft,
  BatteryCharging,
  Bluetooth,
  Cloud,
  Database,
  Info,
  MapPin,
  Pause,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Link } from "react-router";
import { Eyebrow } from "../components/ui";
import { useAuth } from "../contexts/AuthContext";
import { useOffline } from "../contexts/OfflineContext";
import { useTracking } from "../contexts/TrackingContext";
import {
  getOfflineMapContext,
  prepareOfflineMapContext,
  type OfflineMapContext,
} from "../lib/offline/mapPack";
import { meshCapability } from "../lib/offline/mesh";
import type { TrackingProfile } from "../lib/platform/jicops-native";
import { useCrew } from "../hooks/useCrew";

const profiles: { id: TrackingProfile; label: string; detail: string }[] = [
  { id: "battery", label: "Battery saver", detail: "Lower frequency while stationary" },
  { id: "balanced", label: "Balanced", detail: "30 s / 20 m foreground target" },
  { id: "active", label: "Active mission", detail: "Higher activity; no battery-life guarantee" },
];

export function ConnectivitySettings() {
  const { membership } = useAuth();
  const tracking = useTracking();
  const offline = useOffline();
  const { refresh: refreshCrew } = useCrew();
  const groupId = membership?.group_id;

  const [mapContext, setMapContext] = useState<OfflineMapContext | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const [mapLoading, setMapLoading] = useState(true);
  const [mapBusy, setMapBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setMapLoading(true);
    setMapContext(null);

    if (!groupId) {
      setMapLoading(false);
      return () => { active = false; };
    }

    void getOfflineMapContext(groupId)
      .then((record) => {
        if (active) setMapContext(record?.value ?? null);
      })
      .catch((reason) => {
        if (active) setLocalError(reason instanceof Error ? reason.message : "Offline map context could not be checked.");
      })
      .finally(() => {
        if (active) setMapLoading(false);
      });

    return () => { active = false; };
  }, [groupId]);

  async function prepareMapContext() {
    if (mapBusy || !groupId) return;
    setMapBusy(true);
    setLocalError(null);
    try {
      // Refresh tries the cloud first and falls back to the device's last-known
      // crew snapshot. The returned map context is always group-scoped.
      await refreshCrew();
      const prepared = await prepareOfflineMapContext(groupId);
      setMapContext(prepared);
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : "The offline map context could not be prepared.");
    } finally {
      setMapBusy(false);
    }
  }

  async function synchronise() {
    if (syncBusy) return;
    setSyncBusy(true);
    setLocalError(null);
    try {
      // This is an explicit user action, so it deliberately overrides retry
      // backoff for retained failed items. Account/group scoping still applies.
      await offline.syncNow(true);
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : "The sync queue could not be processed.");
    } finally {
      setSyncBusy(false);
    }
  }

  async function runTrackingAction(action: () => Promise<void>, fallback: string) {
    setLocalError(null);
    try {
      await action();
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : fallback);
    }
  }

  async function changeProfile(profile: TrackingProfile) {
    if (profileBusy || tracking.profile === profile) return;
    setProfileBusy(true);
    setLocalError(null);
    try {
      await tracking.setProfile(profile);
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : "Tracking profile could not be updated.");
    } finally {
      setProfileBusy(false);
    }
  }

  const mapPreparedLabel = mapContext
    ? `${mapContext.authorisedCrewCount} crew · ${mapContext.crewWithLastKnownCoordinates} with last-known coordinates`
    : "No offline crew snapshot prepared";

  return (
    <div className="page connectivity-page">
      <header className="connectivity-heading">
        <Link to="/app/identity"><ArrowLeft /> My Identity</Link>
        <div>
          <Eyebrow>Tracking & connectivity</Eyebrow>
          <h1>your signal.<br /><em>under your control.</em></h1>
          <p>Background location and mesh are opt-in, permission-bound, and never enabled by Mission Control.</p>
        </div>
      </header>

      {(tracking.error || localError || offline.syncError) && (
        <div className="auth-error" role="alert">{tracking.error || localError || offline.syncError}</div>
      )}

      <div className="connectivity-grid">
        <section className="control-card feature-card">
          <div className="control-card-title">
            <span><MapPin /></span>
            <div>
              <Eyebrow>Location</Eyebrow>
              <h2>{tracking.sharing ? tracking.nativeState === "paused" ? "Tracking paused" : "Signal enabled" : "Off the radar"}</h2>
            </div>
            <i className={tracking.sharing ? "active" : ""} />
          </div>
          <p>{tracking.background ? "Native background tracking is selected. The operating system may still interrupt or suspend updates." : "Foreground sharing records location only while the app can receive location updates."}</p>
          <div className="control-actions">
            {!tracking.sharing && <button className="primary-control" type="button" onClick={() => void tracking.start()} disabled={tracking.busy}><Radio /> Enable foreground</button>}
            {!tracking.sharing && <button type="button" onClick={() => setConsentOpen(true)} disabled={tracking.busy || !tracking.backgroundAvailable}><MapPin /> Enable background</button>}
            {tracking.sharing && tracking.nativeState !== "paused" && <button type="button" onClick={() => void runTrackingAction(tracking.pause, "Tracking could not be paused.")} disabled={tracking.busy}><Pause /> Pause tracking</button>}
            {tracking.sharing && tracking.nativeState === "paused" && <button type="button" onClick={() => void runTrackingAction(tracking.resume, "Tracking could not be resumed.")} disabled={tracking.busy}><Play /> Resume tracking</button>}
            {tracking.sharing && <button type="button" className="danger-control" onClick={() => void runTrackingAction(tracking.stop, "Tracking could not be stopped.")} disabled={tracking.busy}>Stop & revoke</button>}
          </div>
          <div className="status-facts">
            <span>Mode <b>{tracking.background ? "Native background" : "Foreground only"}</b></span>
            <span>Last update <b>{tracking.signal ? new Date(tracking.signal.capturedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "No sample"}</b></span>
            <span>Accuracy <b>{tracking.signal ? `${Math.round(tracking.signal.accuracyM)} m` : "Unknown"}</b></span>
          </div>
          {!tracking.backgroundAvailable && <div className="capability-note"><Info /><span><b>Background rollout gated</b>{tracking.limitation || "This build has not passed native device tests."}</span></div>}
        </section>

        <section className="control-card">
          <div className="control-card-title"><span><BatteryCharging /></span><div><Eyebrow>Performance</Eyebrow><h2>Tracking profile</h2></div></div>
          <div className="profile-options">
            {profiles.map((item) => (
              <button type="button" className={tracking.profile === item.id ? "selected" : ""} key={item.id} onClick={() => void changeProfile(item.id)} disabled={profileBusy}>
                <b>{item.label}</b><small>{item.detail}</small>
              </button>
            ))}
          </div>
          <p className="fine-print">Actual update timing is controlled by device conditions and operating-system policy.</p>
        </section>

        <section className="control-card">
          <div className="control-card-title"><span><Bluetooth /></span><div><Eyebrow>JICOPS mesh mode</Eyebrow><h2>Not enabled</h2></div><i /></div>
          <p>{meshCapability.reason} The application does not broadcast personal location data over Bluetooth in this release.</p>
          <div className="capability-note purple"><ShieldCheck /><span><b>Security gate active</b>Mesh requires authenticated device certificates, encrypted payloads, replay protection, and Android-to-iPhone physical tests.</span></div>
          <button type="button" className="disabled-control" disabled><Bluetooth /> Mesh unavailable in this build</button>
        </section>

        <section className="control-card">
          <div className="control-card-title"><span><Cloud /></span><div><Eyebrow>Offline & sync</Eyebrow><h2>{offline.mode === "online" ? "Cloud connected" : offline.mode === "syncing" ? "Synchronising" : "Saving locally"}</h2></div></div>
          <div className="status-facts">
            <span>Pending records <b>{offline.pendingCount}</b></span>
            <span>Backend <b>{offline.supabaseOnline ? "Reachable" : "Not confirmed"}</b></span>
            <span>Last successful sync <b>{offline.lastSync ? new Date(offline.lastSync).toLocaleString() : "Not yet synced"}</b></span>
          </div>
          <button type="button" onClick={() => void synchronise()} disabled={!offline.networkOnline || syncBusy || offline.mode === "syncing"}>
            {syncBusy ? <RefreshCw className="spin" /> : <Cloud />}
            {syncBusy ? "Synchronising…" : offline.pendingCount > 0 ? "Retry queued updates" : "Synchronise now"}
          </button>
          <p className="fine-print">Queued updates are tied to the account and group that created them. Rejected records are retained for manual retry rather than silently discarded.</p>
        </section>

        <section className="control-card">
          <div className="control-card-title">
            <span><Database /></span>
            <div><Eyebrow>Offline map context</Eyebrow><h2>{mapLoading ? "Checking local snapshot…" : mapContext ? "Crew snapshot prepared" : "Prepare local context"}</h2></div>
          </div>
          <p>{mapPreparedLabel}. JICOPS keeps cached crew markers as last-known signals, not live positions. The app shell and map library can be reused where cached; street-map tiles are not downloaded, so the road basemap still requires internet.</p>
          {mapContext?.preparedAt && <div className="status-facts"><span>Prepared <b>{new Date(mapContext.preparedAt).toLocaleString()}</b></span><span>Crew snapshot <b>{mapContext.crewSnapshotUpdatedAt ? new Date(mapContext.crewSnapshotUpdatedAt).toLocaleString() : "Unknown"}</b></span></div>}
          <button type="button" onClick={() => void prepareMapContext()} disabled={mapBusy || mapLoading || !groupId}>
            {mapBusy ? <RefreshCw className="spin" /> : <Database />}
            {mapBusy ? "Preparing…" : mapContext ? "Refresh offline context" : "Prepare offline context"}
          </button>
        </section>
      </div>

      {consentOpen && (
        <div className="consent-backdrop">
          <section className="consent-dialog" role="dialog" aria-modal="true" aria-labelledby="background-consent-title">
            <ShieldCheck />
            <Eyebrow>Explicit consent required</Eyebrow>
            <h2 id="background-consent-title">Allow background location?</h2>
            <p>JICOPS will request Always/background location permission and show the operating system’s tracking indicator or persistent notification. Screen-locked updates depend on the native build, device settings and operating-system policy.</p>
            <ul>
              <li>Pause or stop at any time.</li>
              <li>Stop & revoke removes unsent location queue records before disabling sharing.</li>
              <li>Administrators cannot turn this on for you.</li>
            </ul>
            <div>
              <button type="button" onClick={() => setConsentOpen(false)}>Not now</button>
              <button type="button" className="primary-control" onClick={() => { setConsentOpen(false); void runTrackingAction(() => tracking.startBackground(), "Background tracking could not be started."); }}>I understand — continue</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
