import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { AlertTriangle, BellRing, CheckCircle2, ExternalLink, MapPin, Phone, ShieldAlert } from "lucide-react";
import { PushNotifications } from "@capacitor/push-notifications";
import { useAuth } from "../contexts/AuthContext";
import { platform } from "../lib/platform/native";
import { enablePush, getPushEnabled } from "../lib/supabase/push";
import { getUnseenSosAlerts } from "../lib/sos-alert-state";
import {
  listEmergencyAlerts,
  listSeenEmergencyAlertIds,
  markEmergencyAlertSeen,
  subscribeToEmergencyAlerts,
  unsubscribeFromEmergencyAlerts,
  type EmergencyAlert,
} from "../lib/supabase/emergency";
import "../styles/sos-alerts.css";

const SEEN_KEY_PREFIX = "jicops:sos-seen:v1";

type PushState = "checking" | "ready" | "needs-permission" | "blocked" | "error";

function readSeen(key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : [];
  } catch {
    return [];
  }
}

function phoneHref(phone?: string | null) {
  const value = (phone || "").trim().replace(/[^0-9+*#,;]/g, "");
  return value ? `tel:${value}` : null;
}

function mapHref(alert: EmergencyAlert) {
  if (alert.latitude == null || alert.longitude == null) return null;
  return `https://www.google.com/maps/search/?api=1&query=${alert.latitude},${alert.longitude}`;
}

function scheduleAlarmPattern(context: AudioContext) {
  const start = context.currentTime + 0.02;
  const notes = [
    { offset: 0, frequency: 920, duration: 0.2 },
    { offset: 0.31, frequency: 690, duration: 0.26 },
    { offset: 0.73, frequency: 920, duration: 0.2 },
  ];

  for (const note of notes) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const at = start + note.offset;
    oscillator.type = "triangle";
    oscillator.frequency.setValueAtTime(note.frequency, at);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.14, at + 0.018);
    gain.gain.setValueAtTime(0.14, at + note.duration - 0.035);
    gain.gain.linearRampToValueAtTime(0, at + note.duration);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + note.duration + 0.01);
  }
}

export function SOSAlertRuntime() {
  const navigate = useNavigate();
  const { user, membership } = useAuth();
  const groupId = membership?.group_id;
  const userId = user?.id;
  const isAdmin = membership?.role === "admin" || membership?.role === "super_admin";
  const seenKey = groupId && userId ? `${SEEN_KEY_PREFIX}:${groupId}:${userId}` : "";

  const [alerts, setAlerts] = useState<EmergencyAlert[]>([]);
  const [seenIds, setSeenIds] = useState<string[]>([]);
  // Do not evaluate an SOS for sound until the profile's seen markers and
  // this group's alert list have both been restored.
  const [seenReadyKey, setSeenReadyKey] = useState("");
  const [alertsReadyKey, setAlertsReadyKey] = useState("");
  const [pushState, setPushState] = useState<PushState>("checking");
  const [pushMessage, setPushMessage] = useState("");
  const [pushBusy, setPushBusy] = useState(false);
  const [audioUnavailable, setAudioUnavailable] = useState(false);

  const audioContextRef = useRef<AudioContext | null>(null);
  const alarmTimerRef = useRef<number | null>(null);
  const unseenRef = useRef<EmergencyAlert[]>([]);
  const seenRef = useRef<string[]>([]);

  const sosStateReady = Boolean(seenKey) && seenReadyKey === seenKey && alertsReadyKey === seenKey;
  const unseenAlerts = useMemo(() => {
    if (!sosStateReady) return [];
    return getUnseenSosAlerts(alerts, seenIds, userId);
  }, [alerts, seenIds, userId, sosStateReady]);
  unseenRef.current = unseenAlerts;
  seenRef.current = seenIds;

  const stopAlarm = useCallback(() => {
    if (alarmTimerRef.current !== null) {
      window.clearInterval(alarmTimerRef.current);
      alarmTimerRef.current = null;
    }
  }, []);

  const startAlarm = useCallback(async () => {
    if (unseenRef.current.length === 0 || alarmTimerRef.current !== null) return;
    try {
      const AudioContextConstructor = window.AudioContext;
      if (!AudioContextConstructor) {
        setAudioUnavailable(true);
        return;
      }
      const context = audioContextRef.current ?? new AudioContextConstructor();
      audioContextRef.current = context;
      if (context.state !== "running") await context.resume();
      if (context.state !== "running") {
        setAudioUnavailable(true);
        return;
      }
      setAudioUnavailable(false);
      scheduleAlarmPattern(context);
      alarmTimerRef.current = window.setInterval(() => {
        if (unseenRef.current.length > 0 && context.state === "running") {
          scheduleAlarmPattern(context);
        }
      }, 1900);
    } catch (reason) {
      console.warn("JICOPS SOS alarm could not start:", reason);
      setAudioUnavailable(true);
    }
  }, []);

  const refreshAlerts = useCallback(async () => {
    if (!groupId || !userId || membership?.status !== "active") {
      setAlerts([]);
      setAlertsReadyKey("");
      return;
    }
    try {
      const currentAlerts = await listEmergencyAlerts(groupId);
      setAlerts(currentAlerts);
      setAlertsReadyKey(seenKey);
    } catch (reason) {
      console.warn("JICOPS SOS alerts could not be refreshed:", reason);
    }
  }, [groupId, userId, membership?.status, seenKey]);

  // Merge old browser-local markers with profile-level Supabase markers.
  // This restores yesterday's "I've seen it" choices before the alarm can start.
  useEffect(() => {
    if (!seenKey || !groupId || !userId || membership?.status !== "active") {
      setSeenIds([]);
      setSeenReadyKey("");
      setAlertsReadyKey("");
      setAlerts([]);
      return;
    }

    let active = true;
    setSeenReadyKey("");
    setAlertsReadyKey("");
    const localSeen = readSeen(seenKey);
    setSeenIds(localSeen);

    void (async () => {
      let remoteSeen: string[] = [];
      try {
        remoteSeen = await listSeenEmergencyAlertIds(groupId, userId);
      } catch (reason) {
        console.warn("JICOPS saved SOS seen markers could not be loaded; using this browser's saved markers:", reason);
      }

      const mergedSeen = [...new Set([...localSeen, ...remoteSeen])];
      if (active) {
        setSeenIds(mergedSeen);
        try {
          localStorage.setItem(seenKey, JSON.stringify(mergedSeen));
        } catch {
          // Supabase remains the durable source of truth.
        }
        setSeenReadyKey(seenKey);
      }

      // Migrate existing device-only markers into the account-level record.
      const remoteSet = new Set(remoteSeen);
      const localOnly = localSeen.filter((id) => !remoteSet.has(id));
      if (localOnly.length > 0) {
        const results = await Promise.allSettled(
          localOnly.map((alertId) => markEmergencyAlertSeen(groupId, alertId)),
        );
        results.forEach((result) => {
          if (result.status === "rejected") {
            console.warn("JICOPS could not sync a local SOS seen marker:", result.reason);
          }
        });
      }

      if (active) await refreshAlerts();
    })();

    return () => { active = false; };
  }, [seenKey, groupId, userId, membership?.status, refreshAlerts]);

  useEffect(() => {
    if (!groupId || !userId || membership?.status !== "active") return;
    const channel = subscribeToEmergencyAlerts(groupId, () => void refreshAlerts());
    return () => { void unsubscribeFromEmergencyAlerts(channel); };
  }, [groupId, userId, membership?.status, refreshAlerts]);

  useEffect(() => {
    if (unseenAlerts.length > 0) {
      if (document.visibilityState === "visible" && audioContextRef.current?.state === "running") {
        void startAlarm();
      }
    } else {
      stopAlarm();
      setAudioUnavailable(false);
    }
  }, [unseenAlerts.length, startAlarm, stopAlarm]);

  // Keep the in-app alarm foreground-only. When the app is backgrounded, the
  // platform push notification supplies the OS sound and vibration instead.
  useEffect(() => {
    const resumeWhenVisible = () => {
      if (document.visibilityState === "visible" && unseenRef.current.length > 0) {
        const context = audioContextRef.current;
        if (context && context.state !== "running") {
          void context.resume().then(() => {
            if (context.state === "running") void startAlarm();
          }).catch(() => setAudioUnavailable(true));
        } else if (context?.state === "running") {
          void startAlarm();
        }
      } else {
        stopAlarm();
      }
    };
    document.addEventListener("visibilitychange", resumeWhenVisible);
    window.addEventListener("focus", resumeWhenVisible);
    return () => {
      document.removeEventListener("visibilitychange", resumeWhenVisible);
      window.removeEventListener("focus", resumeWhenVisible);
    };
  }, [startAlarm, stopAlarm]);

  // Unlock Web Audio after the first real interaction with JICOPS. Browsers do
  // not permit a page to force autoplay before a user gesture.
  useEffect(() => {
    const unlock = () => {
      const AudioContextConstructor = window.AudioContext;
      if (!AudioContextConstructor) return;
      const context = audioContextRef.current ?? new AudioContextConstructor();
      audioContextRef.current = context;
      void context.resume().then(() => {
        if (unseenRef.current.length > 0) void startAlarm();
      }).catch(() => setAudioUnavailable(true));
    };
    window.addEventListener("pointerdown", unlock, { passive: true, once: true, capture: true });
    window.addEventListener("keydown", unlock, { once: true, capture: true });
    return () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
  }, [startAlarm]);

  // Native push is provisioned automatically on first authorised app launch.
  // Web browsers require a user click before Notification.requestPermission().
  useEffect(() => {
    if (!userId || !groupId || membership?.status !== "active") return;
    let current = true;
    setPushState("checking");
    setPushMessage("");

    void (async () => {
      try {
        if (await getPushEnabled(userId)) {
          if (current) setPushState("ready");
          return;
        }

        if (platform.isNative) {
          await enablePush(userId, groupId);
          if (current) setPushState("ready");
          return;
        }

        if (!("Notification" in window) || !("serviceWorker" in navigator)) {
          if (current) {
            setPushState("error");
            setPushMessage("This browser cannot receive background SOS notifications. Open JICOPS in a supported browser or the Android app.");
          }
          return;
        }

        if (Notification.permission === "granted") {
          await enablePush(userId, groupId);
          if (current) setPushState("ready");
        } else if (Notification.permission === "denied") {
          if (current) {
            setPushState("blocked");
            setPushMessage("Notifications are blocked by this browser. Allow JICOPS notifications in the browser or device settings.");
          }
        } else if (current) {
          setPushState("needs-permission");
          setPushMessage("Allow system notifications so JICOPS can alert this device when the app is in the background.");
        }
      } catch (reason) {
        if (current) {
          setPushState("error");
          setPushMessage(reason instanceof Error ? reason.message : "SOS notification setup could not be completed.");
        }
      }
    })();

    return () => { current = false; };
  }, [userId, groupId, membership?.status]);

  // Push messages are a wake-up path; Realtime remains the primary foreground
  // source of SOS records. Web push is forwarded by the service worker when a
  // visible JICOPS tab is open; native Capacitor pushes use this listener.
  useEffect(() => {
    if (!groupId) return;
    const onServiceWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type === "JICOPS_SOS_PUSH") void refreshAlerts();
    };
    navigator.serviceWorker?.addEventListener("message", onServiceWorkerMessage);

    let removeListener: (() => Promise<void>) | undefined;
    if (platform.isNative) {
      void PushNotifications.addListener("pushNotificationReceived", (notification) => {
        if (notification.data?.type === "emergency_alert") void refreshAlerts();
      }).then((handle) => { removeListener = () => handle.remove(); });
    }

    return () => {
      navigator.serviceWorker?.removeEventListener("message", onServiceWorkerMessage);
      if (removeListener) void removeListener();
    };
  }, [groupId, refreshAlerts]);

  async function enableBackgroundAlerts() {
    if (!userId || !groupId || pushBusy) return;
    setPushBusy(true);
    setPushMessage("");
    try {
      await enablePush(userId, groupId);
      setPushState("ready");
      setPushMessage("SOS alerts are enabled on this device.");
    } catch (reason) {
      setPushState("error");
      setPushMessage(reason instanceof Error ? reason.message : "SOS alerts could not be enabled.");
    } finally {
      setPushBusy(false);
    }
  }

  function persistSeenMarkers(alertIds: string[]) {
    if (!seenKey || !groupId || alertIds.length === 0) return;
    const nextSeen = [...new Set([...seenRef.current, ...alertIds])];
    seenRef.current = nextSeen;
    setSeenIds(nextSeen);
    try {
      localStorage.setItem(seenKey, JSON.stringify(nextSeen));
    } catch {
      // The account-level Supabase marker still persists the preference.
    }
    void Promise.allSettled(alertIds.map((alertId) => markEmergencyAlertSeen(groupId, alertId)))
      .then((results) => results.forEach((result) => {
        if (result.status === "rejected") {
          console.warn("JICOPS could not save an SOS seen marker to the account:", result.reason);
        }
      }));
  }

  function silenceOnThisDevice(alertId: string) {
    // The UI handler keeps its existing name, but the marker is now profile-wide.
    persistSeenMarkers([alertId]);
  }

  function silenceAllVisibleOnThisDevice() {
    if (unseenRef.current.length === 0) return;
    persistSeenMarkers(unseenRef.current.map((alert) => alert.id));
    stopAlarm();
  }

  useEffect(() => () => {
    stopAlarm();
    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      void audioContextRef.current.close();
    }
  }, [stopAlarm]);

  if (!userId || !groupId || membership?.status !== "active") return null;

  return (
    <>
      {unseenAlerts.length > 0 && (
        <aside className="jicops-sos-alert-stack" aria-live="assertive" aria-label="Active SOS alerts">
          <div className="jicops-sos-stack-heading">
            <span><AlertTriangle size={17} /> UNRESOLVED SOS · {unseenAlerts.length} UNSEEN</span>
            <b>Emergency signal</b>
          </div>
          {unseenAlerts.slice(0, 3).map((alert) => {
            const reporter = alert.reporter?.full_name?.trim() || alert.reporter?.phone || "JICOPS crew member";
            const call = phoneHref(alert.reporter?.phone);
            const map = mapHref(alert);
            return (
              <article className="jicops-sos-alert-card" key={alert.id}>
                <div className="jicops-sos-alert-copy">
                  <span className="jicops-sos-category">{alert.category}</span>
                  <h3>{reporter} needs assistance</h3>
                  {alert.detail && <p>{alert.detail}</p>}
                  {alert.status === "acknowledged" && <span className="jicops-sos-acknowledged">ACKNOWLEDGED · Assistance coordination started; this alert remains active until resolved.</span>}
                  <small>Received {new Date(alert.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · Ref {alert.id.slice(0, 8).toUpperCase()}</small>
                </div>
                <div className="jicops-sos-alert-actions">
                  {call && <a href={call}><Phone size={14} /> Call</a>}
                  {map && <a href={map} target="_blank" rel="noreferrer"><MapPin size={14} /> Location <ExternalLink size={11} /></a>}
                  <button type="button" className="seen" onClick={() => silenceOnThisDevice(alert.id)}>
                    <CheckCircle2 size={14} /> I've seen it · silence for my account
                  </button>
                </div>
              </article>
            );
          })}
          {unseenAlerts.length > 3 && <p className="jicops-sos-more">+ {unseenAlerts.length - 3} more active SOS alerts are also sounding.</p>}
          <footer>
            <span>{audioUnavailable ? "Tap below to start the in-app alarm sound." : "Alarm repeats while this app is open until you mark each alert seen."}</span>
            <div>
              {audioUnavailable && <button type="button" className="start-sound" onClick={() => void startAlarm()}><BellRing size={14} /> Start sound</button>}
              <button type="button" className="silence-all" onClick={silenceAllVisibleOnThisDevice}>I've seen all · silence for my account</button>
              <button type="button" className="open-ops" onClick={() => navigate(isAdmin ? "/app/operations" : "/app/hq")}>
                {isAdmin ? "Open SOS inbox" : "Open HQ"}
              </button>
            </div>
          </footer>
          <p className="jicops-sos-local-note">Seen markers are saved to your JICOPS profile, so these alerts stay silenced when you sign in again. Other members continue receiving alerts until they mark them seen or an administrator resolves them. Acknowledgement does not stop the group alarm.</p>
        </aside>
      )}

      {pushState === "needs-permission" && (
        <aside className="jicops-sos-permission" role="status">
          <ShieldAlert size={17} />
          <span>{pushMessage || "Enable background SOS notifications on this device."}</span>
          <button type="button" onClick={() => void enableBackgroundAlerts()} disabled={pushBusy}>
            {pushBusy ? "Enabling…" : "Enable SOS alerts"}
          </button>
        </aside>
      )}
      {(pushState === "blocked" || pushState === "error") && (
        <aside className="jicops-sos-permission warning" role="status">
          <ShieldAlert size={17} />
          <span>{pushMessage}</span>
          {pushState === "error" && <button type="button" onClick={() => void enableBackgroundAlerts()} disabled={pushBusy}>{pushBusy ? "Retrying…" : "Retry"}</button>}
        </aside>
      )}
    </>
  );
}
