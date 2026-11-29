import { useCallback, useMemo, useState, type ChangeEvent } from "react";
import { ArrowLeft, Radio, Search, X } from "lucide-react";
import { MapCanvas } from "../components/MapCanvas";
import { MemberSheet } from "../components/MemberSheet";
import { Avatar, StatusDot } from "../components/ui";
import type { Member } from "../types";
import { useCrew } from "../hooks/useCrew";
import { useTracking } from "../contexts/TrackingContext";

type Coordinates = [number, number];

function memberKey(member: Member) {
  return member.profileId || `member:${member.id}`;
}

function distanceMeters(a: Coordinates, b: Coordinates) {
  const radius = 6_371_000;
  const radians = (value: number) => (value * Math.PI) / 180;
  const dLat = radians(b[0] - a[0]);
  const dLng = radians(b[1] - a[1]);
  const lat1 = radians(a[0]);
  const lat2 = radians(b[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.sqrt(h));
}

function formatDistance(meters: number) {
  return meters < 1_000 ? `${Math.round(meters)} m` : `${(meters / 1_000).toFixed(1)} km`;
}

export function SpiderSense() {
  const { crew: members } = useCrew();
  const tracking = useTracking();
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [panelVisible, setPanelVisible] = useState(false);
  const [devicePosition, setDevicePosition] = useState<Coordinates | null>(null);

  const selected = useMemo(
    () => members.find((member) => memberKey(member) === selectedKey) ?? null,
    [members, selectedKey],
  );
  const target = useMemo(
    () => members.find((member) => memberKey(member) === focusedKey) ?? null,
    [members, focusedKey],
  );

  // Use the dedicated high-frequency watch while Focus is active. Otherwise
  // use the app's normal location-sharing signal for the member distance.
  const ownPosition = target && devicePosition
    ? devicePosition
    : tracking.signal
      ? [tracking.signal.latitude, tracking.signal.longitude] as Coordinates
      : devicePosition;
  const mapSelection = target || selected;

  const addDistance = useCallback((member: Member | null) => {
    if (!member || !ownPosition || member.latitude == null || member.longitude == null) return member;
    return {
      ...member,
      distance: formatDistance(distanceMeters(ownPosition, [member.latitude, member.longitude])),
    };
  }, [ownPosition]);

  const activeMember = useMemo(
    () => panelVisible ? addDistance(selected || target) : null,
    [panelVisible, selected, target, addDistance],
  );

  const results = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) return [];
    return members.filter((member) =>
      member.name.toLowerCase().includes(normalizedQuery) ||
      String(member.id).includes(normalizedQuery),
    ).slice(0, 5);
  }, [members, query]);

  const handleOwnPosition = useCallback((position: Coordinates) => {
    setDevicePosition(position);
  }, []);

  function selectMember(member: Member) {
    setSelectedKey(memberKey(member));
    setPanelVisible(true);
  }

  function toggleFocus(member: Member) {
    const key = memberKey(member);
    if (focusedKey === key) {
      setFocusedKey(null);
      setSelectedKey(key);
    } else {
      setFocusedKey(key);
      setSelectedKey(key);
    }
    setPanelVisible(true);
  }

  function stopFocus() {
    if (focusedKey) setSelectedKey(focusedKey);
    setFocusedKey(null);
    setDevicePosition(null);
  }

  function closeMemberPanel() {
    // Closing the member card intentionally keeps Focus and its route running.
    setPanelVisible(false);
    setSelectedKey(null);
  }

  return (
    <div className="sense-page">
      <MapCanvas
        people={members}
        selected={mapSelection}
        followTarget={target}
        onSelect={selectMember}
        onStopFocus={stopFocus}
        onOwnPosition={handleOwnPosition}
      />

      <div className="map-topbar">
        <div className="sense-brand">
          <Radio />
          <span>
            <b>Spider-Sense</b>
            <small>{members.filter((member) => member.sharing !== "paused").length} signals detected</small>
          </span>
        </div>

        <div className="map-search">
          <Search aria-hidden="true" />
          <input
            value={query}
            onChange={(event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)}
            placeholder="Find someone in your crew..."
            aria-label="Find someone in your crew"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label="Clear search">
              <X />
            </button>
          )}
        </div>
      </div>

      {results.length > 0 && (
        <div className="search-results">
          {results.map((member) => {
            const withDistance = addDistance(member);
            return (
              <button key={memberKey(member)} onClick={() => { selectMember(member); setQuery(""); }}>
                <Avatar initials={member.initials} photo={member.photo} size="sm" />
                <span>
                  <b>{member.name}</b>
                  <small>{member.activity} · {withDistance?.distance || "Distance unavailable"}</small>
                </span>
                <StatusDot state={member.sharing} />
              </button>
            );
          })}
        </div>
      )}

      <div className="map-legend">
        <span><StatusDot /> Live</span>
        <span><StatusDot state="stale" /> Stale</span>
        <span><StatusDot state="paused" /> Off radar</span>
      </div>

      <MemberSheet
        member={activeMember}
        isFocused={Boolean(target && activeMember && memberKey(target) === memberKey(activeMember))}
        onClose={closeMemberPanel}
        onTarget={toggleFocus}
      />

      <button className="mobile-map-back" onClick={() => history.back()} aria-label="Go back">
        <ArrowLeft />
      </button>
    </div>
  );
}
