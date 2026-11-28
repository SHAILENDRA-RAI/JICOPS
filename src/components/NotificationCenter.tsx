import { useState } from "react";
import { Bell, CheckCheck, X } from "lucide-react";
import { useNotifications } from "../hooks/useNotifications";

export function NotificationCenter() {
  const [open, setOpen] = useState(false);
  const { items, unread, error, markRead, markAll } = useNotifications();
  return <div className="notification-center">
    <button className="notification-trigger" aria-label={`${unread} unread notifications`} onClick={() => setOpen(!open)}><Bell size={18} />{unread > 0 && <span>{unread > 9 ? "9+" : unread}</span>}</button>
    {open && <aside className="notification-drawer">
      <header><div><small>Mission signals</small><h2>Notifications</h2></div><button onClick={() => setOpen(false)}><X /></button></header>
      {unread > 0 && <button className="mark-all" onClick={() => void markAll()}><CheckCheck /> Mark all as read</button>}
      <div className="notification-list">
        {error && <p className="notification-error">{error}</p>}
        {!error && items.length === 0 && <div className="notification-empty"><Bell /><b>Quiet in the neighbourhood.</b><span>Important mission signals will appear here.</span></div>}
        {items.map((item) => <button key={item.id} className={item.read_at ? "read" : ""} onClick={() => void markRead(item.id)}><span className="notification-dot" /><div><small>{item.type.replaceAll("_", " ")}</small><b>{item.title}</b><p>{item.message}</p><time>{new Date(item.created_at).toLocaleString()}</time></div></button>)}
      </div>
    </aside>}
  </div>;
}
