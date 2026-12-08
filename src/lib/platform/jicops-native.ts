import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export type TrackingProfile = "battery" | "balanced" | "active";
export type NativeTrackingState = "stopped" | "running" | "paused" | "permission_required" | "unavailable";

export type NativeLocationSample = {
  id: string;
  latitude: number;
  longitude: number;
  accuracyM: number;
  capturedAt: string;
  sequence: number;
};

type NativeCapabilities = {
  backgroundLocation: boolean;
  bluetoothMesh: boolean;
  platform: string;
  limitation?: string;
};

interface JicopsNativePlugin {
  getCapabilities(): Promise<NativeCapabilities>;
  getTrackingStatus(): Promise<{ state: NativeTrackingState; profile: TrackingProfile; queuedSamples: number }>;
  requestTrackingPermissions(options: { background: boolean }): Promise<{ foreground: boolean; background: boolean }>;
  startTracking(options: { profile: TrackingProfile }): Promise<{ state: NativeTrackingState }>;
  pauseTracking(): Promise<{ state: NativeTrackingState }>;
  resumeTracking(): Promise<{ state: NativeTrackingState }>;
  stopTracking(options: { revoke: boolean }): Promise<{ state: NativeTrackingState }>;
  /** Returns leased samples. They remain native-persisted until acknowledged. */
  drainLocationSamples(options: { limit: number }): Promise<{ samples: NativeLocationSample[] }>;
  /** Deletes native samples only after JS has persisted them in the shared offline queue. */
  acknowledgeLocationSamples(options: { ids: string[] }): Promise<{ acknowledged: number }>;
  startCompass(): Promise<{ available: boolean }>;
  stopCompass(): Promise<{ stopped: boolean }>;
  addListener(
    eventName: "locationSample" | "trackingStateChanged" | "compassHeading",
    listener: (event: any) => void,
  ): Promise<PluginListenerHandle>;
}

const plugin = registerPlugin<JicopsNativePlugin>("JicopsNative");
const backgroundBuildEnabled = import.meta.env.VITE_ENABLE_NATIVE_BACKGROUND_LOCATION === "true";
const meshBuildEnabled = import.meta.env.VITE_ENABLE_MESH_BETA === "true";

export const nativeCapabilityFlags = {
  backgroundLocation: backgroundBuildEnabled,
  mesh: meshBuildEnabled,
} as const;

export async function getNativeCapabilities(): Promise<NativeCapabilities> {
  if (!Capacitor.isNativePlatform()) {
    return { backgroundLocation: false, bluetoothMesh: false, platform: "web", limitation: "Web and PWA builds cannot guarantee locked-screen tracking or BLE mesh." };
  }
  try {
    const result = await plugin.getCapabilities();
    return {
      ...result,
      backgroundLocation: result.backgroundLocation && backgroundBuildEnabled,
      bluetoothMesh: result.bluetoothMesh && meshBuildEnabled,
      limitation: !backgroundBuildEnabled ? "Native background tracking is installed but remains behind the device-test rollout gate." : result.limitation,
    };
  } catch {
    return { backgroundLocation: false, bluetoothMesh: false, platform: Capacitor.getPlatform(), limitation: "The native JICOPS capability bridge is not available in this build." };
  }
}

export const jicopsNative = plugin;
