import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Crosshair,
  LocateFixed,
  Minus,
  Plus,
  RefreshCw,
  Route as RouteIcon,
} from "lucide-react";
import type { Member } from "../types";
import {
  getCurrentLocation,
  requestForegroundLocationPermission,
  watchForegroundLocation,
} from "../lib/platform/location";
import "../styles/member-sheet-tracking.css";

type Coordinates = [number, number];
type RouteStatus = "idle" | "locating" | "routing" | "ready" | "fallback" | "error";
type RouteRequest = { origin: Coordinates; destination: Coordinates };

type Props = {
  people: Member[];
  selected?: Member | null;
  onSelect?: (member: Member) => void;
  routeActive?: boolean;
  followTarget?: Member | null;
  onStopFocus?: () => void;
  compact?: boolean;
};

const ROUTE_MIN_INTERVAL_MS = 3_000;
const ROUTE_MIN_MOVEMENT_M = 18;
const ROUTE_MAX_SILENCE_MS = 15_000;
const DEFAULT_FOOT_ROUTER =
  "https://routing.openstreetmap.de/routed-foot/route/v1/driving";

let leafletPromise: Promise<any> | null = null;

function loadLeaflet(): Promise<any> {
  const currentLeaflet = (window as any).L;
  if (currentLeaflet?.markerClusterGroup) return Promise.resolve(currentLeaflet);
  if (leafletPromise) return leafletPromise;

  function addStyles(id: string, href: string) {
    if (document.getElementById(id)) return;
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }

  function loadScript(
    id: string,
    src: string,
    ready: () => boolean
  ): Promise<void> {
    if (ready()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let script = document.getElementById(id) as HTMLScriptElement | null;
      if (script) {
        if (script.dataset.loaded === "true") {
          ready()
            ? resolve()
            : reject(new Error("Map script did not initialise."));
          return;
        }
        script.addEventListener("load", () => resolve(), { once: true });
        script.addEventListener(
          "error",
          () => reject(new Error("Map script could not load.")),
          { once: true }
        );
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
        { once: true }
      );
      script.addEventListener(
        "error",
        () => {
          script!.remove();
          reject(new Error("Map library could not load."));
        },
        { once: true }
      );
      document.body.appendChild(script);
    });
  }

  leafletPromise = (async () => {
    addStyles(
      "jicops-leaflet-css",
      "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"
    );

    await loadScript(
      "jicops-leaflet-script",
      "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
      () => Boolean((window as any).L)
    );

    const L = (window as any).L;
    if (!L) throw new Error("Leaflet did not initialise.");

    addStyles(
      "jicops-cluster-css",
      "https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css"
    );
    addStyles(
      "jicops-cluster-default-css",
      "https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.Default.css"
    );

    try {
      await loadScript(
        "jicops-markercluster-script",
        "https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js",
        () => typeof L.markerClusterGroup === "function"
      );
    } catch (error) {
      console.warn("JICOPS map clustering unavailable:", error);
    }

    return L;
  })().catch((error) => {
    leafletPromise = null;
    throw error;
  });

  return leafletPromise;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;",
    })[character]!
  );
}

function createMemberIcon(L: any, member: Member, selected: boolean) {
  const initials = escapeHtml(member.initials || "JC");
  const photo = member.photo
    ? `<img src="${escapeHtml(member.photo)}" alt="" onerror="this.style.display='none'" />`
    : "";

  return L.divIcon({
    className: "jic-leaflet-icon",
    html: `<div class="jic-map-pin ${member.sharing} ${selected ? "selected" : ""}"><span>${initials}</span>${photo}</div>`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });
}

function permissionGranted(
  permission: Awaited<ReturnType<typeof requestForegroundLocationPermission>>
) {
  return typeof permission === "string"
    ? permission === "granted"
    : permission.location === "granted" ||
        permission.coarseLocation === "granted";
}

function distanceMeters(a: Coordinates, b: Coordinates) {
  const radius = 6_371_000;
  const toRadians = (value: number) => (value * Math.PI) / 180;
  const dLat = toRadians(b[0] - a[0]);
  const dLng = toRadians(b[1] - a[1]);
  const lat1 = toRadians(a[0]);
  const lat2 = toRadians(b[0]);
  const value =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.sqrt(value));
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
        (position) =>
          resolve([position.coords.latitude, position.coords.longitude]),
        (error) => reject(new Error(error.message || "Location unavailable.")),
        { enableHighAccuracy: true, timeout: 15_000, maximumAge: 10_000 }
      );
    });
  }

  return getCurrentLocation().then((signal) => [signal.latitude, signal.longitude]);
}

export function MapCanvas({
  people,
  selected = null,
  onSelect,
  routeActive = false,
  followTarget = null,
  onStopFocus,
  compact = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const markerLayerRef = useRef<any>(null);
  const routeLayerRef = useRef<any>(null);
  const ownMarkerRef = useRef<any>(null);
  const selectHandlerRef = useRef(onSelect);
  const initialFitDone = useRef(false);
  const followBoundsFittedRef = useRef(false);
  const routeBoundsFittedRef = useRef(false);
  const routeTimerRef = useRef<number | null>(null);
  const routeAbortRef = useRef<AbortController | null>(null);
  const latestRouteRequestRef = useRef<RouteRequest | null>(null);
  const lastRouteRequestedAtRef = useRef(0);
  const lastRouteOriginRef = useRef<Coordinates | null>(null);
  const lastRouteDestinationRef = useRef<Coordinates | null>(null);
  const stopLocationWatchRef = useRef<(() => void) | null>(null);

  const [mapReady, setMapReady] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tileError, setTileError] = useState(false);
  const [ownCoordinates, setOwnCoordinates] = useState<Coordinates | null>(null);
  const [routeStatus, setRouteStatus] = useState<RouteStatus>("idle");
  const [routeDistance, setRouteDistance] = useState<number | null>(null);
  const [routeDuration, setRouteDuration] = useState<number | null>(null);
  const [routeMessage, setRouteMessage] = useState("");

  const visibleMembers = useMemo(
    () =>
      people.filter(
        (member) =>
          member.sharing !== "paused" &&
          member.latitude != null &&
          member.longitude != null &&
          Number.isFinite(member.latitude) &&
          Number.isFinite(member.longitude)
      ),
    [people]
  );

  const focusedMember = followTarget
    ? null
    : selected
      ? visibleMembers.find((member) => member.id === selected.id)
      : null;

  const followTargetKey = followTarget
    ? followTarget.profileId || `member:${followTarget.id}`
    : null;

  useEffect(() => {
    selectHandlerRef.current = onSelect;
  }, [onSelect]);

  // Initialise Leaflet once, with separate layers for crew markers and the
  // follow route so marker refreshes never erase the active route.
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

        const tiles = L.tileLayer(
          "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
          {
            maxZoom: 19,
            attribution:
              '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
            updateWhenIdle: true,
            keepBuffer: 2,
          }
        );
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
          setError(
            reason instanceof Error
              ? reason.message
              : "Map initialisation failed."
          );
        }
      }
    }

    void initialise();

    return () => {
      disposed = true;
      observer?.disconnect();
      if (routeTimerRef.current !== null) {
        window.clearTimeout(routeTimerRef.current);
        routeTimerRef.current = null;
      }
      routeAbortRef.current?.abort();
      latestRouteRequestRef.current = null;
      stopLocationWatchRef.current?.();
      mapRef.current?.remove();
      mapRef.current = null;
      markerLayerRef.current = null;
      routeLayerRef.current = null;
      ownMarkerRef.current = null;
      initialFitDone.current = false;
    };
  }, []);

  // Draw shared crew markers. The custom marker also falls back to initials
  // if an old/expired signed photo URL fails to load.
  useEffect(() => {
    const L = (window as any).L;
    const map = mapRef.current;
    const layer = markerLayerRef.current;
    if (!mapReady || !L || !map || !layer) return;

    layer.clearLayers();
    visibleMembers.forEach((member) => {
      const marker = L.marker(
        [member.latitude!, member.longitude!],
        {
          icon: createMemberIcon(L, member, selected?.id === member.id || followTarget?.id === member.id),
          title: member.name,
          riseOnHover: true,
        }
      ).addTo(layer);

      marker.on("click", () => selectHandlerRef.current?.(member));
      const tooltip = document.createElement("span");
      tooltip.textContent = `${member.name} · ${member.sharing === "live" ? "Live" : "Last known"}`;
      marker.bindTooltip(tooltip);
    });

    if (!initialFitDone.current && visibleMembers.length > 0) {
      const positions = visibleMembers.map(
        (member) => [member.latitude!, member.longitude!] as Coordinates
      );
      if (positions.length === 1) {
        map.setView(positions[0], 16);
      } else {
        map.fitBounds(L.latLngBounds(positions).pad(0.18), {
          maxZoom: 16,
          animate: false,
        });
      }
      initialFitDone.current = true;
    }
  }, [mapReady, visibleMembers, selected?.id, followTarget?.id]);

  // Focus a member when a regular map selection is made. Follow mode is handled
  // separately so the map can show both the device and the moving target.
  useEffect(() => {
    if (!mapReady || !mapRef.current || !focusedMember) return;
    mapRef.current.flyTo(
      [focusedMember.latitude!, focusedMember.longitude!],
      Math.max(mapRef.current.getZoom(), 16),
      { duration: 0.55 }
    );
  }, [mapReady, focusedMember?.id, focusedMember?.latitude, focusedMember?.longitude]);

  // Start a temporary, local-only GPS watch when Focus is active. This does
  // not publish the current device position to Supabase.
  useEffect(() => {
    if (!mapReady || !followTarget) return;

    let cancelled = false;
    let stopWatching: (() => void) | null = null;
    const targetKey = followTargetKey;

    followBoundsFittedRef.current = false;
    routeBoundsFittedRef.current = false;
    routeAbortRef.current?.abort();
    routeAbortRef.current = null;
    if (routeTimerRef.current !== null) {
      window.clearTimeout(routeTimerRef.current);
      routeTimerRef.current = null;
    }
    routeLayerRef.current?.clearLayers();
    latestRouteRequestRef.current = null;
    lastRouteOriginRef.current = null;
    lastRouteDestinationRef.current = null;
    lastRouteRequestedAtRef.current = 0;
    setRouteDistance(null);
    setRouteDuration(null);
    setRouteMessage("Requesting your device location…");
    setRouteStatus("locating");

    async function beginWatch() {
      try {
        const permission = await requestForegroundLocationPermission();
        if (!permissionGranted(permission)) {
          throw new Error("Allow JICOPS to access your location to start Focus.");
        }

        const firstSignal = await getCurrentLocation();
        if (cancelled) return;
        setOwnCoordinates([firstSignal.latitude, firstSignal.longitude]);

        const stop = await watchForegroundLocation(
          (signal) => {
            if (!cancelled) {
              setOwnCoordinates([signal.latitude, signal.longitude]);
            }
          },
          (message) => {
            if (!cancelled) {
              setRouteStatus("error");
              setRouteMessage(message || "Your GPS signal was interrupted.");
            }
          }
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
          setRouteMessage(
            reason instanceof Error
              ? reason.message
              : "Unable to get your current location."
          );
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
  }, [mapReady, followTargetKey]);

  // Keep the user's blue marker in sync with their private GPS signal.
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

    if (followTarget && !followBoundsFittedRef.current) {
      const target: Coordinates = [followTarget.latitude!, followTarget.longitude!];
      map.fitBounds(L.latLngBounds([ownCoordinates, target]).pad(0.2), {
        maxZoom: 16,
        animate: true,
      });
      followBoundsFittedRef.current = true;
    }
  }, [mapReady, ownCoordinates, followTarget?.id, followTarget?.latitude, followTarget?.longitude]);

  // Recalculate a walking route only after meaningful movement. The public
  // FOSSGIS routing service asks clients not to exceed one request/second; this
  // implementation is deliberately slower and keeps only one pending request.
  useEffect(() => {
    if (!mapReady || !followTarget || !ownCoordinates) return;
    if (followTarget.latitude == null || followTarget.longitude == null) {
      routeLayerRef.current?.clearLayers();
      setRouteDistance(null);
      setRouteDuration(null);
      setRouteStatus("error");
      setRouteMessage(`${followTarget.name} has paused location sharing. The route is unavailable.`);
      return;
    }

    const destination: Coordinates = [followTarget.latitude, followTarget.longitude];
    const origin: Coordinates = ownCoordinates;
    const previousOrigin = lastRouteOriginRef.current;
    const previousDestination = lastRouteDestinationRef.current;
    const movedOrigin = previousOrigin
      ? distanceMeters(previousOrigin, origin)
      : Infinity;
    const movedDestination = previousDestination
      ? distanceMeters(previousDestination, destination)
      : Infinity;
    const timeSinceRoute = Date.now() - lastRouteRequestedAtRef.current;

    if (
      previousOrigin &&
      previousDestination &&
      movedOrigin < ROUTE_MIN_MOVEMENT_M &&
      movedDestination < ROUTE_MIN_MOVEMENT_M &&
      timeSinceRoute < ROUTE_MAX_SILENCE_MS
    ) {
      return;
    }

    latestRouteRequestRef.current = { origin, destination };
    if (routeTimerRef.current !== null) return;

    const waitMs = Math.max(
      0,
      ROUTE_MIN_INTERVAL_MS - timeSinceRoute
    );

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
      const routeTimeout = window.setTimeout(() => controller.abort(), 15_000);
      setRouteStatus("routing");
      setRouteMessage("Updating the walking pathway…");

      try {
        const routerBase =
          import.meta.env.VITE_JICOPS_FOOT_ROUTER_URL || DEFAULT_FOOT_ROUTER;
        const coordinates = [
          `${request.origin[1]},${request.origin[0]}`,
          `${request.destination[1]},${request.destination[0]}`,
        ].join(";");
        const url = `${routerBase.replace(/\/$/, "")}/${coordinates}?overview=full&geometries=geojson&alternatives=3&steps=false`;
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`Route service returned HTTP ${response.status}.`);
        }

        const payload = (await response.json()) as {
          code?: string;
          routes?: Array<{
            distance: number;
            duration: number;
            geometry?: { coordinates?: Array<[number, number]> };
          }>;
        };
        // OSRM's default route is generally time-weighted. Ask for up to three alternate
        // foot routes and choose the shortest distance returned by the router.
        const route = [...(payload.routes ?? [])]
          .filter((candidate) =>
            Number.isFinite(candidate.distance) &&
            (candidate.geometry?.coordinates?.length ?? 0) >= 2
          )
          .sort((a, b) => a.distance - b.distance)[0];
        const coordinatesList = route?.geometry?.coordinates;

        if (
          payload.code !== "Ok" ||
          !route ||
          !coordinatesList ||
          coordinatesList.length < 2
        ) {
          throw new Error("No walking route was found between these locations.");
        }

        // Ignore a response if newer GPS coordinates arrived while it loaded.
        if (latestRouteRequestRef.current !== request) return;

        const points = coordinatesList.map(
          ([longitude, latitude]) => [latitude, longitude] as Coordinates
        );
        routeLayer.clearLayers();
        L.polyline(points, {
          color: "#111318",
          weight: 9,
          opacity: 0.9,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(routeLayer);
        L.polyline(points, {
          color: "#ff824d",
          weight: 5,
          opacity: 0.98,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(routeLayer);

        setRouteDistance(route.distance);
        setRouteDuration(route.duration);
        setRouteStatus("ready");
        setRouteMessage("© OpenStreetMap contributors · Routing by FOSSGIS / OSRM. GPS coordinates are sent to the routing service.");

        const routeBounds = L.latLngBounds(points);
        if (!routeBoundsFittedRef.current) {
          map.fitBounds(routeBounds.pad(0.16), {
            maxZoom: 16,
            animate: true,
          });
          routeBoundsFittedRef.current = true;
        } else {
          // Keep the updated route centred without repeatedly zooming in/out.
          map.panTo(routeBounds.getCenter(), { animate: true, duration: 0.35 });
        }
      } catch (reason) {
        if (latestRouteRequestRef.current !== request) return;
        if (controller.signal.aborted && routeAbortRef.current !== controller) return;

        const directDistance = distanceMeters(
          request.origin,
          request.destination
        );
        routeLayer.clearLayers();
        L.polyline([request.origin, request.destination], {
          color: "#f4c75e",
          weight: 4,
          opacity: 0.95,
          dashArray: "8 9",
          lineCap: "round",
        }).addTo(routeLayer);
        setRouteDistance(directDistance);
        setRouteDuration(null);
        setRouteStatus("fallback");
        setRouteMessage(
          controller.signal.aborted
            ? "The route service timed out. Showing a direct line to the last shared location."
            : "Road routing is unavailable. Showing a direct line to the last shared location."
        );
      } finally {
        window.clearTimeout(routeTimeout);
      }
    }, waitMs);
  }, [
    mapReady,
    followTarget?.id,
    followTarget?.latitude,
    followTarget?.longitude,
    ownCoordinates?.[0],
    ownCoordinates?.[1],
  ]);

  // Stop all follow resources and remove the route when focus ends or changes.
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
    if (ownMarkerRef.current && mapRef.current) {
      mapRef.current.removeLayer(ownMarkerRef.current);
      ownMarkerRef.current = null;
    }
    followBoundsFittedRef.current = false;
    routeBoundsFittedRef.current = false;
    setRouteStatus("idle");
    setRouteDistance(null);
    setRouteDuration(null);
    setRouteMessage("");
    setOwnCoordinates(null);
  }, [followTargetKey]);

  const fitCrew = useCallback(() => {
    const L = (window as any).L;
    const map = mapRef.current;
    if (!map) return;

    if (visibleMembers.length === 0) {
      map.setView([22.9734, 78.6569], 5);
      return;
    }

    const positions = visibleMembers.map(
      (member) => [member.latitude!, member.longitude!] as Coordinates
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
      setOwnCoordinates(coordinates);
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
        { duration: 0.6 }
      );
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Location unavailable."
      );
    } finally {
      setLocating(false);
    }
  }, [locating]);

  const routeChipText =
    routeStatus === "locating"
      ? "Waiting for your GPS"
      : routeStatus === "routing"
        ? "Updating walking route"
        : routeStatus === "ready"
          ? `${routeDistance == null ? "Route ready" : formatDistance(routeDistance)}${routeDuration == null ? "" : ` · ${Math.max(1, Math.round(routeDuration / 60))} min`}`
          : routeStatus === "fallback"
            ? `Direct line · ${routeDistance == null ? "" : formatDistance(routeDistance)}`
            : routeStatus === "error"
              ? routeMessage || "GPS unavailable"
              : "Live follow active";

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
          <span>
            Members appear when they enable location sharing in My Identity.
          </span>
        </div>
      )}

      {error && <div className="jic-map-alert">{error}</div>}
      {tileError && (
        <div className="jic-map-alert">
          Some map tiles could not load. Check your connection.
        </div>
      )}

      {followTarget && (
        <div className={`follow-route-chip ${routeStatus}`} role="status" aria-live="polite">
          <RouteIcon size={16} />
          <span>
            <b>{routeChipText}</b>
            <small>
              {routeMessage ||
                (followTarget.sharing === "stale"
                  ? "Using your friend's last shared GPS signal."
                  : "Your GPS and your friend's shared GPS update the pathway.")}
            </small>
          </span>
          {routeStatus === "routing" && <RefreshCw size={14} className="spin" />}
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
        <button onClick={() => mapRef.current?.zoomIn()} aria-label="Zoom in">
          <Plus size={18} />
        </button>
        <button onClick={() => mapRef.current?.zoomOut()} aria-label="Zoom out">
          <Minus size={18} />
        </button>
        <button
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
          <button onClick={fitCrew}>
            <Crosshair size={16} /> Fit crew
          </button>
        </div>
      )}
    </div>
  );
}
