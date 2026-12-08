import { useState } from "react";
import { ArrowRight, CalendarDays, Clock3, MapPin, ShieldAlert, Sparkles } from "lucide-react";
import { Link } from "react-router";
import { MapCanvas } from "../components/MapCanvas";
import { ArrowLink, Eyebrow, SectionTitle, StatusDot } from "../components/ui";
import { useCrew } from "../hooks/useCrew";
import { useMissionContent } from "../hooks/useMissionContent";
import { useOffline } from "../contexts/OfflineContext";
import { useAuth } from "../contexts/AuthContext";
import { SOSHistory } from "../components/SOSHistory";

export function HQ() {
  const { crew: members, loading: crewLoading, error: crewError, refresh } = useCrew();
  const missionContent = useMissionContent();
  const offline = useOffline();
  const { membership } = useAuth();
  const [checkinBusy, setCheckinBusy] = useState(false);
  const [checkedIn, setCheckedIn] = useState(false);
  const [checkinError, setCheckinError] = useState<string | null>(null);

  const now = Date.now();
  const nextEvent = missionContent.itinerary.find((event) => event.status !== "completed" && Date.parse(event.starts_at) >= now);
  const nextMeetup = missionContent.meetups.find((meetup) => Date.parse(meetup.starts_at) >= now);
  const liveCount = members.filter((member) => member.sharing === "live").length;
  const sharingCount = members.filter((member) => member.sharing !== "paused").length;
  const activeStatusCount = members.filter((member) => member.activity !== "No active signal").length;
  const latestAnnouncements = [...missionContent.announcements]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, 5);

  const stats = [
    { value: members.length, label: "Approved crew", note: "Visible to this group" },
    { value: sharingCount, label: "Sharing enabled", note: "Includes stale signals" },
    { value: liveCount, label: "Fresh locations", note: "Updated within 3 minutes" },
    { value: activeStatusCount, label: "Activity statuses", note: "Current crew records" },
  ];

  async function checkIn() {
    if (!nextMeetup || checkedIn || checkinBusy) return;
    setCheckinBusy(true);
    setCheckinError(null);
    try {
      await offline.queue("checkin", { meetupId: nextMeetup.id });
      setCheckedIn(true);
    } catch (reason) {
      setCheckinError(reason instanceof Error ? reason.message : "Check-in could not be saved.");
    } finally {
      setCheckinBusy(false);
    }
  }

  return (
    <div className="page hq-page">
      <section className="hq-hero">
        <div className="hero-orb" />
        <div className="hero-web" />
        <div className="hero-copy">
          <Eyebrow>JICOPS · Mission headquarters</Eyebrow>
          <h1>your crew.<br />your city.<br /><em>your mission.</em></h1>
          <p>One operational view of your authorised crew, published mission details and live signals.</p>
          <span className="mission-active"><StatusDot /> {liveCount} fresh location signals</span>
        </div>
        <div className="hero-side">
          <span>LOCAL DEVICE TIME</span>
          <b>{new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</b>
          <small>{new Date().toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}</small>
        </div>
      </section>

      {membership?.group_id && <SOSHistory groupId={membership.group_id} />}

      <section className="stats-grid" aria-label="Live crew statistics">
        {stats.map((stat, index) => (
          <div className={`stat-card s${index}`} key={stat.label}>
            <span>{stat.value.toLocaleString()}</span>
            <p>{stat.label}</p>
            <small>{stat.note}</small>
          </div>
        ))}
      </section>

      <section className="dashboard-grid">
        <div className="map-card">
          <SectionTitle
            eyebrow="Authorised crew overview"
            title={<>where <em>everyone</em> is</>}
            action={<Link to="/app/spider-sense"><ArrowLink>Open Spider-Sense</ArrowLink></Link>}
          />
          {crewError && <div className="data-message error">{crewError} <button type="button" onClick={() => void refresh()}>Retry</button></div>}
          {crewLoading && members.length === 0 && <div className="data-message">Loading authorised crew…</div>}
          <MapCanvas people={members} compact />
          <div className="map-card-footer">
            <div className="avatar-stack">
              {members.slice(0, 5).map((member) => <span key={member.profileId || member.id}><img src={member.photo} alt="" /></span>)}
            </div>
            <p><b>{liveCount} fresh signals</b> are currently visible</p>
            <Link to="/app/crew" aria-label="Open crew directory"><ArrowRight /></Link>
          </div>
        </div>

        <div className="mission-card">
          <Eyebrow>Next published itinerary</Eyebrow>
          <div className="mission-icon"><Sparkles /></div>
          {nextEvent ? (
            <>
              <h3>{nextEvent.title}</h3>
              <p>{nextEvent.description || "No additional event details have been published."}</p>
              <div className="mission-meta">
                <span><Clock3 /> {new Date(nextEvent.starts_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</span>
                <span><MapPin /> {nextEvent.venue || "Venue not set"}</span>
              </div>
            </>
          ) : (
            <>
              <h3>No upcoming event</h3>
              <p>Mission Control has not published an upcoming itinerary item for this group.</p>
            </>
          )}
          <Link to="/app/activity" className="mission-action">View crew activity <ArrowRight size={16} /></Link>
        </div>
      </section>

      <section className="lower-grid">
        <div className="feed-card">
          <SectionTitle eyebrow="Published mission updates" title="mission notices" />
          {latestAnnouncements.length === 0 ? (
            <div className="data-message">No announcements have been published yet.</div>
          ) : (
            <div className="mini-feed">
              {latestAnnouncements.map((item) => (
                <article key={item.id}>
                  <span className="feed-mark notice" />
                  <p><b>{item.title}</b>{item.body}</p>
                  <time>{new Date(item.created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time>
                </article>
              ))}
            </div>
          )}
        </div>

        <div className="rendezvous-card">
          <Eyebrow>Next meetup point</Eyebrow>
          {nextMeetup ? (
            <>
              <span className="big-time">{new Date(nextMeetup.starts_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              <h3>{nextMeetup.title}</h3>
              <p>{nextMeetup.description || "No additional meetup instructions have been published."}</p>
              <div className="card-row">
                <span><MapPin /> Published meetup point</span>
                <button type="button" onClick={() => void checkIn()} disabled={checkedIn || checkinBusy}>
                  {checkedIn ? "Check-in saved" : checkinBusy ? "Saving…" : "Check in"} <ArrowRight />
                </button>
              </div>
              {checkinError && <div className="auth-error">{checkinError}</div>}
              {checkedIn && <small>{offline.networkOnline ? "Check-in saved to the sync queue." : "Check-in saved locally and will sync when online."}</small>}
            </>
          ) : (
            <>
              <span className="big-time">—</span>
              <h3>No meetup scheduled</h3>
              <p>A meetup point will appear here after Mission Control publishes one.</p>
            </>
          )}
        </div>

        <div className="alert-card">
          <div><ShieldAlert /><Eyebrow>Emergency access</Eyebrow></div>
          <h3>Need assistance?</h3>
          <p>Save an emergency alert for the authorised JICOPS group.</p>
          <Link to="/app/sos" className="pill-button danger">Open SOS centre</Link>
        </div>

        <div className="itinerary-card">
          <Eyebrow>Mission schedule</Eyebrow>
          <CalendarDays />
          <h3>{missionContent.itinerary.length} published item{missionContent.itinerary.length === 1 ? "" : "s"}</h3>
          <p>Only group-published itinerary records are shown.</p>
          <Link to="/app/activity"><ArrowLink>Open activity</ArrowLink></Link>
        </div>
      </section>
    </div>
  );
}
