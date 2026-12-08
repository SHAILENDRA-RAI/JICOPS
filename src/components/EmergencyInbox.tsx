import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  ExternalLink,
  MapPin,
  Phone,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { SectionTitle } from "./ui";
import {
  listEmergencyAlerts,
  updateEmergencyAlertStatus,
  type EmergencyAlert,
  type EmergencyStatus,
} from "../lib/supabase/emergency";
import {
  subscribeToEmergencyAlerts,
  unsubscribeFromEmergencyAlerts,
} from "../lib/supabase/emergencyRealtime";
import "../styles/operations-emergency.css";

type Filter = "active" | "acknowledged" | "resolved" | "all";

function formatDate(value: string | null) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  return new Intl.DateTimeFormat([], {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function phoneHref(value: string | null | undefined) {
  const phone = (value || "").trim().replace(/[^0-9+*#,;]/g, "");
  return phone ? `tel:${phone}` : null;
}

function mapHref(alert: EmergencyAlert) {
  if (alert.latitude == null || alert.longitude == null) return null;
  if (!Number.isFinite(alert.latitude) || !Number.isFinite(alert.longitude)) return null;
  return `https://www.google.com/maps/search/?api=1&query=${alert.latitude},${alert.longitude}`;
}

function reporterName(alert: EmergencyAlert) {
  return alert.reporter?.full_name?.trim() || alert.reporter?.phone || alert.reporter?.email || "JICOPS member";
}

export function EmergencyInbox({ groupId, userId }: { groupId: string; userId: string }) {
  const [alerts, setAlerts] = useState<EmergencyAlert[]>([]);
  const [filter, setFilter] = useState<Filter>("active");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
      setError(reason instanceof Error ? reason.message : "SOS inbox could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    void refresh();
    if (!groupId) return;

    const channel = subscribeToEmergencyAlerts(groupId, () => void refresh(true));
    return () => {
      void unsubscribeFromEmergencyAlerts(channel);
    };
  }, [groupId, refresh]);

  const counts = useMemo(() => ({
    active: alerts.filter((alert) => alert.status === "active").length,
    acknowledged: alerts.filter((alert) => alert.status === "acknowledged").length,
    resolved: alerts.filter((alert) => alert.status === "resolved").length,
  }), [alerts]);

  const visibleAlerts = useMemo(() => filter === "all"
    ? alerts
    : alerts.filter((alert) => alert.status === filter), [alerts, filter]);

  async function changeStatus(alert: EmergencyAlert, next: Exclude<EmergencyStatus, "active">) {
    if (!userId || busyId) return;
    if (next === "resolved" && !window.confirm("Mark this SOS alert as resolved? This records an administrative status update; it does not verify the member's safety.")) return;
    setBusyId(alert.id);
    setError(null);
    setNotice(null);
    try {
      await updateEmergencyAlertStatus(groupId, alert.id, userId, next);
      setNotice(next === "acknowledged" ? `SOS from ${reporterName(alert)} acknowledged.` : `SOS from ${reporterName(alert)} marked resolved.`);
      await refresh(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "SOS status could not be updated.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="emergency-inbox">
      <div className="emergency-inbox-heading">
        <div>
          <SectionTitle eyebrow="Priority operations · live records" title="SOS command inbox" />
          <p>Review emergency records submitted by authorised crew and update their operational status.</p>
        </div>
        <button type="button" className="emergency-refresh" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={14} className={loading ? "spin" : ""} /> Refresh
        </button>
      </div>

      <div className="emergency-stats" aria-label="SOS alert counts">
        <div className="is-active"><span>Active</span><b>{counts.active}</b></div>
        <div className="is-acknowledged"><span>Acknowledged</span><b>{counts.acknowledged}</b></div>
        <div className="is-resolved"><span>Resolved</span><b>{counts.resolved}</b></div>
      </div>

      <div className="emergency-filters" role="group" aria-label="Filter SOS alerts">
        {(["active", "acknowledged", "resolved", "all"] as Filter[]).map((item) => (
          <button key={item} type="button" className={filter === item ? "active" : ""} onClick={() => setFilter(item)} aria-pressed={filter === item}>
            {item === "all" ? "All records" : item}
          </button>
        ))}
      </div>

      {error && <div className="emergency-message error" role="alert">{error}</div>}
      {notice && <div className="emergency-message success" role="status">{notice}</div>}
      {loading ? (
        <div className="emergency-empty"><RefreshCw size={19} className="spin" /> Loading SOS records…</div>
      ) : visibleAlerts.length === 0 ? (
        <div className="emergency-empty">
          {filter === "active" ? <ShieldCheck size={25} /> : <CheckCircle2 size={25} />}
          <b>{filter === "active" ? "No active SOS alerts." : "No records in this view."}</b>
          <span>{filter === "active" ? "New group SOS submissions will appear here." : "Try another status filter to review other records."}</span>
        </div>
      ) : (
        <div className="emergency-alert-list">
          {visibleAlerts.map((alert) => {
            const map = mapHref(alert);
            const phone = phoneHref(alert.reporter?.phone);
            const name = reporterName(alert);
            return (
              <article className={`emergency-alert-card ${alert.status}`} key={alert.id}>
                <div className="emergency-alert-topline">
                  <span className={`emergency-status ${alert.status}`}>
                    {alert.status === "active" ? <AlertTriangle size={13} /> : alert.status === "acknowledged" ? <Clock3 size={13} /> : <CheckCircle2 size={13} />}
                    {alert.status}
                  </span>
                  <time>{formatDate(alert.created_at)}</time>
                </div>
                <div className="emergency-alert-main">
                  <div className="emergency-alert-copy">
                    <span className="emergency-category">{alert.category}</span>
                    <h3>{name}</h3>
                    <div className="emergency-contact-line">
                      {alert.reporter?.phone && <span>{alert.reporter.phone}</span>}
                      {alert.reporter?.email && <span>{alert.reporter.email}</span>}
                    </div>
                    {alert.detail && <p className="emergency-detail">{alert.detail}</p>}
                    <div className="emergency-record-meta">
                      <span>Reference · {alert.id.slice(0, 8).toUpperCase()}</span>
                      {alert.location_captured_at && <span>Location captured · {formatDate(alert.location_captured_at)}</span>}
                      {alert.acknowledged_at && <span>Acknowledged · {formatDate(alert.acknowledged_at)}</span>}
                      {alert.resolved_at && <span>Resolved · {formatDate(alert.resolved_at)}</span>}
                    </div>
                  </div>
                  <div className="emergency-alert-actions">
                    {phone && <a href={phone} aria-label={`Call ${name}`}><Phone size={15} /> Call</a>}
                    {map && <a href={map} target="_blank" rel="noreferrer"><MapPin size={15} /> Location <ExternalLink size={11} /></a>}
                    {alert.status === "active" && (
                      <button type="button" className="acknowledge" onClick={() => void changeStatus(alert, "acknowledged")} disabled={busyId === alert.id || !userId}>
                        {busyId === alert.id ? <RefreshCw size={14} className="spin" /> : <ShieldCheck size={14} />} Acknowledge
                      </button>
                    )}
                    {alert.status !== "resolved" && (
                      <button type="button" className="resolve" onClick={() => void changeStatus(alert, "resolved")} disabled={busyId === alert.id || !userId}>
                        <CheckCircle2 size={14} /> Mark resolved
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="emergency-disclaimer">
        <AlertTriangle size={14} />
        <span>These are JICOPS database records. An acknowledgement or resolved status is an administrative update, not proof of push delivery, emergency-service contact or the member's safety.</span>
      </div>
    </section>
  );
}
