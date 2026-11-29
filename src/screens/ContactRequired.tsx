import { Phone } from "lucide-react";
import { ProfileEditor } from "../components/ProfileEditor";

type Props = {
  error: string | null;
  onSaved: () => void;
};

export function ContactRequired({ error, onSaved }: Props) {
  return (
    <main className="contact-required-screen">
      <div className="contact-required-card">
        <div className="contact-required-icon"><Phone size={22} /></div>
        <span className="eyebrow">JICOPS · Crew access</span>
        <h1>Add your contact number.</h1>
        <p>
          A valid mobile number is mandatory for the crew directory and direct
          calling. It will be visible to authorised active JICOPS members.
          There is no private-contact switch.
        </p>
        {error && <div className="auth-error">Profile check failed: {error}</div>}
        <ProfileEditor onSaved={onSaved} />
      </div>
    </main>
  );
}
