import type { ButtonHTMLAttributes, PropsWithChildren, ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";

export function Eyebrow({ children }: PropsWithChildren) { return <div className="eyebrow">{children}</div>; }
export function SectionTitle({ eyebrow, title, action }: { eyebrow?: string; title: ReactNode; action?: ReactNode }) {
  return <div className="section-title"><div>{eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}<h2>{title}</h2></div>{action}</div>;
}
export function PillButton({ children, variant = "light", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "light" | "dark" | "outline" | "gradient" | "danger" }) {
  return <button className={`pill-button ${variant} ${className}`} {...props}>{children}</button>;
}
export function ArrowLink({ children }: PropsWithChildren) { return <span className="arrow-link">{children}<ArrowUpRight size={15} /></span>; }
export function StatusDot({ state = "live" }: { state?: "live" | "stale" | "paused" | "emergency" }) { return <span className={`status-dot ${state}`} />; }
export function Avatar({ initials, photo, size = "md", active = false }: { initials: string; photo?: string; size?: "sm" | "md" | "lg"; active?: boolean }) {
  return <div className={`avatar ${size} ${active ? "active" : ""}`}>{photo ? <img src={photo} alt="" loading="lazy" referrerPolicy="no-referrer" /> : initials}</div>;
}
