import { useState } from "react";
import { BellRing, Check, ChevronRight, Compass, MapPin, Plus, Radio, Send, UsersRound } from "lucide-react";
import { Avatar, Eyebrow, PillButton, SectionTitle } from "../components/ui";
import { feed } from "../data/mock";
import { useCrew } from "../hooks/useCrew";
import { useAuth } from "../contexts/AuthContext";
import { useOffline } from "../contexts/OfflineContext";
const statuses = ["Travelling", "At IITB", "Exploring", "Eating", "Resting", "Networking", "At hotel", "Free"];

export function Activity() {
  const { crew: members } = useCrew(); const { user, membership } = useAuth();
  const offline = useOffline();
  const [status, setStatus] = useState("Exploring"); const [note, setNote] = useState(""); const [saved, setSaved] = useState(false); const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function saveStatus() {
    if (!user || !membership?.group_id) return;
    setBusy(true); setError(null);
    try { await offline.queue("activity", { activityType: status, detail: note }); setSaved(true); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to update status."); }
    finally { setBusy(false); }
  }
  return <div className="page activity-page"><header className="page-heading"><div><Eyebrow>Live group activity</Eyebrow><h1>what's <em>happening?</em></h1><p>The useful signals from across your neighbourhood.</p></div><PillButton variant="light"><Plus /> Update my status</PillButton></header>
    <div className="activity-layout"><section className="timeline-card"><SectionTitle eyebrow="Today · Mumbai" title="crew signals" /><div className="full-feed">{feed.map((item, i) => <article key={item.id}><div className={`timeline-icon ${item.kind}`}>{item.kind === "arrival" ? <MapPin /> : item.kind === "checkin" ? <Check /> : item.kind === "notice" ? <BellRing /> : <Radio />}</div><div><span>{item.time}</span><h3>{item.member}</h3><p>{item.action}</p>{i < 3 && <div className="reactions"><span>+{i + 2}</span><button>Add reaction</button></div>}</div><ChevronRight /></article>)}</div></section>
      <aside className="status-editor"><Eyebrow>Broadcast a signal</Eyebrow><h2>what are you up to?</h2><p>Let the crew know what you're doing. Statuses expire automatically.</p><div className="status-tiles">{statuses.map((s, i) => <button onClick={() => {setStatus(s); setSaved(false)}} className={status === s ? "active" : ""} key={s}><span>{i === 0 ? <Send /> : i === 1 ? <MapPin /> : i === 2 ? <Compass /> : <UsersRound />}</span>{s}{status === s && <Check />}</button>)}</div><textarea value={note} onChange={e => setNote(e.target.value)} placeholder="Add a short update for the crew..." />{error && <div className="auth-error">{error}</div>}<PillButton variant="gradient" onClick={saveStatus} disabled={busy}>{saved ? <><Check /> Signal updated</> : busy ? "Publishing…" : "Update status"}</PillButton><small>Visible to authorised JICOPS members for 4 hours.</small></aside>
    </div><section className="radar-row"><SectionTitle eyebrow="Online now" title="active in your crew" /><div>{members.slice(0, 9).map(m => <span key={m.id}><Avatar initials={m.initials} photo={m.photo} size="md" active /><small>{m.name.split(" ")[0]}</small></span>)}</div></section>
  </div>;
}
