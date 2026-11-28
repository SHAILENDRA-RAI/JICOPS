import { useEffect, useState } from "react";
import { AlertTriangle, ArrowUpRight, Calendar, Check, CheckCircle2, Copy, FileText, Image, Megaphone, ReceiptIndianRupee, Shield, UserPlus, UsersRound, Vote, X } from "lucide-react";
import { Eyebrow, PillButton, SectionTitle } from "../components/ui";
import { useAuth } from "../contexts/AuthContext";
import { createInvitation, listPendingMembers, updateMemberStatus } from "../lib/supabase/api";
const modules = [
  { icon: Megaphone, title: "The Daily Bugle", text: "Announcements and mission updates", tag: "2 unread" },
  { icon: Calendar, title: "The Mission", text: "Itinerary, venues and reminders", tag: "5 events" },
  { icon: Vote, title: "Crew Polls", text: "Decide where to eat and assemble", tag: "1 active" },
  { icon: Image, title: "Group Gallery", text: "Shared mission photographs", tag: "48 files" },
  { icon: FileText, title: "Documents", text: "Tickets, schedules and contacts", tag: "12 docs" },
  { icon: ReceiptIndianRupee, title: "Expenses", text: "Shared costs and balances", tag: "₹18,420" },
];
export function Operations() {
  const { membership } = useAuth();
  const [phone, setPhone] = useState(""); const [email, setEmail] = useState(""); const [inviteCode, setInviteCode] = useState(""); const [pending, setPending] = useState<any[]>([]); const [error, setError] = useState<string | null>(null);
  const isAdmin = membership?.role === "admin" || membership?.role === "super_admin";
  async function refreshPending() { if (!membership?.group_id || !isAdmin) return; try { setPending(await listPendingMembers(membership.group_id) as any[]); } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to load pending members."); } }
  useEffect(() => { void refreshPending(); }, [membership?.group_id, isAdmin]);
  async function invite() {
    if (!membership?.group_id) return;
    try { setInviteCode(await createInvitation(membership.group_id, phone ? `+91${phone}` : undefined, email || undefined)); setError(null); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Invitation could not be created."); }
  }
  if (!isAdmin) return <div className="page admin-denied"><Shield /><Eyebrow>Restricted operation</Eyebrow><h1>Mission Control<br />clearance required.</h1><p>This route is protected by database policies, not only by the interface.</p></div>;
  return <div className="page operations-page"><header className="page-heading"><div><Eyebrow>Admin operations</Eyebrow><h1>mission <em>control.</em></h1><p>The command layer for the IIT Bombay delegation.</p></div><PillButton variant="light"><Megaphone /> New announcement</PillButton></header>
    <section className="admin-live-tools"><div className="invite-tool"><div><UserPlus /><span><Eyebrow>Authorised access</Eyebrow><h2>Create invitation</h2></span></div><div className="invite-fields"><label><span>Indian mobile</span><div><b>+91</b><input value={phone} onChange={(event) => setPhone(event.target.value.replace(/\D/g, "").slice(0, 10))} placeholder="9876543210" /></div></label><span>or</span><label><span>Email</span><input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="member@example.com" /></label><button onClick={invite}>Generate code</button></div>{inviteCode && <div className="invite-code"><span>One-time invitation code</span><b>{inviteCode}</b><button onClick={() => void navigator.clipboard.writeText(inviteCode)}><Copy /> Copy</button></div>}{error && <div className="auth-error">{error}</div>}</div>
      <div className="approval-tool"><SectionTitle eyebrow="Registration queue" title={`${pending.length} pending`} />{pending.length === 0 ? <p>No members are waiting for approval.</p> : pending.map((member) => <div className="approval-row" key={member.profile_id}><div><b>{member.profiles?.full_name || member.profiles?.phone || member.profiles?.email || "New member"}</b><span>{member.profiles?.phone || member.profiles?.email}</span></div><button onClick={async () => { await updateMemberStatus(membership.group_id, member.profile_id, "active"); await refreshPending(); }}><Check /> Approve</button><button onClick={async () => { await updateMemberStatus(membership.group_id, member.profile_id, "removed"); await refreshPending(); }}><X /> Remove</button></div>)}</div>
    </section>
    <section className="ops-stats"><div><UsersRound /><span><b>30</b>Total crew</span><small>18 online</small></div><div><Shield /><span><b>24</b>Sharing</span><small>6 unavailable</small></div><div><CheckCircle2 /><span><b>12</b>Checked in</span><small>Main gate</small></div><div className="warning"><AlertTriangle /><span><b>0</b>Active SOS</span><small>All clear</small></div></section>
    <section className="admin-grid"><div className="admin-activity"><SectionTitle eyebrow="System overview" title="operational signals" /><div className="health-ring"><div><b>96%</b><span>System health</span></div></div><ul><li><span>Realtime location service</span><b>Operational</b></li><li><span>Notification delivery</span><b>Operational</b></li><li><span>Member check-ins</span><b>12 / 30</b></li><li><span>Pending invitations</span><b>02</b></li></ul></div><div className="bugle-feature"><Eyebrow>Mission update</Eyebrow><h2>Everyone assemble near the main gate at 10:30 AM.</h2><p>Posted by Mission Control · 16 minutes ago</p><button>Open the Daily Bugle <ArrowUpRight /></button></div></section>
    <section className="module-section"><SectionTitle eyebrow="Operations toolkit" title="everything else" /><div className="module-grid">{modules.map(({icon: Icon,title,text,tag}) => <button key={title}><Icon /><div><b>{title}</b><span>{text}</span></div><small>{tag}</small><ArrowUpRight /></button>)}</div></section>
  </div>;
}
