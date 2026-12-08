import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3, ExternalLink, MapPin, RefreshCw, ShieldCheck } from "lucide-react";
import {
  listEmergencyAlerts,
  type EmergencyAlert,
  type EmergencyStatus,
} from "../lib/supabase/emergency";
import {
  subscribeToEmergencyAlerts,
  unsubscribeFromEmergencyAlerts,
} from "../lib/supabase/emergencyRealtime";
import "../styles/sos-alerts.css";

type Filter = "all" | EmergencyStatus;

function mapHref(alert: EmergencyAlert) {
  if (alert.latitude == null || alert.longitude == null) return null;
  if (!Number.isFinite(alert.latitude) || !Number.isFinite(alert.longitude)) return null;
  return "https://www.google.com/maps/search/?api=1&query=" + alert.latitude + "," + alert.longitude;
}

function reporterName(alert: EmergencyAlert) {
  return alert.reporter?.full_name?.trim() || "JICOPS crew member";
}

function formatDate(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString([], {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

function StatusIcon({ status }: { status: EmergencyStatus }) {
  if (status === "resolved") return <CheckCircle2 size={13} />;
  if (status === "acknowledged") return <Clock3 size={13} />;
  return <AlertTriangle size={13} />;
}

/** Read-only group SOS history for every active member. */
export function SOSHistory({ groupId }: { groupId: string }) {
  const [alerts, setAlerts] = useState<EmergencyAlert[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (silent = false) => {
    if (!groupId) {
      setAlerts([]);
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    setError(null);
    try {
      setAlerts(await listEmergencyAlerts(groupId));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "SOS history could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    void refresh();
    if (!groupId) return;
    const channel = subscribeToEmergencyAlerts(groupId, () => void refresh(true));
    return () => { void unsubscribeFromEmergencyAlerts(channel); };
  }, [groupId, refresh]);

  const counts = useMemo(() => ({
    active: alerts.filter((a) => a.status === "active").length,
    acknowledged: alerts.filter((a) => a.status === "acknowledged").length,
    resolved: alerts.filter((a) => a.status === "resolved").length,
  }), [alerts]);

  const visible = useMemo(() => filter === "all"
    ? alerts
    : alerts.filter((a) => a.status === filter), [alerts, filter]);

  return (
    <section className="sos-history" aria-label="Group SOS history">
      <header className="sos-history-heading">
        <div>
          <small>GROUP INCIDENT LOG</small>
          <h2>SOS history</h2>
          <p>Review previous group emergencies, acknowledgement times, resolution status and any shared location.</p>
        </div>
        <button type="button" className="sos-history-refresh" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={13} className={loading ? "spin" : ""} /> Refresh
        </button>
      </header>

      <div className="sos-history-counts" aria-label="SOS history counts">
        <div className="active"><span>Active</span><b>{counts.active}</b></div>
        <div className="acknowledged"><span>Acknowledged</span><b>{counts.acknowledged}</b></div>
        <div className="resolved"><span>Resolved</span><b>{counts.resolved}</b></div>
        <div><span>Total shown</span><b>{alerts.length}</b></div>
      </div>

      <div className="sos-history-filters" role="group" aria-label="Filter SOS history">
        {(["all", "active", "acknowledged", "resolved"] as Filter[]).map((item) => (
          <button key={item} type="button" className={filter === item ? "active" : ""} onClick={() => setFilter(item)} aria-pressed={filter === item}>
            {item === "all" ? "All records" : item}
          </button>
        ))}
      </div>

      {error && <div className="sos-history-error" role="alert">{error}</div>}
      {loading ? (
        <div className="sos-history-empty"><RefreshCw size={18} className="spin" /> Loading SOS history…</div>
      ) : visible.length === 0 ? (
        <div className="sos-history-empty">
          <ShieldCheck size={23} />
          <b>{filter === "all" ? "No SOS records yet." : "No " + filter + " SOS records."}</b>
          <span>New group emergency records will appear here.</span>
        </div>
      ) : (
        <div className="sos-history-list">
          {visible.map((alert) => {
            const map = mapHref(alert);
            return (
              <article className={"sos-history-item " + alert.status} key={alert.id}>
                <div className="sos-history-item-top">
                  <span className={"sos-history-status " + alert.status}>
                    <StatusIcon status={alert.status} /> {alert.status}
                  </span>
                  <time>{formatDate(alert.created_at) || "Time unavailable"}</time>
                </div>
                <span className="sos-history-category">{alert.category}</span>
                <div className="sos-history-reporter">Reported by {reporterName(alert)}</div>
                {alert.detail && <p className="sos-history-detail">{alert.detail}</p>}
                <div className="sos-history-meta">
                  <span>Reference · {alert.id.slice(0, 8).toUpperCase()}</span>
                  {alert.acknowledged_at && <span>Acknowledged · {formatDate(alert.acknowledged_at) || "Recorded"}</span>}
                  {alert.resolved_at && <span>Resolved · {formatDate(alert.resolved_at) || "Recorded"}</span>}
                </div>
                {map && <a className="sos-history-map" href={map} target="_blank" rel="noreferrer"><MapPin size={13} /> View shared location <ExternalLink size={11} /></a>}
              </article>
            );
          })}
        </div>
      )}

      <p className="sos-history-disclaimer">Historical records are visible to active members of this JICOPS group. Acknowledged or resolved status is an operational record, not independent proof of safety or emergency-service contact.</p>
    </section>
  );
}
