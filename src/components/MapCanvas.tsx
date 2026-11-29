import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Crosshair,
  LocateFixed,
  Minus,
  Plus,
  RefreshCw,
} from "lucide-react";

import type { Member } from "../types";
import { getCurrentLocation } from "../lib/platform/location";

type Props = {
  people: Member[];
  selected?: Member | null;
  onSelect?: (member: Member) => void;
  routeActive?: boolean;
  compact?: boolean;
};

type Coordinates = [number, number];

let leafletPromise: Promise<any> | null = null;

function loadLeaflet(): Promise<any> {
  if ((window as any).L) {
    return Promise.resolve((window as any).L);
  }

  if (leafletPromise) return leafletPromise;

  leafletPromise = new Promise((resolve, reject) => {
    const cssId = "jicops-leaflet-css";
    const scriptId = "jicops-leaflet-script";

    if (!document.getElementById(cssId)) {
      const link = document.createElement("link");
      link.id = cssId;
      link.rel = "stylesheet";
      link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
      document.head.appendChild(link);
    }

    const clusterStyles = [
      "https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css",
      "https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.Default.css",
    ];

    clusterStyles.forEach((href) => {
      if (!document.querySelector(`link[href="${href}"]`)) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = href;
        document.head.appendChild(link);
      }
    });

    const clusterScript = document.createElement("script");
    clusterScript.src =
      "https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js";
    clusterScript.async = true;

    clusterScript.onload = () => resolve((window as any).L);

    // Keep the normal map working even if clustering cannot load.
    clusterScript.onerror = () => resolve((window as any).L);

    document.body.appendChild(clusterScript);

    const existingScript = document.getElementById(scriptId) as HTMLScriptElement | null;

    if (existingScript) {
      existingScript.addEventListener("load", () => resolve((window as any).L), { once: true });
      existingScript.addEventListener("error", () => reject(new Error("Map library could not load.")), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.id = scriptId;
    script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
    script.async = true;

    script.onload = () => {
      if ((window as any).L) resolve((window as any).L);
      else reject(new Error("Leaflet did not initialise."));
    };

    script.onerror = () => {
      leafletPromise = null;
      reject(new Error("Map library could not load. Check your connection."));
    };

    document.body.appendChild(script);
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
  const photo = member.photo
    ? `<img src="${escapeHtml(member.photo)}" alt="" />`
    : `<span>${escapeHtml(member.initials)}</span>`;

  return L.divIcon({
    className: "jic-leaflet-icon",
    html: `<div class="jic-map-pin ${member.sharing} ${selected ? "selected" : ""}">${photo}</div>`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });
}

async function getDeviceCoordinates(): Promise<Coordinates> {
  if ("geolocation" in navigator) {
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (position) => resolve([
          position.coords.latitude,
          position.coords.longitude,
        ]),
        (error) => reject(new Error(error.message || "Location unavailable.")),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 }
      );
    });
  }

  const signal = await getCurrentLocation();
  return [signal.latitude, signal.longitude];
}

export function MapCanvas({
  people,
  selected = null,
  onSelect,
  routeActive = false,
  compact = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const markerLayerRef = useRef<any>(null);
  const ownMarkerRef = useRef<any>(null);
  const selectHandlerRef = useRef(onSelect);
  const initialFitDone = useRef(false);

  const [mapReady, setMapReady] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tileError, setTileError] = useState(false);

  const visibleMembers = useMemo(
    () => people.filter((member) =>
      member.sharing !== "paused" &&
      member.latitude != null &&
      member.longitude != null &&
      Number.isFinite(member.latitude) &&
      Number.isFinite(member.longitude)
    ),
    [people]
  );

  const focusedMember = selected
    ? visibleMembers.find((member) => member.id === selected.id)
    : null;

  useEffect(() => {
    selectHandlerRef.current = onSelect;
  }, [onSelect]);

  // Initialise Leaflet.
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

        markerLayer.addTo(map);
        markerLayerRef.current = markerLayer;

        observer = new ResizeObserver(() => {
          map.invalidateSize({ pan: false });
        });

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
      mapRef.current?.remove();
      mapRef.current = null;
      markerLayerRef.current = null;
      ownMarkerRef.current = null;
      initialFitDone.current = false;
    };
  }, []);

  // Draw actual shared crew coordinates.
  useEffect(() => {
    const L = (window as any).L;
    const map = mapRef.current;
    const layer = markerLayerRef.current;

    if (!mapReady || !L || !map || !layer) return;

    layer.clearLayers();

    visibleMembers.forEach((member) => {
      const position: Coordinates = [
        member.latitude!,
        member.longitude!,
      ];

      const marker = L.marker(position, {
        icon: createMemberIcon(L, member, selected?.id === member.id),
        title: member.name,
        riseOnHover: true,
      }).addTo(layer);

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
  }, [mapReady, visibleMembers, selected?.id]);

  // Focus selected member.
  useEffect(() => {
    if (!mapReady || !mapRef.current || !focusedMember) return;

    mapRef.current.flyTo(
      [focusedMember.latitude!, focusedMember.longitude!],
      Math.max(mapRef.current.getZoom(), 16),
      { duration: 0.55 }
    );
  }, [
    mapReady,
    focusedMember?.id,
    focusedMember?.latitude,
    focusedMember?.longitude,
  ]);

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
      setError(reason instanceof Error ? reason.message : "Location unavailable.");
    } finally {
      setLocating(false);
    }
  }, [locating]);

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

      <div className="map-controls">
        <button onClick={() => mapRef.current?.zoomIn()} aria-label="Zoom in">
          <Plus size={18} />
        </button>

        <button onClick={() => mapRef.current?.zoomOut()} aria-label="Zoom out">
          <Minus size={18} />
        </button>

        <button onClick={() => void locateMe()} disabled={locating} aria-label="Locate me">
          {locating ? <RefreshCw size={17} className="spin" /> : <LocateFixed size={18} />}
        </button>
      </div>

      {!compact && (
        <div className="map-tools">
          <button onClick={fitCrew}>
            <Crosshair size={16} /> Fit crew
          </button>

          <button onClick={() => void locateMe()} disabled={locating}>
            <LocateFixed size={16} /> Locate me
          </button>
        </div>
      )}
    </div>
  );
}
