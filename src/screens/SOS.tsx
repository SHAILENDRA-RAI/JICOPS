import { useState } from "react";
import { AlertTriangle, ArrowLeft, CheckCircle2, MapPin, RefreshCw, ShieldAlert } from "lucide-react";
import { Link } from "react-router";
import { useAuth } from "../contexts/AuthContext";
import { createEmergency } from "../lib/supabase/api";
import { getCurrentLocation, requestForegroundLocationPermission } from "../lib/platform/location";

const categories = ["Medical assistance", "Lost or separated", "Personal safety", "Transport issue", "Other"];

export function SOS() {
  const { user, membership } = useAuth();
  const [category, setCategory] = useState(categories[0]);
  const [detail, setDetail] = useState("");
  const [includeLocation, setIncludeLocation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!user || !membership?.group_id) return;
    setBusy(true); setError(null);
    try {
      let location;
      if (includeLocation) {
        const permission = await requestForegroundLocationPermission();
        const granted = typeof permission === "string" ? permission === "granted" : permission.location === "granted" || permission.coarseLocation === "granted";
        if (!granted) throw new Error("Location permission was not granted. You can still send the alert without location.");
        const signal = await getCurrentLocation();
        location = { latitude: signal.latitude, longitude: signal.longitude, capturedAt: signal.capturedAt };
      }
      setCreated(await createEmergency(membership.group_id, user.id, category, detail, location));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Emergency alert could not be created."); }
    finally { setBusy(false); }
  }

  return <div className="page sos-page"><header><Link to="/app/hq"><ArrowLeft /> Back to HQ</Link><div><ShieldAlert /><span>Emergency centre</span></div></header>
    {created ? <section className="sos-success"><CheckCircle2 /><div className="eyebrow">Alert created</div><h1>Mission Control<br />has been notified.</h1><p>Your alert is stored as <b>{created.slice(0, 8)}</b>. Keep this screen open if it is safe to do so.</p><Link to="/app/hq">Return to HQ</Link></section>
    : <section className="sos-card"><div className="sos-heading"><AlertTriangle /><div><div className="eyebrow">SOS · Serious assistance only</div><h1>Need assistance?</h1><p>Select the situation and send a secure alert to authorised group members.</p></div></div>
      <div className="sos-categories">{categories.map((item) => <button className={category === item ? "active" : ""} onClick={() => setCategory(item)} key={item}>{item}</button>)}</div>
      <label className="sos-detail"><span>Additional information</span><textarea value={detail} onChange={(event) => setDetail(event.target.value)} placeholder="Describe what happened and what assistance you need." /></label>
      <label className="sos-location"><input type="checkbox" checked={includeLocation} onChange={(event) => setIncludeLocation(event.target.checked)} /><MapPin /><div><b>Include my current location</b><span>JICOPS will request permission and attach one fresh GPS reading. This does not enable continuous sharing.</span></div></label>
      {error && <div className="auth-error">{error}</div>}
      <button className="sos-submit" onClick={submit} disabled={busy}>{busy ? <RefreshCw className="spin" /> : <ShieldAlert />} Confirm and send emergency alert</button>
      <small>If there is immediate danger, contact local emergency services first.</small>
    </section>}
  </div>;
}
