import { useState } from "react";
import { Bell, ChevronRight, Eye, Fingerprint, Info, Lock, MapPin, Radio, Settings, ShieldCheck, Smartphone, UserRound } from "lucide-react";
import { Link } from "react-router";
import { Avatar, Eyebrow, PillButton, StatusDot } from "../components/ui";
import { chooseProfilePhoto } from "../lib/platform/media";
import { useAuth } from "../contexts/AuthContext";
import { useLocationSharing } from "../hooks/useLocationSharing";
import { updateProfile, uploadProfilePhoto } from "../lib/supabase/api";
import { ProfileEditor } from "../components/ProfileEditor";
import { disablePush, enablePush } from "../lib/supabase/push";
function Toggle({ value, onChange }: { value: boolean; onChange: () => void }) { return <button className={`toggle ${value ? "on" : ""}`} onClick={onChange}><span /></button>; }

export function Identity() {
  const { user, membership, signOut } = useAuth();
  const location = useLocationSharing();
  const [contacts, setContacts] = useState(false); const [notifications, setNotifications] = useState(false); const [photo, setPhoto] = useState(user?.user_metadata?.avatar_url || ""); const [error, setError] = useState<string | null>(null);
  async function updatePhoto() {
    const selected = await chooseProfilePhoto().catch(() => undefined);
    if (!selected || !user) return;
    try {
      const response = await fetch(selected); const blob = await response.blob();
      await uploadProfilePhoto(user.id, blob, blob.type.includes("png") ? "png" : "jpg");
      setPhoto(selected);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Photo upload failed."); }
  }
  async function toggleContacts() {
    if (!user) return;
    const next = !contacts;
    try { await updateProfile(user.id, { contact_visible: next }); setContacts(next); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Privacy setting could not be saved."); }
  }
  async function togglePush() {
    if (!user || !membership?.group_id) return;
    const next = !notifications;
    try { if (next) await enablePush(user.id, membership.group_id); else await disablePush(); setNotifications(next); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Push setting could not be saved."); }
  }
  const displayName = user?.user_metadata?.full_name || user?.phone || user?.email || "Crew member";
  return <div className="page identity-page"><header className="page-heading"><div><Eyebrow>My identity</Eyebrow><h1>your signal.<br /><em>your rules.</em></h1><p>Control exactly how you appear to the crew.</p></div></header><ProfileEditor />
    {error && <div className="auth-error identity-error">{error}</div>}
    <div className="identity-grid"><section className="identity-card"><div className="identity-hero"><div className="profile-orb" /><Avatar initials={displayName.slice(0, 2).toUpperCase()} photo={photo} size="lg" active /><div><span>Authorised crew identity</span><h2>{displayName}</h2><p>{user?.phone || user?.email}</p></div><PillButton variant="outline" onClick={updatePhoto}>Change photo</PillButton></div><div className="bio"><span>Current signal</span><h3>{location.sharing ? "Signal enabled" : "Off the radar"}</h3><p>{location.sharing ? `${location.background ? "Native background" : "Foreground"} location sharing is active.` : "Enable your signal when you want the crew to locate you."}</p></div><div className="identity-stats"><div><b>12</b><span>Check-ins</span></div><div><b>04</b><span>Side quests</span></div><div><b>03</b><span>Hero badges</span></div></div></section>
      <section className={`signal-card ${location.sharing ? "active" : "paused"}`}><div className="signal-visual"><span /><Radio /></div><div><Eyebrow>Location signal</Eyebrow><h2>{location.sharing ? "Your signal is enabled." : "You are off the radar."}</h2><p>{location.error || (location.sharing ? `Visible to authorised members when a fresh update is available. Accuracy ${location.signal ? `${Math.round(location.signal.accuracyM)} m` : "pending"}.` : "Your old coordinates are not presented as live.")}</p><div className="signal-meta"><span><StatusDot state={location.sharing ? "live" : "paused"} /> {location.busy ? "Requesting permission" : location.sharing ? location.background ? `Background · ${location.nativeState}` : "Foreground tracking active" : "Sharing stopped"}</span><Toggle value={location.sharing} onChange={() => void (location.sharing ? location.stop() : location.start())} /></div></div></section>
      <section className="settings-card"><h2>Privacy & permissions</h2>{[
        { icon: Eye, label: "Profile visibility", sub: "Visible to crew members", control: <ChevronRight /> },
        { icon: Smartphone, label: "Contact sharing", sub: contacts ? "Phone visible to crew" : "Phone is private", control: <Toggle value={contacts} onChange={() => void toggleContacts()} /> },
        { icon: Bell, label: "Mission notifications", sub: notifications ? "Web Push enabled" : "Push notifications disabled", control: <Toggle value={notifications} onChange={() => void togglePush()} /> },
        { icon: MapPin, label: "Location history", sub: "Auto-delete after 24 hours", control: <ChevronRight /> },
        { icon: Lock, label: "Account & security", sub: "Password and active sessions", control: <ChevronRight /> },
      ].map(({icon: Icon,label,sub,control}) => <div className="setting-row" key={label}><span><Icon /></span><div><b>{label}</b><small>{sub}</small></div>{control}</div>)}</section>
      <section className="privacy-note"><ShieldCheck /><div><h3>Privacy is operational security.</h3><p>Admins cannot override your sharing preference. Background tracking requires a supported native build, explicit consent, and operating-system permission.</p></div></section>
      <section className="settings-card compact"><h2>General</h2><Link to="/app/connectivity" className="setting-row about-setting"><span><Fingerprint /></span><div><b>Tracking & connectivity</b><small>Location, mesh, offline maps and sync</small></div><ChevronRight /></Link><div className="setting-row"><span><Settings /></span><div><b>Help & support</b><small>Guides and mission support</small></div><ChevronRight /></div><Link to="/app/about" className="setting-row about-setting"><span><Info /></span><div><b>About JICOPS</b><small>Credits and creator identity</small></div><ChevronRight /></Link><button className="setting-row identity-signout" onClick={() => void signOut()}><span><UserRound /></span><div><b>Sign out</b><small>End this session securely</small></div><ChevronRight /></button></section>
    </div>
  </div>;
}
