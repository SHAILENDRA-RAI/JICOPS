import { useCallback, useMemo, useState } from "react";
import { Grid2X2, List, MapPin, MessageCircle, Phone, Search, Star } from "lucide-react";
import { useNavigate } from "react-router";
import { MemberSheet } from "../components/MemberSheet";
import { Avatar, Eyebrow, StatusDot } from "../components/ui";
import type { Member, SharingState } from "../types";
import { useCrew } from "../hooks/useCrew";
import { useAuth } from "../contexts/AuthContext";
import { supabase } from "../lib/supabase/client";
import {
  JICOPS_TRAVEL_GROUP_ID,
  TrainDetailsModal,
  TrainIconButton,
  useLinkedTravelRoster,
} from "../features/travel";
import "../styles/crew-list-view.css";

const filters: Array<{ id: "all" | SharingState; label: string }> = [
  { id: "all", label: "All crew" },
  { id: "live", label: "Live" },
  { id: "stale", label: "Stale" },
  { id: "paused", label: "Off radar" },
];

export function Crew() {
  const navigate = useNavigate();
  const { crew: members, loading, error, refresh } = useCrew();
  const { membership } = useAuth();
  const travelEnabled = membership?.status === "active" && membership.group_id === JICOPS_TRAVEL_GROUP_ID;
  const { membersByProfileId, error: travelError } = useLinkedTravelRoster(
    supabase,
    JICOPS_TRAVEL_GROUP_ID,
    travelEnabled,
  );
  const [travelSelection, setTravelSelection] = useState<{ travelMemberId: string; memberName: string } | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | SharingState>("all");
  const [selected, setSelected] = useState<Member | null>(null);
  const [view, setView] = useState<"grid" | "list">("grid");

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return members.filter((member) => {
      const matchesFilter = filter === "all" || member.sharing === filter;
      const searchable = [
        member.name,
        String(member.id),
        member.profileId || "",
        member.role,
        member.college,
        member.phone,
        member.email || "",
        member.activity,
        member.activityDetail,
      ].join(" ").toLowerCase();
      return matchesFilter && (!needle || searchable.includes(needle));
    });
  }, [members, query, filter]);

  function openChat(member?: Member) {
    setSelected(null);
    navigate("/app/chat", { state: member?.profileId ? { openProfileId: member.profileId } : null });
  }

  const closeTravelDetails = useCallback(() => setTravelSelection(null), []);

  return (
    <div className="page crew-page">
      <header className="page-heading crew-page-heading">
        <div>
          <Eyebrow>The crew · {members.length} authorised members</Eyebrow>
          <h1>meet the <em>people.</em></h1>
          <p>Search the active group directory and open a member card for available actions.</p>
        </div>
        <div className="crew-heading-actions">
          <div className="crew-count">
            <b>{members.filter((member) => member.sharing === "live").length}</b>
            <span>fresh location signals</span>
          </div>
          <button type="button" className="crew-chat-cta" onClick={() => openChat()}>
            <MessageCircle size={17} /> CHAT <span>↗</span>
          </button>
        </div>
      </header>

      {loading && members.length === 0 && <div className="data-message">Loading authorised crew…</div>}
      {error && <div className="data-message error">{error} <button type="button" onClick={() => void refresh()}>Retry</button></div>}
      {travelError && <div className="data-message error">Train travel details could not be loaded: {travelError}</div>}

      <div className="crew-toolbar">
        <label>
          <Search />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, member number, role or activity" />
        </label>
        <div className="filter-tabs" role="group" aria-label="Filter crew by location sharing">
          {filters.map((item) => (
            <button type="button" className={filter === item.id ? "active" : ""} onClick={() => setFilter(item.id)} key={item.id} aria-pressed={filter === item.id}>
              {item.label}
            </button>
          ))}
        </div>
        <div className="crew-view-switch" role="group" aria-label="Crew layout">
          <button type="button" className={`tool-button ${view === "grid" ? "active" : ""}`} aria-label="Grid view" aria-pressed={view === "grid"} onClick={() => setView("grid")}><Grid2X2 /></button>
          <button type="button" className={`tool-button ${view === "list" ? "active" : ""}`} aria-label="List view" aria-pressed={view === "list"} onClick={() => setView("list")}><List /></button>
        </div>
      </div>

      {!loading && !error && filtered.length === 0 && (
        <div className="data-message">{members.length === 0 ? "No active group members are available." : "No members match this search or filter."}</div>
      )}

      <div className={`member-grid ${view === "list" ? "list-view" : ""}`}>
        {filtered.map((member) => (
          <article
            className="member-card"
            key={member.profileId || member.id}
            role="button"
            tabIndex={0}
            onClick={() => setSelected(member)}
            onKeyDown={(event) => {
              if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                event.preventDefault();
                setSelected(member);
              }
            }}
            aria-label={`Open ${member.name}'s crew details`}
          >
            <div className="member-card-top">
              <Avatar initials={member.initials} photo={member.photo} size="lg" active={member.sharing === "live"} />
              {member.favorite && <Star className="favorite" fill="currentColor" />}
              <span className={`member-state ${member.sharing}`}><StatusDot state={member.sharing} />{member.sharing}</span>
            </div>
            <span className="member-number">Member #{String(member.id).padStart(3, "0")}</span>
            <h3>{member.name}</h3>
            <p className="college">{member.college || member.role}</p>
            <div className="activity-line">
              <span />
              <div><small>Current activity</small><b>{member.activity}</b><p>{member.activityDetail}</p></div>
            </div>
            <div className="member-card-footer">
              <span><MapPin /> {member.sharing === "paused" ? "Off radar" : member.sharing === "stale" ? "Last signal" : member.distance || "Location active"}</span>
              <div>
                {member.phone && <a href={`tel:${member.phone.trim().replace(/[^0-9+*#,;]/g, "")}`} onClick={(event) => event.stopPropagation()} aria-label={`Call ${member.name}`}><Phone /></a>}
                <TrainIconButton
                  travelMemberId={member.profileId ? membersByProfileId[member.profileId]?.id : null}
                  memberName={member.name}
                  onClick={(travelMemberId, memberName) => setTravelSelection({ travelMemberId, memberName })}
                />
                {member.profileId && <button type="button" className="crew-card-chat" onClick={(event) => { event.stopPropagation(); openChat(member); }} aria-label={`Chat with ${member.name}`} title={`Chat with ${member.name}`}><MessageCircle /></button>}
              </div>
            </div>
          </article>
        ))}
      </div>

      <MemberSheet member={selected} onClose={() => setSelected(null)} />
      <TrainDetailsModal
        supabase={supabase}
        groupId={JICOPS_TRAVEL_GROUP_ID}
        travelMemberId={travelSelection?.travelMemberId ?? null}
        memberName={travelSelection?.memberName ?? "JICOPS member"}
        open={Boolean(travelSelection)}
        onClose={closeTravelDetails}
      />
    </div>
  );
}
