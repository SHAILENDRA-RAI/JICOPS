import { ArrowRight, CalendarDays, Clock3, MapPin, ShieldAlert, Sparkles } from "lucide-react";
import { Link } from "react-router";
import { MapCanvas } from "../components/MapCanvas";
import { ArrowLink, Eyebrow, PillButton, SectionTitle, StatusDot } from "../components/ui";
import { feed } from "../data/mock";
import { useCrew } from "../hooks/useCrew";
import { useMissionContent } from "../hooks/useMissionContent";
import { useOffline } from "../contexts/OfflineContext";
import { useState } from "react";

export function HQ() {
  const { crew: members } = useCrew();
  const missionContent = useMissionContent();
  const offline = useOffline();
  const [checkinQueued, setCheckinQueued] = useState(false);
  const nextEvent = missionContent.itinerary.find((event) => event.status !== "completed");
  const nextMeetup = missionContent.meetups[0];
  const liveCount = members.filter((member) => member.sharing === "live").length;
  const stats = [
    { value: members.length, label: "Total members" },
    { value: members.filter((member) => member.sharing !== "paused").length, label: "Sharing location" },
    { value: liveCount, label: "Online now" },
    { value: members.filter((member) => member.activity === "At IITB" || member.activity === "At IIT Bombay").length, label: "At IIT Bombay" },
  ];
  return <div className="page hq-page">
    <section className="hq-hero"><div className="hero-orb" /><div className="hero-web" /><div className="hero-copy"><Eyebrow>JICOPS · IIT BOMBAY MISSION</Eyebrow><h1>your crew.<br />your city.<br /><em>your mission.</em></h1><p>Every location, every update and every moment of the journey, connected in one place.</p><span className="mission-active"><StatusDot /> Mission active · {liveCount} online</span></div><div className="hero-side"><span>LIVE MISSION</span><b>{new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</b><small>Mumbai, India</small></div></section>
    <section className="stats-grid">{stats.map((s, i) => <div className={`stat-card s${i}`} key={s.label}><span>0{s.value}</span><p>{s.label}</p><small>{i === 1 ? "80% of crew" : i === 2 ? "Across 7 zones" : "Live mission data"}</small></div>)}</section>
    <section className="dashboard-grid">
      <div className="map-card"><SectionTitle eyebrow="Live crew overview" title={<>where <em>everyone</em> is</>} action={<Link to="/app/spider-sense"><ArrowLink>Open Spider-Sense</ArrowLink></Link>} /><MapCanvas people={members} compact /><div className="map-card-footer"><div className="avatar-stack">{members.slice(0, 5).map(m => <span key={m.profileId || m.id}><img src={m.photo} alt="" /></span>)}</div><p><b>{liveCount} heroes</b> are currently on the radar</p><Link to="/app/spider-sense"><ArrowRight /></Link></div></div>
      <div className="mission-card"><Eyebrow>Today's mission</Eyebrow><div className="mission-icon"><Sparkles /></div><h3>{nextEvent?.title || <>IIT Bombay<br />E-Summit</>}</h3><p>{nextEvent?.description || "Assemble at the main auditorium. Entry passes are in Documents."}</p><div className="mission-meta"><span><Clock3 /> {nextEvent ? new Date(nextEvent.starts_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "10:30 AM"}</span><span><MapPin /> {nextEvent?.venue || "Main Auditorium"}</span></div><PillButton variant="light">View mission <ArrowRight size={16} /></PillButton></div>
    </section>
    <section className="lower-grid">
      <div className="feed-card"><SectionTitle eyebrow="Crew signals" title="what's happening?" action={<Link to="/app/activity">View all</Link>} /><div className="mini-feed">{feed.slice(0, 4).map((item) => <div key={item.id}><span className={`feed-mark ${item.kind}`} /><p><b>{item.member}</b>{item.action}</p><time>{item.time}</time></div>)}</div></div>
      <div className="rendezvous-card"><Eyebrow>Next rendezvous</Eyebrow><span className="big-time">{nextMeetup ? new Date(nextMeetup.starts_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "10:30"}</span><h3>{nextMeetup?.title || "IIT Bombay Main Gate"}</h3><p>{nextMeetup?.description || "Time to assemble. Check-in remains available when offline."}</p><div className="progress"><span style={{ width: "40%" }} /></div><div className="card-row"><span><MapPin /> Cached mission point</span><button disabled={!nextMeetup || checkinQueued} onClick={async () => { if (!nextMeetup) return; await offline.queue("checkin", { meetupId: nextMeetup.id }); setCheckinQueued(true); }}>{checkinQueued ? "Check-in queued" : "Check in"} <ArrowRight /></button></div></div>
      <div className="alert-card"><div><ShieldAlert /><Eyebrow>Emergency access</Eyebrow></div><h3>Need assistance?</h3><p>Alert Mission Control and share your latest available location.</p><Link to="/app/sos"><PillButton variant="danger">Open SOS centre</PillButton></Link></div>
      <div className="itinerary-card"><Eyebrow>Up next</Eyebrow><CalendarDays /><h3>{nextEvent?.title || "Founder networking"}</h3><p>{nextEvent ? `${new Date(nextEvent.starts_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · ${nextEvent.venue || "Venue pending"}` : "12:30 PM · VMCC Hall"}</p><ArrowLink>Full itinerary</ArrowLink></div>
    </section>
  </div>;
}
