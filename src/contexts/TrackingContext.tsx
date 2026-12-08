import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from "react";
import { useAuth } from "./AuthContext";
import { useOffline } from "./OfflineContext";
import { initializeOfflineStore, offlineStore } from "../lib/offline/store";
import {
  getCurrentLocation,
  requestForegroundLocationPermission,
  watchForegroundLocation,
  type LocationSignal,
} from "../lib/platform/location";
import { getNativeCapabilities, jicopsNative, type NativeTrackingState, type TrackingProfile } from "../lib/platform/jicops-native";

const MIN_DISTANCE_M = 20;
const MAX_INTERVAL_MS = 30_000;

function trackingMetaKey(key: string, userId: string) {
  return `${key}:${userId}`;
}

function distanceMeters(a: LocationSignal, b: LocationSignal) {
  const radius = 6_371_000;
  const dLat = (b.latitude - a.latitude) * Math.PI / 180;
  const dLng = (b.longitude - a.longitude) * Math.PI / 180;
  const lat1 = a.latitude * Math.PI / 180;
  const lat2 = b.latitude * Math.PI / 180;
  const value = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.sqrt(value));
}

type TrackingValue = {
  sharing: boolean;
  background: boolean;
  nativeState: NativeTrackingState;
  profile: TrackingProfile;
  signal: LocationSignal | null;
  error: string | null;
  busy: boolean;
  backgroundAvailable: boolean;
  limitation?: string;
  start: () => Promise<void>;
  startBackground: (profile?: TrackingProfile) => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  stop: () => Promise<void>;
  setProfile: (profile: TrackingProfile) => Promise<void>;
};

const TrackingContext = createContext<TrackingValue | null>(null);

export function TrackingProvider({ children }: PropsWithChildren) {
  const { user, membership } = useAuth();
  const offline = useOffline();
  const [sharing, setSharing] = useState(false);
  const [background, setBackground] = useState(false);
  const [nativeState, setNativeState] = useState<NativeTrackingState>("stopped");
  const [profile, setProfileState] = useState<TrackingProfile>("balanced");
  const [signal, setSignal] = useState<LocationSignal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [backgroundAvailable, setBackgroundAvailable] = useState(false);
  const [limitation, setLimitation] = useState<string>();
  const stopRef = useRef<null | (() => void)>(null);
  const lastPublished = useRef<LocationSignal | null>(null);
  const startRef = useRef<() => Promise<void>>(async () => undefined);
  const drainNativeRef = useRef<() => Promise<void>>(async () => undefined);
  const queueSignalRef = useRef<(next: LocationSignal, id?: string) => Promise<void>>(async () => undefined);
  const drainingNativeRef = useRef(false);

  const queueSignal = useCallback(async (next: LocationSignal, id?: string) => {
    setSignal(next);
    const previous = lastPublished.current;
    const elapsed = previous ? new Date(next.capturedAt).getTime() - new Date(previous.capturedAt).getTime() : Infinity;
    if (!previous || elapsed >= MAX_INTERVAL_MS || distanceMeters(previous, next) >= MIN_DISTANCE_M) {
      await offline.queue("location", { ...next }, id);
      lastPublished.current = next;
    }
  }, [offline]);

  const drainNative = useCallback(async () => {
    if (!user?.id || !membership?.group_id || drainingNativeRef.current) return;
    drainingNativeRef.current = true;
    try {
      // Drain in bounded batches so a long app/WebView outage does not leave
      // older native samples stranded beyond the first 250 records.
      while (true) {
        const { samples } = await jicopsNative.drainLocationSamples({ limit: 250 });
        if (!samples.length) break;
        const persistedIds: string[] = [];

        for (const sample of samples) {
          // queueSignal resolves only after the operation is durably stored in
          // IndexedDB/SQLite. The stable native sample id makes replay idempotent.
          await queueSignal({
            latitude: sample.latitude,
            longitude: sample.longitude,
            accuracyM: sample.accuracyM,
            capturedAt: sample.capturedAt,
          }, sample.id);
          persistedIds.push(sample.id);
        }

        // Acknowledge only after every claimed sample in this batch has been
        // handled. On failure, its native lease expires and the batch is replayed.
        await jicopsNative.acknowledgeLocationSamples({ ids: persistedIds });
        if (samples.length < 250) break;
      }
    } finally {
      drainingNativeRef.current = false;
    }
  }, [user?.id, membership?.group_id, queueSignal]);

  const stop = useCallback(async () => {
    setBusy(true);
    try {
      stopRef.current?.();
      stopRef.current = null;
      if (background) await jicopsNative.stopTracking({ revoke: true });
      await initializeOfflineStore();
      if (user?.id) {
        await offlineStore.removeOperations(["location", "location_state"], user.id);
        await offlineStore.setMeta(trackingMetaKey("locationSharing", user.id), "false");
        await offlineStore.setMeta(trackingMetaKey("backgroundTracking", user.id), "false");
      }
      if (user?.id && membership?.group_id) await offline.queue("location_state", { enabled: false });
      setSharing(false);
      setBackground(false);
      setNativeState("stopped");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Location sharing could not be stopped cleanly.");
      throw reason;
    } finally {
      setBusy(false);
    }
  }, [background, user?.id, membership?.group_id, offline]);

  const start = useCallback(async () => {
    if (!user?.id || !membership?.group_id || membership.status !== "active") return;
    setBusy(true);
    setError(null);
    try {
      const permission = await requestForegroundLocationPermission();
      const granted = typeof permission === "string"
        ? permission === "granted"
        : permission.location === "granted" || permission.coarseLocation === "granted";
      if (!granted) throw new Error("Location permission was not granted.");

      const initialSignal = await getCurrentLocation();
      await initializeOfflineStore();
      await offlineStore.setMeta(trackingMetaKey("locationSharing", user.id), "true");
      await offlineStore.setMeta(trackingMetaKey("backgroundTracking", user.id), "false");
      // Queue the state transition before the first coordinate so a new
      // session cannot try to publish a location before sharing is enabled.
      await offline.queue("location_state", { enabled: true });
      await queueSignal(initialSignal);

      setSharing(true);
      setBackground(false);
      setNativeState("running");
      stopRef.current?.();
      stopRef.current = await watchForegroundLocation(
        (next) => void queueSignalRef.current(next).catch((reason) => setError(reason instanceof Error ? reason.message : "Unable to save your signal.")),
        setError,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to start location sharing.");
      setSharing(false);
    } finally {
      setBusy(false);
    }
  }, [user?.id, membership?.group_id, membership?.status, offline.queue, queueSignal]);

  const startBackground = useCallback(async (nextProfile: TrackingProfile = profile) => {
    if (!user?.id || !membership?.group_id || membership.status !== "active") return;
    setBusy(true);
    setError(null);
    try {
      const capabilities = await getNativeCapabilities();
      if (!capabilities.backgroundLocation) {
        throw new Error(capabilities.limitation || "Background tracking is not available in this build.");
      }
      const permissions = await jicopsNative.requestTrackingPermissions({ background: true });
      if (!permissions.foreground) {
        throw new Error("Precise location permission is required. Grant it in Android Settings and try again.");
      }
      if (!permissions.background) {
        throw new Error("Android 11 and later require Location permission → Allow all the time. Open Android Settings → Apps → JICOPS → Permissions → Location, select Allow all the time, then try again.");
      }

      stopRef.current?.();
      stopRef.current = null;
      await initializeOfflineStore();
      await offlineStore.setMeta(trackingMetaKey("locationSharing", user.id), "true");
      await offlineStore.setMeta(trackingMetaKey("backgroundTracking", user.id), "true");
      await offline.queue("location_state", { enabled: true });
      const result = await jicopsNative.startTracking({ profile: nextProfile });
      if (result.state !== "running") {
        throw new Error("Android did not start the location foreground service. Check location and notification permissions, then retry.");
      }
      setProfileState(nextProfile);
      setSharing(true);
      setBackground(true);
      setNativeState(result.state);
      await drainNative();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to start background tracking.");
    } finally {
      setBusy(false);
    }
  }, [user?.id, membership?.group_id, membership?.status, offline.queue, profile, drainNative]);

  const pause = useCallback(async () => {
    if (background) {
      setNativeState((await jicopsNative.pauseTracking()).state);
    } else {
      stopRef.current?.();
      stopRef.current = null;
      setNativeState("paused");
    }
  }, [background]);

  const resume = useCallback(async () => {
    if (background) setNativeState((await jicopsNative.resumeTracking()).state);
    else await start();
  }, [background, start]);

  const setProfile = useCallback(async (next: TrackingProfile) => {
    if (!user?.id) return;
    await initializeOfflineStore();
    await offlineStore.setMeta(trackingMetaKey("trackingProfile", user.id), next);
    setProfileState(next);
    if (background && nativeState === "running") await startBackground(next);
  }, [user?.id, background, nativeState, startBackground]);

  // Keep lifecycle callbacks fresh without tearing down the native event
  // listeners or foreground GPS watcher on every OfflineContext state change.
  useEffect(() => { startRef.current = start; }, [start]);
  useEffect(() => { drainNativeRef.current = drainNative; }, [drainNative]);
  useEffect(() => { queueSignalRef.current = queueSignal; }, [queueSignal]);

  useEffect(() => {
    let active = true;
    let locationHandle: { remove: () => Promise<void> } | undefined;
    let stateHandle: { remove: () => Promise<void> } | undefined;

    void getNativeCapabilities().then((capabilities) => {
      if (!active) return;
      setBackgroundAvailable(capabilities.backgroundLocation);
      setLimitation(capabilities.limitation);
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : "Device capabilities could not be checked.");
    });

    void initializeOfflineStore().then(async () => {
      if (!active) return;
      if (!user?.id) return;
      const preferenceKey = trackingMetaKey("locationSharing", user.id);
      const savedPreference = await offlineStore.getMeta(preferenceKey);
      const legacyPreference = await offlineStore.getMeta("locationSharing");
      if ((savedPreference === undefined || savedPreference === null) && legacyPreference !== undefined && legacyPreference !== null) {
        // The old preference was device-global and cannot safely be assigned
        // to this profile. Stop a potentially restored native session and ask
        // this member to opt in explicitly from My Identity.
        await offlineStore.setMeta(preferenceKey, "false");
        await offlineStore.setMeta(trackingMetaKey("backgroundTracking", user.id), "false");
        await jicopsNative.stopTracking({ revoke: true }).catch(() => undefined);
        if (active) {
          setSharing(false);
          setBackground(false);
          setNativeState("stopped");
        }
        return;
      }

      const savedProfile = await offlineStore.getMeta(trackingMetaKey("trackingProfile", user.id)) as TrackingProfile | undefined;
      if (savedProfile && active) setProfileState(savedProfile);

      if (await offlineStore.getMeta(trackingMetaKey("backgroundTracking", user.id)) === "true") {
        const status = await jicopsNative.getTrackingStatus().catch(() => null);
        if (!active) return;
        if (status?.state === "running" || status?.state === "paused") {
          setSharing(true);
          setBackground(true);
          setNativeState(status.state);
          await drainNativeRef.current();
        }
      } else if (await offlineStore.getMeta(trackingMetaKey("locationSharing", user.id)) === "true" && active && !stopRef.current) {
        await startRef.current();
      }
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : "Saved tracking state could not be restored.");
    });

    void jicopsNative.addListener("locationSample", () => {
      void drainNativeRef.current().catch((reason) => {
        if (active) setError(reason instanceof Error ? reason.message : "Native location samples could not be saved locally.");
      });
    }).then((handle) => {
      if (active) locationHandle = handle;
      else void handle.remove();
    }).catch(() => undefined);

    void jicopsNative.addListener("trackingStateChanged", ({ state }) => {
      if (active) {
        setNativeState(state);
        if (state === "permission_required" || state === "unavailable") {
          setSharing(false);
          setBackground(false);
          setError("Android stopped background tracking. Recheck location permission, notification permission and device location settings.");
        }
      }
    }).then((handle) => {
      if (active) stateHandle = handle;
      else void handle.remove();
    }).catch(() => undefined);

    return () => {
      active = false;
      stopRef.current?.();
      stopRef.current = null;
      void locationHandle?.remove();
      void stateHandle?.remove();
    };
  }, [user?.id, membership?.group_id, membership?.status]);

  useEffect(() => {
    if (!user && background) {
      void jicopsNative.stopTracking({ revoke: true }).finally(() => {
        setBackground(false);
        setSharing(false);
        setNativeState("stopped");
      });
    }
  }, [user?.id, background]);

  const value = useMemo(() => ({
    sharing, background, nativeState, profile, signal, error, busy,
    backgroundAvailable, limitation, start, startBackground, pause, resume, stop, setProfile,
  }), [sharing, background, nativeState, profile, signal, error, busy, backgroundAvailable, limitation, start, startBackground, pause, resume, stop, setProfile]);

  return <TrackingContext.Provider value={value}>{children}</TrackingContext.Provider>;
}

export function useTracking() {
  const value = useContext(TrackingContext);
  if (!value) throw new Error("useTracking must be used inside TrackingProvider");
  return value;
}
