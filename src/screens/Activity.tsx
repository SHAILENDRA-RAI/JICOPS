import { useRef, useState } from "react";
import { Check, Compass, MapPin, Plus, Radio, Send, UsersRound } from "lucide-react";
import { Avatar, Eyebrow, PillButton, SectionTitle, StatusDot } from "../components/ui";
import { useCrew } from "../hooks/useCrew";
import { useAuth } from "../contexts/AuthContext";
import { useOffline } from "../contexts/OfflineContext";

const statuses = ["Travelling", "At IITB", "Exploring", "Eating", "Resting", "Networking", "At hotel", "Free"];

export function Activity() {
  const { crew: members, loading, error: crewError, refresh } = useCrew();
  const { user, membership } = useAuth();
  const offline = useOffline();
  const editorRef = useRef<HTMLElementTagNameMap["aside"] | null>(null);
  const [status, setStatus] = useState("Exploring");
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const activeMembers = members.filter((member) => member.activity !== "No active signal");

  async function saveStatus() {
    if (!user || !membership?.group_id || busy) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await offline.queue("activity", { activityType: status, detail: note.trim() });
      setSaved(true);
      setNote("");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save your status.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page activity-page">
      <header className="page-heading">
        <div>
          <Eyebrow>Live group activity</Eyebrow>
          <h1>what's <em>happening?</em></h1>
          <p>Current statuses reported by authorised members. This is not a historical activity log.</p>
        </div>
        <PillButton variant="light" onClick={() => editorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })}>
          <Plus /> Update my status
        </PillButton>
      </header>

      <div className="activity-layout">
        <section className="timeline-card">
          <SectionTitle eyebrow="Current member records" title="crew signals" />
          {crewError && <div className="data-message error">{crewError} <button type="button" onClick={() => void refresh()}>Retry</button></div>}
          {loading && members.length === 0 && <div className="data-message">Loading current crew signals…</div>}
          {!loading && !crewError && activeMembers.length === 0 && (
            <div className="data-message">No member activity statuses have been published yet.</div>
          )}
          <div className="full-feed">
            {activeMembers.map((member) => (
              <article key={member.profileId || member.id}>
                <div className="timeline-icon status"><Radio /></div>
                <Avatar initials={member.initials} photo={member.photo} size="md" active={member.sharing === "live"} />
                <div>
                  <span><StatusDot state={member.sharing} /> {member.sharing} · {member.lastSeen || "time unavailable"}</span>
                  <h3>{member.name}</h3>
                  <p><b>{member.activity}</b>{member.activityDetail ? ` · ${member.activityDetail}` : ""}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        <aside className="status-editor" ref={editorRef}>
          <Eyebrow>Broadcast a signal</Eyebrow>
          <h2>what are you up to?</h2>
          <p>Publish a current status for the authorised crew. Your update is queued locally when the network is unavailable.</p>
          <div className="status-tiles">
            {statuses.map((item, index) => (
              <button type="button" onClick={() => { setStatus(item); setSaved(false); }} className={status === item ? "active" : ""} key={item}>
                <span>{index === 0 ? <Send /> : index === 1 ? <MapPin /> : index === 2 ? <Compass /> : <UsersRound />}</span>
                {item}
                {status === item && <Check />}
              </button>
            ))}
          </div>
          <textarea value={note} onChange={(event) => { setNote(event.target.value); setSaved(false); }} maxLength={280} placeholder="Add a short update for the crew…" />
          {error && <div className="auth-error">{error}</div>}
          {saved && <div className="auth-notice">Your status has been saved to the JICOPS sync queue.</div>}
          <PillButton variant="gradient" onClick={() => void saveStatus()} disabled={busy || !membership?.group_id}>
            {saved ? <><Check /> Status queued</> : busy ? "Saving…" : "Update status"}
          </PillButton>
          <small>Visible to authorised active JICOPS members. No automatic four-hour expiry is assumed by this screen.</small>
        </aside>
      </div>

      <section className="radar-row">
        <SectionTitle eyebrow="Current crew coverage" title={`${members.length} authorised members`} />
        <div>
          {members.slice(0, 9).map((member) => (
            <span key={member.profileId || member.id}>
              <Avatar initials={member.initials} photo={member.photo} size="md" active={member.sharing === "live"} />
              <small>{member.name.split(" ")[0]}</small>
            </span>
          ))}
        </div>
      </section>
    </div>
  );
}
