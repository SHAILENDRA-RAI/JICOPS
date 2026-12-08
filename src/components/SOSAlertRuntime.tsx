import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { AlertTriangle, BellRing, CheckCircle2, ExternalLink, MapPin, Phone, ShieldAlert } from "lucide-react";
import { PushNotifications } from "@capacitor/push-notifications";
import { useAuth } from "../contexts/AuthContext";
import { platform } from "../lib/platform/native";
import { enablePush, getPushEnabled } from "../lib/supabase/push";
import { shouldAlarmForSosStatus } from "../lib/sos-alert-state";
import {
  listEmergencyAlerts,
  type EmergencyAlert,
} from "../lib/supabase/emergency";
import {
  subscribeToEmergencyAlerts,
  unsubscribeFromEmergencyAlerts,
} from "../lib/supabase/emergencyRealtime";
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
  const [pushState, setPushState] = useState<PushState>("checking");
  const [pushMessage, setPushMessage] = useState("");
  const [pushBusy, setPushBusy] = useState(false);
  const [audioUnavailable, setAudioUnavailable] = useState(false);

  const audioContextRef = useRef<AudioContext | null>(null);
  const alarmTimerRef = useRef<number | null>(null);
  const unseenRef = useRef<EmergencyAlert[]>([]);
  const seenRef = useRef<string[]>([]);

  const unseenAlerts = useMemo(() => alerts.filter((alert) =>
    shouldAlarmForSosStatus(alert.status) &&
    alert.profile_id !== userId &&
    !seenIds.includes(alert.id)
  ), [alerts, seenIds, userId]);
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
    if (!groupId) {
      setAlerts([]);
      return;
    }
    try {
      setAlerts(await listEmergencyAlerts(groupId));
    } catch (reason) {
      console.warn("JICOPS SOS alerts could not be refreshed:", reason);
    }
  }, [groupId]);

  useEffect(() => {
    if (!seenKey) {
      setSeenIds([]);
      return;
    }
    const nextSeen = readSeen(seenKey);
    setSeenIds(nextSeen);
  }, [seenKey]);

  useEffect(() => {
    if (!groupId || !userId || membership?.status !== "active") {
      setAlerts([]);
      return;
    }
    void refreshAlerts();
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

  function silenceOnThisDevice(alertId: string) {
    if (!seenKey) return;
    const nextSeen = [...new Set([...seenRef.current, alertId])];
    localStorage.setItem(seenKey, JSON.stringify(nextSeen));
    setSeenIds(nextSeen);
  }

  function silenceAllVisibleOnThisDevice() {
    if (!seenKey || unseenRef.current.length === 0) return;
    const nextSeen = [...new Set([...seenRef.current, ...unseenRef.current.map((alert) => alert.id)])];
    localStorage.setItem(seenKey, JSON.stringify(nextSeen));
    setSeenIds(nextSeen);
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
                    <CheckCircle2 size={14} /> I've seen it · silence here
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
              <button type="button" className="silence-all" onClick={silenceAllVisibleOnThisDevice}>I've seen all · silence this device</button>
              <button type="button" className="open-ops" onClick={() => navigate(isAdmin ? "/app/operations" : "/app/hq")}>
                {isAdmin ? "Open SOS inbox" : "Open HQ"}
              </button>
            </div>
          </footer>
          <p className="jicops-sos-local-note">Silencing applies only to this device. Other crew devices keep alerting until they mark the alert seen or an administrator resolves it. Acknowledgement does not stop the group alarm.</p>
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
