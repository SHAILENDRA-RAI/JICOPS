import { ArrowLeft, Globe, GraduationCap, Mail, Phone, UserRound } from "lucide-react";
import { useNavigate, useParams } from "react-router";
import { Avatar, Eyebrow, StatusDot } from "../components/ui";
import { useCrew } from "../hooks/useCrew";
import type { Member } from "../types";
import "../styles/public-profile-icons.css";

function safeExternalUrl(value?: string) {
  if (!value?.trim()) return "";
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function phoneHref(phone?: string) {
  const value = phone?.trim().replace(/[^0-9+*#,;]/g, "") || "";
  return value ? `tel:${value}` : "";
}

type SocialLinkProps = { label: string; value?: string; mark: string };

function SocialLink({ label, value, mark }: SocialLinkProps) {
  const href = safeExternalUrl(value);
  const content = (
    <>
      <span className="public-profile-social-mark" aria-hidden="true">{mark}</span>
      <span>
        <b>{label}</b>
        <small>{href ? href.replace(/^https?:\/\//, "").replace(/\/$/, "") : "Not added"}</small>
      </span>
      {href && <span className="public-profile-open">Open ↗</span>}
    </>
  );

  return href ? (
    <a className="public-profile-social" href={href} target="_blank" rel="noopener noreferrer">
      {content}
    </a>
  ) : (
    <div className="public-profile-social unavailable">
      {content}
    </div>
  );
}

export function PublicProfile() {
  const { profileId = "" } = useParams();
  const navigate = useNavigate();
  const { crew, loading, error } = useCrew();
  const member: Member | undefined = crew.find((person) => person.profileId === profileId);
  const callLink = phoneHref(member?.phone);
  const email = member?.email?.trim() || "";

  return (
    <div className="page public-profile-page">
      <button type="button" className="public-profile-back" onClick={() => navigate(-1)}>
        <ArrowLeft size={16} /> Back to crew
      </button>

      {loading && <div className="data-message">Loading member profile…</div>}
      {error && <div className="data-message error">{error}</div>}
      {!loading && !member && (
        <section className="public-profile-unavailable">
          <UserRound size={30} />
          <h1>Profile unavailable</h1>
          <p>This member is no longer in your active crew, or their profile cannot be viewed.</p>
        </section>
      )}

      {member && (
        <>
          <section className="public-profile-hero">
            <div className="public-profile-orbit" />
            <Avatar initials={member.initials} photo={member.photo} size="lg" active={member.sharing === "live"} />
            <div className="public-profile-identity">
              <Eyebrow>JICOPS public crew profile</Eyebrow>
              <h1>{member.name}</h1>
              <p>{member.role || "Crew member"}</p>
              <span className={`public-profile-status ${member.sharing}`}>
                <StatusDot state={member.sharing} />
                {member.sharing === "live" ? "Location sharing active" : member.sharing === "stale" ? "Last location available" : "Location not shared"}
              </span>
            </div>
          </section>

          <div className="public-profile-grid">
            <section className="public-profile-card">
              <h2>About</h2>
              <p className="public-profile-bio">{member.bio?.trim() || "This member has not added a bio yet."}</p>
              <div className="public-profile-detail">
                <GraduationCap size={17} />
                <span><small>College / department</small><b>{member.college || "Not added"}</b></span>
              </div>
              <div className="public-profile-detail">
                <UserRound size={17} />
                <span><small>JICOPS role</small><b>{member.role || "Crew member"}</b></span>
              </div>
            </section>

            <section className="public-profile-card">
              <h2>Contact</h2>
              {callLink ? (
                <a className="public-profile-contact" href={callLink}><Phone size={17} /><span><small>Mobile</small><b>{member.phone}</b></span></a>
              ) : (
                <div className="public-profile-contact unavailable"><Phone size={17} /><span><small>Mobile</small><b>Not added yet</b></span></div>
              )}
              {email ? (
                <a className="public-profile-contact" href={`mailto:${email}`}><Mail size={17} /><span><small>Email</small><b>{email}</b></span></a>
              ) : (
                <div className="public-profile-contact unavailable"><Mail size={17} /><span><small>Email</small><b>Not added</b></span></div>
              )}
            </section>

            <section className="public-profile-card public-profile-social-card">
              <h2>Social profiles</h2>
              <SocialLink label="Instagram" value={member.instagramUrl} mark="IG" />
              <SocialLink label="LinkedIn" value={member.linkedinUrl} mark="in" />
              <SocialLink label="GitHub" value={member.githubUrl} mark="GH" />
              <SocialLink label="Portfolio / website" value={member.portfolioUrl} mark="↗" />
            </section>
          </div>
        </>
      )}
    </div>
  );
}
