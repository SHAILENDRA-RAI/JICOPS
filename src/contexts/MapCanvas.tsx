import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Crosshair,
  LocateFixed,
  Minus,
  Plus,
  RefreshCw,
} from "lucide-react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";

import { Capacitor } from "@capacitor/core";
import type { Member } from "../types";
import { getCurrentLocation } from "../lib/platform/location";

type MapCanvasProps = {
  people: Member[];
  selected?: Member | null;
  onSelect?: (member: Member) => void;
  routeActive?: boolean;
  compact?: boolean;
};

const IIT_BOMBAY_CENTER: L.LatLngExpression = [19.1334, 72.9133];
const DEFAULT_ZOOM = 14;

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function createMemberIcon(member: Member, selected: boolean) {
  const initials = escapeHtml(
    member.initials || member.name.slice(0, 2).toUpperCase()
  );

  const photo = member.photo
    ? `<img src="${escapeHtml(member.photo)}" alt="" />`
    : `<span>${initials}</span>`;

  const html = `
    <div class="jic-map-pin ${member.sharing} ${selected ? "selected" : ""}">
      ${photo}
    </div>
  `;

  return L.divIcon({
    className: "jic-leaflet-icon",
    html,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });
}

async function getDeviceCoordinates(): Promise<[number, number]> {
  if (Capacitor.isNativePlatform()) {
    const signal = await getCurrentLocation();

    return [signal.latitude, signal.longitude];
  }

  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Location services are not supported by this browser."));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve([
          position.coords.latitude,
          position.coords.longitude,
        ]);
      },
      (error) => {
        reject(
          new Error(error.message || "Unable to access your location.")
        );
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 10000,
      }
    );
  });
}

export function MapCanvas({
  people,
  selected = null,
  onSelect,
  routeActive = false,
  compact = false,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const mapRef = useRef<L.Map | null>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);
  const ownMarkerRef = useRef<L.CircleMarker | null>(null);

  const selectHandlerRef = useRef(onSelect);

  const initialFitDone = useRef(false);

  const [mapReady, setMapReady] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [tileError, setTileError] = useState<string | null>(null);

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

  const focusedMember = selected
    ? visibleMembers.find((member) => member.id === selected.id)
    : null;

  useEffect(() => {
    selectHandlerRef.current = onSelect;
  }, [onSelect]);

  // Initialise the real map once.
  useEffect(() => {
    const container = containerRef.current;

    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: IIT_BOMBAY_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: false,
      attributionControl: true,
      scrollWheelZoom: true,
      preferCanvas: true,
    });

    const tiles = L.tileLayer(
      "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        maxZoom: 19,
        minZoom: 3,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>',
        updateWhenIdle: true,
        keepBuffer: 2,
      }
    );

    tiles.on("tileerror", () => {
      setTileError("Some map tiles could not load. Check your connection.");
    });

    tiles.on("load", () => {
      setTileError(null);
    });

    tiles.addTo(map);

    const markerLayer = L.layerGroup().addTo(map);

    mapRef.current = map;
    markerLayerRef.current = markerLayer;

    setMapReady(true);

    const observer = new ResizeObserver(() => {
      map.invalidateSize({ pan: false });
    });

    observer.observe(container);

    requestAnimationFrame(() => {
      map.invalidateSize({ pan: false });
    });

    return () => {
      observer.disconnect();

      map.remove();

      mapRef.current = null;
      markerLayerRef.current = null;
      ownMarkerRef.current = null;

      initialFitDone.current = false;
      setMapReady(false);
    };
  }, []);

  // Render only real, shared member coordinates.
  useEffect(() => {
    const map = mapRef.current;
    const markerLayer = markerLayerRef.current;

    if (!mapReady || !map || !markerLayer) return;

    markerLayer.clearLayers();

    for (const member of visibleMembers) {
      const latitude = member.latitude!;
      const longitude = member.longitude!;

      const isSelected = selected?.id === member.id;

      const marker = L.marker(
        [latitude, longitude],
        {
          icon: createMemberIcon(member, isSelected),
          title: member.name,
          alt: member.name,
          riseOnHover: true,
          zIndexOffset: isSelected ? 1000 : 0,
        }
      );

      marker.addTo(markerLayer);

      marker.on("click", () => {
        selectHandlerRef.current?.(member);
      });

      // Use textContent, not HTML, for database-provided names.
      const tooltip = document.createElement("span");

      tooltip.textContent =
        `${member.name} · ${
          member.sharing === "live" ? "Live location" : "Last known location"
        }`;

      marker.bindTooltip(tooltip, {
        direction: "top",
        offset: [0, -22],
      });
    }

    // Fit the actual crew positions on initial load only.
    if (!initialFitDone.current && visibleMembers.length > 0) {
      const coordinates = visibleMembers.map(
        (member) =>
          [member.latitude!, member.longitude!] as L.LatLngExpression
      );

      if (coordinates.length === 1) {
        map.setView(coordinates[0], 16);
      } else {
        map.fitBounds(L.latLngBounds(coordinates).pad(0.18), {
          maxZoom: 16,
          animate: false,
        });
      }

      initialFitDone.current = true;
    }
  }, [mapReady, visibleMembers, selected?.id]);

  // Focus and follow the selected crew member as their location updates.
  useEffect(() => {
    const map = mapRef.current;

    if (!mapReady || !map || !focusedMember) return;

    map.flyTo(
      [focusedMember.latitude!, focusedMember.longitude!],
      Math.max(map.getZoom(), 16),
      { duration: 0.55 }
    );
  }, [
    mapReady,
    focusedMember?.id,
    focusedMember?.latitude,
    focusedMember?.longitude,
  ]);

  const zoomIn = useCallback(() => {
    mapRef.current?.zoomIn();
  }, []);

  const zoomOut = useCallback(() => {
    mapRef.current?.zoomOut();
  }, []);

  const fitCrew = useCallback(() => {
    const map = mapRef.current;

    if (!map) return;

    if (visibleMembers.length === 0) {
      map.setView(IIT_BOMBAY_CENTER, DEFAULT_ZOOM);
      return;
    }

    const coordinates = visibleMembers.map(
      (member) =>
        [member.latitude!, member.longitude!] as L.LatLngExpression
    );

    if (coordinates.length === 1) {
      map.setView(coordinates[0], 16);
    } else {
      map.fitBounds(L.latLngBounds(coordinates).pad(0.18), {
        maxZoom: 16,
        animate: true,
      });
    }
  }, [visibleMembers]);

  // This finds the device's position locally.
  // It does NOT publish or share the user's location.
  const locateMe = useCallback(async () => {
    const map = mapRef.current;

    if (!map || locating) return;

    setLocating(true);
    setLocationError(null);

    try {
      const coordinates = await getDeviceCoordinates();

      if (ownMarkerRef.current) {
        ownMarkerRef.current.setLatLng(coordinates);
      } else {
        const marker = L.circleMarker(coordinates, {
          radius: 9,
          color: "#ffffff",
          weight: 3,
          fillColor: "#287bff",
          fillOpacity: 1,
        });

        const tooltip = document.createElement("span");
        tooltip.textContent = "Your device · Private to this device";

        marker.bindTooltip(tooltip);
        marker.addTo(map);

        ownMarkerRef.current = marker;
      }

      map.flyTo(
        coordinates,
        Math.max(map.getZoom(), 16),
        { duration: 0.6 }
      );
    } catch (reason) {
      setLocationError(
        reason instanceof Error
          ? reason.message
          : "Unable to determine your location."
      );
    } finally {
      setLocating(false);
    }
  }, [locating]);

  return (
    <div
      className={`map-canvas ${compact ? "compact" : ""}`}
      data-follow-mode={routeActive ? "active" : "off"}
    >
      <div
        ref={containerRef}
        className="jicops-map-surface"
        aria-label="JICOPS live crew map"
      />

      {visibleMembers.length === 0 && (
        <div className="jic-map-message">
          <Crosshair size={20} />
          <b>No shared locations yet</b>
          <span>
            Members appear here after enabling location sharing in My Identity.
          </span>
        </div>
      )}

      {tileError && (
        <div className="jic-map-alert">
          {tileError}
        </div>
      )}

      {locationError && (
        <div className="jic-map-alert">
          {locationError}
        </div>
      )}

      <div className="map-controls">
        <button onClick={zoomIn} title="Zoom in" aria-label="Zoom in">
          <Plus size={18} />
        </button>

        <button onClick={zoomOut} title="Zoom out" aria-label="Zoom out">
          <Minus size={18} />
        </button>

        <button
          onClick={() => void locateMe()}
          disabled={locating}
          title="Locate my device"
          aria-label="Locate my device"
        >
          {locating
            ? <RefreshCw size={17} className="spin" />
            : <LocateFixed size={18} />}
        </button>
      </div>

      {!compact && (
        <div className="map-tools">
          <button onClick={fitCrew}>
            <Crosshair size={16} />
            Fit crew
          </button>

          <button onClick={() => void locateMe()} disabled={locating}>
            <LocateFixed size={16} />
            {locating ? "Locating..." : "Locate me"}
          </button>

          <a
            href="https://www.openstreetmap.org/fixthemap"
            target="_blank"
            rel="noreferrer"
          >
            Report map issue
          </a>
        </div>
      )}
    </div>
  );
}
