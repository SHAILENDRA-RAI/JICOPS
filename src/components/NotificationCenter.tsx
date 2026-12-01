import { useState } from "react";
import { Bell, CheckCheck, RefreshCw, X } from "lucide-react";
import { useNotifications } from "../hooks/useNotifications";

export function NotificationCenter() {
  const [open, setOpen] = useState(false);
  const {
    items,
    unread,
    loading,
    error,
    actionError,
    busy,
    busyId,
    refresh,
    markRead,
    markAll,
  } = useNotifications();

  return (
    <div className="notification-center">
      <button
        type="button"
        className="notification-trigger"
        aria-label={`${unread} unread notifications`}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <Bell size={18} />
        {unread > 0 && <span>{unread > 9 ? "9+" : unread}</span>}
      </button>

      {open && (
        <aside className="notification-drawer" aria-label="Mission notifications">
          <header>
            <div><small>Mission signals</small><h2>Notifications</h2></div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close notifications"><X /></button>
          </header>

          {unread > 0 && (
            <button type="button" className="mark-all" onClick={() => void markAll()} disabled={busy || Boolean(busyId)}>
              {busy ? <RefreshCw className="spin" /> : <CheckCheck />} Mark all as read
            </button>
          )}

          <div className="notification-list">
            {error && <div className="notification-error"><p>{error}</p><button type="button" onClick={() => void refresh()}>Retry</button></div>}
            {actionError && <p className="notification-error" role="alert">{actionError}</p>}
            {loading && <p className="data-message">Loading notifications…</p>}
            {!loading && !error && items.length === 0 && (
              <div className="notification-empty"><Bell /><b>Quiet in the neighbourhood.</b><span>Important mission signals will appear here.</span></div>
            )}
            {items.map((item) => (
              <button
                type="button"
                key={item.id}
                className={item.read_at ? "read" : ""}
                onClick={() => void markRead(item.id)}
                disabled={busy || Boolean(busyId)}
                aria-pressed={Boolean(item.read_at)}
              >
                <span className="notification-dot" />
                <div>
                  <small>{item.type.replace(/_/g, " ")}</small>
                  <b>{item.title}</b>
                  <p>{item.message}</p>
                  <time>{new Date(item.created_at).toLocaleString()}</time>
                </div>
              </button>
            ))}
          </div>
        </aside>
      )}
    </div>
  );
}
