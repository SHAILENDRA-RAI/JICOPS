import { useEffect, useState, type ChangeEvent } from "react";
import {
  AlertTriangle,
  Bell,
  ChevronRight,
  Eye,
  Fingerprint,
  Info,
  Lock,
  MapPin,
  Radio,
  Settings,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { Link } from "react-router";
import { Avatar, Eyebrow, PillButton, StatusDot } from "../components/ui";
import { ProfilePhotoCropper } from "../components/ProfilePhotoCropper";
import { chooseProfilePhoto } from "../lib/platform/media";
import { useAuth } from "../contexts/AuthContext";
import { useLocationSharing } from "../hooks/useLocationSharing";
import { deleteOwnAccount, getProfilePhotoUrl, uploadProfilePhoto } from "../lib/supabase/api";
import { getRegistrationProfile } from "../lib/supabase/registration";
import { ProfileEditor } from "../components/ProfileEditor";
import { disablePush, enablePush, getPushEnabled } from "../lib/supabase/push";

function Toggle({
  value,
  onChange,
  disabled = false,
  label,
}: {
  value: boolean;
  onChange: () => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      className={`toggle ${value ? "on" : ""}`}
      onClick={onChange}
      disabled={disabled}
      aria-label={label}
      aria-pressed={value}
    ><span /></button>
  );
}

const DELETE_PHRASE = "DELETE MY JICOPS ACCOUNT";

export function Identity() {
  const { user, membership, signOut } = useAuth();
  const location = useLocationSharing();
  const [notifications, setNotifications] = useState(false);
  const [notificationLoading, setNotificationLoading] = useState(true);
  const [pushBusy, setPushBusy] = useState(false);
  const [signOutBusy, setSignOutBusy] = useState(false);
  const [photo, setPhoto] = useState(user?.user_metadata?.avatar_url || "");
  const [photoSource, setPhotoSource] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!user) {
      setNotificationLoading(false);
      return;
    }

    void getRegistrationProfile(user.id).then(async (profile) => {
      if (!active || !profile?.avatar_path) return;
      const signedUrl = await getProfilePhotoUrl(profile.avatar_path);
      if (active && signedUrl) setPhoto(signedUrl);
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : "Profile photo could not be loaded.");
    });

    void getPushEnabled(user.id).then((enabled) => {
      if (active) setNotifications(enabled);
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? `Push status could not be checked: ${reason.message}` : "Push status could not be checked.");
    }).finally(() => {
      if (active) setNotificationLoading(false);
    });

    return () => { active = false; };
  }, [user?.id]);

  async function updatePhoto() {
    if (!user || photoBusy) return;
    setPhotoBusy(true);
    setError(null);
    try {
      const selected = await chooseProfilePhoto();
      if (selected) setPhotoSource(selected);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Could not open the photo picker.";
      if (!/cancel|cancelled|canceled/i.test(message)) setError(message);
    } finally {
      setPhotoBusy(false);
    }
  }

  async function saveCroppedPhoto(blob: Blob) {
    if (!user || photoBusy) return;
    setPhotoBusy(true);
    setError(null);
    try {
      const path = await uploadProfilePhoto(user.id, blob, "jpg");
      const signedUrl = await getProfilePhotoUrl(path);
      if (!signedUrl) {
        throw new Error("The photo uploaded, but JICOPS could not create its crew-visible link. Check the profile-photo Storage policies in Supabase.");
      }
      setPhoto(signedUrl);
      setPhotoSource(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Profile photo upload failed.");
      throw reason;
    } finally {
      setPhotoBusy(false);
    }
  }

  async function toggleLocation() {
    if (location.busy) return;
    setError(null);
    try {
      if (location.sharing) await location.stop();
      else await location.start();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Location sharing could not be updated.");
    }
  }

  async function togglePush() {
    if (!user || !membership?.group_id || pushBusy || notificationLoading) return;
    const next = !notifications;
    setPushBusy(true);
    setError(null);
    try {
      if (next) await enablePush(user.id, membership.group_id);
      else await disablePush(user.id);
      setNotifications(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Push setting could not be saved.");
    } finally {
      setPushBusy(false);
    }
  }

  async function handleSignOut() {
    if (signOutBusy) return;
    setSignOutBusy(true);
    setError(null);
    try {
      await signOut();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Sign out failed. Try again.");
      setSignOutBusy(false);
    }
  }

  async function confirmDeleteAccount() {
    if (deleteText !== DELETE_PHRASE || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteOwnAccount(DELETE_PHRASE);
    } catch (reason) {
      setDeleteError(reason instanceof Error ? reason.message : "Account deletion failed.");
      setDeleteBusy(false);
    }
  }

  const displayName = user?.user_metadata?.full_name || user?.phone || user?.email || "Crew member";
  const roleLabel = membership?.role.replace(/_/g, " ") || "member";

  return (
    <div className="page identity-page">
      <header className="page-heading">
        <div>
          <Eyebrow>My identity</Eyebrow>
          <h1>your signal.<br /><em>your rules.</em></h1>
          <p>Manage your public crew profile and device permissions.</p>
        </div>
      </header>

      <div id="public-profile"><ProfileEditor /></div>
      {error && <div className="auth-error identity-error" role="alert">{error}</div>}

      <div className="identity-grid">
        <section className="identity-card">
          <div className="identity-hero">
            <div className="profile-orb" />
            <Avatar initials={displayName.slice(0, 2).toUpperCase()} photo={photo} size="lg" active />
            <div>
              <span>Authorised crew identity</span>
              <h2>{displayName}</h2>
              <p>{user?.phone || user?.email}</p>
            </div>
            <PillButton variant="outline" onClick={() => void updatePhoto()} disabled={photoBusy}>
              {photoBusy ? "Opening…" : photo ? "Change photo" : "Add photo"}
            </PillButton>
          </div>
          <div className="bio">
            <span>Membership</span>
            <h3>{roleLabel}</h3>
            <p>{membership?.groups?.name || "JICOPS group"} · {membership?.status || "status unavailable"}</p>
          </div>
          <div className="identity-stats">
            <div><b>{membership?.member_number ?? "—"}</b><span>Member number</span></div>
            <div><b>{membership?.status === "active" ? "Active" : "—"}</b><span>Access status</span></div>
            <div><b>{location.sharing ? "On" : "Off"}</b><span>Location sharing</span></div>
          </div>
        </section>

        <section className={`signal-card ${location.sharing ? "active" : "paused"}`}>
          <div className="signal-visual"><span /><Radio /></div>
          <div>
            <Eyebrow>Location signal</Eyebrow>
            <h2>{location.sharing ? "Your signal is enabled." : "You are off the radar."}</h2>
            <p>{location.error || (location.sharing
              ? `${location.background ? "Native background" : "Foreground"} sharing is active. Accuracy ${location.signal ? `${Math.round(location.signal.accuracyM)} m` : "pending"}.`
              : "Location sharing is off. You can enable it after granting this device permission.")}</p>
            <div className="signal-meta">
              <span><StatusDot state={location.sharing ? "live" : "paused"} /> {location.busy ? "Requesting permission" : location.sharing ? location.background ? `Background · ${location.nativeState}` : "Foreground tracking active" : "Sharing stopped"}</span>
              <Toggle
                label={location.sharing ? "Stop location sharing" : "Start location sharing"}
                value={location.sharing}
                disabled={location.busy}
                onChange={() => void toggleLocation()}
              />
            </div>
          </div>
        </section>

        <section className="settings-card">
          <h2>Privacy & permissions</h2>
          <div className="setting-row">
            <span><Eye /></span>
            <div><b>Profile visibility</b><small>Your member profile is available to authorised active group members under Supabase access policies.</small></div>
          </div>
          <a className="setting-row about-setting" href="#public-profile">
            <span><Smartphone /></span>
            <div><b>Contact details</b><small>Review or update the contact number shown in the crew directory.</small></div>
            <ChevronRight />
          </a>
          <div className="setting-row">
            <span><Bell /></span>
            <div><b>Mission notifications</b><small>{notificationLoading ? "Checking this device…" : notifications ? "Push subscription is registered for this device." : "Push notifications are not enabled on this device."}</small></div>
            <Toggle label={notifications ? "Disable mission notifications" : "Enable mission notifications"} value={notifications} disabled={pushBusy || notificationLoading || !membership?.group_id} onChange={() => void togglePush()} />
          </div>
          <Link to="/app/connectivity" className="setting-row about-setting">
            <span><MapPin /></span>
            <div><b>Location & connectivity</b><small>Control tracking, offline sync and device capability settings.</small></div>
            <ChevronRight />
          </Link>
          <div className="setting-row">
            <span><Lock /></span>
            <div><b>Account security</b><small>Use “Forgot password / set password” from the sign-in screen to manage your email password. Google credentials are managed by Google.</small></div>
          </div>
        </section>

        <section className="privacy-note">
          <ShieldCheck />
          <div>
            <h3>Privacy is operational security.</h3>
            <p>Location sharing is controlled on this device. Only authorised active JICOPS crew members should be able to view group profile and location data when the corresponding Supabase policies are configured correctly.</p>
          </div>
        </section>

        <section className="settings-card compact">
          <h2>General</h2>
          <Link to="/app/connectivity" className="setting-row about-setting"><span><Fingerprint /></span><div><b>Tracking & connectivity</b><small>Location, mesh, offline maps and sync status</small></div><ChevronRight /></Link>
          <div className="setting-row"><span><Settings /></span><div><b>Help & support</b><small>Contact your JIC administrator for account or mission assistance.</small></div></div>
          <Link to="/app/about" className="setting-row about-setting"><span><Info /></span><div><b>About JICOPS</b><small>Credits and creator identity</small></div><ChevronRight /></Link>
          <button className="setting-row identity-signout" onClick={() => void handleSignOut()} disabled={signOutBusy}><span><UserRound /></span><div><b>{signOutBusy ? "Signing out…" : "Sign out"}</b><small>End this session securely</small></div><ChevronRight /></button>
          <button className="setting-row identity-delete" onClick={() => { setDeleteOpen(true); setDeleteText(""); setDeleteError(null); }}>
            <span><Trash2 /></span><div><b>Delete account</b><small>Permanently remove your JICOPS account and personal data</small></div><ChevronRight />
          </button>
        </section>
      </div>

      {photoSource && (
        <ProfilePhotoCropper
          src={photoSource}
          busy={photoBusy}
          onCancel={() => setPhotoSource(null)}
          onApply={saveCroppedPhoto}
        />
      )}

      {deleteOpen && (
        <div className="jicops-dialog-backdrop" role="presentation">
          <section className="jicops-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-account-title">
            <button className="jicops-dialog-close" type="button" onClick={() => setDeleteOpen(false)} aria-label="Close delete account dialog"><X /></button>
            <div className="jicops-delete-icon"><AlertTriangle /></div>
            <h2 id="delete-account-title">Delete your JICOPS account?</h2>
            <p>This permanently deletes your sign-in, personal profile, contact details, profile photo and personal records as defined by the configured account-deletion function. Shared crew records may be retained or reassigned according to the server cleanup function.</p>
            <label>
              Type <b>{DELETE_PHRASE}</b> to confirm
              <input value={deleteText} onChange={(event: ChangeEvent<HTMLInputElement>) => setDeleteText(event.target.value)} autoComplete="off" spellCheck={false} />
            </label>
            {deleteError && <div className="auth-error">{deleteError}</div>}
            <div className="jicops-delete-actions">
              <button type="button" onClick={() => setDeleteOpen(false)} disabled={deleteBusy}>Cancel</button>
              <button type="button" className="danger" onClick={() => void confirmDeleteAccount()} disabled={deleteBusy || deleteText !== DELETE_PHRASE}>
                {deleteBusy ? "Deleting…" : "Permanently delete"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
