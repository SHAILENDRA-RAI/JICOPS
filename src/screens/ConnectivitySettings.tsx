import { useEffect, useState } from "react";
import { ArrowLeft, BatteryCharging, Bluetooth, Cloud, Database, Info, MapPin, Pause, Play, Radio, ShieldCheck } from "lucide-react";
import { Link } from "react-router";
import { Eyebrow } from "../components/ui";
import { useOffline } from "../contexts/OfflineContext";
import { useTracking } from "../contexts/TrackingContext";
import { getCampusMapPack, downloadCampusMapPack } from "../lib/offline/mapPack";
import { meshCapability } from "../lib/offline/mesh";
import type { TrackingProfile } from "../lib/platform/jicops-native";

const profiles: { id: TrackingProfile; label: string; detail: string }[] = [
  { id: "battery", label: "Battery saver", detail: "Lower frequency while stationary" },
  { id: "balanced", label: "Balanced", detail: "30 s / 20 m foreground target" },
  { id: "active", label: "Active mission", detail: "Higher activity; no battery-life guarantee" },
];

export function ConnectivitySettings() {
  const tracking = useTracking();
  const offline = useOffline();
  const [mapSaved, setMapSaved] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  useEffect(() => { void getCampusMapPack().then((pack) => setMapSaved(Boolean(pack))); }, []);

  return <div className="page connectivity-page">
    <header className="connectivity-heading"><Link to="/app/identity"><ArrowLeft /> My Identity</Link><div><Eyebrow>Tracking & connectivity</Eyebrow><h1>your signal.<br /><em>under your control.</em></h1><p>Background location and mesh are opt-in, permission-bound, and never enabled by Mission Control.</p></div></header>
    {tracking.error && <div className="auth-error">{tracking.error}</div>}
    <div className="connectivity-grid">
      <section className="control-card feature-card">
        <div className="control-card-title"><span><MapPin /></span><div><Eyebrow>Location</Eyebrow><h2>{tracking.sharing ? tracking.nativeState === "paused" ? "Tracking paused" : "Signal enabled" : "Off the radar"}</h2></div><i className={tracking.sharing ? "active" : ""} /></div>
        <p>{tracking.background ? "Native background tracking is selected. The operating system may still interrupt or suspend updates." : "Foreground sharing only records while JICOPS remains active."}</p>
        <div className="control-actions">
          {!tracking.sharing && <button className="primary-control" onClick={() => void tracking.start()} disabled={tracking.busy}><Radio /> Enable foreground</button>}
          {!tracking.sharing && <button onClick={() => setConsentOpen(true)} disabled={tracking.busy || !tracking.backgroundAvailable}><MapPin /> Enable background</button>}
          {tracking.sharing && tracking.nativeState !== "paused" && <button onClick={() => void tracking.pause()}><Pause /> Pause tracking</button>}
          {tracking.sharing && tracking.nativeState === "paused" && <button onClick={() => void tracking.resume()}><Play /> Resume tracking</button>}
          {tracking.sharing && <button className="danger-control" onClick={() => void tracking.stop()}>Stop & revoke</button>}
        </div>
        <div className="status-facts"><span>Mode <b>{tracking.background ? "Native background" : "Foreground only"}</b></span><span>Last update <b>{tracking.signal ? new Date(tracking.signal.capturedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "No sample"}</b></span><span>Accuracy <b>{tracking.signal ? `${Math.round(tracking.signal.accuracyM)} m` : "Unknown"}</b></span></div>
        {!tracking.backgroundAvailable && <div className="capability-note"><Info /><span><b>Background rollout gated</b>{tracking.limitation || "This build has not passed native device tests."}</span></div>}
      </section>
      <section className="control-card"><div className="control-card-title"><span><BatteryCharging /></span><div><Eyebrow>Performance</Eyebrow><h2>Tracking profile</h2></div></div><div className="profile-options">{profiles.map((item) => <button className={tracking.profile === item.id ? "selected" : ""} key={item.id} onClick={() => void tracking.setProfile(item.id)}><b>{item.label}</b><small>{item.detail}</small></button>)}</div><p className="fine-print">Actual update timing is controlled by device conditions and operating-system policy.</p></section>
      <section className="control-card"><div className="control-card-title"><span><Bluetooth /></span><div><Eyebrow>JICOPS mesh mode</Eyebrow><h2>Not enabled</h2></div><i /></div><p>{meshCapability.reason} The application does not broadcast personal location data over Bluetooth in this release.</p><div className="capability-note purple"><ShieldCheck /><span><b>Security gate active</b>Mesh requires authenticated device certificates, encrypted payloads, replay protection, and Android-to-iPhone physical tests.</span></div><button className="disabled-control" disabled><Bluetooth /> Mesh unavailable in this build</button></section>
      <section className="control-card"><div className="control-card-title"><span><Cloud /></span><div><Eyebrow>Offline & sync</Eyebrow><h2>{offline.mode === "online" ? "Cloud connected" : offline.mode === "syncing" ? "Synchronising" : "Saving locally"}</h2></div></div><div className="status-facts"><span>Pending records <b>{offline.pendingCount}</b></span><span>Backend <b>{offline.supabaseOnline ? "Verified" : "Unavailable"}</b></span><span>Last cloud sync <b>{offline.lastSync ? new Date(offline.lastSync).toLocaleString() : "Not yet synced"}</b></span></div><button onClick={() => void offline.syncNow()} disabled={!offline.networkOnline || offline.mode === "syncing"}><Cloud /> Synchronise now</button></section>
      <section className="control-card"><div className="control-card-title"><span><Database /></span><div><Eyebrow>Offline map</Eyebrow><h2>{mapSaved ? "Campus pack saved" : "IIT Bombay pack"}</h2></div></div><p>The bundled operational campus map and saved route descriptors remain available without internet. This is not a full Mapbox tile pack.</p><button onClick={async () => { await downloadCampusMapPack(); setMapSaved(true); }}><Database /> {mapSaved ? "Refresh local pack" : "Save offline map"}</button></section>
    </div>
    {consentOpen && <div className="consent-backdrop"><section className="consent-dialog" role="dialog" aria-modal="true" aria-labelledby="background-consent-title"><ShieldCheck /><Eyebrow>Explicit consent required</Eyebrow><h2 id="background-consent-title">Allow background location?</h2><p>JICOPS will request Always/background location permission and show the operating system’s tracking indicator or persistent notification. Coordinates are stored locally when offline and retained for up to 24 hours after successful sync.</p><ul><li>Screen-locked updates depend on OS policy.</li><li>Pause or stop at any time.</li><li>Stop & revoke deletes unsent location updates before disabling sharing.</li><li>Admins cannot turn this on for you.</li></ul><div><button onClick={() => setConsentOpen(false)}>Not now</button><button className="primary-control" onClick={() => { setConsentOpen(false); void tracking.startBackground(); }}>I understand — continue</button></div></section></div>}
  </div>;
}
