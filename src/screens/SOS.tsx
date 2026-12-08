import { useState } from "react";
import { AlertTriangle, ArrowLeft, CheckCircle2, MapPin, RefreshCw, ShieldAlert } from "lucide-react";
import { Link } from "react-router";
import { useAuth } from "../contexts/AuthContext";
import { useOffline } from "../contexts/OfflineContext";
import { createEmergencyAlert } from "../lib/supabase/emergency";
import { getCurrentLocation, requestForegroundLocationPermission } from "../lib/platform/location";
import { queueMeshSos } from "../lib/mesh/sos-bridge";
import { MeshSOSInbox } from "../components/MeshSOSInbox";
import { SOSHistory } from "../components/SOSHistory";
import "../styles/mesh.css";

const categories = ["Medical assistance", "Lost or separated", "Personal safety", "Transport issue", "Other"];

type SubmissionState = { id: string; delivery: "saved" | "queued"; meshQueued?: boolean } | null;

function isNetworkFailure(reason: unknown) {
  const message = reason instanceof Error ? reason.message : String(reason ?? "");
  return /failed to fetch|network|offline|timeout|connection|load failed|internet/i.test(message);
}

export function SOS() {
  const { user, membership } = useAuth();
  const offline = useOffline();
  const [category, setCategory] = useState(categories[0]);
  const [detail, setDetail] = useState("");
  const [includeLocation, setIncludeLocation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submission, setSubmission] = useState<SubmissionState>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!user || !membership?.group_id || busy) return;
    setBusy(true);
    setError(null);

    try {
      let location: { latitude: number; longitude: number; capturedAt: string } | undefined;
      if (includeLocation) {
        const permission = await requestForegroundLocationPermission();
        const granted = typeof permission === "string"
          ? permission === "granted"
          : permission.location === "granted" || permission.coarseLocation === "granted";
        if (!granted) {
          throw new Error("Location permission was not granted. Turn off ‘Include my current location’ to send the alert without coordinates.");
        }
        const signal = await getCurrentLocation();
        location = {
          latitude: signal.latitude,
          longitude: signal.longitude,
          capturedAt: signal.capturedAt,
        };
      }

      const clientId = crypto.randomUUID();
      const payload: Record<string, unknown> = {
        category,
        detail: detail.trim(),
        ...(location ? {
          latitude: location.latitude,
          longitude: location.longitude,
          location_captured_at: location.capturedAt,
        } : {}),
      };

      if (!offline.networkOnline || !offline.supabaseOnline) {
        const queuedId = await offline.queue("emergency", payload, clientId);
        let meshQueued = false;
        try { await queueMeshSos({ groupId: membership.group_id, profileId: user.id, clientId, category, detail, location }); meshQueued = true; } catch { /* Retain normal offline SOS queue and do not imply mesh delivery. */ }
        setSubmission({ id: queuedId, delivery: "queued", meshQueued });
        return;
      }

      try {
        const id = await createEmergencyAlert(
          membership.group_id,
          user.id,
          category,
          detail,
          clientId,
          location,
        );
        setSubmission({ id, delivery: "saved" });
      } catch (reason) {
        if (!isNetworkFailure(reason)) throw reason;
        const queuedId = await offline.queue("emergency", payload, clientId);
        setSubmission({ id: queuedId, delivery: "queued" });
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Emergency alert could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page sos-page">
      <header>
        <Link to="/app/hq"><ArrowLeft /> Back to HQ</Link>
        <div><ShieldAlert /><span>Emergency centre</span></div>
      </header>

      {submission ? (
        <section className="sos-success">
          <CheckCircle2 />
          <div className="eyebrow">{submission.delivery === "saved" ? "Alert record saved" : "Alert stored on this device"}</div>
          <h1>{submission.delivery === "saved" ? <>Emergency record<br />created.</> : <>Alert queued<br />for sync.</>}</h1>
          <p>
            {submission.delivery === "saved"
              ? "JICOPS saved your emergency alert record. This confirmation does not guarantee that a push notification was delivered or acknowledged by another person."
              : "The alert is saved locally and will retry when connectivity returns. It has not yet been confirmed by the JICOPS server or delivered to another person."}
          </p>
          <p>Reference: <b>{submission.id.slice(0, 8)}</b></p>
          {submission.meshQueued && <p>An encrypted SOS envelope was queued locally for nearby mesh relay. This does not confirm that another crew member received or read it.</p>}
          <Link to="/app/hq">Return to HQ</Link>
        </section>
      ) : (
        <section className="sos-card">
          <div className="sos-heading">
            <AlertTriangle />
            <div>
              <div className="eyebrow">SOS · Serious assistance only</div>
              <h1>Need assistance?</h1>
              <p>Select the situation and save an emergency alert for your authorised JICOPS group.</p>
            </div>
          </div>

          <div className="sos-categories">
            {categories.map((item) => (
              <button type="button" className={category === item ? "active" : ""} onClick={() => setCategory(item)} key={item}>
                {item}
              </button>
            ))}
          </div>

          <label className="sos-detail">
            <span>Additional information</span>
            <textarea value={detail} onChange={(event) => setDetail(event.target.value)} maxLength={1200} placeholder="Describe what happened and what assistance you need." />
          </label>

          <label className="sos-location">
            <input type="checkbox" checked={includeLocation} onChange={(event) => setIncludeLocation(event.target.checked)} />
            <MapPin />
            <div><b>Include my current location</b><span>JICOPS requests permission and attaches one fresh GPS reading. This does not enable continuous sharing.</span></div>
          </label>

          {error && <div className="auth-error">{error}</div>}
          <button className="sos-submit" type="button" onClick={() => void submit()} disabled={busy || !membership?.group_id}>
            {busy ? <RefreshCw className="spin" /> : <ShieldAlert />}
            {busy ? "Saving alert…" : "Save emergency alert"}
          </button>
          <small>If there is immediate danger, contact local emergency services first. JICOPS cannot replace emergency services.</small>
        </section>
      )}
      {membership?.group_id && <SOSHistory groupId={membership.group_id} />}
      {membership?.group_id && user?.id && <MeshSOSInbox groupId={membership.group_id} profileId={user.id} />}
    </div>
  );
}
