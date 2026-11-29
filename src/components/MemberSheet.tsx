import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  CalendarPlus,
  Crosshair,
  LocateFixed,
  Navigation,
  Phone,
  UserRound,
  X,
} from "lucide-react";
import { useNavigate } from "react-router";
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
  const hasCoordinates = member.latitude != null && member.longitude != null;
  const mapLink = hasCoordinates
    ? `https://www.google.com/maps/search/?api=1&query=${member.latitude},${member.longitude}`
    : "";
  const message = [
    `Hey ${member.name}, let's meet up!`,
    "Let's coordinate through JICOPS.",
    mapLink ? `Here is your latest shared location: ${mapLink}` : "Open JICOPS and share your location so we can find each other.",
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
    }
  }

  const phone = member.phone.replace(/\D/g, "");
  const whatsappUrl = phone
    ? `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;
  window.open(whatsappUrl, "_blank", "noopener,noreferrer");
}

export function MemberSheet({
  member,
  onClose,
  onTarget,
  isFocused = false,
}: MemberSheetProps) {
  const navigate = useNavigate();
  const [meetupBusy, setMeetupBusy] = useState(false);

  useEffect(() => {
    setMeetupBusy(false);
  }, [member?.profileId, member?.id]);

  const phoneHref = member ? getPhoneHref(member.phone) : "";
  const hasCoordinates = member?.latitude != null && member?.longitude != null;
  const canFocus = Boolean(
    onTarget && member && member.sharing !== "paused" && hasCoordinates
  );

  async function handleMeetUp() {
    if (!member || meetupBusy) return;
    setMeetupBusy(true);
    try {
      await inviteToMeetUp(member);
    } finally {
      setMeetupBusy(false);
    }
  }

  function openPublicProfile() {
    if (!member?.profileId) return;
    navigate(`/app/crew/${encodeURIComponent(member.profileId)}`);
  }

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
          <button className="sheet-close" onClick={onClose} aria-label="Close member details">
            <X size={18} />
          </button>

          <div className="member-head">
            <Avatar initials={member.initials} photo={member.photo} size="lg" active={member.sharing === "live"} />
            <div className="member-heading-copy">
              <span className="member-number">Crew member</span>
              <h2>{member.name}</h2>
              <span className={`sharing-label ${member.sharing}`}>
                <StatusDot state={member.sharing} />
                {member.sharing === "live" ? "Location sharing active" : member.sharing === "stale" ? "Location stale" : "Location not shared"}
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
                aria-label={isFocused ? "Stop live focus" : `Focus on ${member.name}`}
                title={isFocused ? "Stop live focus" : canFocus ? "Show an in-app walking route" : "This member has not shared a usable location"}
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
              <button type="button" disabled aria-label="Contact number not added" title="This member needs to add a contact number in My Identity">
                <Phone />
                <span>Call unavailable</span>
              </button>
            )}
          </div>

          {isFocused && (
            <div className="member-focus-note" role="status">
              <span className="member-focus-pulse" />
              <div>
                <b>Live focus is active</b>
                <small>The route keeps running even when this panel is closed. Stop Focus to end GPS tracking and remove the route.</small>
              </div>
            </div>
          )}

          <div className="member-footer">
            <PillButton variant="outline" onClick={openPublicProfile} disabled={!member.profileId}>
              <UserRound size={15} /> View public profile
            </PillButton>
            <button
              type="button"
              className="text-link member-meetup-button"
              onClick={() => void handleMeetUp()}
              disabled={meetupBusy}
            >
              <CalendarPlus size={15} /> Meet up
            </button>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
