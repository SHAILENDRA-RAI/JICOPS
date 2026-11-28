import { useEffect, useMemo, useState } from "react";
import { Check, Crosshair, Download, Layers3, LocateFixed, Minus, Plus, Route } from "lucide-react";
import type { Member } from "../types";
import { Avatar, StatusDot } from "./ui";
import { downloadCampusMapPack, getCampusMapPack } from "../lib/offline/mapPack";

export function MapCanvas({ people, selected, onSelect, routeActive = false, compact = false }: { people: Member[]; selected?: Member | null; onSelect?: (member: Member) => void; routeActive?: boolean; compact?: boolean }) {
  const [mapSaved, setMapSaved] = useState(false);
  useEffect(() => { void getCampusMapPack().then((pack) => setMapSaved(Boolean(pack))); }, []);
  const visible = useMemo(() => people.filter((p) => p.latitude != null || p.sharing !== "paused").slice(0, compact ? 10 : 22), [people, compact]);
  return <div className={`map-canvas ${compact ? "compact" : ""}`}>
    <div className="map-grid" />
    <svg className="map-roads" viewBox="0 0 1000 700" preserveAspectRatio="none" aria-hidden="true">
      <path d="M-40 500 C180 420 260 620 510 430 S800 280 1060 340" /><path d="M90 -30 C200 120 140 240 330 330 S590 410 670 750" /><path d="M430 -40 C480 180 720 130 760 300 S840 550 1040 610" /><path className="minor" d="M0 210 C220 270 380 100 600 220 S850 230 1000 140" />{routeActive && <path className="route-line" d="M530 560 C490 470 650 430 620 330 S460 240 510 170" />}
    </svg>
    <div className="lake">POWAI LAKE</div><div className="campus-label"><b>IIT BOMBAY</b><span>MISSION ZONE</span></div>
    {visible.map((member) => <button key={member.id} className={`map-marker ${member.sharing} source-${member.locationSource || "none"} ${selected?.id === member.id ? "selected" : ""}`} style={{ left: `${member.x}%`, top: `${member.y}%` }} onClick={() => onSelect?.(member)} aria-label={`Open ${member.name}; ${member.locationSource || "unknown"} location`}><span className="marker-pulse" /><Avatar initials={member.initials} photo={member.photo} size="sm" />{!compact && <span className="marker-name">{member.name.split(" ")[0]}<StatusDot state={member.sharing} /></span>}</button>)}
    <div className="map-controls"><button aria-label="Zoom in"><Plus size={18} /></button><button aria-label="Zoom out"><Minus size={18} /></button><button aria-label="Centre on me"><LocateFixed size={18} /></button></div>
    {!compact && <div className="map-tools"><button><Crosshair size={16} /> Fit crew</button><button><Layers3 size={16} /> Web mode</button><button><Route size={16} /> Routes</button><button onClick={async () => { await downloadCampusMapPack(); setMapSaved(true); }}>{mapSaved ? <Check size={16} /> : <Download size={16} />}{mapSaved ? "Campus saved" : "Save offline map"}</button></div>}
    <div className="map-attribution">DEMO MAP · NOT LIVE LOCATION DATA</div>
  </div>;
}
