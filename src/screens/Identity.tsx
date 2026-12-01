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
import {
  deleteOwnAccount,
  getProfilePhotoUrl,
  uploadProfilePhoto,
} from "../lib/supabase/api";
import { getRegistrationProfile } from "../lib/supabase/registration";
import { ProfileEditor } from "../components/ProfileEditor";
import {
  disablePush,
  enablePush,
  getPushEnabled,
} from "../lib/supabase/push";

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
    >
      <span />
    </button>
  );
}

const DELETE_PHRASE = "DELETE MY JICOPS ACCOUNT";

export function Identity() {
  const { user, membership, signOut } = useAuth();
  const location = useLocationSharing();

  const [notifications, setNotifications] = useState(false);
  const [pushLoaded, setPushLoaded] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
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
      setNotifications(false);
      setPushLoaded(true);
      return;
    }

    setPushLoaded(false);
    void getPushEnabled(user.id)
      .then((enabled) => {
        if (active) setNotifications(enabled);
      })
      .catch((reason) => {
        if (active) {
          setError(
            reason instanceof Error
              ? reason.message
              : "Notification settings could not be loaded.",
          );
        }
      })
      .finally(() => {
        if (active) setPushLoaded(true);
      });

    return () => {
      active = false;
    };
  }, [user?.id]);

  useEffect(() => {
    let active = true;

    if (!user) return;

    void getRegistrationProfile(user.id)
      .then(async (profile) => {
        if (!active || !profile?.avatar_path) return;
        const signedUrl = await getProfilePhotoUrl(profile.avatar_path);
        if (active && signedUrl) setPhoto(signedUrl);
      })
      .catch((reason) => {
        if (active) {
          setError(
            reason instanceof Error
              ? reason.message
              : "Profile photo could not be loaded.",
          );
        }
      });

    return () => {
      active = false;
    };
  }, [user?.id]);

  async function updatePhoto() {
    if (!user || photoBusy) return;

    setPhotoBusy(true);
    setError(null);

    try {
      const selected = await chooseProfilePhoto();
      if (selected) setPhotoSource(selected);
    } catch (reason) {
      const message =
        reason instanceof Error
          ? reason.message
          : "Could not open the photo picker.";

      if (!/cancel|cancelled|canceled/i.test(message)) {
        setError(message);
      }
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
        throw new Error(
          "The photo uploaded, but JICOPS could not create its crew-visible link. Check the profile-photo Storage policies in Supabase.",
        );
      }

      setPhoto(signedUrl);
      setPhotoSource(null);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Profile photo upload failed.",
      );
      throw reason;
    } finally {
      setPhotoBusy(false);
    }
  }

  async function togglePush() {
    if (!user || !membership?.group_id || pushBusy) return;

    const next = !notifications;
    setPushBusy(true);
    setError(null);

    try {
      if (next) {
        await enablePush(user.id, membership.group_id);
      } else {
        await disablePush(user.id);
      }

      setNotifications(next);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Push setting could not be saved.",
      );
    } finally {
      setPushBusy(false);
    }
  }

  async function confirmDeleteAccount() {
    if (deleteText !== DELETE_PHRASE || deleteBusy) return;

    setDeleteBusy(true);
    setDeleteError(null);

    try {
      await deleteOwnAccount(DELETE_PHRASE);
    } catch (reason) {
      setDeleteError(
        reason instanceof Error
          ? reason.message
          : "Account deletion failed.",
      );
      setDeleteBusy(false);
    }
  }

  const displayName =
    user?.user_metadata?.full_name ||
    user?.phone ||
    user?.email ||
    "Crew member";

  return (
    <div className="page identity-page">
      <header className="page-heading">
        <div>
          <Eyebrow>My identity</Eyebrow>
          <h1>
            your signal.
            <br />
            <em>your rules.</em>
          </h1>
          <p>Manage your public crew profile and device permissions.</p>
        </div>
      </header>

      <ProfileEditor />

      {error && <div className="auth-error identity-error">{error}</div>}

      <div className="identity-grid">
        <section className="identity-card">
          <div className="identity-hero">
            <div className="profile-orb" />
            <Avatar
              initials={displayName.slice(0, 2).toUpperCase()}
              photo={photo}
              size="lg"
              active
            />
            <div>
              <span>Authorised crew identity</span>
              <h2>{displayName}</h2>
              <p>{user?.phone || user?.email}</p>
            </div>
            <PillButton
              variant="outline"
              onClick={() => void updatePhoto()}
              disabled={photoBusy}
            >
              {photoBusy ? "Opening…" : photo ? "Change photo" : "Add photo"}
            </PillButton>
          </div>

          <div className="bio">
            <span>Current signal</span>
            <h3>{location.sharing ? "Signal enabled" : "Off the radar"}</h3>
            <p>
              {location.sharing
                ? `${location.background ? "Native background" : "Foreground"} location sharing is active.`
                : "Location sharing is optional. You can enable or stop it from this screen."}
            </p>
          </div>

          <div className="identity-stats">
            <div>
              <b>{membership?.role || "Member"}</b>
              <span>Role</span>
            </div>
            <div>
              <b>{membership?.member_number ?? "—"}</b>
              <span>Member number</span>
            </div>
            <div>
              <b>{membership?.groups?.name || "JICOPS"}</b>
              <span>Group</span>
            </div>
          </div>
        </section>

        <section className={`signal-card ${location.sharing ? "active" : "paused"}`}>
          <div className="signal-visual">
            <span />
            <Radio />
          </div>
          <div>
            <Eyebrow>Location signal</Eyebrow>
            <h2>
              {location.sharing
                ? "Your signal is enabled."
                : "You are off the radar."}
            </h2>
            <p>
              {location.error ||
                (location.sharing
                  ? `Visible to authorised members when a fresh update is available. Accuracy ${location.signal ? `${Math.round(location.signal.accuracyM)} m` : "pending"}.`
                  : "Location sharing remains under your control. Enable it when you are ready to share your location with authorised crew members.")}
            </p>
            <div className="signal-meta">
              <span>
                <StatusDot state={location.sharing ? "live" : "paused"} />
                {location.busy
                  ? "Requesting permission"
                  : location.sharing
                    ? location.background
                      ? `Background · ${location.nativeState}`
                      : "Foreground tracking active"
                    : "Sharing stopped"}
              </span>
              <Toggle
                value={location.sharing}
                disabled={location.busy}
                label={
                  location.sharing
                    ? "Stop location sharing"
                    : "Start location sharing"
                }
                onChange={() =>
                  void (location.sharing
                    ? location.stop()
                    : location.start())
                }
              />
            </div>
          </div>
        </section>

        <section className="settings-card">
          <h2>Privacy & permissions</h2>
          {[
            {
              icon: Eye,
              label: "Profile visibility",
              sub: "Basic profile and contact details visible to authorised crew",
              control: <ChevronRight />,
            },
            {
              icon: Smartphone,
              label: "Contact details",
              sub: "Contact number is part of your crew profile",
              control: <ChevronRight />,
            },
            {
              icon: Bell,
              label: "Mission notifications",
              sub: !pushLoaded
                ? "Checking this device…"
                : notifications
                  ? "Push notifications enabled on this device"
                  : "Push notifications disabled on this device",
              control: (
                <Toggle
                  value={notifications}
                  disabled={!pushLoaded || pushBusy}
                  label={
                    notifications
                      ? "Disable mission notifications"
                      : "Enable mission notifications"
                  }
                  onChange={() => void togglePush()}
                />
              ),
            },
            {
              icon: MapPin,
              label: "Location history",
              sub: "Location retention is governed by JICOPS server policies",
              control: <ChevronRight />,
            },
            {
              icon: Lock,
              label: "Account & security",
              sub: "Password and active sessions",
              control: <ChevronRight />,
            },
          ].map(({ icon: Icon, label, sub, control }) => (
            <div className="setting-row" key={label}>
              <span>
                <Icon />
              </span>
              <div>
                <b>{label}</b>
                <small>{sub}</small>
              </div>
              {control}
            </div>
          ))}
        </section>

        <section className="privacy-note">
          <ShieldCheck />
          <div>
            <h3>Privacy is operational security.</h3>
            <p>
              Location starts only after this device grants permission. You can
              stop sharing at any time. Only authorised active JICOPS crew
              members should be able to view crew locations and public profile
              details, subject to the configured Supabase access policies.
            </p>
          </div>
        </section>

        <section className="settings-card compact">
          <h2>General</h2>
          <Link to="/app/connectivity" className="setting-row about-setting">
            <span>
              <Fingerprint />
            </span>
            <div>
              <b>Tracking & connectivity</b>
              <small>Location, mesh, offline maps and sync</small>
            </div>
            <ChevronRight />
          </Link>

          <div className="setting-row">
            <span>
              <Settings />
            </span>
            <div>
              <b>Help & support</b>
              <small>Guides and mission support</small>
            </div>
            <ChevronRight />
          </div>

          <Link to="/app/about" className="setting-row about-setting">
            <span>
              <Info />
            </span>
            <div>
              <b>About JICOPS</b>
              <small>Credits and creator identity</small>
            </div>
            <ChevronRight />
          </Link>

          <button
            className="setting-row identity-signout"
            onClick={() => void signOut()}
          >
            <span>
              <UserRound />
            </span>
            <div>
              <b>Sign out</b>
              <small>End this session securely</small>
            </div>
            <ChevronRight />
          </button>

          <button
            className="setting-row identity-delete"
            onClick={() => {
              setDeleteOpen(true);
              setDeleteText("");
              setDeleteError(null);
            }}
          >
            <span>
              <Trash2 />
            </span>
            <div>
              <b>Delete account</b>
              <small>
                Permanently remove your JICOPS account and personal data
              </small>
            </div>
            <ChevronRight />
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
          <section
            className="jicops-delete-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-title"
          >
            <button
              className="jicops-dialog-close"
              type="button"
              onClick={() => setDeleteOpen(false)}
              aria-label="Close delete account dialog"
            >
              <X />
            </button>
            <div className="jicops-delete-icon">
              <AlertTriangle />
            </div>
            <h2 id="delete-account-title">Delete your JICOPS account?</h2>
            <p>
              This permanently deletes your sign-in, personal profile, contact
              details, profile photo, location history, device registrations
              and personal activity. Shared crew records you created may be
              reassigned to another active member so the rest of the crew is
              not removed.
            </p>
            <label>
              Type <b>{DELETE_PHRASE}</b> to confirm
              <input
                value={deleteText}
                onChange={(event: ChangeEvent<HTMLInputElement>) =>
                  setDeleteText(event.target.value)
                }
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            {deleteError && <div className="auth-error">{deleteError}</div>}
            <div className="jicops-delete-actions">
              <button
                type="button"
                onClick={() => setDeleteOpen(false)}
                disabled={deleteBusy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => void confirmDeleteAccount()}
                disabled={deleteBusy || deleteText !== DELETE_PHRASE}
              >
                {deleteBusy ? "Deleting…" : "Permanently delete"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
