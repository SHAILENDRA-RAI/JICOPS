import { useMemo, useState } from "react";
import { Grid2X2, List, MapPin, MessageCircle, Phone, Search, SlidersHorizontal, Star } from "lucide-react";
import { MemberSheet } from "../components/MemberSheet";
import { Avatar, Eyebrow, StatusDot } from "../components/ui";
import type { Member } from "../types";
import { useCrew } from "../hooks/useCrew";

export function Crew() {
  const { crew: members, loading, error } = useCrew();
  const [query, setQuery] = useState(""); const [filter, setFilter] = useState<"all" | "live" | "paused">("all"); const [selected, setSelected] = useState<Member | null>(null);
  const filtered = useMemo(() => members.filter(m => (filter === "all" || m.sharing === filter) && m.name.toLowerCase().includes(query.toLowerCase())), [query, filter]);
  return <div className="page crew-page"><header className="page-heading"><div><Eyebrow>The crew · {members.length} members</Eyebrow><h1>meet the <em>people.</em></h1><p>Your entire crew, one tap away.</p></div><div className="crew-count"><b>{members.filter((member) => member.sharing !== "paused").length}</b><span>on radar now</span></div></header>
    {loading && <div className="data-message">Loading authorised crew…</div>}{error && <div className="data-message error">{error}</div>}
    <div className="crew-toolbar"><label><Search /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by name or member ID" /></label><div className="filter-tabs">{(["all","live","paused"] as const).map(f => <button className={filter === f ? "active" : ""} onClick={() => setFilter(f)} key={f}>{f === "all" ? "All crew" : f === "live" ? "On radar" : "Off radar"}</button>)}</div><button className="tool-button"><SlidersHorizontal /></button><button className="tool-button"><Grid2X2 /></button><button className="tool-button"><List /></button></div>
    <div className="member-grid">{filtered.map(m => <article className="member-card" key={m.profileId || m.id} onClick={() => setSelected(m)}><div className="member-card-top"><Avatar initials={m.initials} photo={m.photo} size="lg" active={m.sharing === "live"} />{m.favorite && <Star className="favorite" fill="currentColor" />}<span className={`member-state ${m.sharing}`}><StatusDot state={m.sharing} />{m.sharing}</span></div><span className="member-number">Member #{String(m.id).padStart(3, "0")}</span><h3>{m.name}</h3><p className="college">{m.college}</p><div className="activity-line"><span /><div><small>Current activity</small><b>{m.activity}</b><p>{m.activityDetail}</p></div></div><div className="member-card-footer"><span><MapPin /> {m.sharing === "paused" ? "Off radar" : m.distance}</span><div>{m.phone && <><a href={`tel:${m.phone}`} onClick={e => e.stopPropagation()}><Phone /></a><a href={`https://wa.me/${m.phone.replace("+","")}`} onClick={e => e.stopPropagation()}><MessageCircle /></a></>}</div></div></article>)}</div><MemberSheet member={selected} onClose={() => setSelected(null)} />
  </div>;
}
