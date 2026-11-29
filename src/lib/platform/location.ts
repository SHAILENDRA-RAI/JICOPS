import { Capacitor } from "@capacitor/core";
import { Geolocation, type Position } from "@capacitor/geolocation";

export type LocationSignal = {
  latitude: number;
  longitude: number;
  accuracyM: number;
  capturedAt: string;
  /** Degrees clockwise from true north; null when the device cannot determine it. */
  heading?: number | null;
  /** Speed in metres per second; null when unavailable. */
  speed?: number | null;
};

function toSignal(position: Position): LocationSignal {
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracyM: position.coords.accuracy,
    capturedAt: new Date(position.timestamp).toISOString(),
    heading: position.coords.heading,
    speed: position.coords.speed,
  };
}

export async function requestForegroundLocationPermission() {
  if (Capacitor.isNativePlatform()) return Geolocation.requestPermissions({ permissions: ["location"] });
  return new Promise<PermissionState>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve("granted"),
      (error) => resolve(error.code === error.PERMISSION_DENIED ? "denied" : "prompt"),
      { enableHighAccuracy: true, timeout: 12000 }
    );
  });
}

export async function watchForegroundLocation(onSignal: (signal: LocationSignal) => void, onError: (message: string) => void) {
  if (Capacitor.isNativePlatform()) {
    const id = await Geolocation.watchPosition(
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
      (position, error) => position ? onSignal(toSignal(position)) : onError(error?.message ?? "Location unavailable")
    );
    return () => Geolocation.clearWatch({ id });
  }
  const id = navigator.geolocation.watchPosition(
    (position) => onSignal(toSignal(position as Position)),
    (error) => onError(error.message),
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
  );
  return () => navigator.geolocation.clearWatch(id);
}

export async function getCurrentLocation(): Promise<LocationSignal> {
  const position = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 });
  return toSignal(position);
}
