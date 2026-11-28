import { AnimatePresence, motion } from "motion/react";
import { ExternalLink, LocateFixed, LockKeyholeOpen, MessageCircle, Navigation, Phone, X } from "lucide-react";
import type { Member } from "../types";
import { Avatar, PillButton, StatusDot } from "./ui";

export function MemberSheet({ member, onClose, onTarget }: { member: Member | null; onClose: () => void; onTarget?: (member: Member) => void }) {
  return <AnimatePresence>{member && <motion.aside className="member-sheet" initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }}>
    <button className="sheet-close" onClick={onClose}><X size={18} /></button>
    <div className="member-head"><Avatar initials={member.initials} photo={member.photo} size="lg" active={member.sharing === "live"} /><div><span className="member-number">Crew member · #{String(member.id).padStart(3, "0")}</span><h2>{member.name}</h2><span className={`sharing-label ${member.sharing}`}><StatusDot state={member.sharing} /> Location {member.sharing === "live" ? "sharing active" : member.sharing}</span></div></div>
    <div className="member-metrics"><div><span>Current activity</span><b>{member.activity}</b><small>{member.activityDetail}</small></div><div><span>Distance from you</span><b>{member.distance}</b><small>Signal: {member.lastSeen}</small></div></div>
    <div className="quick-actions"><button onClick={() => onTarget?.(member)}><LocateFixed /><span>Focus</span></button>{member.latitude != null && member.longitude != null && <a href={`https://www.google.com/maps/dir/?api=1&destination=${member.latitude},${member.longitude}&travelmode=walking`} target="_blank" rel="noreferrer"><Navigation /><span>Directions</span></a>}{member.phone && <><a href={`tel:${member.phone}`}><Phone /><span>Call</span></a><a href={`https://wa.me/${member.phone.replace("+", "")}`} target="_blank" rel="noreferrer"><MessageCircle /><span>WhatsApp</span></a></>}</div>
    <div className="member-footer"><PillButton variant="outline"><LockKeyholeOpen size={15} /> View full profile</PillButton><button className="text-link">Meet up <ExternalLink size={14} /></button></div>
  </motion.aside>}</AnimatePresence>;
}
