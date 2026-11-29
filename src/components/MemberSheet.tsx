import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Crosshair,
  ExternalLink,
  Info,
  LocateFixed,
  MapPin,
  Navigation,
  Phone,
  Share2,
  UserRound,
  X,
} from "lucide-react";
import type { Member } from "../types";
import { Avatar, PillButton, StatusDot } from "./ui";
import "../styles/member-sheet-tracking.css";

type MemberSheetProps = {
  member: Member | null;
  onClose: () => void;
  onTarget?: (member: Member) => void;
  isFocused?: boolean;
};

function getPhoneHref(phone: string) {
  const safeNumber = phone.trim().replace(/[^0-9+*#,;]/g, "");
  return safeNumber ? `tel:${safeNumber}` : "";
}

async function inviteToMeetUp(member: Member) {
  const hasCoordinates =
    member.latitude != null && member.longitude != null;
  const mapLink = hasCoordinates
    ? `https://www.google.com/maps/search/?api=1&query=${member.latitude},${member.longitude}`
    : "";
  const message = [
    `Hey ${member.name}, let's meet up!`,
    "Sending this through JICOPS.",
    hasCoordinates
      ? `Your latest shared location: ${mapLink}`
      : "Share your live location in JICOPS so we can find each other.",
  ].join("\n");

  if (typeof navigator.share === "function") {
    try {
      await navigator.share({
        title: `Meet up with ${member.name}`,
        text: message,
        ...(mapLink ? { url: mapLink } : {}),
      });
      return;
    } catch (reason) {
      if (reason instanceof Error && reason.name === "AbortError") return;
      // Continue to WhatsApp when the native share sheet is unavailable.
    }
  }

  const whatsappPhone = member.phone.replace(/\D/g, "");
  const whatsappUrl = whatsappPhone
    ? `https://wa.me/${whatsappPhone}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;
  window.open(whatsappUrl, "_blank", "noopener,noreferrer");
}

export function MemberSheet({
  member,
  onClose,
  onTarget,
  isFocused = false,
}: MemberSheetProps) {
  const [profileExpanded, setProfileExpanded] = useState(false);

  useEffect(() => {
    setProfileExpanded(false);
  }, [member?.profileId, member?.id]);

  const phoneHref = member ? getPhoneHref(member.phone) : "";
  const hasCoordinates =
    member?.latitude != null && member?.longitude != null;
  const canFocus = Boolean(
    onTarget && member && member.sharing !== "paused" && hasCoordinates
  );

  return (
    <AnimatePresence>
      {member && (
        <motion.aside
          className="member-sheet"
          initial={{ y: 80, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 80, opacity: 0 }}
          transition={{ duration: 0.2, ease: "easeOut" }}
          aria-label={`${member.name} crew details`}
        >
          <button
            className="sheet-close"
            onClick={onClose}
            aria-label="Close member details"
          >
            <X size={18} />
          </button>

          <div className="member-head">
            <Avatar
              initials={member.initials}
              photo={member.photo}
              size="lg"
              active={member.sharing === "live"}
            />
            <div className="member-heading-copy">
              <span className="member-number">Crew member</span>
              <h2>{member.name}</h2>
              <span className={`sharing-label ${member.sharing}`}>
                <StatusDot state={member.sharing} />
                {member.sharing === "live"
                  ? "Location sharing active"
                  : member.sharing === "stale"
                    ? "Location stale"
                    : "Location not shared"}
              </span>
            </div>
          </div>

          <div className="member-metrics">
            <div>
              <span>Current activity</span>
              <b>{member.activity}</b>
              <small>{member.activityDetail}</small>
            </div>
            <div>
              <span>Distance from you</span>
              <b>{member.distance || "—"}</b>
              <small>Last signal: {member.lastSeen || "Unavailable"}</small>
            </div>
          </div>

          <div className="quick-actions member-quick-actions">
            {onTarget && (
              <button
                type="button"
                onClick={() => onTarget(member)}
                disabled={!isFocused && !canFocus}
                aria-label={isFocused ? "Stop live focus" : "Focus on this crew member"}
                title={
                  isFocused
                    ? "Stop live focus"
                    : canFocus
                      ? "Show a live route to this member"
                      : "This member has not shared a usable location"
                }
              >
                {isFocused ? <Crosshair /> : <LocateFixed />}
                <span>{isFocused ? "Stop focus" : "Focus"}</span>
              </button>
            )}

            {hasCoordinates && (
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${member.latitude},${member.longitude}&travelmode=walking`}
                target="_blank"
                rel="noreferrer"
                aria-label={`Get directions to ${member.name}`}
              >
                <Navigation />
                <span>Directions</span>
              </a>
            )}

            {phoneHref ? (
              <a href={phoneHref} aria-label={`Call ${member.name}`}>
                <Phone />
                <span>Call</span>
              </a>
            ) : (
              <button
                type="button"
                disabled
                aria-label="Phone number is private"
                title="This member has not made their phone number visible to the crew"
              >
                <Phone />
                <span>Call · private</span>
              </button>
            )}
          </div>

          {isFocused && (
            <div className="member-focus-note" role="status">
              <span className="member-focus-pulse" />
              <div>
                <b>Live focus is active</b>
                <small>
                  JICOPS is refreshing the walking pathway from your GPS and
                  this member's latest shared location.
                </small>
              </div>
            </div>
          )}

          <div className="member-footer">
            <PillButton
              variant="outline"
              onClick={() => setProfileExpanded((current) => !current)}
              aria-expanded={profileExpanded}
            >
              <UserRound size={15} />
              {profileExpanded ? "Hide full profile" : "View full profile"}
            </PillButton>

            <button
              type="button"
              className="text-link member-meetup-button"
              onClick={() => void inviteToMeetUp(member)}
            >
              <Share2 size={15} /> Meet up <ExternalLink size={14} />
            </button>
          </div>

          {profileExpanded && (
            <section className="member-profile-details" aria-label="Full crew profile">
              <div className="member-profile-details-title">
                <Info size={15} />
                <span>Member profile</span>
              </div>
              <div className="member-profile-row">
                <span>Role</span>
                <b>{member.role || "Crew member"}</b>
              </div>
              <div className="member-profile-row">
                <span>College / department</span>
                <b>{member.college || "Not provided"}</b>
              </div>
              <div className="member-profile-row">
                <span>Location signal</span>
                <b>{member.sharing === "live" ? "Live" : member.sharing === "stale" ? "Last known location" : "Not sharing"}</b>
              </div>
              <div className="member-profile-row">
                <span>Last signal</span>
                <b>{member.lastSeen || "Unavailable"}</b>
              </div>
              {member.bio?.trim() && (
                <div className="member-profile-bio">
                  <span>About</span>
                  <p>{member.bio}</p>
                </div>
              )}
              {phoneHref && (
                <div className="member-profile-row">
                  <span>Contact</span>
                  <a href={phoneHref}>
                    <Phone size={13} /> {member.phone}
                  </a>
                </div>
              )}
              {hasCoordinates && (
                <div className="member-profile-row">
                  <span>Shared coordinates</span>
                  <b>
                    {member.latitude!.toFixed(5)}, {member.longitude!.toFixed(5)}
                  </b>
                </div>
              )}
              <p className="member-profile-privacy">
                <MapPin size={12} /> Location is shown only while this member
                has sharing enabled. Phone details appear only when the member
                allows contact visibility.
              </p>
            </section>
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
