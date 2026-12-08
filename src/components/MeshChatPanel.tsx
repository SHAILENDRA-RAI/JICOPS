import { useCallback, useEffect, useState } from "react";
import { Bluetooth, BluetoothOff, Radio, ShieldCheck, WifiOff } from "lucide-react";
import { meshSession } from "../lib/mesh/session";
import { meshRouter } from "../lib/offline/mesh-router";
import { meshStore } from "../lib/offline/mesh-store";
import { decryptSecureEnvelope, loadMeshSession, meshCaPublicJwk, verifySecureEnvelope } from "../lib/mesh/crypto";
import { supabase } from "../lib/supabase/client";
import type { MeshEnvelope } from "../lib/offline/mesh";

type Props = { groupId: string; profileId: string; conversationId: string };
type LocalMessage = { id: string; senderId: string; body: string; createdAt: string; mine: boolean };
type InboxWithPayload = { eventId: string; envelope: MeshEnvelope & { certificate?: string }; receivedAt: string; verified?: boolean; decryptedPayload?: unknown };

export function MeshChatPanel({ groupId, profileId, conversationId }: Props) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState("Checking mesh status…");
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [outbox, setOutbox] = useState<Array<{ eventId: string; state: string }>>([]);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    await meshStore.init();
    const session = await loadMeshSession(groupId);
    setEnabled(Boolean(session && session.profileId === profileId));
    if (!session || session.profileId !== profileId) { setMessages([]); return; }

    const inbox = await meshStore.getInbox() as unknown as InboxWithPayload[];
    const ownOutbox = await meshStore.getOutbox() as unknown as Array<{ eventId: string; envelope: MeshEnvelope & { certificate?: string } }>;
    const ownLocal: LocalMessage[] = [];
    for (const row of ownOutbox) {
      if (row.envelope.header.eventType !== "chat.message") continue;
      try {
        const payload = await decryptSecureEnvelope<Record<string, unknown>>(row.envelope, session);
        if (payload.conversationId === conversationId && typeof payload.body === "string") ownLocal.push({ id: row.eventId, senderId: profileId, body: String(payload.body), createdAt: String(payload.createdAt || new Date().toISOString()), mine: true });
      } catch { /* Outbox packet is retained for delivery, but only render if current epoch decrypts. */ }
    }
    const local: LocalMessage[] = inbox.filter((row) => row.verified && row.envelope.header.eventType === "chat.message")
      .map((row) => ({ row, payload: row.decryptedPayload as Record<string, unknown> | undefined }))
      .filter(({ payload }) => payload?.conversationId === conversationId && typeof payload.body === "string")
      .map(({ row, payload }) => ({ id: row.eventId, senderId: String(payload?.senderId || ""), body: String(payload?.body || ""), createdAt: String(payload?.createdAt || row.receivedAt), mine: String(payload?.senderId || "") === profileId }));

    // Encrypted cloud envelopes are fetched only for this active group/conversation;
    // every row is still certificate/signature/hash verified and locally decrypted.
    const { data: cloudRows } = await supabase.from("mesh_events")
      .select("event_id,encrypted_envelope,received_at")
      .eq("group_id", groupId).eq("event_type", "chat.message")
      .gt("expires_at", new Date().toISOString()).order("received_at", { ascending: true }).limit(100);
    const cloud: LocalMessage[] = [];
    for (const row of cloudRows ?? []) {
      const envelope = row.encrypted_envelope as MeshEnvelope & { certificate?: string };
      const verified = await verifySecureEnvelope(envelope, groupId, meshCaPublicJwk());
      if (!verified.valid) continue;
      try {
        const payload = await decryptSecureEnvelope<Record<string, unknown>>(envelope, session);
        if (payload.conversationId !== conversationId || typeof payload.body !== "string") continue;
        cloud.push({ id: String(row.event_id), senderId: String(payload.senderId || ""), body: String(payload.body), createdAt: String(payload.createdAt || row.received_at), mine: String(payload.senderId || "") === profileId });
      } catch { /* Message belongs to another key epoch or is not decryptable on this device. */ }
    }
    const merged = new Map<string, LocalMessage>();
    [...local, ...ownLocal, ...cloud].forEach((message) => merged.set(message.id, message));
    const ordered = [...merged.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    setMessages(ordered);
    if (document.visibilityState === "visible") {
      for (const message of ordered) {
        if (!message.mine && !localStorage.getItem(`jicops:mesh-receipt:${groupId}:${message.id}:read:${profileId}`)) {
          void meshRouter.sendReceipt(message.id, "read").catch(() => undefined);
        }
      }
    }
    setOutbox((await meshStore.getOutbox()).filter((row) => row.envelope.header.eventType === "chat.message").map((row) => ({ eventId: row.eventId, state: row.state })));
    setState(meshRouter.isRunning ? "Mesh active · nearby transport searching" : "Mesh consent is saved · transport stopped");
  }, [groupId, profileId, conversationId]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => { void refresh(); }, 10_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  async function enableMesh() {
    setBusy(true); setError("");
    try {
      setState("Provisioning device identity…");
      await meshSession.enable(groupId, profileId, true);
      setState("Requesting Bluetooth access…");
      await meshRouter.start(groupId);
      setState("Mesh active · nearby transport searching");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Mesh could not be enabled.");
      setState("Mesh unavailable");
    } finally { setBusy(false); }
  }

  async function disableMesh() {
    setBusy(true); setError("");
    try {
      await meshRouter.stop();
      await meshSession.disable(groupId);
      setState("Mesh disabled");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Mesh could not be disabled.");
    } finally {
      // Refresh even if the device was disabled locally but cloud revocation failed.
      await refresh().catch(() => undefined);
      setBusy(false);
    }
  }

  return <section className="jicops-mesh-panel" aria-label="Offline mesh chat">
    <div className="jicops-mesh-panel__head"><div><span className="jicops-mesh-panel__eyebrow"><Radio size={12} /> OFFLINE MESH</span><b>Nearby encrypted messages</b><small>{state}</small></div>
      {enabled ? <button type="button" onClick={() => void disableMesh()} disabled={busy}><BluetoothOff size={14} /> Disable</button> : <button type="button" onClick={() => void enableMesh()} disabled={busy}><Bluetooth size={14} /> {busy ? "Enabling…" : "Enable mesh"}</button>}
    </div>
    {!enabled && <p className="jicops-mesh-panel__notice"><ShieldCheck size={14} /> Optional. Mesh requires explicit opt-in, Bluetooth permission and a valid server-issued membership certificate.</p>}
    {error && <p className="jicops-mesh-panel__error">{error}</p>}
    {messages.length > 0 && <div className="jicops-mesh-panel__messages">{messages.map((message) => <article key={message.id}><p>{message.body}</p><small>{message.mine ? "You · local copy" : "Nearby crew · encrypted"} · {new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small></article>)}</div>}
    {outbox.length > 0 && <div className="jicops-mesh-panel__outbox"><span><WifiOff size={13} /> Local mesh outbox</span>{outbox.slice(-4).map((row) => <small key={row.eventId}>{row.eventId.slice(0, 8)} · {({ queued: "queued", sent_to_nearby: "nearby", relayed: "relayed", delivered: "delivered", read: "read", delivery_not_confirmed: "not confirmed", expired: "expired", saved_on_device: "saved locally" } as Record<string,string>)[row.state] || row.state}</small>)}</div>}
    <p className="jicops-mesh-panel__footnote">“Sent to nearby” means a peer accepted the BLE packet; it does not confirm delivery to the intended recipient.</p>
  </section>;
}
