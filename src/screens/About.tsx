import { ArrowLeft, ArrowUpRight, BriefcaseBusiness, Camera, Phone } from "lucide-react";
import { Link } from "react-router";
import { Eyebrow } from "../components/ui";

const linkedIn = "https://www.linkedin.com/in/shailendra--rai";
const instagram = "https://www.instagram.com/shailendra_r.a.i";

export function About() {
  return (
    <div className="page credits-page">
      <div className="credits-orb" />
      <header className="credits-header">
        <Link to="/app/identity" className="credits-back"><ArrowLeft /> My Identity</Link>
        <img src="/brand/jicops-official.png" alt="JICOPS" />
        <div>
          <Eyebrow>About JICOPS · Credits</Eyebrow>
          <h1>behind the <em>mission.</em></h1>
          <p>Every mission has someone behind the controls.</p>
        </div>
      </header>

      <main className="creator-card">
        <div className="creator-mark">SR<span /></div>
        <div className="creator-intro">
          <Eyebrow>Designed & built by</Eyebrow>
          <h2>Shailendra<br />Rai</h2>
          <div className="creator-accent" />
        </div>
        <div className="creator-details">
          <div><span>Academic designation</span><b>2nd Year, CSE</b></div>
          <div><span>Professional role</span><b>COO @ JECRC Incubation Centre (JIC)</b></div>
          <div><span>Phone</span><a href="tel:6267665588">6267665588</a></div>
        </div>
        <div className="creator-actions">
          <a href="tel:6267665588"><Phone /> Call Shailendra</a>
          <a href={linkedIn} target="_blank" rel="noreferrer"><BriefcaseBusiness /> LinkedIn <ArrowUpRight /></a>
          <a href={instagram} target="_blank" rel="noreferrer"><Camera /> Instagram <ArrowUpRight /></a>
        </div>
      </main>

      <section className="credit-statement">
        <Eyebrow>Creator identity</Eyebrow>
        <p>DESIGNED &amp; BUILT BY</p>
        <h3>Shailendra Rai</h3>
        <span>2nd Year, CSE</span>
        <span>COO @ JECRC Incubation Centre (JIC)</span>
        <a href="tel:6267665588">Phone: 6267665588</a>
        <a href={linkedIn} target="_blank" rel="noreferrer">LinkedIn: {linkedIn}</a>
        <a href={instagram} target="_blank" rel="noreferrer">Instagram: {instagram}</a>
      </section>

      <footer className="credits-footer">
        <img src="/brand/jicops-official.png" alt="" />
        <div><b>JICOPS</b><span>JIC OPERATIONS &amp; COORDINATION SYSTEM</span></div>
        <p>30 PEOPLE. ONE MISSION. ZERO LOST HEROES.</p>
        <p>Designed &amp; built by <a href={linkedIn} target="_blank" rel="noreferrer">Shailendra Rai.</a></p>
        <small>© 2026 JICOPS. All rights reserved.</small>
      </footer>
    </div>
  );
}
