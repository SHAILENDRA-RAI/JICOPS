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
import {
  getCurrentLocation,
  requestForegroundLocationPermission,
  watchForegroundLocation,
  type LocationSignal,
} from "../lib/platform/location";

const MIN_DISTANCE_M = 20;
const MAX_INTERVAL_MS = 30_000;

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
    if (!user || !membership?.group_id) return;
    const { samples } = await jicopsNative.drainLocationSamples({ limit: 250 });
    for (const sample of samples) {
      await queueSignal({ latitude: sample.latitude, longitude: sample.longitude, accuracyM: sample.accuracyM, capturedAt: sample.capturedAt }, sample.id);
    }
  }, [user, membership?.group_id, queueSignal]);

  const stop = useCallback(async () => {
    setBusy(true);
    try {
      stopRef.current?.();
      stopRef.current = null;
      if (background) await jicopsNative.stopTracking({ revoke: true });
      await initializeOfflineStore();
      if (user) await offlineStore.removeOperations(["location", "location_state"], user.id);
      await offlineStore.setMeta("locationSharing", "false");
      await offlineStore.setMeta("backgroundTracking", "false");
      if (user && membership?.group_id) await offline.queue("location_state", { enabled: false });
      setSharing(false);
      setBackground(false);
      setNativeState("stopped");
    } finally {
      setBusy(false);
    }
  }, [background, user, membership?.group_id, offline]);

  const start = useCallback(async () => {
    if (!user || !membership?.group_id || membership.status !== "active") return;
    setBusy(true);
    setError(null);
    try {
      const permission = await requestForegroundLocationPermission();
      const granted = typeof permission === "string" ? permission === "granted" : permission.location === "granted" || permission.coarseLocation === "granted";
      if (!granted) throw new Error("Location permission was not granted.");
      const initialSignal = await getCurrentLocation();
      await queueSignal(initialSignal);
      await initializeOfflineStore();
      await offlineStore.setMeta("locationSharing", "true");
      await offlineStore.setMeta("backgroundTracking", "false");
      await offline.queue("location_state", { enabled: true });
      setSharing(true);
      setBackground(false);
      setNativeState("running");
      stopRef.current?.();
      stopRef.current = await watchForegroundLocation(
        (next) => void queueSignal(next).catch((reason) => setError(reason instanceof Error ? reason.message : "Unable to save your signal.")),
        setError,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to start location sharing.");
      setSharing(false);
    } finally {
      setBusy(false);
    }
  }, [user, membership, offline, queueSignal]);

  const startBackground = useCallback(async (nextProfile: TrackingProfile = profile) => {
    if (!user || !membership?.group_id || membership.status !== "active") return;
    setBusy(true);
    setError(null);
    try {
      const capabilities = await getNativeCapabilities();
      if (!capabilities.backgroundLocation) throw new Error(capabilities.limitation || "Background tracking is not available in this build.");
      const permissions = await jicopsNative.requestTrackingPermissions({ background: true });
      if (!permissions.foreground || !permissions.background) throw new Error("Always/background location permission was not granted.");
      stopRef.current?.();
      stopRef.current = null;
      await initializeOfflineStore();
      await offlineStore.setMeta("locationSharing", "true");
      await offlineStore.setMeta("backgroundTracking", "true");
      await offline.queue("location_state", { enabled: true });
      const result = await jicopsNative.startTracking({ profile: nextProfile });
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
  }, [user, membership, offline, profile, drainNative]);

  const pause = useCallback(async () => {
    if (background) setNativeState((await jicopsNative.pauseTracking()).state);
    else {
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
    setProfileState(next);
    await offlineStore.setMeta("trackingProfile", next);
    if (background && nativeState === "running") await startBackground(next);
  }, [background, nativeState, startBackground]);

  useEffect(() => {
    void getNativeCapabilities().then((capabilities) => {
      setBackgroundAvailable(capabilities.backgroundLocation);
      setLimitation(capabilities.limitation);
    });
    void initializeOfflineStore().then(async () => {
      const savedProfile = await offlineStore.getMeta("trackingProfile") as TrackingProfile | undefined;
      if (savedProfile) setProfileState(savedProfile);
      if (await offlineStore.getMeta("backgroundTracking") === "true") {
        const status = await jicopsNative.getTrackingStatus().catch(() => null);
        if (status?.state === "running" || status?.state === "paused") {
          setSharing(true);
          setBackground(true);
          setNativeState(status.state);
          await drainNative();
        }
      } else if (await offlineStore.getMeta("locationSharing") === "true" && !stopRef.current) {
        await start();
      }
    });
    let locationHandle: { remove: () => Promise<void> } | undefined;
    let stateHandle: { remove: () => Promise<void> } | undefined;
    void jicopsNative.addListener("locationSample", () => void drainNative()).then((handle) => { locationHandle = handle; }).catch(() => undefined);
    void jicopsNative.addListener("trackingStateChanged", ({ state }) => setNativeState(state)).then((handle) => { stateHandle = handle; }).catch(() => undefined);
    return () => {
      stopRef.current?.();
      void locationHandle?.remove();
      void stateHandle?.remove();
    };
  }, [start, drainNative]);

  useEffect(() => {
    if (!user && background) {
      void jicopsNative.stopTracking({ revoke: true }).finally(() => {
        setBackground(false);
        setSharing(false);
        setNativeState("stopped");
      });
    }
  }, [user, background]);

  const value = useMemo(() => ({ sharing, background, nativeState, profile, signal, error, busy, backgroundAvailable, limitation, start, startBackground, pause, resume, stop, setProfile }), [sharing, background, nativeState, profile, signal, error, busy, backgroundAvailable, limitation, start, startBackground, pause, resume, stop, setProfile]);
  return <TrackingContext.Provider value={value}>{children}</TrackingContext.Provider>;
}

export function useTracking() {
  const value = useContext(TrackingContext);
  if (!value) throw new Error("useTracking must be used inside TrackingProvider");
  return value;
}
