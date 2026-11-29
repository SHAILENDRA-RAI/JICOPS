import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import {
  Compass,
  Crosshair,
  LocateFixed,
  Minus,
  Plus,
  RefreshCw,
  Route as RouteIcon,
} from "lucide-react";
import type { Member } from "../types";
import { jicopsNative } from "../lib/platform/jicops-native";
import {
  getCurrentLocation,
  requestForegroundLocationPermission,
  watchForegroundLocation,
  type LocationSignal,
} from "../lib/platform/location";
import "../styles/map-navigation-fix.css";
import "../styles/sense-final.css";
import "../styles/sense-controls-direction.css";

type Coordinates = [number, number];
type CompassStatus =
  | "inactive"
  | "permission-required"
  | "starting"
  | "active"
  | "denied"
  | "unavailable";
type CompassOrientationEvent = DeviceOrientationEvent & {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
};
type DeviceOrientationApi = {
  requestPermission?: (absolute?: boolean) => Promise<PermissionState>;
};
type RouteStatus = "idle" | "locating" | "routing" | "ready" | "error";
type RouteRequest = { origin: Coordinates; destination: Coordinates };
type OsrmManeuver = {
  type: string;
  modifier?: string;
  location: [number, number];
  exit?: number;
};
type OsrmStep = {
  distance: number;
  duration: number;
  name?: string;
  ref?: string;
  maneuver: OsrmManeuver;
};
type OsrmRoute = {
  distance: number;
  duration: number;
  geometry?: { coordinates?: Array<[number, number]> };
  legs?: Array<{ steps?: OsrmStep[] }>;
};
type RouteInstruction = { label: string; pathIndex: number };
type TurnCard = { label: string; distance: number };
type Props = {
  people: Member[];
  selected?: Member | null;
  onSelect?: (member: Member) => void;
  followTarget?: Member | null;
  onStopFocus?: () => void;
  onOwnPosition?: (position: Coordinates) => void;
  compact?: boolean;
};

const ROUTE_MIN_INTERVAL_MS = 3_000;
const ROUTE_MIN_MOVEMENT_M = 18;
const ROUTE_MAX_SILENCE_MS = 15_000;
const ROUTE_TIMEOUT_MS = 18_000;
const DEFAULT_WALK_ROUTER = "https://valhalla1.openstreetmap.de/route";
const COMPASS_START_TIMEOUT_MS = 4_500;
const COMPASS_HEADING_SMOOTHING = 0.42;
let leafletPromise: Promise<any> | null = null;

function loadLeaflet(): Promise<any> {
  const currentLeaflet = (window as any).L;
  if (currentLeaflet?.markerClusterGroup) return Promise.resolve(currentLeaflet);
  if (leafletPromise) return leafletPromise;

  const addStyles = (id: string, href: string) => {
    if (document.getElementById(id)) return;
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  };

  const loadScript = (id: string, src: string, ready: () => boolean) => {
    if (ready()) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      let script = document.getElementById(id) as HTMLScriptElement | null;
      if (script) {
        if (script.dataset.loaded === "true") {
          ready()
            ? resolve()
            : reject(new Error("Map script did not initialise."));
          return;
        }
        script.addEventListener("load", () => resolve(), { once: true });
        script.addEventListener("error", () => reject(new Error("Map script did not load.")), { once: true });
        return;
      }

      script = document.createElement("script");
      script.id = id;
      script.src = src;
      script.async = true;
      script.addEventListener(
        "load",
        () => {
          script!.dataset.loaded = "true";
          resolve();
        },
        { once: true },
      );
      script.addEventListener(
        "error",
        () => {
          script!.remove();
          reject(new Error("Map library could not load."));
        },
        { once: true },
      );
      document.body.appendChild(script);
    });
  };

  leafletPromise = (async () => {
    addStyles("jicops-leaflet-css", "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css");
    await loadScript(
      "jicops-leaflet-script",
      "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
      () => Boolean((window as any).L),
    );

    const L = (window as any).L;
    if (!L) throw new Error("Leaflet did not initialise.");

    addStyles(
      "jicops-cluster-css",
      "https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css",
    );
    addStyles(
      "jicops-cluster-default-css",
      "https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.Default.css",
    );

    try {
      await loadScript(
        "jicops-markercluster-script",
        "https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js",
        () => typeof L.markerClusterGroup === "function",
      );
    } catch (reason) {
      console.warn("JICOPS marker clustering unavailable:", reason);
    }
    return L;
  })().catch((reason) => {
    leafletPromise = null;
    throw reason;
  });

  return leafletPromise;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[character]!);
}

function createMemberIcon(L: any, member: Member, selected: boolean) {
  const initials = escapeHtml(member.initials || "JC");
  const hasPhoto = Boolean(member.photo?.trim());
  const photo = hasPhoto
    ? `<img src="${escapeHtml(member.photo)}" alt="" loading="eager" onerror="this.parentElement.classList.add('image-failed');this.remove()" />`
    : "";

  return L.divIcon({
    className: "jic-leaflet-icon",
    html: `<div class="jic-map-pin ${member.sharing} ${selected ? "selected" : ""} ${hasPhoto ? "has-photo" : ""}"><span>${initials}</span>${photo}</div>`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });
}

function permissionGranted(
  permission: Awaited<ReturnType<typeof requestForegroundLocationPermission>>,
) {
  return typeof permission === "string"
    ? permission === "granted"
    : permission.location === "granted" || permission.coarseLocation === "granted";
}

function distanceMeters(a: Coordinates, b: Coordinates) {
  const radius = 6_371_000;
  const radians = (value: number) => (value * Math.PI) / 180;
  const dLat = radians(b[0] - a[0]);
  const dLng = radians(b[1] - a[1]);
  const lat1 = radians(a[0]);
  const lat2 = radians(b[0]);
  const value =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.sqrt(value));
}

function bearingBetween(from: Coordinates, to: Coordinates) {
  const radians = (value: number) => (value * Math.PI) / 180;
  const lat1 = radians(from[0]);
  const lat2 = radians(to[0]);
  const deltaLng = radians(to[1] - from[1]);
  const y = Math.sin(deltaLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function destinationPoint(
  origin: Coordinates,
  bearing: number,
  distanceM: number,
): Coordinates {
  const earthRadius = 6_371_000;
  const radians = (value: number) => (value * Math.PI) / 180;
  const degrees = (value: number) => (value * 180) / Math.PI;
  const angularDistance = distanceM / earthRadius;
  const bearingRad = radians(bearing);
  const lat1 = radians(origin[0]);
  const lon1 = radians(origin[1]);
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angularDistance) +
      Math.cos(lat1) * Math.sin(angularDistance) * Math.cos(bearingRad),
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(bearingRad) * Math.sin(angularDistance) * Math.cos(lat1),
      Math.cos(angularDistance) - Math.sin(lat1) * Math.sin(lat2),
    );
  const longitude = ((degrees(lon2) + 540) % 360) - 180;
  return [degrees(lat2), longitude];
}

function directionCone(
  origin: Coordinates,
  heading: number,
  lengthM: number,
  halfAngle: number,
): Coordinates[] {
  const arc: Coordinates[] = [];
  const segments = 20;
  for (let index = 0; index <= segments; index += 1) {
    const angle = heading - halfAngle + (2 * halfAngle * index) / segments;
    arc.push(destinationPoint(origin, angle, lengthM));
  }
  return [origin, ...arc, origin];
}

function normalizeHeading(value: number) {
  return ((value % 360) + 360) % 360;
}

/** Circular smoothing correctly handles transitions such as 359° → 0°. */
function smoothHeading(previous: number | null, next: number, weight = COMPASS_HEADING_SMOOTHING) {
  const normalizedNext = normalizeHeading(next);
  if (previous == null || !Number.isFinite(previous)) return normalizedNext;
  const difference = ((normalizedNext - previous + 540) % 360) - 180;
  return normalizeHeading(previous + difference * weight);
}

/**
 * W3C compass-heading calculation for absolute DeviceOrientation readings.
 * A nearly flat handset uses 360° - alpha; tilted handsets use all three axes.
 */
function compassHeadingFromOrientation(event: CompassOrientationEvent): number | null {
  const { alpha, beta, gamma } = event;
  if (
    typeof alpha !== "number" || !Number.isFinite(alpha) ||
    typeof beta !== "number" || !Number.isFinite(beta) ||
    typeof gamma !== "number" || !Number.isFinite(gamma)
  ) return null;

  if (Math.abs(beta) < 5 && Math.abs(gamma) < 5) {
    return normalizeHeading(360 - alpha);
  }

  const toRadians = Math.PI / 180;
  const x = beta * toRadians;
  const y = gamma * toRadians;
  const z = alpha * toRadians;
  const cX = Math.cos(x);
  const cY = Math.cos(y);
  const cZ = Math.cos(z);
  const sX = Math.sin(x);
  const sY = Math.sin(y);
  const sZ = Math.sin(z);
  const vectorX = -cZ * sY - sZ * sX * cY;
  const vectorY = -sZ * sY + cZ * sX * cY;

  if (Math.hypot(vectorX, vectorY) < 1e-6) return null;
  return normalizeHeading((Math.atan2(vectorX, vectorY) * 180) / Math.PI);
}

function formatDistance(meters: number) {
  return meters < 1_000
    ? `${Math.round(meters)} m`
    : `${(meters / 1_000).toFixed(1)} km`;
}

function getDeviceCoordinates(): Promise<Coordinates> {
  if ("geolocation" in navigator) {
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (position) => resolve([position.coords.latitude, position.coords.longitude]),
        (error) => reject(new Error(error.message || "Location unavailable.")),
        { enableHighAccuracy: true, timeout: 15_000, maximumAge: 10_000 },
      );
    });
  }
  return getCurrentLocation().then((signal) => [signal.latitude, signal.longitude]);
}

function findNearestPathIndex(path: Coordinates[], point: Coordinates) {
  let nearestIndex = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  path.forEach((candidate, index) => {
    const distance = distanceMeters(candidate, point);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestIndex = index;
    }
  });
  return nearestIndex;
}

function distanceAlongPath(path: Coordinates[], startIndex: number, endIndex: number) {
  const start = Math.max(0, Math.min(startIndex, path.length - 1));
  const end = Math.max(start, Math.min(endIndex, path.length - 1));
  let total = 0;
  for (let index = start; index < end; index += 1) {
    total += distanceMeters(path[index], path[index + 1]);
  }
  return total;
}

function instructionForStep(step: OsrmStep) {
  const { type, modifier, exit } = step.maneuver;
  const direction = (modifier || "straight").replace(/-/g, " ");
  const road = [step.ref, step.name].filter(Boolean).join(" · ");
  let instruction: string;

  switch (type) {
    case "depart":
      instruction = "Start walking";
      break;
    case "arrive":
      instruction = "You have arrived";
      break;
    case "turn":
      instruction = `Turn ${direction}`;
      break;
    case "new name":
      instruction = road ? `Continue onto ${road}` : "Continue ahead";
      break;
    case "merge":
      instruction = `Merge ${direction}`;
      break;
    case "fork":
      instruction = `Keep ${direction} at the fork`;
      break;
    case "end of road":
      instruction = `At the end of the road, turn ${direction}`;
      break;
    case "roundabout":
    case "rotary":
      instruction = `At the roundabout, take exit ${exit ?? 1}`;
      break;
    case "on ramp":
      instruction = `Take the ${direction} ramp`;
      break;
    case "off ramp":
      instruction = `Take the ${direction} exit ramp`;
      break;
    default:
      instruction = "Continue straight";
      break;
  }

  return road && !["depart", "arrive", "new name"].includes(type)
    ? `${instruction} · ${road}`
    : instruction;
}

function nextTurnCard(
  currentPosition: Coordinates,
  path: Coordinates[],
  instructions: RouteInstruction[],
): TurnCard | null {
  if (path.length < 2) return null;
  const currentPathIndex = findNearestPathIndex(path, currentPosition);
  const nextInstruction = instructions.find(
    (item) => item.pathIndex > currentPathIndex + 1,
  );
  if (nextInstruction) {
    return {
      label: nextInstruction.label,
      distance: distanceAlongPath(path, currentPathIndex, nextInstruction.pathIndex),
    };
  }
  return {
    label: "Continue to destination",
    distance: distanceAlongPath(path, currentPathIndex, path.length - 1),
  };
}

function shortestRoute(routes: OsrmRoute[]) {
  return [...routes]
    .filter(
      (route) =>
        Number.isFinite(route.distance) &&
        route.distance > 0 &&
        (route.geometry?.coordinates?.length ?? 0) >= 2,
    )
    .sort((a, b) => a.distance - b.distance)[0];
}

export function MapCanvas({
  people,
  selected = null,
  onSelect,
  followTarget = null,
  onStopFocus,
  onOwnPosition,
  compact = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const markerLayerRef = useRef<any>(null);
  const routeLayerRef = useRef<any>(null);
  const ownMarkerRef = useRef<any>(null);
  const directionShadowRef = useRef<any>(null);
  const previousOwnCoordinatesRef = useRef<Coordinates | null>(null);
  const selectHandlerRef = useRef(onSelect);
  const ownPositionHandlerRef = useRef(onOwnPosition);
  const initialFitDoneRef = useRef(false);
  const followBoundsFittedRef = useRef(false);
  const routeBoundsFittedRef = useRef(false);
  const routeTimerRef = useRef<number | null>(null);
  const routeAbortRef = useRef<AbortController | null>(null);
  const latestRouteRequestRef = useRef<RouteRequest | null>(null);
  const lastRouteRequestedAtRef = useRef(0);
  const lastRouteOriginRef = useRef<Coordinates | null>(null);
  const lastRouteDestinationRef = useRef<Coordinates | null>(null);
  const stopLocationWatchRef = useRef<(() => void) | null>(null);
  const compassCleanupRef = useRef<(() => void) | null>(null);
  const compassTimeoutRef = useRef<number | null>(null);
  const lastCompassReadingAtRef = useRef(0);
  const hasCompassRef = useRef(false);
  const routePathRef = useRef<Coordinates[]>([]);
  const routeInstructionsRef = useRef<RouteInstruction[]>([]);

  const [mapReady, setMapReady] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tileError, setTileError] = useState(false);
  const [ownCoordinates, setOwnCoordinates] = useState<Coordinates | null>(null);
  const [ownHeading, setOwnHeading] = useState<number | null>(null);
  const [routeStatus, setRouteStatus] = useState<RouteStatus>("idle");
  const [routeDistance, setRouteDistance] = useState<number | null>(null);
  const [routeDuration, setRouteDuration] = useState<number | null>(null);
  const [turnCard, setTurnCard] = useState<TurnCard | null>(null);
  const [routeRetry, setRouteRetry] = useState(0);
  const [compassStatus, setCompassStatus] = useState<CompassStatus>("inactive");

  const visibleMembers = useMemo(
    () =>
      people.filter(
        (member) =>
          member.sharing !== "paused" &&
          member.latitude != null &&
          member.longitude != null &&
          Number.isFinite(member.latitude) &&
          Number.isFinite(member.longitude),
      ),
    [people],
  );

  const followTargetKey = followTarget
    ? followTarget.profileId || `member:${followTarget.id}`
    : null;

  useEffect(() => {
    selectHandlerRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    ownPositionHandlerRef.current = onOwnPosition;
  }, [onOwnPosition]);

  const publishOwnPosition = useCallback((position: Coordinates) => {
    setOwnCoordinates(position);
    ownPositionHandlerRef.current?.(position);
  }, []);

  const stopCompass = useCallback(() => {
    compassCleanupRef.current?.();
    compassCleanupRef.current = null;
    if (compassTimeoutRef.current !== null) {
      window.clearTimeout(compassTimeoutRef.current);
      compassTimeoutRef.current = null;
    }
  }, []);

  const acceptCompassHeading = useCallback((heading: number, accuracy?: number) => {
    if (!Number.isFinite(heading) || (typeof accuracy === "number" && accuracy < 0)) return;
    const alreadyHadCompass = hasCompassRef.current;
    hasCompassRef.current = true;
    lastCompassReadingAtRef.current = Date.now();
    // The first absolute sample replaces any provisional GPS course directly.
    setOwnHeading((previous) => alreadyHadCompass
      ? smoothHeading(previous, heading)
      : normalizeHeading(heading));
    setCompassStatus("active");
    if (compassTimeoutRef.current !== null) {
      window.clearTimeout(compassTimeoutRef.current);
      compassTimeoutRef.current = null;
    }
  }, []);

  const startCompass = useCallback(async () => {
    if (compassCleanupRef.current) return;
    setCompassStatus("starting");

    // Android Capacitor builds use the native rotation-vector sensor. It
    // reports an absolute azimuth even when the device is not moving.
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
      try {
        const handle = await jicopsNative.addListener(
          "compassHeading",
          ({ heading, accuracy }: { heading: number; accuracy?: number }) => {
            acceptCompassHeading(heading, accuracy);
          },
        );
        compassCleanupRef.current = () => {
          void handle.remove();
          void jicopsNative.stopCompass().catch(() => undefined);
        };
        const result = await jicopsNative.startCompass();
        if (result.available) {
          const startedAt = Date.now();
          compassTimeoutRef.current = window.setTimeout(() => {
            if (lastCompassReadingAtRef.current < startedAt) setCompassStatus("unavailable");
            compassTimeoutRef.current = null;
          }, COMPASS_START_TIMEOUT_MS);
          return;
        }
        stopCompass();
      } catch (reason) {
        console.warn("JICOPS native compass unavailable; trying browser sensors:", reason);
        stopCompass();
      }
    }

    const OrientationApi = (window as unknown as {
      DeviceOrientationEvent?: DeviceOrientationApi;
    }).DeviceOrientationEvent;
    if (!OrientationApi) {
      setCompassStatus("unavailable");
      return;
    }

    // iOS Safari requires this permission request to run from a user tap.
    if (typeof OrientationApi.requestPermission === "function") {
      try {
        const permission = await OrientationApi.requestPermission(true);
        if (permission !== "granted") {
          setCompassStatus("denied");
          return;
        }
      } catch {
        setCompassStatus("denied");
        return;
      }
    }

    const startedAt = Date.now();
    const handleOrientation = (rawEvent: Event) => {
      const event = rawEvent as CompassOrientationEvent;
      let heading: number | null = null;
      let accuracy: number | undefined;

      // Safari exposes an absolute magnetic-north heading in this field.
      if (
        typeof event.webkitCompassHeading === "number" &&
        Number.isFinite(event.webkitCompassHeading) &&
        event.webkitCompassHeading >= 0 &&
        (event.webkitCompassAccuracy == null || event.webkitCompassAccuracy >= 0)
      ) {
        heading = normalizeHeading(event.webkitCompassHeading);
        accuracy = event.webkitCompassAccuracy;
      } else if (event.absolute || rawEvent.type === "deviceorientationabsolute") {
        heading = compassHeadingFromOrientation(event);
      }

      // Relative alpha is deliberately ignored: it is not referenced to north.
      if (heading != null) acceptCompassHeading(heading, accuracy);
    };

    window.addEventListener("deviceorientationabsolute", handleOrientation, true);
    window.addEventListener("deviceorientation", handleOrientation, true);
    compassCleanupRef.current = () => {
      window.removeEventListener("deviceorientationabsolute", handleOrientation, true);
      window.removeEventListener("deviceorientation", handleOrientation, true);
    };

    compassTimeoutRef.current = window.setTimeout(() => {
      if (lastCompassReadingAtRef.current < startedAt) setCompassStatus("unavailable");
      compassTimeoutRef.current = null;
    }, COMPASS_START_TIMEOUT_MS);
  }, [acceptCompassHeading, stopCompass]);

  const acceptOwnSignal = useCallback(
    (signal: LocationSignal) => {
      const next: Coordinates = [signal.latitude, signal.longitude];
      const previous = previousOwnCoordinatesRef.current;
      const gpsHeading = signal.heading;
      const compassIsFresh = hasCompassRef.current &&
        Date.now() - lastCompassReadingAtRef.current < 8_000;

      // GPS course is only a fallback. The compass remains authoritative
      // while the user rotates the handset without walking.
      if (!compassIsFresh &&
        typeof gpsHeading === "number" &&
        Number.isFinite(gpsHeading) &&
        gpsHeading >= 0 &&
        gpsHeading <= 360 &&
        (signal.speed == null || signal.speed > 0.4)
      ) {
        setOwnHeading((current) => smoothHeading(current, gpsHeading, 0.2));
      } else if (!compassIsFresh && previous && distanceMeters(previous, next) >= 4) {
        setOwnHeading((current) => smoothHeading(current, bearingBetween(previous, next), 0.2));
      }

      previousOwnCoordinatesRef.current = next;
      publishOwnPosition(next);
    },
    [publishOwnPosition],
  );

  // Start an independent compass stream for the entire Focus session. This
  // effect is keyed by the target identity, not each incoming GPS update.
  useEffect(() => {
    if (!followTargetKey) {
      setCompassStatus("inactive");
      return;
    }

    hasCompassRef.current = false;
    lastCompassReadingAtRef.current = 0;
    const OrientationApi = (window as unknown as {
      DeviceOrientationEvent?: DeviceOrientationApi;
    }).DeviceOrientationEvent;
    const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";

    if (!isNativeAndroid && typeof OrientationApi?.requestPermission === "function") {
      setCompassStatus("permission-required");
    } else {
      void startCompass();
    }

    return () => {
      stopCompass();
      hasCompassRef.current = false;
      lastCompassReadingAtRef.current = 0;
    };
  }, [followTargetKey, startCompass, stopCompass]);

  // Initialise Leaflet once. Route and crew markers use separate layers so a
  // crew refresh can never clear an active navigation line.
  useEffect(() => {
    let disposed = false;
    let observer: ResizeObserver | undefined;

    async function initialise() {
      try {
        const L = await loadLeaflet();
        if (disposed || !containerRef.current) return;

        const map = L.map(containerRef.current, {
          center: [22.9734, 78.6569],
          zoom: 5,
          zoomControl: false,
          scrollWheelZoom: true,
          preferCanvas: true,
        });
        const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
          updateWhenIdle: true,
          keepBuffer: 2,
        });
        tiles.on("tileerror", () => setTileError(true));
        tiles.on("load", () => setTileError(false));
        tiles.addTo(map);
        mapRef.current = map;

        const markerLayer =
          typeof L.markerClusterGroup === "function"
            ? L.markerClusterGroup({
                maxClusterRadius: 55,
                spiderfyOnMaxZoom: true,
                zoomToBoundsOnClick: true,
                showCoverageOnHover: false,
                iconCreateFunction: (cluster: any) =>
                  L.divIcon({
                    className: "jic-cluster-icon",
                    html: `<span class="jic-map-cluster">${cluster.getChildCount()}</span>`,
                    iconSize: [48, 48],
                    iconAnchor: [24, 24],
                  }),
              })
            : L.layerGroup();
        const routeLayer = L.layerGroup();
        markerLayer.addTo(map);
        routeLayer.addTo(map);
        markerLayerRef.current = markerLayer;
        routeLayerRef.current = routeLayer;

        observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
        observer.observe(containerRef.current);
        setMapReady(true);
        requestAnimationFrame(() => {
          if (!disposed) map.invalidateSize({ pan: false });
        });
      } catch (reason) {
        if (!disposed) {
          setError(reason instanceof Error ? reason.message : "Map initialisation failed.");
        }
      }
    }

    void initialise();

    return () => {
      disposed = true;
      observer?.disconnect();
      if (routeTimerRef.current !== null) window.clearTimeout(routeTimerRef.current);
      routeAbortRef.current?.abort();
      stopLocationWatchRef.current?.();
      directionShadowRef.current = null;
      previousOwnCoordinatesRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
      markerLayerRef.current = null;
      routeLayerRef.current = null;
      ownMarkerRef.current = null;
      routePathRef.current = [];
      routeInstructionsRef.current = [];
      initialFitDoneRef.current = false;
    };
  }, []);

  // Rebuild crew markers when Realtime data, member locations or photo URLs
  // change. Photo markers render the portrait without initials on top.
  useEffect(() => {
    const L = (window as any).L;
    const map = mapRef.current;
    const layer = markerLayerRef.current;
    if (!mapReady || !L || !map || !layer) return;

    layer.clearLayers();
    visibleMembers.forEach((member) => {
      const marker = L.marker([member.latitude!, member.longitude!], {
        icon: createMemberIcon(
          L,
          member,
          selected?.id === member.id || followTarget?.id === member.id,
        ),
        title: member.name,
        riseOnHover: true,
      }).addTo(layer);

      marker.on("click", () => selectHandlerRef.current?.(member));
      const tooltip = document.createElement("span");
      tooltip.textContent = `${member.name} · ${member.sharing === "live" ? "Live" : "Last known"}`;
      marker.bindTooltip(tooltip);
    });

    if (!initialFitDoneRef.current && visibleMembers.length > 0) {
      const positions = visibleMembers.map(
        (member) => [member.latitude!, member.longitude!] as Coordinates,
      );
      if (positions.length === 1) map.setView(positions[0], 16);
      else {
        map.fitBounds(L.latLngBounds(positions).pad(0.18), {
          maxZoom: 16,
          animate: false,
        });
      }
      initialFitDoneRef.current = true;
    }
  }, [mapReady, visibleMembers, selected?.id, followTarget?.id]);

  // Normal selection zooms to a member. Focus mode performs its own two-point fit.
  useEffect(() => {
    if (
      !mapReady ||
      !mapRef.current ||
      !selected ||
      followTarget ||
      selected.latitude == null ||
      selected.longitude == null
    ) {
      return;
    }

    mapRef.current.flyTo(
      [selected.latitude, selected.longitude],
      Math.max(mapRef.current.getZoom(), 16),
      { duration: 0.55 },
    );
  }, [mapReady, selected?.id, selected?.latitude, selected?.longitude, followTargetKey]);

  // Focus GPS is local-only. It never publishes this device's position to
  // Supabase from the map component; only the existing tracking service does.
  useEffect(() => {
    if (!mapReady || !followTarget) return;

    let cancelled = false;
    let stopWatching: (() => void) | null = null;

    followBoundsFittedRef.current = false;
    routeBoundsFittedRef.current = false;
    routeAbortRef.current?.abort();
    routeLayerRef.current?.clearLayers();
    routePathRef.current = [];
    routeInstructionsRef.current = [];
    latestRouteRequestRef.current = null;
    lastRouteOriginRef.current = null;
    lastRouteDestinationRef.current = null;
    lastRouteRequestedAtRef.current = 0;
    setOwnHeading(null);
    previousOwnCoordinatesRef.current = null;
    setRouteDistance(null);
    setRouteDuration(null);
    setTurnCard(null);
    setRouteStatus("locating");

    async function beginWatch() {
      try {
        const permission = await requestForegroundLocationPermission();
        if (!permissionGranted(permission)) {
          throw new Error("Location permission is required for Focus.");
        }

        const firstSignal = await getCurrentLocation();
        if (cancelled) return;
        acceptOwnSignal(firstSignal);

        const stop = await watchForegroundLocation(
          (signal) => {
            if (!cancelled) acceptOwnSignal(signal);
          },
          (message) => {
            if (!cancelled) {
              setRouteStatus("error");
              console.warn("JICOPS Focus GPS:", message);
            }
          },
        );

        if (cancelled) {
          stop();
        } else {
          stopWatching = stop;
          stopLocationWatchRef.current = stop;
        }
      } catch (reason) {
        if (!cancelled) {
          setRouteStatus("error");
          console.warn("JICOPS Focus GPS unavailable:", reason);
        }
      }
    }

    void beginWatch();
    return () => {
      cancelled = true;
      stopWatching?.();
      if (stopLocationWatchRef.current === stopWatching) {
        stopLocationWatchRef.current = null;
      }
    };
  }, [mapReady, followTargetKey, acceptOwnSignal]);

  // Keep the private blue location dot in sync with this phone's GPS position.
  useEffect(() => {
    const L = (window as any).L;
    const map = mapRef.current;
    if (!mapReady || !L || !map || !ownCoordinates) return;

    if (ownMarkerRef.current) {
      ownMarkerRef.current.setLatLng(ownCoordinates);
    } else {
      ownMarkerRef.current = L.circleMarker(ownCoordinates, {
        radius: 9,
        color: "#ffffff",
        weight: 3,
        fillColor: "#287bff",
        fillOpacity: 1,
      }).addTo(map);
      const tooltip = document.createElement("span");
      tooltip.textContent = "Your device · Private to this device";
      ownMarkerRef.current.bindTooltip(tooltip);
    }

    if (
      followTarget?.latitude != null &&
      followTarget.longitude != null &&
      !followBoundsFittedRef.current
    ) {
      map.fitBounds(
        L.latLngBounds([
          ownCoordinates,
          [followTarget.latitude, followTarget.longitude],
        ]).pad(0.2),
        { maxZoom: 16, animate: true },
      );
      followBoundsFittedRef.current = true;
    }
  }, [mapReady, ownCoordinates, followTarget?.id, followTarget?.latitude, followTarget?.longitude]);

  // Show a translucent navigation fan in front of the private GPS marker.
  // The absolute compass updates this independently of the GPS location.
  useEffect(() => {
    const L = (window as any).L;
    const map = mapRef.current;

    if (
      !mapReady ||
      !L ||
      !map ||
      !followTarget ||
      !ownCoordinates ||
      ownHeading == null ||
      !Number.isFinite(ownHeading)
    ) {
      if (directionShadowRef.current && map) {
        map.removeLayer(directionShadowRef.current);
        directionShadowRef.current = null;
      }
      return;
    }

    if (!directionShadowRef.current) {
      directionShadowRef.current = L.layerGroup().addTo(map);
    }

    const shadowLayer = directionShadowRef.current;
    shadowLayer.clearLayers();

    L.polygon(directionCone(ownCoordinates, ownHeading, 82, 34), {
      stroke: false,
      fillColor: "#3b82f6",
      fillOpacity: 0.13,
      className: "jic-direction-cone-outer",
    }).addTo(shadowLayer);

    L.polygon(directionCone(ownCoordinates, ownHeading, 54, 23), {
      stroke: false,
      fillColor: "#60a5fa",
      fillOpacity: 0.19,
      className: "jic-direction-cone-inner",
    }).addTo(shadowLayer);

    // Keep the blue location dot above the translucent direction fan.
    ownMarkerRef.current?.bringToFront?.();
  }, [mapReady, followTargetKey, ownCoordinates?.[0], ownCoordinates?.[1], ownHeading]);

  // Recalculate the walking route only after either endpoint has moved enough
  // or the current route has been quiet for the refresh interval.
  useEffect(() => {
    if (!mapReady || !followTarget || !ownCoordinates) return;

    if (followTarget.latitude == null || followTarget.longitude == null) {
      setRouteStatus("error");
      setRouteDistance(null);
      setRouteDuration(null);
      setTurnCard(null);
      routePathRef.current = [];
      routeInstructionsRef.current = [];
      routeLayerRef.current?.clearLayers();
      return;
    }

    const origin = ownCoordinates;
    const destination: Coordinates = [followTarget.latitude, followTarget.longitude];
    const previousOrigin = lastRouteOriginRef.current;
    const previousDestination = lastRouteDestinationRef.current;
    const movedOrigin = previousOrigin
      ? distanceMeters(previousOrigin, origin)
      : Infinity;
    const movedDestination = previousDestination
      ? distanceMeters(previousDestination, destination)
      : Infinity;
    const elapsed = Date.now() - lastRouteRequestedAtRef.current;

    if (
      previousOrigin &&
      previousDestination &&
      movedOrigin < ROUTE_MIN_MOVEMENT_M &&
      movedDestination < ROUTE_MIN_MOVEMENT_M &&
      elapsed < ROUTE_MAX_SILENCE_MS
    ) {
      return;
    }

    latestRouteRequestRef.current = { origin, destination };
    if (routeTimerRef.current !== null) return;

    const waitMs = Math.max(0, ROUTE_MIN_INTERVAL_MS - elapsed);
    routeTimerRef.current = window.setTimeout(async () => {
      routeTimerRef.current = null;
      const request = latestRouteRequestRef.current;
      const routeLayer = routeLayerRef.current;
      const map = mapRef.current;
      const L = (window as any).L;
      if (!request || !routeLayer || !map || !L) return;

      lastRouteRequestedAtRef.current = Date.now();
      lastRouteOriginRef.current = request.origin;
      lastRouteDestinationRef.current = request.destination;
      routeAbortRef.current?.abort();
      const controller = new AbortController();
      routeAbortRef.current = controller;
      const timeoutId = window.setTimeout(
        () => controller.abort(),
        ROUTE_TIMEOUT_MS,
      );
      setRouteStatus("routing");

      try {
        const routerUrl =
          import.meta.env.VITE_JICOPS_VALHALLA_URL || DEFAULT_WALK_ROUTER;
        const response = await fetch(routerUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          signal: controller.signal,
          body: JSON.stringify({
            locations: [
              {
                lat: request.origin[0],
                lon: request.origin[1],
                type: "break",
              },
              {
                lat: request.destination[0],
                lon: request.destination[1],
                type: "break",
              },
            ],
            costing: "pedestrian",
            costing_options: {
              pedestrian: {
                shortest: true,
                disable_hierarchy_pruning: true,
              },
            },
            directions_options: { units: "kilometers" },
            directions_type: "instructions",
            format: "osrm",
            shape_format: "geojson",
            alternates: 4,
          }),
        });

        if (!response.ok) {
          throw new Error(`Route service HTTP ${response.status}`);
        }

        const payload = (await response.json()) as {
          code?: string;
          routes?: OsrmRoute[];
          message?: string;
        };
        const route = shortestRoute(payload.routes ?? []);
        const coordinates = route?.geometry?.coordinates;

        if (
          !route ||
          !coordinates ||
          coordinates.length < 2 ||
          (payload.code && payload.code !== "Ok")
        ) {
          throw new Error(payload.message || "No walking path returned.");
        }
        if (latestRouteRequestRef.current !== request) return;

        const points = coordinates.map(
          ([longitude, latitude]) => [latitude, longitude] as Coordinates,
        );
        const rawSteps = (route.legs ?? []).flatMap((leg) => leg.steps ?? []);
        const instructions: RouteInstruction[] = rawSteps
          .filter(
            (step) =>
              step.maneuver?.location && step.maneuver.type !== "depart",
          )
          .map((step) => ({
            label: instructionForStep(step),
            pathIndex: findNearestPathIndex(points, [
              step.maneuver.location[1],
              step.maneuver.location[0],
            ]),
          }))
          .filter(
            (item) =>
              item.label !== "Continue straight" || item.pathIndex > 0,
          );

        routeLayer.clearLayers();
        L.polyline(points, {
          color: "#111318",
          weight: 10,
          opacity: 0.94,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(routeLayer);
        L.polyline(points, {
          color: "#ff824d",
          weight: 5,
          opacity: 1,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(routeLayer);

        routePathRef.current = points;
        routeInstructionsRef.current = instructions;
        setRouteDistance(route.distance);
        setRouteDuration(route.duration);
        setRouteStatus("ready");
        setTurnCard(nextTurnCard(request.origin, points, instructions));

        const bounds = L.latLngBounds(points);
        if (!routeBoundsFittedRef.current) {
          map.fitBounds(bounds.pad(0.16), { maxZoom: 17, animate: true });
          routeBoundsFittedRef.current = true;
        } else {
          map.panTo(bounds.getCenter(), { animate: true, duration: 0.3 });
        }
      } catch (reason) {
        if (latestRouteRequestRef.current !== request) return;
        if (
          controller.signal.aborted &&
          routeAbortRef.current !== controller
        ) {
          return;
        }

        // Never draw a straight line and label it as navigation. Keep the last
        // valid road route during refresh failure; otherwise show no route.
        if (routePathRef.current.length < 2) {
          routeLayer.clearLayers();
          setRouteDistance(null);
          setRouteDuration(null);
          setTurnCard(null);
        }
        setRouteStatus("error");
        console.warn("JICOPS walking route failed:", reason);
      } finally {
        window.clearTimeout(timeoutId);
      }
    }, waitMs);
  }, [
    mapReady,
    followTarget?.id,
    followTarget?.latitude,
    followTarget?.longitude,
    ownCoordinates?.[0],
    ownCoordinates?.[1],
    routeRetry,
  ]);

  // As GPS moves, update the distance to the next turn along the road geometry.
  useEffect(() => {
    if (!ownCoordinates || routePathRef.current.length < 2) return;
    setTurnCard(
      nextTurnCard(
        ownCoordinates,
        routePathRef.current,
        routeInstructionsRef.current,
      ),
    );
  }, [ownCoordinates]);

  // Stop all focus resources and remove the route and direction shadow only
  // when Focus itself ends. Closing the member sheet does not stop Focus.
  useEffect(() => {
    if (followTarget) return;

    latestRouteRequestRef.current = null;
    routeAbortRef.current?.abort();
    routeAbortRef.current = null;
    if (routeTimerRef.current !== null) {
      window.clearTimeout(routeTimerRef.current);
      routeTimerRef.current = null;
    }
    routeLayerRef.current?.clearLayers();
    if (directionShadowRef.current && mapRef.current) {
      mapRef.current.removeLayer(directionShadowRef.current);
      directionShadowRef.current = null;
    }
    previousOwnCoordinatesRef.current = null;
    setOwnHeading(null);
    if (ownMarkerRef.current && mapRef.current) {
      mapRef.current.removeLayer(ownMarkerRef.current);
      ownMarkerRef.current = null;
    }
    routePathRef.current = [];
    routeInstructionsRef.current = [];
    followBoundsFittedRef.current = false;
    routeBoundsFittedRef.current = false;
    setRouteStatus("idle");
    setRouteDistance(null);
    setRouteDuration(null);
    setTurnCard(null);
    setOwnCoordinates(null);
    setRouteRetry(0);
  }, [followTargetKey]);

  const fitCrew = useCallback(() => {
    const L = (window as any).L;
    const map = mapRef.current;
    if (!map || !L) return;

    if (visibleMembers.length === 0) {
      map.setView([22.9734, 78.6569], 5);
      return;
    }

    const positions = visibleMembers.map(
      (member) => [member.latitude!, member.longitude!] as Coordinates,
    );
    if (positions.length === 1) {
      map.setView(positions[0], 16);
    } else {
      map.fitBounds(L.latLngBounds(positions).pad(0.18), {
        maxZoom: 16,
        animate: true,
      });
    }
  }, [visibleMembers]);

  const locateMe = useCallback(async () => {
    if (!mapRef.current || locating) return;
    setLocating(true);
    setError(null);

    try {
      const coordinates = await getDeviceCoordinates();
      publishOwnPosition(coordinates);
      const L = (window as any).L;

      if (ownMarkerRef.current) {
        ownMarkerRef.current.setLatLng(coordinates);
      } else {
        ownMarkerRef.current = L.circleMarker(coordinates, {
          radius: 9,
          color: "#ffffff",
          weight: 3,
          fillColor: "#287bff",
          fillOpacity: 1,
        }).addTo(mapRef.current);
        const tooltip = document.createElement("span");
        tooltip.textContent = "Your device · Private to this device";
        ownMarkerRef.current.bindTooltip(tooltip);
      }

      mapRef.current.flyTo(
        coordinates,
        Math.max(mapRef.current.getZoom(), 16),
        { duration: 0.6 },
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Location unavailable.");
    } finally {
      setLocating(false);
    }
  }, [locating, publishOwnPosition]);

  const retryRoute = () => {
    lastRouteOriginRef.current = null;
    lastRouteDestinationRef.current = null;
    lastRouteRequestedAtRef.current = 0;
    setRouteStatus("routing");
    setRouteRetry((count) => count + 1);
  };

  const summaryText =
    routeStatus === "ready" && routeDistance != null
      ? `${formatDistance(routeDistance)}${
          routeDuration == null
            ? ""
            : ` · ${Math.max(1, Math.round(routeDuration / 60))} min`
        }`
      : routeStatus === "routing"
        ? "Calculating walking route…"
        : routeStatus === "locating"
          ? "Getting your location…"
          : "Walking route unavailable";

  return (
    <div className={`map-canvas ${compact ? "compact" : ""}`}>
      <div
        ref={containerRef}
        className="jicops-map-surface"
        aria-label="JICOPS live crew map"
      />

      {visibleMembers.length === 0 && mapReady && (
        <div className="jic-map-message">
          <Crosshair size={20} />
          <b>No shared locations yet</b>
          <span>Members appear when they enable location sharing in My Identity.</span>
        </div>
      )}
      {error && <div className="jic-map-alert">{error}</div>}
      {tileError && (
        <div className="jic-map-alert">
          Some map tiles could not load. Check your connection.
        </div>
      )}

      {followTarget && (
        <div
          className={`follow-route-chip ${routeStatus}`}
          role="status"
          aria-live="polite"
        >
          <RouteIcon size={18} />
          <span className="follow-route-copy">
            <b>{summaryText}</b>
            {routeStatus === "ready" && turnCard && (
              <small>
                <strong>{turnCard.label}</strong>
                <span>
                  {turnCard.distance < 25
                    ? "Now"
                    : `In ${formatDistance(turnCard.distance)}`}
                </span>
              </small>
            )}
          </span>
          {routeStatus === "routing" && <RefreshCw size={14} className="spin" />}
          {(compassStatus === "permission-required" || compassStatus === "denied") ? (
            <button
              type="button"
              className="follow-compass-enable"
              onClick={() => void startCompass()}
              aria-label="Enable device compass"
            >
              <Compass size={13} />
              {compassStatus === "denied" ? "Allow compass" : "Enable compass"}
            </button>
          ) : compassStatus === "active" && ownHeading != null ? (
            <span
              className="follow-compass-status active"
              aria-label={`Compass heading ${Math.round(ownHeading)} degrees`}
              title="Live device compass heading"
            >
              <Compass size={13} /> {Math.round(ownHeading)}°
            </span>
          ) : compassStatus === "starting" ? (
            <span className="follow-compass-status" aria-live="polite">
              <Compass size={13} /> Sensing
            </span>
          ) : compassStatus === "unavailable" ? (
            <span className="follow-compass-status unavailable" title="Using GPS course when movement is detected">
              <Compass size={13} /> GPS heading
            </span>
          ) : null}
          {routeStatus === "error" && (
            <button
              type="button"
              className="follow-route-retry"
              onClick={retryRoute}
            >
              Retry
            </button>
          )}
          {onStopFocus && (
            <button
              type="button"
              className="follow-route-stop"
              onClick={onStopFocus}
              aria-label="Stop live focus"
            >
              Stop
            </button>
          )}
        </div>
      )}

      <div className="map-controls">
        <button
          type="button"
          onClick={() => mapRef.current?.zoomIn()}
          aria-label="Zoom in"
        >
          <Plus size={18} />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomOut()}
          aria-label="Zoom out"
        >
          <Minus size={18} />
        </button>
        <button
          type="button"
          onClick={() => void locateMe()}
          disabled={locating}
          aria-label="Locate me"
        >
          {locating ? (
            <RefreshCw size={17} className="spin" />
          ) : (
            <LocateFixed size={18} />
          )}
        </button>
      </div>

      {!compact && (
        <div className="map-tools">
          <button type="button" onClick={fitCrew}>
            <Crosshair size={16} /> Fit crew
          </button>
        </div>
      )}
    </div>
  );
}
