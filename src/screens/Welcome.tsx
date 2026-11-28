import { motion } from "motion/react";
import { ArrowRight, Lock, Radio, UsersRound } from "lucide-react";
import { Link } from "react-router";

export function Welcome() {
  return <main className="welcome"><div className="welcome-glow" /><div className="welcome-web" />
    <header><img src="/brand/jicops-official.png" alt="JICOPS" /><span>Private crew access</span></header>
    <motion.section initial={{ opacity: 0, y: 28 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .7 }}>
      <div className="welcome-kicker"><span /> JICOPS · IIT BOMBAY MISSION</div>
      <h1>30 PEOPLE.<br />ONE MISSION.<br /><em>ZERO LOST HEROES.</em></h1>
      <p>Your people. Your places. Your mission. A private operations centre built to keep the entire crew connected.</p>
      <Link to="/app/hq" className="enter-button">Enter the HQ <ArrowRight /></Link>
      <div className="welcome-features"><span><Radio /> Live awareness</span><span><UsersRound /> 30 crew members</span><span><Lock /> Private by design</span></div>
    </motion.section>
    <footer><span>JIC OPERATIONS & COORDINATION SYSTEM</span><div><span>MUMBAI · 2026</span><a href="https://www.linkedin.com/in/shailendra--rai" target="_blank" rel="noreferrer">Designed &amp; built by Shailendra Rai.</a></div></footer>
  </main>;
}
