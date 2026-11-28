import { useMemo, useState } from "react";
import { ArrowLeft, Crosshair, Filter, LockKeyhole, Navigation, Radio, Search, Signal, X } from "lucide-react";
import { MapCanvas } from "../components/MapCanvas";
import { MemberSheet } from "../components/MemberSheet";
import { Avatar, PillButton, StatusDot } from "../components/ui";
import type { Member } from "../types";
import { useCrew } from "../hooks/useCrew";

export function SpiderSense() {
  const { crew: members } = useCrew();
  const [query, setQuery] = useState(""); const [selected, setSelected] = useState<Member | null>(null); const [target, setTarget] = useState<Member | null>(null); const [follow, setFollow] = useState(false);
  const results = useMemo(() => query ? members.filter(m => m.name.toLowerCase().includes(query.toLowerCase()) || String(m.id).includes(query)).slice(0, 5) : [], [query]);
  return <div className="sense-page"><MapCanvas people={members} selected={target || selected} onSelect={setSelected} routeActive={!!target} />
    <div className="map-topbar"><div className="sense-brand"><Radio /><span><b>Spider-Sense</b><small>{members.filter((member) => member.sharing !== "paused").length} signals detected</small></span></div><div className="map-search"><Search /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Find someone in your crew..." />{query && <button onClick={() => setQuery("")}><X /></button>}</div><button className="filter-button"><Filter /> Filters</button></div>
    {results.length > 0 && <div className="search-results">{results.map(m => <button key={m.id} onClick={() => { setSelected(m); setQuery(""); }}><Avatar initials={m.initials} photo={m.photo} size="sm" /><span><b>{m.name}</b><small>{m.activity} · {m.distance}</small></span><StatusDot state={m.sharing} /></button>)}</div>}
    <div className="map-legend"><span><StatusDot /> Live</span><span><StatusDot state="stale" /> Stale</span><span><StatusDot state="paused" /> Off radar</span></div>
    {target && <aside className="target-panel"><div className="target-scan"><span /><Crosshair /></div><div className="target-label"><Signal /> Target acquired</div><button className="target-close" onClick={() => { setTarget(null); setFollow(false); }}><X /></button><h1>{target.name}</h1><p>Crew member · #{String(target.id).padStart(3, "0")}</p><div className="target-stats"><div><span>Distance</span><b>{target.distance}</b></div><div><span>Last signal</span><b>{target.lastSeen}</b></div><div><span>Accuracy</span><b>{target.accuracyM ? `± ${Math.round(target.accuracyM)} m` : "Unavailable"}</b></div></div><div className="target-status"><StatusDot state={target.sharing} /><span><b>{target.sharing === "live" ? "Live location" : "Last known location"}</b><small>{target.sharing === "live" ? "Signal updates in foreground" : `Last signal received ${target.lastSeen}`}</small></span></div><PillButton variant="gradient" onClick={() => setFollow(!follow)} disabled={target.sharing === "paused"}>{follow ? <LockKeyhole /> : <Crosshair />}{follow ? "Follow mode active" : "Initiate follow mode"}</PillButton>{target.latitude != null && target.longitude != null && <a className="directions-button" href={`https://www.google.com/maps/dir/?api=1&destination=${target.latitude},${target.longitude}&travelmode=walking`} target="_blank" rel="noreferrer"><Navigation /> Get directions</a>}{follow && <div className="follow-note"><span /><p><b>Keeping your target in sight.</b> Route recalculates as the signal changes.</p></div>}</aside>}
    {!target && <MemberSheet member={selected} onClose={() => setSelected(null)} onTarget={(m) => { setTarget(m); setSelected(null); }} />}<button className="mobile-map-back" onClick={() => history.back()}><ArrowLeft /></button>
  </div>;
}
