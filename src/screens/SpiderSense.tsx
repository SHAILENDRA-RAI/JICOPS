import { useMemo, useState, type ChangeEvent } from "react";
import {
  ArrowLeft,
  Radio,
  Search,
  Signal,
  X,
} from "lucide-react";
import { MapCanvas } from "../components/MapCanvas";
import { MemberSheet } from "../components/MemberSheet";
import { Avatar, StatusDot } from "../components/ui";
import type { Member } from "../types";
import { useCrew } from "../hooks/useCrew";

function memberKey(member: Member) {
  return member.profileId || `member:${member.id}`;
}

export function SpiderSense() {
  const { crew: members } = useCrew();
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  // Resolve selected/focused records from the latest crew snapshot. This is
  // important: Supabase Realtime refreshes this array as friends move, so the
  // active target never stays stuck on an old coordinate object.
  const selected = useMemo(
    () => members.find((member) => memberKey(member) === selectedKey) ?? null,
    [members, selectedKey]
  );
  const target = useMemo(
    () => members.find((member) => memberKey(member) === focusedKey) ?? null,
    [members, focusedKey]
  );
  const activeMember = target || selected;

  const results = useMemo(
    () =>
      query
        ? members
            .filter(
              (member) =>
                member.name.toLowerCase().includes(query.toLowerCase()) ||
                String(member.id).includes(query)
            )
            .slice(0, 5)
        : [],
    [members, query]
  );

  function selectMember(member: Member) {
    setFocusedKey(null);
    setSelectedKey(memberKey(member));
  }

  function toggleFocus(member: Member) {
    const key = memberKey(member);
    setFocusedKey((current) => (current === key ? null : key));
    setSelectedKey(null);
  }

  function closeMember() {
    setSelectedKey(null);
    setFocusedKey(null);
  }

  return (
    <div className="sense-page">
      <MapCanvas
        people={members}
        selected={activeMember}
        followTarget={target}
        onSelect={selectMember}
      />

      <div className="map-topbar">
        <div className="sense-brand">
          <Radio />
          <span>
            <b>Spider-Sense</b>
            <small>
              {members.filter((member) => member.sharing !== "paused").length} signals detected
            </small>
          </span>
        </div>

        <div className="map-search">
          <Search />
          <input
            value={query}
            onChange={(event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)}
            placeholder="Find someone in your crew..."
            aria-label="Find someone in your crew"
          />
          {query && (
            <button onClick={() => setQuery("")} aria-label="Clear search">
              <X />
            </button>
          )}
        </div>

      </div>

      {results.length > 0 && (
        <div className="search-results">
          {results.map((member) => (
            <button
              key={memberKey(member)}
              onClick={() => {
                selectMember(member);
                setQuery("");
              }}
            >
              <Avatar
                initials={member.initials}
                photo={member.photo}
                size="sm"
              />
              <span>
                <b>{member.name}</b>
                <small>
                  {member.activity} · {member.distance}
                </small>
              </span>
              <StatusDot state={member.sharing} />
            </button>
          ))}
        </div>
      )}

      <div className="map-legend">
        <span>
          <StatusDot /> Live
        </span>
        <span>
          <StatusDot state="stale" /> Stale
        </span>
        <span>
          <StatusDot state="paused" /> Off radar
        </span>
      </div>

      <MemberSheet
        member={activeMember}
        isFocused={Boolean(target)}
        onClose={closeMember}
        onTarget={toggleFocus}
      />

      <button
        className="mobile-map-back"
        onClick={() => history.back()}
        aria-label="Go back"
      >
        <ArrowLeft />
      </button>
    </div>
  );
}
